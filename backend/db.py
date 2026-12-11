from datetime import datetime, timezone
from sqlalchemy import create_engine, text
from config import Config

_engine = None
_is_sqlite = True


SQLITE_SCHEMA_STATEMENTS = [
    """
    CREATE TABLE IF NOT EXISTS Departments (
        dept_id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        contact_email TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS Users (
        user_id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL,
        dept_id INTEGER NULL REFERENCES Departments(dept_id),
        can_add_staff INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS Categories (
        category_id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        dept_id INTEGER NULL REFERENCES Departments(dept_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS Tickets (
        ticket_id INTEGER PRIMARY KEY AUTOINCREMENT,
        citizen_id INTEGER NOT NULL REFERENCES Users(user_id),
        category_id INTEGER NOT NULL REFERENCES Categories(category_id),
        category_other_text TEXT NULL,
        current_dept_id INTEGER NULL REFERENCES Departments(dept_id),
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        measurement_value REAL NULL,
        measurement_unit TEXT NULL,
        latitude REAL NULL,
        longitude REAL NULL,
        address_text TEXT NULL,
        landmark TEXT NULL,
        photo_blob_name TEXT NULL,
        resolution_photo_blob_name TEXT NULL,
        status TEXT NOT NULL,
        parent_ticket_id INTEGER NULL REFERENCES Tickets(ticket_id),
        report_count INTEGER NOT NULL DEFAULT 1,
        resolved_at TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS StatusHistory (
        history_id INTEGER PRIMARY KEY AUTOINCREMENT,
        ticket_id INTEGER NOT NULL REFERENCES Tickets(ticket_id),
        old_status TEXT NULL,
        new_status TEXT NOT NULL,
        changed_by INTEGER NULL REFERENCES Users(user_id),
        note TEXT NULL,
        visibility TEXT NOT NULL DEFAULT 'public',
        changed_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS Handoffs (
        handoff_id INTEGER PRIMARY KEY AUTOINCREMENT,
        ticket_id INTEGER NOT NULL REFERENCES Tickets(ticket_id),
        from_dept_id INTEGER NULL REFERENCES Departments(dept_id),
        to_dept_id INTEGER NOT NULL REFERENCES Departments(dept_id),
        note TEXT NOT NULL,
        by_user INTEGER NOT NULL REFERENCES Users(user_id),
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS OtpCodes (
        otp_id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL,
        code_hash TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        used INTEGER NOT NULL DEFAULT 0
    )
    """,
]


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def init_db(db_url: str | None = None):
    global _engine, _is_sqlite
    conn_str = db_url if db_url is not None else Config.DB_CONNECTION_STRING
    if conn_str:
        _is_sqlite = conn_str.startswith("sqlite")
        connect_args = {"check_same_thread": False} if _is_sqlite else {}
        _engine = create_engine(conn_str, pool_pre_ping=True, connect_args=connect_args)
    else:
        _is_sqlite = True
        _engine = create_engine(
            f"sqlite:///{Config.LOCAL_SQLITE_PATH}",
            connect_args={"check_same_thread": False},
        )

    if _is_sqlite:
        with _engine.begin() as conn:
            conn.execute(text("PRAGMA foreign_keys = ON"))
            for stmt in SQLITE_SCHEMA_STATEMENTS:
                conn.execute(text(stmt))

    ensure_schema_migrations()
    return _engine


def ensure_schema_migrations():
    """Idempotent startup migrations for both SQLite and Azure SQL."""
    if _engine is None:
        return
    with _engine.begin() as conn:
        if _is_sqlite:
            t_cols = {
                r["name"]
                for r in conn.execute(text("PRAGMA table_info(Tickets)")).mappings().all()
            }
            if "resolution_photo_blob_name" not in t_cols:
                conn.execute(text("ALTER TABLE Tickets ADD COLUMN resolution_photo_blob_name TEXT NULL"))

            h_cols = {
                r["name"]
                for r in conn.execute(text("PRAGMA table_info(StatusHistory)")).mappings().all()
            }
            if "visibility" not in h_cols:
                conn.execute(
                    text("ALTER TABLE StatusHistory ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public'")
                )
        else:
            # Azure SQL (T-SQL)
            t_col = conn.execute(
                text("SELECT COL_LENGTH('dbo.Tickets', 'resolution_photo_blob_name') AS len")
            ).mappings().first()
            if not t_col or t_col["len"] is None:
                conn.execute(
                    text("ALTER TABLE dbo.Tickets ADD resolution_photo_blob_name NVARCHAR(255) NULL")
                )

            h_col = conn.execute(
                text("SELECT COL_LENGTH('dbo.StatusHistory', 'visibility') AS len")
            ).mappings().first()
            if not h_col or h_col["len"] is None:
                conn.execute(
                    text("ALTER TABLE dbo.StatusHistory ADD visibility NVARCHAR(20) NOT NULL DEFAULT 'public'")
                )

        # Ensure primary super_admin exists
        try:
            has_users = True
            if _is_sqlite:
                u_tbl = conn.execute(
                    text("SELECT name FROM sqlite_master WHERE type='table' AND name='Users'")
                ).first()
                has_users = bool(u_tbl)
            else:
                u_tbl = conn.execute(
                    text("SELECT OBJECT_ID('dbo.Users', 'U') AS oid")
                ).mappings().first()
                has_users = bool(u_tbl and u_tbl["oid"] is not None)

            if has_users:
                admin_email = "khansadanish91@gmail.com"
                existing = conn.execute(
                    text("SELECT user_id, role FROM Users WHERE email = :email"),
                    {"email": admin_email},
                ).mappings().first()
                if existing:
                    if existing["role"] != "super_admin":
                        conn.execute(
                            text(
                                """UPDATE Users
                                   SET role = 'super_admin', dept_id = NULL, can_add_staff = 1, is_active = 1
                                   WHERE user_id = :uid"""
                            ),
                            {"uid": existing["user_id"]},
                        )
                else:
                    conn.execute(
                        text(
                            """INSERT INTO Users (email, name, role, dept_id, can_add_staff, is_active, created_at)
                               VALUES (:email, 'Super Admin', 'super_admin', NULL, 1, 1, :ts)"""
                        ),
                        {"email": admin_email, "ts": utc_now_iso()},
                    )
        except Exception:
            pass


def get_engine():
    global _engine
    if _engine is None:
        init_db()
    return _engine


def is_sqlite() -> bool:
    return _is_sqlite


def insert_and_get_id(conn, sql: str, params: dict) -> int:
    result = conn.execute(text(sql), params)
    if _is_sqlite:
        return int(result.lastrowid)
    row = conn.execute(text("SELECT CAST(SCOPE_IDENTITY() AS INT) AS new_id")).mappings().first()
    return int(row["new_id"])
