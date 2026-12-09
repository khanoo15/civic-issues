import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from functools import wraps
import jwt
from flask import request, jsonify, g
from sqlalchemy import text
from config import Config
from db import get_engine


def hash_otp(email: str, code: str) -> str:
    payload = f"{email.strip().lower()}:{code.strip()}:{Config.JWT_SECRET}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def generate_otp_code() -> str:
    return f"{secrets.randbelow(1000000):06d}"


def create_jwt(user: dict) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "user_id": user["user_id"],
        "role": user["role"],
        "dept_id": user["dept_id"],
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=Config.JWT_EXPIRY_HOURS)).timestamp()),
    }
    return jwt.encode(payload, Config.JWT_SECRET, algorithm="HS256")


def decode_jwt(token: str) -> dict:
    return jwt.decode(token, Config.JWT_SECRET, algorithms=["HS256"])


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

    engine = get_engine()
    with engine.connect() as conn:
        row = conn.execute(
            text(
                """SELECT user_id, email, name, role, dept_id, can_add_staff, is_active, created_at
                   FROM Users WHERE user_id = :uid"""
            ),
            {"uid": claims["user_id"]},
        ).mappings().first()

    if not row:
        return None, ("User not found", 401)
    if not row["is_active"]:
        return None, ("Account is deactivated", 403)
    return dict(row), None


def login_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        user, err = _load_current_user()
        if err:
            msg, code = err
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
                return jsonify({"error": msg}), code
            if user["role"] not in roles:
                return jsonify({"error": "Forbidden: insufficient role"}), 403
            g.current_user = user
            return fn(*args, **kwargs)

        return wrapper

    return decorator
