from flask import Blueprint, request, jsonify, g
from sqlalchemy import text
from auth import login_required, role_required
from config import Config
from db import get_engine, utc_now_iso, insert_and_get_id
from services.blobs import upload_photo, generate_photo_sas_url
from services.clustering import find_duplicate_parent
from services.workflow import change_status, WorkflowError
from services.notify import send_email

tickets_bp = Blueprint("tickets", __name__, url_prefix="/api")

VALID_UNITS = {"cm", "m", "sq m", "count"}


def _parse_float(val):
    if val is None or str(val).strip() == "":
        return None
    try:
        return float(val)
    except (TypeError, ValueError):
        return None


def _can_access_ticket(user: dict, ticket: dict) -> bool:
    role = user["role"]
    if role == "super_admin":
        return True
    if role == "citizen":
        return ticket["citizen_id"] == user["user_id"]
    if role in ("staff", "dept_admin"):
        return ticket["current_dept_id"] is not None and ticket["current_dept_id"] == user["dept_id"]
    return False


@tickets_bp.route("/categories", methods=["GET"])
def list_categories():
    engine = get_engine()
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                """SELECT c.category_id, c.name, c.dept_id, d.name AS dept_name
                   FROM Categories c
                   LEFT JOIN Departments d ON d.dept_id = c.dept_id
                   ORDER BY c.category_id ASC"""
            )
        ).mappings().all()
    return jsonify({"categories": [dict(r) for r in rows]}), 200


@tickets_bp.route("/tickets", methods=["POST"])
@role_required("citizen", "super_admin")
def create_ticket():
    form = request.form
    category_id = form.get("category_id")
    title = (form.get("title") or "").strip()
    description = (form.get("description") or "").strip()
    category_other_text = (form.get("category_other_text") or "").strip() or None
    measurement_value = _parse_float(form.get("measurement_value"))
    measurement_unit = (form.get("measurement_unit") or "").strip() or None
    latitude = _parse_float(form.get("latitude"))
    longitude = _parse_float(form.get("longitude"))
    address_text = (form.get("address_text") or "").strip() or None
    landmark = (form.get("landmark") or "").strip() or None

    if not category_id:
        return jsonify({"error": "category_id is required"}), 400
    try:
        category_id = int(category_id)
    except ValueError:
        return jsonify({"error": "category_id must be an integer"}), 400

    if not description:
        return jsonify({"error": "description is required"}), 400
    if not title:
        title = description[:80]

    if measurement_unit and measurement_unit not in VALID_UNITS:
        return jsonify({"error": f"measurement_unit must be one of {sorted(VALID_UNITS)}"}), 400

    has_coords = latitude is not None and longitude is not None
    if not has_coords and not address_text:
        return jsonify({"error": "Provide either latitude/longitude or address_text"}), 400

    photo_blob_name = None
    photo = request.files.get("photo")
    if photo and photo.filename:
        ext = photo.filename.rsplit(".", 1)[-1].lower() if "." in photo.filename else ""
        if ext not in Config.ALLOWED_PHOTO_EXTS:
            return jsonify({"error": "Photo must be jpg or png"}), 400
        file_bytes = photo.read()
        if len(file_bytes) > Config.MAX_PHOTO_BYTES:
            return jsonify({"error": "Photo exceeds 5 MB limit"}), 400
        photo_blob_name = upload_photo(file_bytes, ext)

    engine = get_engine()
    now = utc_now_iso()
    user = g.current_user

    with engine.begin() as conn:
        cat = conn.execute(
            text("SELECT category_id, name, dept_id FROM Categories WHERE category_id = :cid"),
            {"cid": category_id},
        ).mappings().first()
        if not cat:
            return jsonify({"error": "Category not found"}), 404

        is_other = cat["dept_id"] is None or cat["name"].lower() == "other"
        if is_other and not category_other_text:
            return jsonify({"error": "Please suggest a department for 'Other' category"}), 400

        initial_status = "needs_triage" if is_other else "submitted"
        dept_id = None if is_other else cat["dept_id"]

        parent = find_duplicate_parent(conn, category_id, latitude, longitude, address_text, landmark)
        parent_ticket_id = None
        if parent:
            parent_ticket_id = parent["ticket_id"]
            initial_status = parent["status"]
            dept_id = parent["current_dept_id"]
            conn.execute(
                text(
                    "UPDATE Tickets SET report_count = report_count + 1, updated_at = :now WHERE ticket_id = :pid"
                ),
                {"now": now, "pid": parent_ticket_id},
            )

        tid = insert_and_get_id(
            conn,
            """INSERT INTO Tickets (
                citizen_id, category_id, category_other_text, current_dept_id,
                title, description, measurement_value, measurement_unit,
                latitude, longitude, address_text, landmark, photo_blob_name,
                status, parent_ticket_id, report_count, resolved_at, created_at, updated_at
            ) VALUES (
                :citizen_id, :category_id, :other_text, :dept_id,
                :title, :desc, :m_val, :m_unit,
                :lat, :lon, :addr, :landmark, :photo,
                :status, :parent_id, 1, NULL, :now, :now
            )""",
            {
                "citizen_id": user["user_id"],
                "category_id": category_id,
                "other_text": category_other_text,
                "dept_id": dept_id,
                "title": title,
                "desc": description,
                "m_val": measurement_value,
                "m_unit": measurement_unit,
                "lat": latitude,
                "lon": longitude,
                "addr": address_text,
                "landmark": landmark,
                "photo": photo_blob_name,
                "status": initial_status,
                "parent_id": parent_ticket_id,
                "now": now,
            },
        )

        note = (
            f"Linked to existing ticket #{parent_ticket_id}"
            if parent_ticket_id
            else ("Submitted for admin triage" if is_other else "Ticket submitted")
        )
        conn.execute(
            text(
                """INSERT INTO StatusHistory (ticket_id, old_status, new_status, changed_by, note, changed_at)
                   VALUES (:tid, NULL, :status, :by, :note, :now)"""
            ),
            {"tid": tid, "status": initial_status, "by": user["user_id"], "note": note, "now": now},
        )

        created = conn.execute(
            text("SELECT * FROM Tickets WHERE ticket_id = :tid"), {"tid": tid}
        ).mappings().first()

    return jsonify({"ticket": dict(created), "duplicate_of": parent_ticket_id}), 201


