from flask import Blueprint, request, jsonify, g
from sqlalchemy import text
from auth import login_required, role_required, ensure_citizen_user
from config import Config
from db import get_engine, utc_now_iso, insert_and_get_id
from services.blobs import upload_photo, generate_photo_sas_url
from services.clustering import find_duplicate_parent
from services.workflow import change_status, get_reporter_emails, WorkflowError, VALID_VISIBILITIES
from services.notify import send_email
from services.security_log import log_security_event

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
        return user.get("user_id") is not None and ticket["citizen_id"] == user["user_id"]
    if role in ("staff", "dept_admin"):
        return ticket["current_dept_id"] is not None and ticket["current_dept_id"] == user["dept_id"]
    return False


def _save_optional_photo(file_storage) -> tuple[str | None, tuple[str, int] | None]:
    if not file_storage or not file_storage.filename:
        return None, None
    ext = file_storage.filename.rsplit(".", 1)[-1].lower() if "." in file_storage.filename else ""
    if ext not in Config.ALLOWED_PHOTO_EXTS:
        return None, ("Photo must be jpg or png", 400)
    file_bytes = file_storage.read()
    if len(file_bytes) > Config.MAX_PHOTO_BYTES:
        return None, ("Photo exceeds 5 MB limit", 400)
    return upload_photo(file_bytes, ext), None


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

    photo_blob_name, photo_err = _save_optional_photo(request.files.get("photo"))
    if photo_err:
        return jsonify({"error": photo_err[0]}), photo_err[1]

    engine = get_engine()
    now = utc_now_iso()

    with engine.begin() as conn:
        user = ensure_citizen_user(conn, g.current_user)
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
                """INSERT INTO StatusHistory (ticket_id, old_status, new_status, changed_by, note, visibility, changed_at)
                   VALUES (:tid, NULL, :status, :by, :note, 'public', :now)"""
            ),
            {"tid": tid, "status": initial_status, "by": user["user_id"], "note": note, "now": now},
        )

        created = conn.execute(
            text("SELECT * FROM Tickets WHERE ticket_id = :tid"), {"tid": tid}
        ).mappings().first()

        send_email(
            to=user["email"],
            subject=f"Civic Issue #{tid} Received: {title}",
            body=(
                f"Thank you for reporting '{title}'. "
                + (
                    f"Your report was linked to existing issue #{parent_ticket_id} to raise its priority."
                    if parent_ticket_id
                    else f"Current status: {initial_status}."
                )
            ),
        )

    log_security_event(
        "ticket_created",
        email=g.current_user.get("email"),
        ticket_id=tid,
        duplicate_of=parent_ticket_id,
    )
    return jsonify({"ticket": dict(created), "duplicate_of": parent_ticket_id}), 201


