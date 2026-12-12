from flask import Blueprint, request, jsonify, g
from sqlalchemy import text
from auth import role_required
from db import get_engine, utc_now_iso, insert_and_get_id
from services.blobs import generate_photo_sas_url

admin_bp = Blueprint("admin", __name__, url_prefix="/api")


@admin_bp.route("/admin/departments", methods=["GET"])
@role_required("super_admin", "staff", "dept_admin")
def list_departments():
    engine = get_engine()
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                """SELECT d.dept_id, d.name, d.contact_email, d.is_active,
                          (SELECT COUNT(*) FROM Tickets t WHERE t.current_dept_id = d.dept_id AND t.parent_ticket_id IS NULL AND t.status != 'closed') AS open_count,
                          (SELECT COUNT(*) FROM Tickets t WHERE t.current_dept_id = d.dept_id AND t.parent_ticket_id IS NULL AND t.status = 'closed') AS closed_count
                   FROM Departments d
                   WHERE d.is_active = 1
                   ORDER BY d.name ASC"""
            )
        ).mappings().all()
    return jsonify({"departments": [dict(r) for r in rows]}), 200


@admin_bp.route("/admin/departments", methods=["POST"])
@role_required("super_admin")
def create_department():
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    contact_email = (data.get("contact_email") or "").strip()
    if not name or not contact_email:
        return jsonify({"error": "name and contact_email are required"}), 400

    engine = get_engine()
    with engine.begin() as conn:
        exists = conn.execute(
            text("SELECT dept_id FROM Departments WHERE name = :name"), {"name": name}
        ).mappings().first()
        if exists:
            return jsonify({"error": "Department already exists"}), 409

        did = insert_and_get_id(
            conn,
            "INSERT INTO Departments (name, contact_email, is_active) VALUES (:name, :email, 1)",
            {"name": name, "email": contact_email},
        )
        created = conn.execute(
            text("SELECT dept_id, name, contact_email, is_active FROM Departments WHERE dept_id = :did"),
            {"did": did},
        ).mappings().first()

        # Automatically create/promote a dept_admin user for the department's contact_email
        email_lower = contact_email.lower()
        existing_user = conn.execute(
            text("SELECT user_id, role FROM Users WHERE email = :email"),
            {"email": email_lower},
        ).mappings().first()
        if existing_user:
            if existing_user["role"] == "citizen":
                conn.execute(
                    text(
                        """UPDATE Users
                           SET role = 'dept_admin', dept_id = :did, can_add_staff = 1, is_active = 1
                           WHERE user_id = :uid"""
                    ),
                    {"did": did, "uid": existing_user["user_id"]},
                )
        else:
            insert_and_get_id(
                conn,
                """INSERT INTO Users (email, name, role, dept_id, can_add_staff, is_active, created_at)
                   VALUES (:email, :uname, 'dept_admin', :did, 1, 1, :ts)""",
                {"email": email_lower, "uname": f"{name} Admin", "did": did, "ts": utc_now_iso()},
            )

    return jsonify({"department": dict(created)}), 201