@tickets_bp.route("/tickets/mine", methods=["GET"])
@login_required
def my_tickets():
    user = g.current_user
    engine = get_engine()
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                """SELECT t.*, c.name AS category_name, d.name AS dept_name
                   FROM Tickets t
                   JOIN Categories c ON c.category_id = t.category_id
                   LEFT JOIN Departments d ON d.dept_id = t.current_dept_id
                   WHERE t.citizen_id = :uid
                   ORDER BY t.created_at DESC"""
            ),
            {"uid": user["user_id"]},
        ).mappings().all()
    return jsonify({"tickets": [dict(r) for r in rows]}), 200


@tickets_bp.route("/tickets/<int:ticket_id>", methods=["GET"])
@login_required
def get_ticket_detail(ticket_id: int):
    user = g.current_user
    engine = get_engine()
    with engine.connect() as conn:
        row = conn.execute(
            text(
                """SELECT t.*, c.name AS category_name, d.name AS dept_name
                   FROM Tickets t
                   JOIN Categories c ON c.category_id = t.category_id
                   LEFT JOIN Departments d ON d.dept_id = t.current_dept_id
                   WHERE t.ticket_id = :tid"""
            ),
            {"tid": ticket_id},
        ).mappings().first()

        if not row:
            return jsonify({"error": "Ticket not found"}), 404

        ticket = dict(row)
        if not _can_access_ticket(user, ticket):
            return jsonify({"error": "Forbidden: you do not have access to this ticket"}), 403

        history = conn.execute(
            text(
                """SELECT history_id, ticket_id, old_status, new_status, changed_by, note, changed_at
                   FROM StatusHistory
                   WHERE ticket_id = :tid
                   ORDER BY changed_at ASC"""
            ),
            {"tid": ticket_id},
        ).mappings().all()

        handoffs = conn.execute(
            text(
                """SELECT h.handoff_id, h.ticket_id, h.from_dept_id, fd.name AS from_dept_name,
                          h.to_dept_id, td.name AS to_dept_name, h.note, h.by_user, h.created_at
                   FROM Handoffs h
                   LEFT JOIN Departments fd ON fd.dept_id = h.from_dept_id
                   JOIN Departments td ON td.dept_id = h.to_dept_id
                   WHERE h.ticket_id = :tid
                   ORDER BY h.created_at ASC"""
            ),
            {"tid": ticket_id},
        ).mappings().all()

    ticket["photo_url"] = generate_photo_sas_url(ticket.get("photo_blob_name"))
    ticket["history"] = [dict(h) for h in history]
    ticket["handoffs"] = [dict(ho) for ho in handoffs]
    return jsonify({"ticket": ticket}), 200


