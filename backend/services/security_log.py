"""Structured security event logging for Microsoft Sentinel.

Each event is printed to stdout as one line:
    SECURITY_EVENT {"event": "...", "ip": "...", ...}

Azure Container Apps ships stdout to the Log Analytics workspace
(table ContainerAppConsoleLogs_CL, column Log_s), where Sentinel
analytics rules parse the JSON and raise incidents.
"""
import json
from flask import request
from db import utc_now_iso


def client_ip() -> str:
    """Real client IP: Container Apps ingress puts it first in X-Forwarded-For."""
    try:
        fwd = request.headers.get("X-Forwarded-For", "")
        if fwd:
            return fwd.split(",")[0].strip()
        return request.remote_addr or ""
    except RuntimeError:
        return ""


def log_security_event(event: str, **fields) -> None:
    record = {"event": event, "ip": client_ip(), "time": utc_now_iso()}
    try:
        record["path"] = request.path
        record["method"] = request.method
    except RuntimeError:
        pass
    record.update({k: v for k, v in fields.items() if v is not None})
    print("SECURITY_EVENT " + json.dumps(record, default=str), flush=True)