@tickets_bp.route("/tickets/<int:ticket_id>/me-too", methods=["POST"])
@role_required("citizen", "super_admin")
def co_report_ticket(ticket_id: int):
    """Allow a signed-in user to report the same open issue from the Live Board."""
    engine = get_engine()
    now = utc_now_iso()

    with engine.begin() as conn:
        user = ensure_citizen_user(conn, g.current_user)
        target = conn.execute(
            text("SELECT * FROM Tickets WHERE ticket_id = :tid"), {"tid": ticket_id}
        ).mappings().first()
        if not target:
            return jsonify({"error": "Issue not found"}), 404

        root_id = target["parent_ticket_id"] or target["ticket_id"]
        root = conn.execute(
            text("SELECT * FROM Tickets WHERE ticket_id = :pid"), {"pid": root_id}
        ).mappings().first()
        if not root or root["status"] == "closed":
            return jsonify({"error": "Cannot co-report a closed issue"}), 400

        already = conn.execute(
            text(
                """SELECT ticket_id FROM Tickets
                   WHERE citizen_id = :uid AND (ticket_id = :pid OR parent_ticket_id = :pid)"""
            ),
            {"uid": user["user_id"], "pid": root_id},
        ).mappings().first()
        if already:
            return jsonify({"error": "You have already reported this issue"}), 409

        child_id = insert_and_get_id(
            conn,
            """INSERT INTO Tickets (
                citizen_id, category_id, category_other_text, current_dept_id,
                title, description, latitude, longitude, address_text, landmark,
                status, parent_ticket_id, report_count, created_at, updated_at
            ) VALUES (
                :uid, :cat_id, :other, :dept_id,
                :title, :desc, :lat, :lon, :addr, :landmark,
                :status, :pid, 1, :now, :now
            )""",
            {
                "uid": user["user_id"],
                "cat_id": root["category_id"],
                "other": root["category_other_text"],
                "dept_id": root["current_dept_id"],
                "title": root["title"],
                "desc": root["description"],
                "lat": root["latitude"],
                "lon": root["longitude"],
                "addr": root["address_text"],
                "landmark": root["landmark"],
                "status": root["status"],
                "pid": root_id,
                "now": now,
            },
        )
        conn.execute(
            text("UPDATE Tickets SET report_count = report_count + 1, updated_at = :now WHERE ticket_id = :pid"),
            {"now": now, "pid": root_id},
        )
        conn.execute(
            text(
                """INSERT INTO StatusHistory (ticket_id, old_status, new_status, changed_by, note, visibility, changed_at)
                   VALUES (:cid, NULL, :st, :uid, :note, 'public', :now)"""
            ),
            {
                "cid": child_id,
                "st": root["status"],
                "uid": user["user_id"],
                "note": f"Co-reported existing issue #{root_id}",
                "now": now,
            },
        )

        updated_root = conn.execute(
            text("SELECT ticket_id, report_count FROM Tickets WHERE ticket_id = :pid"), {"pid": root_id}
        ).mappings().first()

        send_email(
            to=user["email"],
            subject=f"Confirmed: You co-reported Civic Issue #{root_id}",
            body=f"You have been added to '{root['title']}'. You will receive email updates as its status changes.",
        )

    return jsonify({"ticket_id": root_id, "child_ticket_id": child_id, "report_count": updated_root["report_count"]}), 201


@tickets_bp.route("/tickets/mine", methods=["GET"])
@login_required
def my_tickets():
    user = g.current_user
    if user.get("user_id") is None:
        return jsonify({"tickets": []}), 200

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

    tickets = []
    for r in rows:
        item = dict(r)
        item["photo_url"] = generate_photo_sas_url(item.get("photo_blob_name"))
        item["resolution_photo_url"] = generate_photo_sas_url(item.get("resolution_photo_blob_name"))
        tickets.append(item)
    return jsonify({"tickets": tickets}), 200


