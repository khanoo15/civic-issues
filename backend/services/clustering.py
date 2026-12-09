import math
import re
from sqlalchemy import text


def haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def normalize_location_text(address_text: str | None, landmark: str | None) -> str:
    combined = f"{address_text or ''} {landmark or ''}".strip().lower()
    return re.sub(r"\s+", " ", combined)


def find_duplicate_parent(
    conn,
    category_id: int,
    latitude: float | None,
    longitude: float | None,
    address_text: str | None,
    landmark: str | None,
) -> dict | None:
    """
    Look for an existing open parent ticket (status != 'closed' and parent_ticket_id IS NULL)
    with the same category AND:
      - within 150 m by haversine when both have coordinates, OR
      - the same normalized address + landmark text (when non-empty).
    """
    candidates = conn.execute(
        text(
            """SELECT ticket_id, latitude, longitude, address_text, landmark, status, current_dept_id
               FROM Tickets
               WHERE category_id = :cat_id
                 AND status != 'closed'
                 AND parent_ticket_id IS NULL"""
        ),
        {"cat_id": category_id},
    ).mappings().all()

    new_norm = normalize_location_text(address_text, landmark)

    for row in candidates:
        if (
            latitude is not None
            and longitude is not None
            and row["latitude"] is not None
            and row["longitude"] is not None
        ):
            dist = haversine_meters(latitude, longitude, float(row["latitude"]), float(row["longitude"]))
            if dist <= 150.0:
                return dict(row)

        existing_norm = normalize_location_text(row["address_text"], row["landmark"])
        if new_norm and existing_norm and new_norm == existing_norm:
            return dict(row)

    return None
