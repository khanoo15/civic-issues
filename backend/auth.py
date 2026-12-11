import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from functools import wraps
import jwt
from flask import request, jsonify, g
from sqlalchemy import text
from config import Config
from db import get_engine, insert_and_get_id, utc_now_iso


def hash_otp(email: str, code: str) -> str:
    payload = f"{email.strip().lower()}:{code.strip()}:{Config.JWT_SECRET}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def generate_otp_code() -> str:
    return f"{secrets.randbelow(1000000):06d}"


def create_jwt(user: dict) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "user_id": user.get("user_id"),
        "email": user.get("email"),
        "name": user.get("name", ""),
        "role": user["role"],
        "dept_id": user.get("dept_id"),
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=Config.JWT_EXPIRY_HOURS)).timestamp()),
    }
    return jwt.encode(payload, Config.JWT_SECRET, algorithm="HS256")


def decode_jwt(token: str) -> dict:
    return jwt.decode(token, Config.JWT_SECRET, algorithms=["HS256"])


def ensure_citizen_user(conn, user: dict) -> dict:
    """Materialize a deferred citizen user in Users only when they create/co-report a ticket."""
    if user.get("user_id") is not None:
        return user

    email = (user.get("email") or "").strip().lower()
    existing = conn.execute(
        text(
            """SELECT user_id, email, name, role, dept_id, can_add_staff, is_active, created_at
               FROM Users WHERE email = :email"""
        ),
        {"email": email},
    ).mappings().first()

    if existing:
        return dict(existing)

    display_name = (user.get("name") or "").strip() or email.split("@")[0]
    uid = insert_and_get_id(
        conn,
        """INSERT INTO Users (email, name, role, dept_id, can_add_staff, is_active, created_at)
           VALUES (:email, :name, 'citizen', NULL, 0, 1, :ts)""",
        {"email": email, "name": display_name, "ts": utc_now_iso()},
    )
    created = conn.execute(
        text(
            """SELECT user_id, email, name, role, dept_id, can_add_staff, is_active, created_at
               FROM Users WHERE user_id = :uid"""
        ),
        {"uid": uid},
    ).mappings().first()
    return dict(created)


def _load_current_user():
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        return None, ("Missing or invalid Authorization header", 401)
    token = auth_header[7:].strip()
    if not token:
        return None, ("Missing token", 401)
    try:
        claims = decode_jwt(token)
    except jwt.ExpiredSignatureError:
        return None, ("Token expired", 401)
    except jwt.InvalidTokenError:
        return None, ("Invalid token", 401)

    uid = claims.get("user_id")
    email = (claims.get("email") or "").strip().lower()

    engine = get_engine()
    with engine.connect() as conn:
        if uid is not None:
            row = conn.execute(
                text(
                    """SELECT user_id, email, name, role, dept_id, can_add_staff, is_active, created_at
                       FROM Users WHERE user_id = :uid"""
                ),
                {"uid": uid},
            ).mappings().first()
        elif email:
            row = conn.execute(
                text(
                    """SELECT user_id, email, name, role, dept_id, can_add_staff, is_active, created_at
                       FROM Users WHERE email = :email"""
                ),
                {"email": email},
            ).mappings().first()
        else:
            row = None

    if not row:
        # Deferred citizen: valid JWT, not yet in Users table until they report an issue
        if uid is None and claims.get("role") == "citizen" and email:
            return {
                "user_id": None,
                "email": email,
                "name": claims.get("name") or email.split("@")[0],
                "role": "citizen",
                "dept_id": None,
                "can_add_staff": 0,
                "is_active": 1,
                "created_at": None,
            }, None
        return None, ("User not found", 401)

    if not row["is_active"]:
        return None, ("Account is deactivated", 403)
    return dict(row), None


def _log_auth_failure(msg: str, code: int, **fields) -> None:
    from services.security_log import log_security_event

    event = "access_denied" if code == 403 else "invalid_token"
    log_security_event(event, status=code, reason=msg, **fields)


def login_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        user, err = _load_current_user()
        if err:
            msg, code = err
            _log_auth_failure(msg, code)
            return jsonify({"error": msg}), code
        g.current_user = user
        return fn(*args, **kwargs)

    return wrapper


def role_required(*roles):
    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            user, err = _load_current_user()
            if err:
                msg, code = err
                _log_auth_failure(msg, code)
                return jsonify({"error": msg}), code
            if user["role"] not in roles:
                _log_auth_failure(
                    "Forbidden: insufficient role", 403,
                    email=user.get("email"), role=user.get("role"), required=list(roles),
                )
                return jsonify({"error": "Forbidden: insufficient role"}), 403
            g.current_user = user
            return fn(*args, **kwargs)

        return wrapper

    return decorator