@tickets_bp.route("/tickets/<int:ticket_id>", methods=["GET"])
@login_required
def get_ticket_detail(ticket_id: int):
    user = g.current_user
    engine = get_engine()
    with engine.connect() as conn:
        row = conn.execute(
            text(
                """SELECT t.*, c.name AS category_name, d.name AS dept_name,
                          u.name AS citizen_name, u.email AS citizen_email
                   FROM Tickets t
                   JOIN Categories c ON c.category_id = t.category_id
                   LEFT JOIN Departments d ON d.dept_id = t.current_dept_id
                   JOIN Users u ON u.user_id = t.citizen_id
                   WHERE t.ticket_id = :tid"""
            ),
            {"tid": ticket_id},
        ).mappings().first()

        if not row:
            return jsonify({"error": "Ticket not found"}), 404

        ticket = dict(row)
        if not _can_access_ticket(user, ticket):
            return jsonify({"error": "Forbidden: you do not have access to this ticket"}), 403

        if user["role"] == "citizen":
            ticket.pop("citizen_email", None)

        history = conn.execute(
            text(
                """SELECT history_id, ticket_id, old_status, new_status, changed_by, note, visibility, changed_at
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

    role = user["role"]
    visible_history = []
    for h in history:
        vis = h.get("visibility") or "public"
        if role == "super_admin":
            visible_history.append(dict(h))
        elif role in ("staff", "dept_admin") and vis in ("public", "dept"):
            visible_history.append(dict(h))
        elif role == "citizen" and vis in ("public", "reporter"):
            visible_history.append(dict(h))

    ticket["photo_url"] = generate_photo_sas_url(ticket.get("photo_blob_name"))
    ticket["resolution_photo_url"] = generate_photo_sas_url(ticket.get("resolution_photo_blob_name"))
    ticket["history"] = visible_history
    ticket["handoffs"] = [dict(ho) for ho in handoffs]
    return jsonify({"ticket": ticket}), 200


@tickets_bp.route("/tickets/<int:ticket_id>", methods=["PATCH"])
@login_required
def edit_ticket(ticket_id: int):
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

        if user["role"] != "super_admin":
            if user.get("user_id") != ticket["citizen_id"]:
                return jsonify({"error": "Forbidden: you do not own this ticket"}), 403
            if ticket["status"] not in ("submitted", "needs_triage"):
                return jsonify({"error": "Tickets can only be edited while submitted or in triage"}), 400

        if request.content_type and "multipart/form-data" in request.content_type:
            data = request.form
            photo_blob_name, photo_err = _save_optional_photo(request.files.get("photo"))
            if photo_err:
                return jsonify({"error": photo_err[0]}), photo_err[1]
        else:
            data = request.get_json(silent=True) or {}
            photo_blob_name = None

        title = (data.get("title") or ticket["title"]).strip()
        description = (data.get("description") or ticket["description"]).strip()
        address_text = (
            data.get("address_text").strip()
            if isinstance(data.get("address_text"), str)
            else ticket["address_text"]
        )
        landmark = (
            data.get("landmark").strip()
            if isinstance(data.get("landmark"), str)
            else ticket["landmark"]
        )
        lat = _parse_float(data.get("latitude")) if "latitude" in data else ticket["latitude"]
        lon = _parse_float(data.get("longitude")) if "longitude" in data else ticket["longitude"]
        new_blob = photo_blob_name or ticket["photo_blob_name"]

        conn.execute(
            text(
                """UPDATE Tickets
                   SET title = :title, description = :desc, address_text = :addr,
                       landmark = :landmark, latitude = :lat, longitude = :lon,
                       photo_blob_name = :blob, updated_at = :now
                   WHERE ticket_id = :tid"""
            ),
            {
                "title": title,
                "desc": description,
                "addr": address_text,
                "landmark": landmark,
                "lat": lat,
                "lon": lon,
                "blob": new_blob,
                "now": now,
                "tid": ticket_id,
            },
        )
        updated = conn.execute(
            text("SELECT * FROM Tickets WHERE ticket_id = :tid"), {"tid": ticket_id}
        ).mappings().first()

    return jsonify({"ticket": dict(updated)}), 200


@tickets_bp.route("/tickets/<int:ticket_id>", methods=["DELETE"])
@login_required
def delete_ticket(ticket_id: int):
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

        if user["role"] != "super_admin":
            if user.get("user_id") != ticket["citizen_id"]:
                return jsonify({"error": "Forbidden: you do not own this ticket"}), 403
            if ticket["status"] not in ("submitted", "needs_triage"):
                return jsonify({"error": "Tickets can only be deleted while submitted or in triage"}), 400

        if ticket["parent_ticket_id"] is not None:
            conn.execute(
                text(
                    "UPDATE Tickets SET report_count = CASE WHEN report_count > 1 THEN report_count - 1 ELSE 1 END, updated_at = :now WHERE ticket_id = :pid"
                ),
                {"now": now, "pid": ticket["parent_ticket_id"]},
            )
        else:
            # Remove child references if deleting a parent
            children = conn.execute(
                text("SELECT ticket_id FROM Tickets WHERE parent_ticket_id = :pid"), {"pid": ticket_id}
            ).mappings().all()
            for ch in children:
                conn.execute(text("DELETE FROM StatusHistory WHERE ticket_id = :cid"), {"cid": ch["ticket_id"]})
                conn.execute(text("DELETE FROM Handoffs WHERE ticket_id = :cid"), {"cid": ch["ticket_id"]})
                conn.execute(text("DELETE FROM Tickets WHERE ticket_id = :cid"), {"cid": ch["ticket_id"]})

        conn.execute(text("DELETE FROM StatusHistory WHERE ticket_id = :tid"), {"tid": ticket_id})
        conn.execute(text("DELETE FROM Handoffs WHERE ticket_id = :tid"), {"tid": ticket_id})
        conn.execute(text("DELETE FROM Tickets WHERE ticket_id = :tid"), {"tid": ticket_id})

    return jsonify({"deleted": ticket_id}), 200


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
    resolution_blob = None
    if request.content_type and "multipart/form-data" in request.content_type:
        new_status = (request.form.get("status") or "").strip()
        note = (request.form.get("note") or "").strip()
        visibility = (request.form.get("visibility") or "public").strip()
        resolution_blob, photo_err = _save_optional_photo(request.files.get("resolution_photo"))
        if photo_err:
            return jsonify({"error": photo_err[0]}), photo_err[1]
    else:
        data = request.get_json(silent=True) or {}
        new_status = (data.get("status") or "").strip()
        note = (data.get("note") or "").strip()
        visibility = (data.get("visibility") or "public").strip()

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
            updated = change_status(
                conn,
                dict(row),
                new_status,
                g.current_user,
                note=note,
                visibility=visibility,
                resolution_photo_blob_name=resolution_blob,
            )
        except WorkflowError as exc:
            return jsonify({"error": exc.message}), exc.status_code

    return jsonify({"ticket": updated}), 200


@tickets_bp.route("/tickets/<int:ticket_id>/notes", methods=["POST"])
@role_required("staff", "dept_admin", "super_admin")
def add_ticket_note(ticket_id: int):
    data = request.get_json(silent=True) or {}
    note = (data.get("note") or "").strip()
    visibility = (data.get("visibility") or "public").strip()
    if not note:
        return jsonify({"error": "note is required"}), 400
    if visibility not in VALID_VISIBILITIES:
        return jsonify({"error": f"visibility must be one of {sorted(VALID_VISIBILITIES)}"}), 400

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

        conn.execute(
            text(
                """INSERT INTO StatusHistory (ticket_id, old_status, new_status, changed_by, note, visibility, changed_at)
                   VALUES (:tid, :st, :st, :by, :note, :vis, :now)"""
            ),
            {
                "tid": ticket_id,
                "st": ticket["status"],
                "by": user["user_id"],
                "note": note,
                "vis": visibility,
                "now": now,
            },
        )
        conn.execute(
            text("UPDATE Tickets SET updated_at = :now WHERE ticket_id = :tid"),
            {"now": now, "tid": ticket_id},
        )

        if visibility in ("public", "reporter"):
            root_id = ticket["parent_ticket_id"] or ticket_id
            for email in get_reporter_emails(conn, root_id):
                send_email(
                    to=email,
                    subject=f"Update on Civic Issue #{ticket_id}: {ticket['title']}",
                    body=f"New note on your reported issue '{ticket['title']}':\n\n{note}",
                )

    return jsonify({"message": "Note added", "visibility": visibility}), 201


@tickets_bp.route("/tickets/<int:ticket_id>/contact", methods=["POST"])
@role_required("staff", "dept_admin", "super_admin")
def contact_reporter(ticket_id: int):
    data = request.get_json(silent=True) or {}
    message = (data.get("message") or "").strip()
    if not message:
        return jsonify({"error": "message is required"}), 400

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

        root_id = ticket["parent_ticket_id"] or ticket_id
        emails = get_reporter_emails(conn, root_id)
        for email in emails:
            send_email(
                to=email,
                subject=f"Clarification requested for Civic Issue #{ticket_id}: {ticket['title']}",
                body=(
                    f"The department handling your issue '{ticket['title']}' sent you a message:\n\n"
                    f"{message}\n\nYou can edit your ticket details while it is in triage/submitted if needed."
                ),
            )

        conn.execute(
            text(
                """INSERT INTO StatusHistory (ticket_id, old_status, new_status, changed_by, note, visibility, changed_at)
                   VALUES (:tid, :st, :st, :by, :note, 'reporter', :now)"""
            ),
            {
                "tid": ticket_id,
                "st": ticket["status"],
                "by": user["user_id"],
                "note": f"Department contacted reporter: {message}",
                "now": now,
            },
        )

    return jsonify({"sent_to": len(emails)}), 200


@tickets_bp.route("/tickets/<int:ticket_id>/merge", methods=["POST"])
@role_required("staff", "dept_admin", "super_admin")
def merge_tickets(ticket_id: int):
    """Merge source_ticket_id into target parent ticket_id."""
    data = request.get_json(silent=True) or {}
    source_id = data.get("source_ticket_id")
    note = (data.get("note") or "").strip()
    if not source_id:
        return jsonify({"error": "source_ticket_id is required"}), 400
    try:
        source_id = int(source_id)
    except ValueError:
        return jsonify({"error": "source_ticket_id must be an integer"}), 400

    if source_id == ticket_id:
        return jsonify({"error": "Cannot merge a ticket into itself"}), 400

    user = g.current_user
    engine = get_engine()
    now = utc_now_iso()

    with engine.begin() as conn:
        target = conn.execute(
            text("SELECT * FROM Tickets WHERE ticket_id = :tid"), {"tid": ticket_id}
        ).mappings().first()
        source = conn.execute(
            text("SELECT * FROM Tickets WHERE ticket_id = :sid"), {"sid": source_id}
        ).mappings().first()

        if not target or not source:
            return jsonify({"error": "Target or source ticket not found"}), 404
        if target["parent_ticket_id"] is not None:
            return jsonify({"error": "Target ticket must be a parent ticket"}), 400
        if target["status"] == "closed" or source["status"] == "closed":
            return jsonify({"error": "Cannot merge closed tickets"}), 400

        if user["role"] in ("staff", "dept_admin"):
            if target["current_dept_id"] != user["dept_id"] or source["current_dept_id"] != user["dept_id"]:
                return jsonify({"error": "Forbidden: both tickets must belong to your department"}), 403

        added_count = int(source["report_count"] or 1)
        conn.execute(
            text(
                """UPDATE Tickets
                   SET parent_ticket_id = :tid, status = :st, current_dept_id = :did, updated_at = :now
                   WHERE ticket_id = :sid OR parent_ticket_id = :sid"""
            ),
            {
                "tid": ticket_id,
                "st": target["status"],
                "did": target["current_dept_id"],
                "now": now,
                "sid": source_id,
            },
        )
        conn.execute(
            text("UPDATE Tickets SET report_count = report_count + :cnt, updated_at = :now WHERE ticket_id = :tid"),
            {"cnt": added_count, "now": now, "tid": ticket_id},
        )

        merge_msg = f"Merged issue #{source_id} ('{source['title']}') into this ticket" + (f": {note}" if note else "")
        conn.execute(
            text(
                """INSERT INTO StatusHistory (ticket_id, old_status, new_status, changed_by, note, visibility, changed_at)
                   VALUES (:tid, :st, :st, :by, :note, 'public', :now)"""
            ),
            {
                "tid": ticket_id,
                "st": target["status"],
                "by": user["user_id"],
                "note": merge_msg,
                "now": now,
            },
        )
        conn.execute(
            text(
                """INSERT INTO StatusHistory (ticket_id, old_status, new_status, changed_by, note, visibility, changed_at)
                   VALUES (:sid, :old_st, :st, :by, :note, 'public', :now)"""
            ),
            {
                "sid": source_id,
                "old_st": source["status"],
                "st": target["status"],
                "by": user["user_id"],
                "note": f"Merged into parent ticket #{ticket_id}",
                "now": now,
            },
        )

        for email in get_reporter_emails(conn, ticket_id):
            send_email(
                to=email,
                subject=f"Civic Issue #{source_id} merged into #{ticket_id}",
                body=f"Your report was merged with '{target['title']}' (#{ticket_id}) to consolidate duplicate reports.",
            )

        updated = conn.execute(
            text("SELECT * FROM Tickets WHERE ticket_id = :tid"), {"tid": ticket_id}
        ).mappings().first()

    return jsonify({"ticket": dict(updated)}), 200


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
                """INSERT INTO StatusHistory (ticket_id, old_status, new_status, changed_by, note, visibility, changed_at)
                   VALUES (:tid, :old_s, 'submitted', :by_u, :note, 'public', :now)"""
            ),
            {
                "tid": ticket_id,
                "old_s": old_status,
                "by_u": user["user_id"],
                "note": f"Reassigned to {target_dept['name']}: {note}",
                "now": now,
            },
        )

        for email in get_reporter_emails(conn, ticket_id):
            send_email(
                to=email,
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