@tickets_bp.route("/tickets/<int:ticket_id>/confirm", methods=["POST"])
@role_required("citizen")
def confirm_ticket(ticket_id: int):
    data = request.get_json(silent=True) or {}
    if "accept" not in data or not isinstance(data["accept"], bool):
        return jsonify({"error": "'accept' boolean is required"}), 400
    accept = data["accept"]
    note = (data.get("note") or "").strip()
    if not accept and not note:
        return jsonify({"error": "A note is required when disputing a resolution"}), 400

    new_status = "closed" if accept else "disputed"
    engine = get_engine()
    with engine.begin() as conn:
        row = conn.execute(
            text("SELECT * FROM Tickets WHERE ticket_id = :tid"), {"tid": ticket_id}
        ).mappings().first()
        if not row:
            return jsonify({"error": "Ticket not found"}), 404
        try:
            updated = change_status(conn, dict(row), new_status, g.current_user, note=note)
        except WorkflowError as exc:
            return jsonify({"error": exc.message}), exc.status_code

    return jsonify({"ticket": updated}), 200


@tickets_bp.route("/tickets/<int:ticket_id>/status", methods=["PATCH"])
@role_required("staff", "dept_admin", "super_admin")
def update_ticket_status(ticket_id: int):
    data = request.get_json(silent=True) or {}
    new_status = (data.get("status") or "").strip()
    note = (data.get("note") or "").strip()
    if not new_status:
        return jsonify({"error": "status is required"}), 400

    engine = get_engine()
    with engine.begin() as conn:
        row = conn.execute(
            text("SELECT * FROM Tickets WHERE ticket_id = :tid"), {"tid": ticket_id}
        ).mappings().first()
        if not row:
            return jsonify({"error": "Ticket not found"}), 404
        try:
            updated = change_status(conn, dict(row), new_status, g.current_user, note=note)
        except WorkflowError as exc:
            return jsonify({"error": exc.message}), exc.status_code

    return jsonify({"ticket": updated}), 200


