from datetime import datetime, timedelta, timezone
from sqlalchemy import text
from db import init_db, get_engine, insert_and_get_id


def _iso(days_ago: float) -> str:
    dt = datetime.now(timezone.utc) - timedelta(days=days_ago)
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def seed_database():
    engine = get_engine()
    with engine.begin() as conn:
        existing = conn.execute(text("SELECT COUNT(*) AS cnt FROM Departments")).mappings().first()
        if existing and existing["cnt"] > 0:
            print("Database already seeded. Skipping.")
            return

        # 1. Departments
        dept_specs = [
            ("Roads", "roads@city.gov"),
            ("Water Supply", "water@city.gov"),
            ("Drainage/Sewage", "drainage@city.gov"),
            ("Electricity", "electricity@city.gov"),
            ("Sanitation/Garbage", "sanitation@city.gov"),
            ("Streetlights", "streetlights@city.gov"),
        ]
        dept_ids = {}
        for name, email in dept_specs:
            dept_ids[name] = insert_and_get_id(
                conn,
                "INSERT INTO Departments (name, contact_email, is_active) VALUES (:name, :email, 1)",
                {"name": name, "email": email},
            )

        # 2. Categories
        cat_ids = {}
        for name, _ in dept_specs:
            cat_ids[name] = insert_and_get_id(
                conn,
                "INSERT INTO Categories (name, dept_id) VALUES (:name, :dept_id)",
                {"name": name, "dept_id": dept_ids[name]},
            )
        cat_ids["Other"] = insert_and_get_id(
            conn,
            "INSERT INTO Categories (name, dept_id) VALUES (:name, NULL)",
            {"name": "Other"},
        )

        # 3. Users: 1 super_admin, 2 dept_admins (can_add_staff 1 & 0), 2 staff per dept, 4 citizens
        now_iso = _iso(30)
        super_id = insert_and_get_id(
            conn,
            """INSERT INTO Users (email, name, role, dept_id, can_add_staff, is_active, created_at)
               VALUES (:email, :name, 'super_admin', NULL, 1, 1, :ts)""",
            {"email": "super@city.gov", "name": "City Super Admin", "ts": now_iso},
        )

        dept_admin_roads = insert_and_get_id(
            conn,
            """INSERT INTO Users (email, name, role, dept_id, can_add_staff, is_active, created_at)
               VALUES (:email, :name, 'dept_admin', :dept_id, 1, 1, :ts)""",
            {"email": "admin.roads@city.gov", "name": "Roads Dept Admin", "dept_id": dept_ids["Roads"], "ts": now_iso},
        )
        dept_admin_water = insert_and_get_id(
            conn,
            """INSERT INTO Users (email, name, role, dept_id, can_add_staff, is_active, created_at)
               VALUES (:email, :name, 'dept_admin', :dept_id, 1, 1, :ts)""",
            {"email": "admin.water@city.gov", "name": "Water Dept Admin", "dept_id": dept_ids["Water Supply"], "ts": now_iso},
        )

        staff_by_dept = {}
        for dept_name, d_id in dept_ids.items():
            slug = dept_name.lower().split("/")[0].replace(" ", "")
            s1 = insert_and_get_id(
                conn,
                """INSERT INTO Users (email, name, role, dept_id, can_add_staff, is_active, created_at)
                   VALUES (:email, :name, 'staff', :dept_id, 0, 1, :ts)""",
                {"email": f"staff1.{slug}@city.gov", "name": f"{dept_name} Staff 1", "dept_id": d_id, "ts": now_iso},
            )
            s2 = insert_and_get_id(
                conn,
                """INSERT INTO Users (email, name, role, dept_id, can_add_staff, is_active, created_at)
                   VALUES (:email, :name, 'staff', :dept_id, 0, 1, :ts)""",
                {"email": f"staff2.{slug}@city.gov", "name": f"{dept_name} Staff 2", "dept_id": d_id, "ts": now_iso},
            )
            staff_by_dept[dept_name] = [s1, s2]

        citizens = []
        for idx, (c_email, c_name) in enumerate(
            [
                ("alice@example.com", "Alice Johnson"),
                ("bob@example.com", "Bob Smith"),
                ("carol@example.com", "Carol Davis"),
                ("dan@example.com", "Dan Lee"),
            ]
        ):
            citizens.append(
                insert_and_get_id(
                    conn,
                    """INSERT INTO Users (email, name, role, dept_id, can_add_staff, is_active, created_at)
                       VALUES (:email, :name, 'citizen', NULL, 0, 1, :ts)""",
                    {"email": c_email, "name": c_name, "ts": _iso(28 - idx)},
                )
            )

        # 4. 30 realistic demo tickets across all statuses
        demo_tickets = [
            # (cat, title, desc, val, unit, lat, lon, addr, landmark, status, report_count, days_ago, resolved_days_ago, other_text)
            ("Roads", "Deep pothole near Main & 4th", "Large pothole causing vehicles to swerve.", 85, "cm", 37.7749, -122.4194, "400 Main St", "Near Central Bank", "in_progress", 7, 10, None, None),
            ("Roads", "Cracked asphalt on Oak Ave", "Long surface crack across westbound lane.", 4.5, "m", 37.7765, -122.4170, "210 Oak Ave", "Opposite Library", "in_queue", 4, 8, None, None),
            ("Roads", "Collapsed curb at Market St", "Curb stone broken near crosswalk.", 1.2, "m", 37.7790, -122.4140, "88 Market St", "Bus Stop 12", "resolved_pending", 3, 9, 2, None),
            ("Roads", "Sunken manhole cover on Pine St", "Manhole cover sits 10cm below road level.", 60, "cm", 37.7810, -122.4110, "150 Pine St", "Pine Pharmacy", "disputed", 2, 12, 4, None),
            ("Roads", "Faded zebra crossing at School Rd", "Pedestrian crossing paint almost invisible.", 12, "sq m", 37.7830, -122.4090, "12 School Rd", "North Elementary", "closed", 5, 20, 14, None),
            ("Water Supply", "Burst water main on Elm St", "Water gushing onto sidewalk since morning.", 2, "m", 37.7710, -122.4220, "75 Elm St", "Corner Bakery", "in_progress", 9, 6, None, None),
            ("Water Supply", "Low water pressure in Block B", "Tap pressure dropped drastically on 2nd floor.", 1, "count", 37.7720, -122.4250, "Block B Maple Heights", "Gate 2", "in_review", 3, 5, None, None),
            ("Water Supply", "Leaking fire hydrant on Cedar Rd", "Steady leak pooling into gutter.", 1, "count", 37.7735, -122.4280, "320 Cedar Rd", "Fire Station 4", "resolved_pending", 2, 11, 8, None),
            ("Water Supply", "Muddy tap water after repair", "Brown sediment in morning water supply.", 1, "count", 37.7700, -122.4300, "45 Birch Ln", "Community Park", "closed", 4, 18, 12, None),
            ("Water Supply", "Broken public drinking fountain", "Valve stuck open and wasting water.", 1, "count", 37.7685, -122.4320, "Civic Plaza", "West Entrance", "submitted", 1, 2, None, None),
            ("Drainage/Sewage", "Blocked storm drain on River Rd", "Standing rainwater flooding bike lane.", 15, "sq m", 37.7650, -122.4150, "90 River Rd", "Underpass", "in_queue", 6, 7, None, None),
            ("Drainage/Sewage", "Sewage overflow near Park Ave", "Strong odor and sewage seeping from cover.", 8, "sq m", 37.7660, -122.4180, "18 Park Ave", "East Gate", "in_progress", 5, 4, None, None),
            ("Drainage/Sewage", "Missing drain grate on 7th St", "Open drain hazard for cyclists.", 50, "cm", 37.7675, -122.4200, "702 7th St", "Hardware Store", "resolved_pending", 2, 8, 1, None),
            ("Drainage/Sewage", "Clogged culvert at Valley Rd", "Debris blocking water flow after rain.", 3, "m", 37.7690, -122.4120, "55 Valley Rd", "Bridge South", "closed", 3, 22, 17, None),
            ("Drainage/Sewage", "Slow street drainage on Hill St", "Water pools for hours after light rain.", 10, "sq m", 37.7640, -122.4100, "114 Hill St", "Clinic", "submitted", 1, 1, None, None),
            ("Electricity", "Sparking transformer on West Ave", "Intermittent sparks heard at dusk.", 1, "count", 37.7850, -122.4250, "610 West Ave", "Substation B", "in_progress", 8, 3, None, None),
            ("Electricity", "Low hanging power cable", "Service drop sagging over driveway.", 3.5, "m", 37.7860, -122.4210, "29 Spruce St", "House 29", "in_review", 2, 4, None, None),
            ("Electricity", "Leaning utility pole on Lake Rd", "Wooden pole tilted ~15 degrees.", 1, "count", 37.7875, -122.4180, "401 Lake Rd", "Marina Turn", "in_queue", 3, 6, None, None),
            ("Electricity", "Exposed junction box on 2nd St", "Metal door missing on street electrical box.", 40, "cm", 37.7880, -122.4150, "82 2nd St", "Post Office", "closed", 2, 19, 15, None),
            ("Electricity", "Frequent voltage fluctuation", "Lights flickering across entire block.", 1, "count", 37.7890, -122.4120, "300 Grove St", "Grove Market", "resolved_pending", 4, 10, 3, None),
            ("Sanitation/Garbage", "Overflowing dumpster at Central Sq", "Trash piled around public bins for 3 days.", 6, "sq m", 37.7755, -122.4050, "Central Square", "Fountain", "in_progress", 6, 5, None, None),
            ("Sanitation/Garbage", "Illegal rubble dumping in alley", "Construction debris blocking rear alley.", 9, "sq m", 37.7770, -122.4020, "Alley behind 50 King St", "King St", "in_queue", 3, 7, None, None),
            ("Sanitation/Garbage", "Missed residential pickup on Ash St", "Bins uncollected since Tuesday.", 12, "count", 37.7785, -122.4000, "10-40 Ash St", "Ash Ct", "closed", 4, 16, 13, None),
            ("Sanitation/Garbage", "Broken public trash bin", "Bin knocked off concrete base.", 1, "count", 37.7800, -122.4040, "190 Harbor Blvd", "Pier 3", "submitted", 1, 2, None, None),
            ("Streetlights", "Three streetlights out on Sunset Blvd", "Entire stretch dark at night.", 3, "count", 37.7600, -122.4350, "500 Sunset Blvd", "Sunset Park", "in_progress", 5, 6, None, None),
            ("Streetlights", "Flickering LED lamp at 9th & Oak", "Rapid strobing bothers nearby homes.", 1, "count", 37.7615, -122.4310, "901 Oak St", "9th Intersection", "in_review", 2, 3, None, None),
            ("Streetlights", "Streetlight stays on all day", "Photocell sensor appears stuck.", 1, "count", 37.7625, -122.4280, "44 Meadow Ln", "Tennis Courts", "closed", 1, 15, 11, None),
            ("Streetlights", "Damaged lamppost base on Bay St", "Vehicle grazed pole; cover cracked.", 1, "count", 37.7635, -122.4240, "215 Bay St", "Gas Station", "submitted", 2, 1, None, None),
            ("Other", "Fallen tree branch blocking footpath", "Large oak limb blocking pedestrian path.", 4, "m", 37.7900, -122.4300, "15 Forest Dr", "Trailhead", "needs_triage", 2, 2, None, "Parks & Forestry"),
            ("Other", "Stray dog pack near school gate", "Several aggressive stray dogs mornings.", 5, "count", 37.7915, -122.4270, "88 Academy Way", "South Gate", "needs_triage", 1, 1, None, "Animal Control"),
        ]

        progression = ["submitted", "in_review", "in_queue", "in_progress", "resolved_pending", "closed"]
        created_ticket_ids = []

        for idx, t in enumerate(demo_tickets):
            cat_name, title, desc, val, unit, lat, lon, addr, landmark, status, r_count, d_ago, res_ago, other_text = t
            c_id = citizens[idx % len(citizens)]
            cat_id = cat_ids[cat_name]
            dept_id = None if cat_name == "Other" else dept_ids[cat_name]
            created_ts = _iso(d_ago)
            resolved_ts = _iso(res_ago) if res_ago is not None else None
            updated_ts = resolved_ts or _iso(max(0.2, d_ago - 1.5))

            tid = insert_and_get_id(
                conn,
                """INSERT INTO Tickets (
                    citizen_id, category_id, category_other_text, current_dept_id,
                    title, description, measurement_value, measurement_unit,
                    latitude, longitude, address_text, landmark, photo_blob_name,
                    status, parent_ticket_id, report_count, resolved_at, created_at, updated_at
                ) VALUES (
                    :citizen_id, :category_id, :other_text, :dept_id,
                    :title, :desc, :val, :unit,
                    :lat, :lon, :addr, :landmark, NULL,
                    :status, NULL, :report_count, :resolved_at, :created_at, :updated_at
                )""",
                {
                    "citizen_id": c_id,
                    "category_id": cat_id,
                    "other_text": other_text,
                    "dept_id": dept_id,
                    "title": title,
                    "desc": desc,
                    "val": val,
                    "unit": unit,
                    "lat": lat,
                    "lon": lon,
                    "addr": addr,
                    "landmark": landmark,
                    "status": status,
                    "report_count": r_count,
                    "resolved_at": resolved_ts,
                    "created_at": created_ts,
                    "updated_at": updated_ts,
                },
            )
            created_ticket_ids.append(tid)

            # Build realistic StatusHistory
            actor_id = super_id if dept_id is None else staff_by_dept[cat_name][0]
            if status == "needs_triage":
                conn.execute(
                    text("""INSERT INTO StatusHistory (ticket_id, old_status, new_status, changed_by, note, changed_at)
                            VALUES (:tid, NULL, 'needs_triage', :by, 'Submitted under Other category', :ts)"""),
                    {"tid": tid, "by": c_id, "ts": created_ts},
                )
            else:
                conn.execute(
                    text("""INSERT INTO StatusHistory (ticket_id, old_status, new_status, changed_by, note, changed_at)
                            VALUES (:tid, NULL, 'submitted', :by, 'Ticket reported', :ts)"""),
                    {"tid": tid, "by": c_id, "ts": created_ts},
                )
                target_steps = []
                if status == "disputed":
                    target_steps = ["in_review", "in_progress", "resolved_pending", "disputed"]
                elif status in progression:
                    end_i = progression.index(status)
                    target_steps = progression[1 : end_i + 1]

                prev = "submitted"
                step_count = max(1, len(target_steps))
                for s_i, st in enumerate(target_steps):
                    step_days = max(0.1, d_ago - (d_ago - (res_ago or 0.5)) * ((s_i + 1) / step_count))
                    by_u = c_id if st in ("closed", "disputed") else actor_id
                    note = (
                        "Issue still not fixed properly; cover still loose."
                        if st == "disputed"
                        else ("Confirmed resolved by citizen" if st == "closed" else f"Moved to {st}")
                    )
                    conn.execute(
                        text("""INSERT INTO StatusHistory (ticket_id, old_status, new_status, changed_by, note, changed_at)
                                VALUES (:tid, :old, :new, :by, :note, :ts)"""),
                        {"tid": tid, "old": prev, "new": st, "by": by_u, "note": note, "ts": _iso(step_days)},
                    )
                    prev = st

        # Add a realistic Handoff on ticket #1 (Water Supply -> Roads)
        conn.execute(
            text("""INSERT INTO Handoffs (ticket_id, from_dept_id, to_dept_id, note, by_user, created_at)
                    VALUES (:tid, :from_d, :to_d, :note, :by_u, :ts)"""),
            {
                "tid": created_ticket_ids[0],
                "from_d": dept_ids["Water Supply"],
                "to_d": dept_ids["Roads"],
                "note": "Water pipe inspected and intact; surface pothole belongs to Roads.",
                "by_u": dept_admin_water,
                "ts": _iso(9.2),
            },
        )
        print("Seeded departments, categories, users, and 30 demo tickets successfully.")


if __name__ == "__main__":
    init_db()
    seed_database()
