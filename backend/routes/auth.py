import re
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from flask import Blueprint, request, jsonify, g
from sqlalchemy import text
from auth import hash_otp, generate_otp_code, create_jwt, login_required
from config import Config
from db import get_engine, utc_now_iso, insert_and_get_id
from services.notify import send_email
from services.security_log import log_security_event

auth_bp = Blueprint("auth", __name__, url_prefix="/api")

# Simple in-memory rate limiter: max 5 OTP requests per email per 10 minutes
_otp_rate_bucket: dict[str, list[float]] = defaultdict(list)
OTP_RATE_LIMIT = 5
OTP_RATE_WINDOW_SEC = 600
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _check_rate_limit(email: str) -> bool:
    now = time.time()
    recent = [t for t in _otp_rate_bucket[email] if now - t < OTP_RATE_WINDOW_SEC]
    _otp_rate_bucket[email] = recent
    if len(recent) >= OTP_RATE_LIMIT:
        return False
    _otp_rate_bucket[email].append(now)
    return True


@auth_bp.route("/auth/request-otp", methods=["POST"])
def request_otp():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    if not email or not EMAIL_RE.match(email):
        return jsonify({"error": "Valid email is required"}), 400

    if not _check_rate_limit(email):
        log_security_event("otp_rate_limited", email=email)
        return jsonify({"error": "Too many OTP requests. Please try again later."}), 429

    code = generate_otp_code()
    code_hash = hash_otp(email, code)
    expires_at = (datetime.now(timezone.utc) + timedelta(minutes=10)).strftime("%Y-%m-%dT%H:%M:%SZ")

    engine = get_engine()
    with engine.begin() as conn:
        # Invalidate previous unused OTPs for this email
        conn.execute(
            text("UPDATE OtpCodes SET used = 1 WHERE email = :email AND used = 0"),
            {"email": email},
        )
        conn.execute(
            text(
                """INSERT INTO OtpCodes (email, code_hash, expires_at, attempts, used)
                   VALUES (:email, :code_hash, :expires_at, 0, 0)"""
            ),
            {"email": email, "code_hash": code_hash, "expires_at": expires_at},
        )

    send_email(
        to=email,
        subject="Your Civic Issue Platform Login Code",
        body=f"Your 6-digit verification code is: {code}. It expires in 10 minutes.",
    )

    resp = {"message": "If the email is valid, a 6-digit login code has been sent."}
    if Config.DEMO_OTP:
        resp["demo_otp"] = code
    return jsonify(resp), 200


@auth_bp.route("/auth/verify-otp", methods=["POST"])
def verify_otp():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    code = str(data.get("code") or "").strip()
    name = (data.get("name") or "").strip()

    if not email or not code:
        return jsonify({"error": "Email and 6-digit code are required"}), 400

    engine = get_engine()
    now_dt = datetime.now(timezone.utc)

    with engine.begin() as conn:
        otp_row = conn.execute(
            text(
                """SELECT otp_id, email, code_hash, expires_at, attempts, used
                   FROM OtpCodes
                   WHERE email = :email AND used = 0
                   ORDER BY otp_id DESC"""
            ),
            {"email": email},
        ).mappings().first()

        if not otp_row:
            log_security_event("otp_failed", email=email, reason="no_active_code")
            return jsonify({"error": "Invalid or expired code"}), 401

        if otp_row["attempts"] >= 5:
            conn.execute(
                text("UPDATE OtpCodes SET used = 1 WHERE otp_id = :oid"),
                {"oid": otp_row["otp_id"]},
            )
            log_security_event("otp_locked", email=email, attempts=otp_row["attempts"])
            return jsonify({"error": "Maximum verification attempts exceeded"}), 401

        expires_dt = datetime.strptime(otp_row["expires_at"], "%Y-%m-%dT%H:%M:%SZ").replace(
            tzinfo=timezone.utc
        )
        if now_dt > expires_dt:
            conn.execute(
                text("UPDATE OtpCodes SET used = 1 WHERE otp_id = :oid"),
                {"oid": otp_row["otp_id"]},
            )
            return jsonify({"error": "Code has expired"}), 401

        expected_hash = hash_otp(email, code)
        if expected_hash != otp_row["code_hash"]:
            new_attempts = otp_row["attempts"] + 1
            conn.execute(
                text("UPDATE OtpCodes SET attempts = :att WHERE otp_id = :oid"),
                {"att": new_attempts, "oid": otp_row["otp_id"]},
            )
            log_security_event("otp_failed", email=email, reason="wrong_code", attempts=new_attempts)
            return jsonify({"error": "Invalid code"}), 401

        # Mark OTP as used
        conn.execute(
            text("UPDATE OtpCodes SET used = 1 WHERE otp_id = :oid"),
            {"oid": otp_row["otp_id"]},
        )

        # Find user; if unknown, issue deferred citizen JWT without inserting into Users yet
        user_row = conn.execute(
            text(
                """SELECT user_id, email, name, role, dept_id, can_add_staff, is_active, created_at
                   FROM Users WHERE email = :email"""
            ),
            {"email": email},
        ).mappings().first()

        if not user_row:
            display_name = name or email.split("@")[0]
            user_dict = {
                "user_id": None,
                "email": email,
                "name": display_name,
                "role": "citizen",
                "dept_id": None,
                "can_add_staff": 0,
                "is_active": 1,
                "created_at": None,
            }
        elif not user_row["is_active"]:
            return jsonify({"error": "Account is deactivated"}), 403
        elif name and not user_row["name"]:
            conn.execute(
                text("UPDATE Users SET name = :name WHERE user_id = :uid"),
                {"name": name, "uid": user_row["user_id"]},
            )
            user_dict = dict(user_row)
            user_dict["name"] = name
        else:
            user_dict = dict(user_row)

        token = create_jwt(user_dict)
        log_security_event("login_success", email=email, role=user_dict.get("role"))
        return jsonify({"token": token, "user": user_dict}), 200


@auth_bp.route("/me", methods=["GET"])
@login_required
def get_me():
    return jsonify({"user": g.current_user}), 200