@admin_bp.route("/admin/departments/<int:dept_id>", methods=["PATCH"])
@role_required("super_admin")
def update_department(dept_id: int):
    data = request.get_json(silent=True) or {}
    engine = get_engine()
    with engine.begin() as conn:
        dept = conn.execute(
            text("SELECT * FROM Departments WHERE dept_id = :did"), {"did": dept_id}
        ).mappings().first()
        if not dept:
            return jsonify({"error": "Department not found"}), 404

        name = (data.get("name") or dept["name"]).strip()
        contact_email = (data.get("contact_email") or dept["contact_email"]).strip()
        is_active = 1 if data.get("is_active", bool(dept["is_active"])) else 0

        conn.execute(
            text(
                """UPDATE Departments
                   SET name = :name, contact_email = :email, is_active = :active
                   WHERE dept_id = :did"""
            ),
            {"name": name, "email": contact_email, "active": is_active, "did": dept_id},
        )
        # Ensure new contact_email also has a dept_admin user
        email_lower = contact_email.lower()
        existing_user = conn.execute(
            text("SELECT user_id, role FROM Users WHERE email = :email"),
            {"email": email_lower},
        ).mappings().first()
        if existing_user:
            if existing_user["role"] == "citizen":
                conn.execute(
                    text(
                        """UPDATE Users
                           SET role = 'dept_admin', dept_id = :did, can_add_staff = 1, is_active = 1
                           WHERE user_id = :uid"""
                    ),
                    {"did": dept_id, "uid": existing_user["user_id"]},
                )
        else:
            insert_and_get_id(
                conn,
                """INSERT INTO Users (email, name, role, dept_id, can_add_staff, is_active, created_at)
                   VALUES (:email, :uname, 'dept_admin', :did, 1, 1, :ts)""",
                {"email": email_lower, "uname": f"{name} Admin", "did": dept_id, "ts": utc_now_iso()},
            )

        updated = conn.execute(
            text("SELECT dept_id, name, contact_email, is_active FROM Departments WHERE dept_id = :did"),
            {"did": dept_id},
        ).mappings().first()

    return jsonify({"department": dict(updated)}), 200


@admin_bp.route("/admin/departments/<int:dept_id>", methods=["DELETE"])
@role_required("super_admin")
def delete_department(dept_id: int):
    engine = get_engine()
    with engine.begin() as conn:
        dept = conn.execute(
            text("SELECT dept_id FROM Departments WHERE dept_id = :did"), {"did": dept_id}
        ).mappings().first()
        if not dept:
            return jsonify({"error": "Department not found"}), 404

        # Unassign categories, demote dept users, move open tickets to triage
        conn.execute(text("UPDATE Categories SET dept_id = NULL WHERE dept_id = :did"), {"did": dept_id})
        conn.execute(
            text("UPDATE Users SET dept_id = NULL, role = 'citizen' WHERE dept_id = :did"),
            {"did": dept_id},
        )
        conn.execute(
            text(
                """UPDATE Tickets
                   SET current_dept_id = NULL, status = CASE WHEN status = 'closed' THEN 'closed' ELSE 'needs_triage' END
                   WHERE current_dept_id = :did"""
            ),
            {"did": dept_id},
        )
        has_handoffs = conn.execute(
            text("SELECT COUNT(*) FROM Handoffs WHERE from_dept_id = :did OR to_dept_id = :did"),
            {"did": dept_id},
        ).scalar()
        if has_handoffs:
            conn.execute(text("UPDATE Departments SET is_active = 0 WHERE dept_id = :did"), {"did": dept_id})
        else:
            conn.execute(text("DELETE FROM Departments WHERE dept_id = :did"), {"did": dept_id})

    return jsonify({"deleted": dept_id}), 200


@admin_bp.route("/admin/users", methods=["GET"])
@role_required("super_admin")
def list_admin_users():
    engine = get_engine()
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                """SELECT u.user_id, u.email, u.name, u.role, u.dept_id, d.name AS dept_name,
                          u.can_add_staff, u.is_active, u.created_at
                   FROM Users u
                   LEFT JOIN Departments d ON d.dept_id = u.dept_id
                   WHERE u.role IN ('dept_admin', 'staff')
                   ORDER BY d.name ASC, u.role ASC, u.created_at DESC"""
            )
        ).mappings().all()
    return jsonify({"users": [dict(r) for r in rows]}), 200


