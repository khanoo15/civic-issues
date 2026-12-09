from datetime import datetime, timezone
from flask import Blueprint, jsonify
from sqlalchemy import text
from db import get_engine

public_bp = Blueprint("public", __name__, url_prefix="/api")


def _parse_iso(ts: str | None):
    if not ts:
        return None
    try:
        return datetime.strptime(ts, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


@public_bp.route("/public/tickets", methods=["GET"])
def public_tickets():
    """
    Strictly whitelisted public fields ONLY:
    - ticket_id, category, title (problem), status, report_count, created_at, timeline
    NO names, emails, photos, coordinates, addresses, or staff names.
    """
    engine = get_engine()
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                """SELECT t.ticket_id, c.name AS category_name, t.title, t.status,
                          t.report_count, t.created_at
                   FROM Tickets t
                   JOIN Categories c ON c.category_id = t.category_id
                   WHERE t.parent_ticket_id IS NULL
                   ORDER BY t.report_count DESC, t.created_at DESC"""
            )
        ).mappings().all()

        history_rows = conn.execute(
            text(
                """SELECT ticket_id, old_status, new_status, changed_at
                   FROM StatusHistory
                   ORDER BY changed_at ASC"""
            )
        ).mappings().all()

        handoff_rows = conn.execute(
            text(
                """SELECT h.ticket_id, d.name AS to_dept_name, h.created_at
                   FROM Handoffs h
                   JOIN Departments d ON d.dept_id = h.to_dept_id
                   ORDER BY h.created_at ASC"""
            )
        ).mappings().all()

    timeline_by_ticket: dict[int, list[dict]] = {}
    for h in history_rows:
        timeline_by_ticket.setdefault(h["ticket_id"], []).append(
            {
                "type": "status",
                "status": h["new_status"],
                "timestamp": h["changed_at"],
            }
        )
    for ho in handoff_rows:
        timeline_by_ticket.setdefault(ho["ticket_id"], []).append(
            {
                "type": "handoff",
                "label": f"moved to {ho['to_dept_name']}",
                "timestamp": ho["created_at"],
            }
        )

    result = []
    for r in rows:
        tl = sorted(timeline_by_ticket.get(r["ticket_id"], []), key=lambda x: x["timestamp"])
        result.append(
            {
                "ticket_id": r["ticket_id"],
                "category": r["category_name"],
                "title": r["title"],
                "status": r["status"],
                "report_count": r["report_count"],
                "created_at": r["created_at"],
                "timeline": tl,
            }
        )

    return jsonify({"tickets": result}), 200


@public_bp.route("/public/stats", methods=["GET"])
def public_stats():
    engine = get_engine()
    with engine.connect() as conn:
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
    by_dept: dict[str, dict] = {}

    for t in tickets:
        dept_name = t["dept_name"] or "Unassigned"
        if dept_name not in by_dept:
            by_dept[dept_name] = {"department": dept_name, "open": 0, "closed": 0, "_days": []}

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
