from flask import Blueprint, request, jsonify, g
from sqlalchemy import text
from auth import role_required
from db import get_engine, utc_now_iso, insert_and_get_id
from services.blobs import generate_photo_sas_url

dept_bp = Blueprint("dept", __name__, url_prefix="/api")


@dept_bp.route("/dept/tickets", methods=["GET"])
@role_required("staff", "dept_admin")
def dept_tickets():
    user = g.current_user
    status_filter = (request.args.get("status") or "").strip()
    engine = get_engine()

    sql = """SELECT t.*, c.name AS category_name, d.name AS dept_name,
                    u.name AS citizen_name, u.email AS citizen_email
             FROM Tickets t
             JOIN Categories c ON c.category_id = t.category_id
             LEFT JOIN Departments d ON d.dept_id = t.current_dept_id
             JOIN Users u ON u.user_id = t.citizen_id
             WHERE t.current_dept_id = :dept_id
               AND t.parent_ticket_id IS NULL"""
    params = {"dept_id": user["dept_id"]}
    if status_filter:
        sql += " AND t.status = :status"
        params["status"] = status_filter
    sql += " ORDER BY t.report_count DESC, t.created_at ASC"

    with engine.connect() as conn:
        rows = conn.execute(text(sql), params).mappings().all()

    tickets = []
    for r in rows:
        item = dict(r)
        item["photo_url"] = generate_photo_sas_url(item.get("photo_blob_name"))
        item["resolution_photo_url"] = generate_photo_sas_url(item.get("resolution_photo_blob_name"))
        tickets.append(item)
    return jsonify({"tickets": tickets}), 200


@dept_bp.route("/dept/staff", methods=["GET"])
@role_required("dept_admin")
def list_dept_staff():
    user = g.current_user
    engine = get_engine()
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                """SELECT user_id, email, name, role, dept_id, is_active, created_at
                   FROM Users
                   WHERE dept_id = :dept_id AND role = 'staff'
                   ORDER BY created_at DESC"""
            ),
            {"dept_id": user["dept_id"]},
        ).mappings().all()
    return jsonify({"staff": [dict(r) for r in rows], "can_add_staff": True}), 200


@dept_bp.route("/dept/staff", methods=["POST"])
@role_required("dept_admin")
def create_dept_staff():
    user = g.current_user
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    name = (data.get("name") or "").strip()
    if not email or not name:
        return jsonify({"error": "email and name are required"}), 400

    engine = get_engine()
    with engine.begin() as conn:
        exists = conn.execute(
            text("SELECT user_id, role, dept_id FROM Users WHERE email = :email"), {"email": email}
        ).mappings().first()
        if exists:
            if exists["role"] == "citizen":
                conn.execute(
                    text(
                        """UPDATE Users
                           SET name = :name, role = 'staff', dept_id = :dept_id, is_active = 1
                           WHERE user_id = :uid"""
                    ),
                    {"name": name, "dept_id": user["dept_id"], "uid": exists["user_id"]},
                )
                uid = exists["user_id"]
            else:
                return jsonify({"error": "A staff/admin user with this email already exists"}), 409
        else:
            uid = insert_and_get_id(
                conn,
                """INSERT INTO Users (email, name, role, dept_id, can_add_staff, is_active, created_at)
                   VALUES (:email, :name, 'staff', :dept_id, 0, 1, :ts)""",
                {"email": email, "name": name, "dept_id": user["dept_id"], "ts": utc_now_iso()},
            )

        created = conn.execute(
            text(
                """SELECT user_id, email, name, role, dept_id, is_active, created_at
                   FROM Users WHERE user_id = :uid"""
            ),
            {"uid": uid},
        ).mappings().first()

    return jsonify({"staff": dict(created)}), 201


@dept_bp.route("/dept/staff/<int:staff_id>", methods=["PATCH"])
@role_required("dept_admin")
def update_dept_staff(staff_id: int):
    user = g.current_user
    data = request.get_json(silent=True) or {}
    if "is_active" not in data:
        return jsonify({"error": "is_active is required"}), 400
    is_active = 1 if data["is_active"] else 0

    engine = get_engine()
    with engine.begin() as conn:
        target = conn.execute(
            text("SELECT user_id, dept_id, role FROM Users WHERE user_id = :uid"),
            {"uid": staff_id},
        ).mappings().first()
        if not target or target["role"] != "staff" or target["dept_id"] != user["dept_id"]:
            return jsonify({"error": "Staff member not found in your department"}), 404

        conn.execute(
            text("UPDATE Users SET is_active = :active WHERE user_id = :uid"),
            {"active": is_active, "uid": staff_id},
        )
        updated = conn.execute(
            text(
                """SELECT user_id, email, name, role, dept_id, is_active, created_at
                   FROM Users WHERE user_id = :uid"""
            ),
            {"uid": staff_id},
        ).mappings().first()

    return jsonify({"staff": dict(updated)}), 200


@dept_bp.route("/dept/staff/<int:staff_id>", methods=["DELETE"])
@role_required("dept_admin")
def delete_dept_staff(staff_id: int):
    user = g.current_user
    engine = get_engine()
    with engine.begin() as conn:
        target = conn.execute(
            text("SELECT user_id, dept_id, role FROM Users WHERE user_id = :uid"),
            {"uid": staff_id},
        ).mappings().first()
        if not target or target["role"] != "staff" or target["dept_id"] != user["dept_id"]:
            return jsonify({"error": "Staff member not found in your department"}), 404

        has_refs = (
            conn.execute(text("SELECT COUNT(*) FROM Tickets WHERE citizen_id = :uid"), {"uid": staff_id}).scalar()
            or conn.execute(text("SELECT COUNT(*) FROM StatusHistory WHERE changed_by = :uid"), {"uid": staff_id}).scalar()
            or conn.execute(text("SELECT COUNT(*) FROM Handoffs WHERE by_user = :uid"), {"uid": staff_id}).scalar()
        )
        if has_refs:
            conn.execute(
                text("UPDATE Users SET role = 'citizen', dept_id = NULL, is_active = 0 WHERE user_id = :uid"),
                {"uid": staff_id},
            )
        else:
            conn.execute(text("DELETE FROM Users WHERE user_id = :uid"), {"uid": staff_id})

    return jsonify({"deleted": staff_id}), 200