@admin_bp.route("/admin/users", methods=["POST"])
@role_required("super_admin")
def create_or_promote_dept_user():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    name = (data.get("name") or "").strip()
    dept_id = data.get("dept_id")
    role = (data.get("role") or "staff").strip()
    if role not in ("staff", "dept_admin"):
        return jsonify({"error": "role must be 'staff' or 'dept_admin'"}), 400
    if not email or not dept_id:
        return jsonify({"error": "email and dept_id are required"}), 400
    if not name:
        name = email.split("@")[0]

    engine = get_engine()
    with engine.begin() as conn:
        dept = conn.execute(
            text("SELECT dept_id FROM Departments WHERE dept_id = :did AND is_active = 1"),
            {"did": dept_id},
        ).mappings().first()
        if not dept:
            return jsonify({"error": "Department not found"}), 404

        existing = conn.execute(
            text("SELECT user_id, role FROM Users WHERE email = :email"), {"email": email}
        ).mappings().first()

        can_add = 1 if role == "dept_admin" else 0
        if existing:
            if existing["role"] == "super_admin":
                return jsonify({"error": "Cannot modify super_admin role here"}), 400
            conn.execute(
                text(
                    """UPDATE Users
                       SET name = :name, role = :role, dept_id = :did, can_add_staff = :can_add, is_active = 1
                       WHERE user_id = :uid"""
                ),
                {"name": name, "role": role, "did": dept_id, "can_add": can_add, "uid": existing["user_id"]},
            )
            uid = existing["user_id"]
        else:
            uid = insert_and_get_id(
                conn,
                """INSERT INTO Users (email, name, role, dept_id, can_add_staff, is_active, created_at)
                   VALUES (:email, :name, :role, :did, :can_add, 1, :ts)""",
                {"email": email, "name": name, "role": role, "did": dept_id, "can_add": can_add, "ts": utc_now_iso()},
            )

        created = conn.execute(
            text(
                """SELECT u.user_id, u.email, u.name, u.role, u.dept_id, d.name AS dept_name,
                          u.can_add_staff, u.is_active, u.created_at
                   FROM Users u LEFT JOIN Departments d ON d.dept_id = u.dept_id
                   WHERE u.user_id = :uid"""
            ),
            {"uid": uid},
        ).mappings().first()

    return jsonify({"user": dict(created)}), 201


@admin_bp.route("/admin/users/<int:user_id>", methods=["PATCH"])
@role_required("super_admin")
def update_dept_user(user_id: int):
    data = request.get_json(silent=True) or {}
    engine = get_engine()
    with engine.begin() as conn:
        target = conn.execute(
            text("SELECT * FROM Users WHERE user_id = :uid"), {"uid": user_id}
        ).mappings().first()
        if not target:
            return jsonify({"error": "User not found"}), 404

        email = (data.get("email") or target["email"]).strip().lower()
        name = (data.get("name") or target["name"]).strip()
        role = (data.get("role") or target["role"]).strip()
        dept_id = data.get("dept_id", target["dept_id"])
        is_active = 1 if data.get("is_active", bool(target["is_active"])) else 0
        can_add = 1 if role == "dept_admin" else 0

        conn.execute(
            text(
                """UPDATE Users
                   SET email = :email, name = :name, role = :role, dept_id = :did,
                       can_add_staff = :can_add, is_active = :active
                   WHERE user_id = :uid"""
            ),
            {
                "email": email,
                "name": name,
                "role": role,
                "did": dept_id,
                "can_add": can_add,
                "active": is_active,
                "uid": user_id,
            },
        )
        updated = conn.execute(
            text(
                """SELECT u.user_id, u.email, u.name, u.role, u.dept_id, d.name AS dept_name,
                          u.can_add_staff, u.is_active, u.created_at
                   FROM Users u LEFT JOIN Departments d ON d.dept_id = u.dept_id
                   WHERE u.user_id = :uid"""
            ),
            {"uid": user_id},
        ).mappings().first()

    return jsonify({"user": dict(updated)}), 200


