from sqlalchemy import text
from db import utc_now_iso
from services.notify import send_email

STAFF_FORWARD_ORDER = [
    "submitted",
    "in_review",
    "in_queue",
    "in_progress",
    "resolved_pending",
]

ALL_STATUSES = {
    "submitted",
    "in_review",
    "in_queue",
    "in_progress",
    "resolved_pending",
    "closed",
    "disputed",
    "needs_triage",
}

VALID_VISIBILITIES = {"public", "dept", "reporter"}


class WorkflowError(Exception):
    def __init__(self, message: str, status_code: int = 400):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def _validate_transition(ticket: dict, new_status: str, actor: dict):
    if new_status not in ALL_STATUSES:
        raise WorkflowError(f"Invalid status '{new_status}'", 400)

    old_status = ticket["status"]
    if old_status == new_status:
        raise WorkflowError("Ticket is already in that status", 400)

    role = actor["role"]
    if role == "super_admin":
        return

    if role == "system":
        if old_status == "resolved_pending" and new_status == "closed":
            return
        raise WorkflowError("System can only auto-close resolved_pending tickets", 400)

    if role == "citizen":
        if ticket["citizen_id"] != actor["user_id"]:
            raise WorkflowError("Forbidden: you do not own this ticket", 403)
        if old_status == "resolved_pending" and new_status in ("closed", "disputed"):
            return
        raise WorkflowError("Citizens can only accept (closed) or dispute resolved_pending tickets", 400)

    if role in ("staff", "dept_admin"):
        if ticket["current_dept_id"] != actor["dept_id"]:
            raise WorkflowError("Forbidden: ticket belongs to another department", 403)
        if role == "dept_admin" and old_status == "disputed" and new_status == "in_progress":
            return
        if old_status in STAFF_FORWARD_ORDER and new_status in STAFF_FORWARD_ORDER:
            if STAFF_FORWARD_ORDER.index(new_status) > STAFF_FORWARD_ORDER.index(old_status):
                return
            raise WorkflowError("Only forward status transitions are allowed", 400)
        raise WorkflowError(
            f"Role '{role}' cannot transition from '{old_status}' to '{new_status}'", 400
        )

    raise WorkflowError("Forbidden", 403)


def get_reporter_emails(conn, parent_ticket_id: int) -> list[str]:
    rows = conn.execute(
        text(
            """SELECT DISTINCT u.email
               FROM Tickets t
               JOIN Users u ON u.user_id = t.citizen_id
               WHERE t.ticket_id = :pid OR t.parent_ticket_id = :pid"""
        ),
        {"pid": parent_ticket_id},
    ).mappings().all()
    return [r["email"] for r in rows if r["email"]]


def change_status(
    conn,
    ticket: dict,
    new_status: str,
    actor: dict,
    note: str = "",
    visibility: str = "public",
    resolution_photo_blob_name: str | None = None,
) -> dict:
    """
    Enforces transition rules by role, updates ticket (and children if parent),
    optionally stores resolution_photo_blob_name, writes StatusHistory with visibility,
    and emails every reporter.
    """
    _validate_transition(ticket, new_status, actor)
    if visibility not in VALID_VISIBILITIES:
        visibility = "public"

    now = utc_now_iso()
    old_status = ticket["status"]
    tid = ticket["ticket_id"]
    actor_id = actor.get("user_id")
    resolved_at = now if new_status == "resolved_pending" else ticket.get("resolved_at")
    res_photo = resolution_photo_blob_name or ticket.get("resolution_photo_blob_name")

    conn.execute(
        text(
            """UPDATE Tickets
               SET status = :new_status,
                   resolved_at = :resolved_at,
                   resolution_photo_blob_name = :res_photo,
                   updated_at = :now
               WHERE ticket_id = :tid"""
        ),
        {
            "new_status": new_status,
            "resolved_at": resolved_at,
            "res_photo": res_photo,
            "now": now,
            "tid": tid,
        },
    )
    conn.execute(
        text(
            """INSERT INTO StatusHistory (ticket_id, old_status, new_status, changed_by, note, visibility, changed_at)
               VALUES (:tid, :old_status, :new_status, :changed_by, :note, :vis, :now)"""
        ),
        {
            "tid": tid,
            "old_status": old_status,
            "new_status": new_status,
            "changed_by": actor_id,
            "note": note or "",
            "vis": visibility,
            "now": now,
        },
    )

    if ticket["parent_ticket_id"] is None:
        children = conn.execute(
            text("SELECT ticket_id, status FROM Tickets WHERE parent_ticket_id = :pid"),
            {"pid": tid},
        ).mappings().all()
        for child in children:
            conn.execute(
                text(
                    """UPDATE Tickets
                       SET status = :new_status,
                           resolved_at = :resolved_at,
                           resolution_photo_blob_name = :res_photo,
                           updated_at = :now
                       WHERE ticket_id = :cid"""
                ),
                {
                    "new_status": new_status,
                    "resolved_at": resolved_at,
                    "res_photo": res_photo,
                    "now": now,
                    "cid": child["ticket_id"],
                },
            )
            conn.execute(
                text(
                    """INSERT INTO StatusHistory (ticket_id, old_status, new_status, changed_by, note, visibility, changed_at)
                       VALUES (:cid, :old_status, :new_status, :changed_by, :note, :vis, :now)"""
                ),
                {
                    "cid": child["ticket_id"],
                    "old_status": child["status"],
                    "new_status": new_status,
                    "changed_by": actor_id,
                    "note": note or "",
                    "vis": visibility,
                    "now": now,
                },
            )

    if visibility in ("public", "reporter"):
        root_id = ticket["parent_ticket_id"] or tid
        for email in get_reporter_emails(conn, root_id):
            send_email(
                to=email,
                subject=f"Civic Issue #{tid} status updated to {new_status}",
                body=f"Your reported issue '{ticket['title']}' moved from {old_status} to {new_status}. Note: {note or 'N/A'}",
            )

    updated = conn.execute(
        text("SELECT * FROM Tickets WHERE ticket_id = :tid"), {"tid": tid}
    ).mappings().first()
    return dict(updated)
