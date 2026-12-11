from datetime import datetime, timedelta, timezone
from flask import Blueprint, jsonify, request
from sqlalchemy import text
from db import get_engine
from services.blobs import generate_photo_sas_url
from services.clustering import haversine_meters

public_bp = Blueprint("public", __name__, url_prefix="/api")


def _parse_iso(ts: str | None):
    if not ts:
        return None
    try:
        return datetime.strptime(ts, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _parse_float(val):
    if val is None or str(val).strip() == "":
        return None
    try:
        return float(val)
    except (TypeError, ValueError):
        return None


def _build_public_timelines(conn):
    history_rows = conn.execute(
        text(
            """SELECT ticket_id, old_status, new_status, note, visibility, changed_at
               FROM StatusHistory
               ORDER BY changed_at ASC"""
        )
    ).mappings().all()

    handoff_rows = conn.execute(
        text(
            """SELECT h.ticket_id, d.name AS to_dept_name, h.note, h.created_at
               FROM Handoffs h
               JOIN Departments d ON d.dept_id = h.to_dept_id
               ORDER BY h.created_at ASC"""
        )
    ).mappings().all()

    timeline_by_ticket: dict[int, list[dict]] = {}
    for h in history_rows:
        if (h.get("visibility") or "public") != "public":
            continue
        timeline_by_ticket.setdefault(h["ticket_id"], []).append(
            {
                "type": "status",
                "status": h["new_status"],
                "note": h["note"] or "",
                "timestamp": h["changed_at"],
            }
        )
    for ho in handoff_rows:
        timeline_by_ticket.setdefault(ho["ticket_id"], []).append(
            {
                "type": "handoff",
                "label": f"moved to {ho['to_dept_name']}",
                "note": ho["note"] or "",
                "timestamp": ho["created_at"],
            }
        )
    return timeline_by_ticket


def _serialize_public_ticket(r: dict, timeline: list[dict], user_lat: float | None = None, user_lon: float | None = None) -> dict:
    dist = None
    if user_lat is not None and user_lon is not None and r["latitude"] is not None and r["longitude"] is not None:
        dist = round(haversine_meters(user_lat, user_lon, float(r["latitude"]), float(r["longitude"])))

    return {
        "ticket_id": r["ticket_id"],
        "category": r["category_name"],
        "dept_id": r["current_dept_id"],
        "dept_name": r["dept_name"] or "Triage",
        "title": r["title"],
        "description": r["description"],
        "address_text": r["address_text"],
        "landmark": r["landmark"],
        "photo_url": generate_photo_sas_url(r.get("photo_blob_name")),
        "resolution_photo_url": generate_photo_sas_url(r.get("resolution_photo_blob_name")),
        "status": r["status"],
        "report_count": r["report_count"],
        "distance_meters": dist,
        "resolved_at": r["resolved_at"],
        "created_at": r["created_at"],
        "timeline": sorted(timeline, key=lambda x: x["timestamp"]),
    }


@public_bp.route("/public/tickets", methods=["GET"])
def public_tickets():
    """
    Strictly whitelisted public fields ONLY:
    NO names, emails, raw coordinates, or blob names.
    Supports ?sort=recent | reports | nearby (&lat=...&lon=...)
    """
    sort_by = (request.args.get("sort") or "recent").strip().lower()
    user_lat = _parse_float(request.args.get("lat"))
    user_lon = _parse_float(request.args.get("lon"))

    engine = get_engine()
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                """SELECT t.ticket_id, c.name AS category_name, t.current_dept_id, d.name AS dept_name,
                          t.title, t.description, t.address_text, t.landmark,
                          t.latitude, t.longitude, t.photo_blob_name, t.resolution_photo_blob_name,
                          t.status, t.report_count, t.resolved_at, t.created_at
                   FROM Tickets t
                   JOIN Categories c ON c.category_id = t.category_id
                   LEFT JOIN Departments d ON d.dept_id = t.current_dept_id
                   WHERE t.parent_ticket_id IS NULL
                   ORDER BY t.created_at DESC"""
            )
        ).mappings().all()

        timeline_by_ticket = _build_public_timelines(conn)

    result = [
        _serialize_public_ticket(dict(r), timeline_by_ticket.get(r["ticket_id"], []), user_lat, user_lon)
        for r in rows
    ]

    if sort_by == "reports":
        result.sort(key=lambda x: (-int(x["report_count"] or 1), x["created_at"]), reverse=False)
    elif sort_by == "nearby" and user_lat is not None and user_lon is not None:
        result.sort(key=lambda x: (x["distance_meters"] is None, x["distance_meters"] or 10**12, -int(x["report_count"] or 1)))
    else:
        result.sort(key=lambda x: x["created_at"], reverse=True)

    return jsonify({"tickets": result}), 200