@admin_bp.route("/admin/users/<int:user_id>", methods=["DELETE"])
@role_required("super_admin")
def delete_dept_user(user_id: int):
    engine = get_engine()
    with engine.begin() as conn:
        target = conn.execute(
            text("SELECT user_id, role FROM Users WHERE user_id = :uid"), {"uid": user_id}
        ).mappings().first()
        if not target:
            return jsonify({"error": "User not found"}), 404
        if target["role"] == "super_admin":
            return jsonify({"error": "Cannot delete super_admin"}), 400

        has_refs = (
            conn.execute(text("SELECT COUNT(*) FROM Tickets WHERE citizen_id = :uid"), {"uid": user_id}).scalar()
            or conn.execute(text("SELECT COUNT(*) FROM StatusHistory WHERE changed_by = :uid"), {"uid": user_id}).scalar()
            or conn.execute(text("SELECT COUNT(*) FROM Handoffs WHERE by_user = :uid"), {"uid": user_id}).scalar()
        )
        if has_refs:
            conn.execute(
                text("UPDATE Users SET role = 'citizen', dept_id = NULL, is_active = 0 WHERE user_id = :uid"),
                {"uid": user_id},
            )
        else:
            conn.execute(text("DELETE FROM Users WHERE user_id = :uid"), {"uid": user_id})

    return jsonify({"deleted": user_id}), 200


@admin_bp.route("/admin/tickets", methods=["GET"])
@role_required("super_admin")
def list_all_tickets():
    dept_id = request.args.get("dept_id")
    status_filter = (request.args.get("status") or "").strip()

    sql = """SELECT t.*, c.name AS category_name, d.name AS dept_name,
                    u.name AS citizen_name, u.email AS citizen_email
             FROM Tickets t
             JOIN Categories c ON c.category_id = t.category_id
             LEFT JOIN Departments d ON d.dept_id = t.current_dept_id
             JOIN Users u ON u.user_id = t.citizen_id
             WHERE t.parent_ticket_id IS NULL"""
    params = {}
    if dept_id:
        sql += " AND t.current_dept_id = :did"
        params["did"] = int(dept_id)
    if status_filter:
        sql += " AND t.status = :st"
        params["st"] = status_filter
    sql += " ORDER BY t.created_at DESC"

    engine = get_engine()
    with engine.connect() as conn:
        rows = conn.execute(text(sql), params).mappings().all()

    tickets = []
    for r in rows:
        item = dict(r)
        item["photo_url"] = generate_photo_sas_url(item.get("photo_blob_name"))
        item["resolution_photo_url"] = generate_photo_sas_url(item.get("resolution_photo_blob_name"))
        tickets.append(item)
    return jsonify({"tickets": tickets}), 200


@admin_bp.route("/admin/dept-admins", methods=["GET"])
@role_required("super_admin")
def list_dept_admins():
    engine = get_engine()
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                """SELECT u.user_id, u.email, u.name, u.role, u.dept_id, d.name AS dept_name,
                          u.can_add_staff, u.is_active, u.created_at
                   FROM Users u
                   LEFT JOIN Departments d ON d.dept_id = u.dept_id
                   WHERE u.role = 'dept_admin'
                   ORDER BY u.created_at DESC"""
            )
        ).mappings().all()
    return jsonify({"dept_admins": [dict(r) for r in rows]}), 200


