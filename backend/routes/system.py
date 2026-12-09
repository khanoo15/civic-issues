import os
from datetime import datetime, timedelta, timezone
from flask import Blueprint, request, jsonify, send_from_directory
from sqlalchemy import text
from config import Config
from db import get_engine
from services.workflow import change_status

system_bp = Blueprint("system", __name__, url_prefix="/api")


@system_bp.route("/health", methods=["GET"])
def health():
    db_ok = True
    try:
        engine = get_engine()
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
    except Exception:
        db_ok = False
    status_code = 200 if db_ok else 503
    return (
        jsonify(
            {
                "status": "ok" if db_ok else "degraded",
                "database": "connected" if db_ok else "error",
                "app_version": Config.APP_VERSION,
            }
        ),
        status_code,
    )


@system_bp.route("/error", methods=["GET"])
def trigger_error():
    return jsonify({"error": "Intentional 500 error for monitoring demo"}), 500


@system_bp.route("/internal/auto-close", methods=["POST"])
def auto_close():
    key = request.headers.get("X-Internal-Key", "")
    if not key or key != Config.INTERNAL_KEY:
        return jsonify({"error": "Forbidden: invalid internal key"}), 403

    cutoff = datetime.now(timezone.utc) - timedelta(days=7)
    engine = get_engine()
    closed_count = 0
    system_actor = {"user_id": None, "role": "system", "dept_id": None}

    with engine.begin() as conn:
        rows = conn.execute(
            text(
                """SELECT * FROM Tickets
                   WHERE status = 'resolved_pending'
                     AND parent_ticket_id IS NULL"""
            )
        ).mappings().all()

        for row in rows:
            ts_str = row["resolved_at"] or row["updated_at"]
            if not ts_str:
                continue
            try:
                resolved_dt = datetime.strptime(ts_str, "%Y-%m-%dT%H:%M:%SZ").replace(
                    tzinfo=timezone.utc
                )
            except ValueError:
                continue
            if resolved_dt <= cutoff:
                change_status(conn, dict(row), "closed", system_actor, note="auto-closed")
                closed_count += 1

    return jsonify({"auto_closed": closed_count}), 200


@system_bp.route("/local-photos/<path:filename>", methods=["GET"])
def serve_local_photo(filename):
    """Local dev fallback when STORAGE_CONNECTION_STRING is not configured."""
    if Config.STORAGE_CONNECTION_STRING:
        return jsonify({"error": "Not found"}), 404
    upload_dir = os.path.abspath(Config.LOCAL_UPLOAD_DIR)
    return send_from_directory(upload_dir, filename)