@tickets_bp.route("/tickets/<int:ticket_id>/reassign", methods=["POST"])
@role_required("staff", "dept_admin", "super_admin")
def reassign_ticket(ticket_id: int):
    data = request.get_json(silent=True) or {}
    to_dept_id = data.get("dept_id")
    note = (data.get("note") or "").strip()
    if not to_dept_id or not note:
        return jsonify({"error": "dept_id and note are required"}), 400

    user = g.current_user
    engine = get_engine()
    now = utc_now_iso()

    with engine.begin() as conn:
        row = conn.execute(
            text("SELECT * FROM Tickets WHERE ticket_id = :tid"), {"tid": ticket_id}
        ).mappings().first()
        if not row:
            return jsonify({"error": "Ticket not found"}), 404
        ticket = dict(row)

        if user["role"] in ("staff", "dept_admin") and ticket["current_dept_id"] != user["dept_id"]:
            return jsonify({"error": "Forbidden: ticket belongs to another department"}), 403

        target_dept = conn.execute(
            text("SELECT dept_id, name FROM Departments WHERE dept_id = :did AND is_active = 1"),
            {"did": to_dept_id},
        ).mappings().first()
        if not target_dept:
            return jsonify({"error": "Target department not found"}), 404

        from_dept_id = ticket["current_dept_id"]
        old_status = ticket["status"]

        conn.execute(
            text(
                """INSERT INTO Handoffs (ticket_id, from_dept_id, to_dept_id, note, by_user, created_at)
                   VALUES (:tid, :from_d, :to_d, :note, :by_u, :now)"""
            ),
            {
                "tid": ticket_id,
                "from_d": from_dept_id,
                "to_d": to_dept_id,
                "note": note,
                "by_u": user["user_id"],
                "now": now,
            },
        )
        conn.execute(
            text(
                """UPDATE Tickets
                   SET current_dept_id = :to_d, status = 'submitted', updated_at = :now
                   WHERE ticket_id = :tid OR parent_ticket_id = :tid"""
            ),
            {"to_d": to_dept_id, "now": now, "tid": ticket_id},
        )
        conn.execute(
            text(
                """INSERT INTO StatusHistory (ticket_id, old_status, new_status, changed_by, note, changed_at)
                   VALUES (:tid, :old_s, 'submitted', :by_u, :note, :now)"""
            ),
            {
                "tid": ticket_id,
                "old_s": old_status,
                "by_u": user["user_id"],
                "note": f"Reassigned to {target_dept['name']}: {note}",
                "now": now,
            },
        )

        emails = conn.execute(
            text(
                """SELECT DISTINCT u.email
                   FROM Tickets t JOIN Users u ON u.user_id = t.citizen_id
                   WHERE t.ticket_id = :tid OR t.parent_ticket_id = :tid"""
            ),
            {"tid": ticket_id},
        ).mappings().all()
        for e in emails:
            send_email(
                to=e["email"],
                subject=f"Civic Issue #{ticket_id} reassigned to {target_dept['name']}",
                body=f"Your issue '{ticket['title']}' was handed off to {target_dept['name']}. Note: {note}",
            )

        updated = conn.execute(
            text("SELECT * FROM Tickets WHERE ticket_id = :tid"), {"tid": ticket_id}
        ).mappings().first()

    return jsonify({"ticket": dict(updated)}), 200


@tickets_bp.route("/tickets/<int:ticket_id>/assign", methods=["POST"])
@role_required("super_admin")
def assign_triage_ticket(ticket_id: int):
    data = request.get_json(silent=True) or {}
    dept_id = data.get("dept_id")
    if not dept_id:
        return jsonify({"error": "dept_id is required"}), 400

    engine = get_engine()
    now = utc_now_iso()
    with engine.begin() as conn:
        row = conn.execute(
            text("SELECT * FROM Tickets WHERE ticket_id = :tid"), {"tid": ticket_id}
        ).mappings().first()
        if not row:
            return jsonify({"error": "Ticket not found"}), 404

        dept = conn.execute(
            text("SELECT dept_id, name FROM Departments WHERE dept_id = :did AND is_active = 1"),
            {"did": dept_id},
        ).mappings().first()
        if not dept:
            return jsonify({"error": "Department not found"}), 404

        conn.execute(
            text(
                """UPDATE Tickets
                   SET current_dept_id = :did, updated_at = :now
                   WHERE ticket_id = :tid OR parent_ticket_id = :tid"""
            ),
            {"did": dept_id, "now": now, "tid": ticket_id},
        )
        ticket = dict(row)
        ticket["current_dept_id"] = dept_id
        updated = change_status(
            conn, ticket, "submitted", g.current_user, note=f"Assigned to {dept['name']} from triage"
        )

    return jsonify({"ticket": updated}), 200