@admin_bp.route("/admin/dept-admins", methods=["POST"])
@role_required("super_admin")
def create_dept_admin():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    name = (data.get("name") or "").strip()
    dept_id = data.get("dept_id")
    can_add_staff = 1 if data.get("can_add_staff", True) else 0
    if not email or not name or not dept_id:
        return jsonify({"error": "email, name, and dept_id are required"}), 400

    engine = get_engine()
    with engine.begin() as conn:
        exists = conn.execute(
            text("SELECT user_id FROM Users WHERE email = :email"), {"email": email}
        ).mappings().first()
        if exists:
            return jsonify({"error": "A user with this email already exists"}), 409

        dept = conn.execute(
            text("SELECT dept_id FROM Departments WHERE dept_id = :did"), {"did": dept_id}
        ).mappings().first()
        if not dept:
            return jsonify({"error": "Department not found"}), 404

        uid = insert_and_get_id(
            conn,
            """INSERT INTO Users (email, name, role, dept_id, can_add_staff, is_active, created_at)
               VALUES (:email, :name, 'dept_admin', :dept_id, :can_add, 1, :ts)""",
            {"email": email, "name": name, "dept_id": dept_id, "can_add": can_add_staff, "ts": utc_now_iso()},
        )
        created = conn.execute(
            text(
                """SELECT user_id, email, name, role, dept_id, can_add_staff, is_active, created_at
                   FROM Users WHERE user_id = :uid"""
            ),
            {"uid": uid},
        ).mappings().first()

    return jsonify({"dept_admin": dict(created)}), 201


@admin_bp.route("/admin/dept-admins/<int:admin_id>", methods=["PATCH"])
@role_required("super_admin")
def update_dept_admin(admin_id: int):
    data = request.get_json(silent=True) or {}
    engine = get_engine()
    with engine.begin() as conn:
        target = conn.execute(
            text("SELECT user_id, can_add_staff, is_active FROM Users WHERE user_id = :uid AND role = 'dept_admin'"),
            {"uid": admin_id},
        ).mappings().first()
        if not target:
            return jsonify({"error": "Department admin not found"}), 404

        can_add = 1 if data.get("can_add_staff", bool(target["can_add_staff"])) else 0
        is_active = 1 if data.get("is_active", bool(target["is_active"])) else 0

        conn.execute(
            text("UPDATE Users SET can_add_staff = :can_add, is_active = :active WHERE user_id = :uid"),
            {"can_add": can_add, "active": is_active, "uid": admin_id},
        )
        updated = conn.execute(
            text(
                """SELECT user_id, email, name, role, dept_id, can_add_staff, is_active, created_at
                   FROM Users WHERE user_id = :uid"""
            ),
            {"uid": admin_id},
        ).mappings().first()

    return jsonify({"dept_admin": dict(updated)}), 200


@admin_bp.route("/admin/triage", methods=["GET"])
@role_required("super_admin")
def triage_queue():
    engine = get_engine()
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                """SELECT t.*, c.name AS category_name
                   FROM Tickets t
                   JOIN Categories c ON c.category_id = t.category_id
                   WHERE t.status = 'needs_triage' AND t.parent_ticket_id IS NULL
                   ORDER BY t.report_count DESC, t.created_at ASC"""
            )
        ).mappings().all()
    tickets = []
    for r in rows:
        item = dict(r)
        item["photo_url"] = generate_photo_sas_url(item.get("photo_blob_name"))
        tickets.append(item)
    return jsonify({"tickets": tickets}), 200


@admin_bp.route("/admin/categories", methods=["POST"])
@role_required("super_admin")
def create_category():
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    dept_id = data.get("dept_id")
    if not name:
        return jsonify({"error": "name is required"}), 400

    engine = get_engine()
    with engine.begin() as conn:
        exists = conn.execute(
            text("SELECT category_id FROM Categories WHERE name = :name"), {"name": name}
        ).mappings().first()
        if exists:
            return jsonify({"error": "Category already exists"}), 409

        if dept_id is not None:
            dept = conn.execute(
                text("SELECT dept_id FROM Departments WHERE dept_id = :did"), {"did": dept_id}
            ).mappings().first()
            if not dept:
                return jsonify({"error": "Department not found"}), 404

        cid = insert_and_get_id(
            conn,
            "INSERT INTO Categories (name, dept_id) VALUES (:name, :dept_id)",
            {"name": name, "dept_id": dept_id},
        )
        created = conn.execute(
            text("SELECT category_id, name, dept_id FROM Categories WHERE category_id = :cid"),
            {"cid": cid},
        ).mappings().first()

    return jsonify({"category": dict(created)}), 201