@public_bp.route("/public/departments/<int:dept_id>/issues", methods=["GET"])
def public_department_issues(dept_id: int):
    """Returns open and past-3-months resolved issues for a specific department, grouped-friendly."""
    cutoff = datetime.now(timezone.utc) - timedelta(days=90)
    engine = get_engine()
    with engine.connect() as conn:
        dept = conn.execute(
            text("SELECT dept_id, name FROM Departments WHERE dept_id = :did"),
            {"did": dept_id},
        ).mappings().first()
        if not dept:
            return jsonify({"error": "Department not found"}), 404

        rows = conn.execute(
            text(
                """SELECT t.ticket_id, c.name AS category_name, t.current_dept_id, d.name AS dept_name,
                          t.title, t.description, t.address_text, t.landmark,
                          t.latitude, t.longitude, t.photo_blob_name, t.resolution_photo_blob_name,
                          t.status, t.report_count, t.resolved_at, t.updated_at, t.created_at
                   FROM Tickets t
                   JOIN Categories c ON c.category_id = t.category_id
                   LEFT JOIN Departments d ON d.dept_id = t.current_dept_id
                   WHERE t.current_dept_id = :did AND t.parent_ticket_id IS NULL
                   ORDER BY t.created_at DESC"""
            ),
            {"did": dept_id},
        ).mappings().all()

        timeline_by_ticket = _build_public_timelines(conn)

    unresolved = []
    resolved = []
    for r in rows:
        item = _serialize_public_ticket(dict(r), timeline_by_ticket.get(r["ticket_id"], []))
        if r["status"] == "closed":
            res_dt = _parse_iso(r["resolved_at"] or r["updated_at"] or r["created_at"])
            if res_dt and res_dt >= cutoff:
                resolved.append(item)
        else:
            unresolved.append(item)

    return (
        jsonify(
            {
                "department": dict(dept),
                "unresolved": unresolved,
                "resolved_last_3_months": resolved,
            }
        ),
        200,
    )


@public_bp.route("/public/stats", methods=["GET"])
def public_stats():
    engine = get_engine()
    with engine.connect() as conn:
        depts = conn.execute(
            text("SELECT dept_id, name FROM Departments WHERE is_active = 1 ORDER BY name ASC")
        ).mappings().all()
        tickets = conn.execute(
            text(
                """SELECT t.status, t.created_at, t.resolved_at, t.updated_at,
                          d.dept_id, d.name AS dept_name
                   FROM Tickets t
                   LEFT JOIN Departments d ON d.dept_id = t.current_dept_id
                   WHERE t.parent_ticket_id IS NULL"""
            )
        ).mappings().all()

    open_count = 0
    closed_count = 0
    all_res_days = []
    by_dept: dict[str, dict] = {
        d["name"]: {"dept_id": d["dept_id"], "department": d["name"], "open": 0, "closed": 0, "_days": []}
        for d in depts
    }

    for t in tickets:
        dept_name = t["dept_name"] or "Unassigned"
        if dept_name not in by_dept:
            by_dept[dept_name] = {
                "dept_id": t["dept_id"],
                "department": dept_name,
                "open": 0,
                "closed": 0,
                "_days": [],
            }

        if t["status"] == "closed":
            closed_count += 1
            by_dept[dept_name]["closed"] += 1
            c_dt = _parse_iso(t["created_at"])
            r_dt = _parse_iso(t["resolved_at"] or t["updated_at"])
            if c_dt and r_dt and r_dt >= c_dt:
                days = (r_dt - c_dt).total_seconds() / 86400.0
                all_res_days.append(days)
                by_dept[dept_name]["_days"].append(days)
        else:
            open_count += 1
            by_dept[dept_name]["open"] += 1

    dept_stats = []
    for info in sorted(by_dept.values(), key=lambda x: x["department"]):
        days_list = info.pop("_days")
        info["avg_resolution_days"] = round(sum(days_list) / len(days_list), 1) if days_list else None
        dept_stats.append(info)

    overall_avg = round(sum(all_res_days) / len(all_res_days), 1) if all_res_days else None

    return (
        jsonify(
            {
                "open": open_count,
                "closed": closed_count,
                "avg_resolution_days": overall_avg,
                "by_department": dept_stats,
            }
        ),
        200,
    )
