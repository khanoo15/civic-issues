from flask import Blueprint, request, jsonify
from sqlalchemy import text
from auth import role_required
from db import get_engine, utc_now_iso, insert_and_get_id

admin_bp = Blueprint("admin", __name__, url_prefix="/api")


@admin_bp.route("/admin/departments", methods=["GET"])
@role_required("super_admin", "staff", "dept_admin")
def list_departments():
    engine = get_engine()
    with engine.connect() as conn:
        rows = conn.execute(
            text("SELECT dept_id, name, contact_email, is_active FROM Departments ORDER BY name ASC")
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

    return jsonify({"department": dict(created)}), 201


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
    can_add_staff = 1 if data.get("can_add_staff") else 0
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
    return jsonify({"tickets": [dict(r) for r in rows]}), 200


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
