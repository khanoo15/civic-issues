# CivicPulse — Backend API

The backend for the **Civic Issue Reporting Platform**, built with **Python 3.11**, **Flask**, and **SQLAlchemy Core** (raw parameterized SQL). It runs identically against **Azure SQL Database** (`mssql+pymssql://`) in production and **local SQLite** in development when `DB_CONNECTION_STRING` is left empty.

---

## Table of Contents
1. [Tech Stack & Azure Integrations](#tech-stack--azure-integrations)
2. [Folder Structure](#folder-structure)
3. [Database Schema](#database-schema)
4. [Roles, Auth & Security](#roles-auth--security)
5. [Ticket Workflow, Clustering & Handoffs](#ticket-workflow-clustering--handoffs)
6. [Environment Variables](#environment-variables)
7. [Local Development (SQLite or Azure SQL)](#local-development-sqlite-or-azure-sql)
8. [Seeded Demo Accounts](#seeded-demo-accounts)
9. [Complete API Reference & `curl` Examples](#complete-api-reference--curl-examples)
10. [Running Tests](#running-tests)
11. [Docker & Azure Container Apps Deployment](#docker--azure-container-apps-deployment)

---

## Tech Stack & Azure Integrations

| Layer | Technology |
|---|---|
| Web Framework | Flask 3.0 + `flask-cors` + Gunicorn (`:8000`) |
| Database Access | SQLAlchemy Core (`text()` parameterized SQL only — no ORM magic) |
| Production DB | Azure SQL Database via `pymssql` (`mssql+pymssql://...`) |
| Local Dev DB | SQLite (`civic_issues.db`, auto-created on startup) |
| Authentication | 6-digit Email OTP (SHA-256 hashed in DB) → HS256 JWT (12-hour expiry) |
| Photo Storage | Azure Blob Storage (`azure-storage-blob`, private container + 15-min read-only SAS URLs) with local `./local_uploads` fallback |
| Email Notifications | Azure Logic App HTTP trigger (`LOGIC_APP_URL`) with console-log fallback |
| Monitoring | Azure Monitor OpenTelemetry (`azure-monitor-opentelemetry`) + `/api/health` + `/api/error` |
| Testing | `pytest` |

---

## Folder Structure

```text
backend/
├── app.py                   # Flask app factory, CORS, error handlers, blueprint registration
├── config.py                # Environment variable loading via python-dotenv
├── db.py                    # SQLAlchemy Core engine, SQLite auto-schema, portable insert_and_get_id()
├── auth.py                  # OTP hashing/generation, JWT encode/decode, login_required & role_required
├── schema.sql               # Azure SQL (T-SQL) table & index definitions
├── seed.py                  # Idempotent seeder (6 depts, 7 categories, users, 30 demo tickets + history)
├── requirements.txt         # Python dependencies
├── Dockerfile               # python:3.11-slim, non-root user, gunicorn on port 8000
├── .dockerignore            # Keeps .env, .venv, .git, *.db out of Docker images
├── .env.example             # Empty placeholder template (safe to commit)
├── routes/
│   ├── auth.py              # POST /auth/request-otp, POST /auth/verify-otp, GET /me
│   ├── public.py            # GET /public/tickets, GET /public/stats (strictly no PII)
│   ├── tickets.py           # Categories, create ticket, mine, detail, confirm, status, reassign, assign
│   ├── dept.py              # Dept priority queue, dept staff CRUD
│   ├── admin.py             # Departments, dept-admins, triage queue, categories
│   └── system.py            # GET /health, GET /error, POST /internal/auto-close, local photo dev route
├── services/
│   ├── notify.py            # Sends {to, subject, body} to LOGIC_APP_URL or logs to console
│   ├── blobs.py             # Uploads jpg/png to Azure Blob (or local) & generates 15-min SAS URLs
│   ├── clustering.py        # 150 m haversine + normalized address/landmark duplicate detector
│   └── workflow.py          # change_status() transition guard, history, parent->child sync, emails
└── tests/
    ├── conftest.py          # Isolated temp SQLite fixture + seeded test client
    └── test_api.py          # End-to-end API tests (OTP, 403, 400, clustering, priority, public PII, health)
```

---

## Database Schema

All 7 tables are defined in [`schema.sql`](schema.sql) (for Azure SQL) and mirrored in `db.py` (auto-created for local SQLite):

| Table | Key Columns | Purpose |
|---|---|---|
| `Departments` | `dept_id`, `name`, `contact_email`, `is_active` | Municipal departments handling tickets |
| `Users` | `user_id`, `email` (UNIQUE), `name`, `role`, `dept_id`, `can_add_staff`, `is_active`, `created_at` | All logged-in roles (`super_admin`, `dept_admin`, `staff`, `citizen`) |
| `Categories` | `category_id`, `name`, `dept_id` (NULL for `Other`) | Maps citizen issue categories to departments |
| `Tickets` | `ticket_id`, `citizen_id`, `category_id`, `category_other_text`, `current_dept_id`, `title`, `description`, `measurement_value`, `measurement_unit`, `latitude`, `longitude`, `address_text`, `landmark`, `photo_blob_name`, `status`, `parent_ticket_id`, `report_count`, `resolved_at`, `created_at`, `updated_at` | Core issue reports (parent & clustered child tickets) |
| `StatusHistory` | `history_id`, `ticket_id`, `old_status`, `new_status`, `changed_by`, `note`, `changed_at` | Full audit trail of every status transition |
| `Handoffs` | `handoff_id`, `ticket_id`, `from_dept_id`, `to_dept_id`, `note`, `by_user`, `created_at` | Cross-department reassignments |
| `OtpCodes` | `otp_id`, `email`, `code_hash`, `expires_at`, `attempts`, `used` | Hashed 6-digit login OTPs |

---

## Roles, Auth & Security

### Roles
- **`public`** (unauthenticated): Read-only access to `/api/public/tickets`, `/api/public/stats`, `/api/categories`, `/api/health`.
- **`citizen`**: Created automatically on first OTP verification for any unknown email. Can submit reports, view own tickets, and accept/dispute resolved tickets.
- **`staff`**: Pre-created by a `dept_admin` (with `can_add_staff=1`). Views their department's priority queue, advances ticket status forward, and hands tickets off to another department.
- **`dept_admin`**: Pre-created by `super_admin`. Has all `staff` abilities plus resolving `disputed` tickets (`disputed -> in_progress`) and managing department staff (adding staff requires `can_add_staff=1`).
- **`super_admin`**: Manages departments, department admins (`can_add_staff` & `is_active`), categories, and the `needs_triage` queue.

### OTP & JWT Flow
1. `POST /api/auth/request-otp` validates email format, enforces rate limiting (**5 requests / 10 min per email**), invalidates prior unused codes, stores `SHA-256(email:code:JWT_SECRET)` with a **10-minute expiry**, and emails the 6-digit code via `services/notify.py`.
2. It **never reveals whether an email already exists**.
3. `POST /api/auth/verify-otp` enforces a **5-attempt maximum** and expiry, marks the code `used=1`, auto-registers unknown emails as `citizen`, and returns a **12-hour HS256 JWT** containing `{user_id, role, dept_id}`.

### Security Controls
- **Parameterized SQL only** (`sqlalchemy.text()` with `:param` bindings).
- **No IDOR**: Every ticket detail/action checks ownership (`citizen_id == user_id`) or department (`current_dept_id == dept_id`).
- **Strict Public Whitelist**: `/api/public/tickets` returns ONLY `ticket_id`, `category`, `title`, `status`, `report_count`, `created_at`, and sanitized `timeline` (never names, emails, photos, coordinates, or addresses).
- **Private Blob Photos**: Only the blob filename is stored in SQL. 15-minute read-only SAS URLs are generated on demand exclusively for authorized viewers.
- **CORS**: Restricted to `ALLOWED_ORIGINS`.
- **Consistent Errors**: Every error response uses `{"error": "message"}` with the appropriate HTTP status (`400`, `401`, `403`, `404`, `409`, `413`, `429`, `500`).

---

## Ticket Workflow, Clustering & Handoffs

### Statuses & Allowed Transitions
All transitions pass through `services/workflow.py:change_status()`:

| Actor | Allowed Transitions |
|---|---|
| `staff` / `dept_admin` (ticket's current dept) | Forward only (skipping allowed): `submitted` → `in_review` → `in_queue` → `in_progress` → `resolved_pending` |
| `citizen` (ticket owner) | `resolved_pending` → `closed` (`accept: true`) or `disputed` (`accept: false`, note required) |
| `dept_admin` (ticket's current dept) | `disputed` → `in_progress` (or reassign to another department) |
| `super_admin` | `needs_triage` → assign dept (becomes `submitted`); unrestricted transitions |
| `system` (`POST /api/internal/auto-close`) | `resolved_pending` older than 7 days → `closed` (note: `"auto-closed"`) |

Every status change writes a `StatusHistory` row, propagates to all clustered child tickets, and emails every unique reporter.

### Duplicate Clustering & Priority Ordering
When a citizen submits a ticket (`POST /api/tickets`), `services/clustering.py` searches open parent tickets (`status != 'closed'`, `parent_ticket_id IS NULL`) in the **same category** matching either:
- **≤ 150 meters** by haversine distance when both have `latitude`/`longitude`, **OR**
- Identical normalized `address_text + landmark` text.

If matched, the new ticket is saved with `parent_ticket_id = parent.ticket_id`, and `parent.report_count` increments by 1. Department queues show only parent tickets ordered by `report_count DESC, created_at ASC`.

### Department Handoffs
`POST /api/tickets/{id}/reassign` moves a ticket (and its children) to another active department, resets status to `submitted`, writes a `Handoffs` row and `StatusHistory` row, and notifies all reporters.

---

## Environment Variables

Copy `.env.example` to `.env` for local runs (never commit `.env`):

| Variable | Required | Default | Description |
|---|---|---|---|
| `DB_CONNECTION_STRING` | Prod only | `""` | Azure SQL URL (`mssql+pymssql://user:pass@server.database.windows.net:1433/db`). Empty = local SQLite (`civic_issues.db`). |
| `STORAGE_CONNECTION_STRING` | Prod only | `""` | Azure Blob Storage connection string. Empty = stores photos in `./local_uploads`. |
| `STORAGE_CONTAINER` | No | `hazard-photos` | Private Azure Blob container name. |
| `JWT_SECRET` | Yes | dev fallback | Strong random secret (`python -c "import secrets; print(secrets.token_hex(32))"`). |
| `LOGIC_APP_URL` | Prod only | `""` | Azure Logic App HTTP POST URL for sending emails. Empty = prints emails to console. |
| `INTERNAL_KEY` | Yes | dev fallback | Shared secret checked in `X-Internal-Key` header for `/api/internal/auto-close`. |
| `APP_VERSION` | No | `1.0.0` | Returned in `GET /api/health` for revision/CI-CD verification. |
| `APPLICATIONINSIGHTS_CONNECTION_STRING` | No | `""` | Enables Azure Monitor OpenTelemetry when set. |
| `ALLOWED_ORIGINS` | Yes | localhost ports | Comma-separated allowed CORS origins (e.g. `https://<app>.azurestaticapps.net`). |
| `DEMO_OTP` | No | `false` | If `true`, `request-otp` also returns `"demo_otp"` in JSON (for demos/fallback only). |

---

## Local Development (SQLite or Azure SQL)

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env
```

- **Local SQLite**: leave `DB_CONNECTION_STRING=` blank in `.env`, set `DEMO_OTP=true`, then run:
  ```powershell
  python seed.py
  python app.py
  ```
- **Azure SQL**: run [`schema.sql`](schema.sql) once against your Azure SQL database, set `DB_CONNECTION_STRING=mssql+pymssql://...` in `.env`, then run `python seed.py` and `python app.py`.

The API starts on **`http://localhost:8000`**.

---

## Seeded Demo Accounts

Running `python seed.py` populates 6 departments, 7 categories, 30 demo tickets, and the following accounts:

| Role | Email | Notes |
|---|---|---|
| `super_admin` | `super@city.gov` | Full admin console & triage access |
| `dept_admin` | `admin.roads@city.gov` | Roads dept (`can_add_staff = 1`) |
| `dept_admin` | `admin.water@city.gov` | Water Supply dept (`can_add_staff = 0`) |
| `staff` | `staff1.roads@city.gov`, `staff2.roads@city.gov` | 2 staff seeded per department |
| `citizen` | `alice@example.com`, `bob@example.com`, `carol@example.com`, `dan@example.com` | Or log in with any new email to auto-register |

---

## Complete API Reference & `curl` Examples

Base URL: `http://localhost:8000/api`  
Auth header for protected routes: `Authorization: Bearer <jwt>`

### System & Monitoring
| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/health` | Public | DB connectivity check + `app_version` |
| `GET` | `/api/error` | Public | Always returns HTTP 500 (monitoring demo) |
| `POST` | `/api/internal/auto-close` | `X-Internal-Key` | Closes `resolved_pending` tickets older than 7 days |

```bash
curl http://localhost:8000/api/health
curl http://localhost:8000/api/error
curl -X POST http://localhost:8000/api/internal/auto-close -H "X-Internal-Key: $INTERNAL_KEY"
```

### Auth
| Method | Path | Body | Description |
|---|---|---|---|
| `POST` | `/api/auth/request-otp` | `{"email"}` | Sends 6-digit OTP (rate-limited) |
| `POST` | `/api/auth/verify-otp` | `{"email", "code", "name?"}` | Verifies OTP and returns `{token, user}` |
| `GET` | `/api/me` | — | Returns current authenticated user |

```bash
curl -X POST http://localhost:8000/api/auth/request-otp \
  -H "Content-Type: application/json" -d '{"email":"alice@example.com"}'

curl -X POST http://localhost:8000/api/auth/verify-otp \
  -H "Content-Type: application/json" -d '{"email":"alice@example.com","code":"123456"}'

curl http://localhost:8000/api/me -H "Authorization: Bearer $TOKEN"
```

### Public (No Login, No PII)
| Method | Path | Description |
|---|---|---|
| `GET` | `/api/public/tickets` | Whitelisted parent tickets + sanitized timelines |
| `GET` | `/api/public/stats` | Open/closed totals + average resolution days by department |

```bash
curl http://localhost:8000/api/public/tickets
curl http://localhost:8000/api/public/stats
```

### Citizen
| Method | Path | Payload | Description |
|---|---|---|---|
| `GET` | `/api/categories` | — | Lists all seeded categories |
| `POST` | `/api/tickets` | `multipart/form-data` | Submits report (auto-clusters duplicates ≤ 150 m) |
| `GET` | `/api/tickets/mine` | — | Lists logged-in citizen's tickets |
| `GET` | `/api/tickets/{id}` | — | Ticket detail, SAS `photo_url`, history, handoffs |
| `POST` | `/api/tickets/{id}/confirm` | `{"accept": bool, "note"}` | Accepts (`closed`) or disputes (`disputed`) |

```bash
curl http://localhost:8000/api/categories

curl -X POST http://localhost:8000/api/tickets \
  -H "Authorization: Bearer $TOKEN" \
  -F "category_id=1" \
  -F "title=Broken pavement" \
  -F "description=Cracked sidewalk near crosswalk" \
  -F "measurement_value=2" -F "measurement_unit=m" \
  -F "latitude=37.7749" -F "longitude=-122.4194" \
  -F "address_text=12 Main St" \
  -F "photo=@pothole.jpg"

curl http://localhost:8000/api/tickets/mine -H "Authorization: Bearer $TOKEN"
curl http://localhost:8000/api/tickets/1 -H "Authorization: Bearer $TOKEN"

curl -X POST http://localhost:8000/api/tickets/3/confirm \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"accept":true,"note":"Fixed properly"}'
```

### Staff & Department Admin
| Method | Path | Payload | Description |
|---|---|---|---|
| `GET` | `/api/dept/tickets?status=` | — | Dept parent tickets ordered by `report_count DESC, created_at ASC` |
| `PATCH` | `/api/tickets/{id}/status` | `{"status", "note"}` | Advances status (forward only; `dept_admin` can reopen `disputed`) |
| `POST` | `/api/tickets/{id}/reassign` | `{"dept_id", "note"}` | Hands ticket off to another department |
| `GET` | `/api/dept/staff` | — | Lists department staff (`dept_admin` only) |
| `POST` | `/api/dept/staff` | `{"email", "name"}` | Creates staff (`dept_admin` with `can_add_staff=1` only) |
| `PATCH` | `/api/dept/staff/{id}` | `{"is_active": bool}` | Activates/deactivates a department staff member |

```bash
curl "http://localhost:8000/api/dept/tickets?status=in_progress" \
  -H "Authorization: Bearer $STAFF_TOKEN"

curl -X PATCH http://localhost:8000/api/tickets/1/status \
  -H "Authorization: Bearer $STAFF_TOKEN" -H "Content-Type: application/json" \
  -d '{"status":"resolved_pending","note":"Patched pothole"}'

curl -X POST http://localhost:8000/api/tickets/1/reassign \
  -H "Authorization: Bearer $STAFF_TOKEN" -H "Content-Type: application/json" \
  -d '{"dept_id":2,"note":"Underlying pipe leak belongs to Water Supply"}'

curl http://localhost:8000/api/dept/staff -H "Authorization: Bearer $DEPT_ADMIN_TOKEN"

curl -X POST http://localhost:8000/api/dept/staff \
  -H "Authorization: Bearer $DEPT_ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"email":"staff3.roads@city.gov","name":"Roads Staff 3"}'

curl -X PATCH http://localhost:8000/api/dept/staff/5 \
  -H "Authorization: Bearer $DEPT_ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"is_active":false}'
```

### Super Admin
| Method | Path | Payload | Description |
|---|---|---|---|
| `GET` | `/api/admin/departments` | — | Lists all departments |
| `POST` | `/api/admin/departments` | `{"name", "contact_email"}` | Creates a new department |
| `GET` | `/api/admin/dept-admins` | — | Lists all department admins |
| `POST` | `/api/admin/dept-admins` | `{"email", "name", "dept_id", "can_add_staff"}` | Creates a department admin |
| `PATCH` | `/api/admin/dept-admins/{id}` | `{"can_add_staff", "is_active"}` | Updates admin permissions/status |
| `GET` | `/api/admin/triage` | — | Lists `needs_triage` tickets |
| `POST` | `/api/tickets/{id}/assign` | `{"dept_id"}` | Assigns triage ticket to a department (`submitted`) |
| `POST` | `/api/admin/categories` | `{"name", "dept_id"}` | Adds a category-to-department mapping |

```bash
curl http://localhost:8000/api/admin/departments -H "Authorization: Bearer $SUPER_TOKEN"
curl -X POST http://localhost:8000/api/admin/departments \
  -H "Authorization: Bearer $SUPER_TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"Parks","contact_email":"parks@city.gov"}'
curl http://localhost:8000/api/admin/triage -H "Authorization: Bearer $SUPER_TOKEN"
curl -X POST http://localhost:8000/api/tickets/29/assign \
  -H "Authorization: Bearer $SUPER_TOKEN" -H "Content-Type: application/json" \
  -d '{"dept_id":1}'
```

---

## Running Tests

Tests run against an isolated temporary SQLite database and cover OTP auth, 403 RBAC, 400 invalid transitions, 150 m duplicate clustering, priority ordering, public PII safety, and `/api/health`:

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```

---

## Docker & Azure Container Apps Deployment

### Build & Run Locally
```bash
docker build -t civic-backend:v1 ./backend
docker run -p 8000:8000 --env-file backend/.env civic-backend:v1
curl http://localhost:8000/api/health
```

### Push to GitHub Container Registry (GHCR)
```bash
echo YOUR_GITHUB_PAT | docker login ghcr.io -u YOUR_GITHUB_USERNAME --password-stdin
docker tag civic-backend:v1 ghcr.io/YOUR_GITHUB_USERNAME/civic-backend:v1
docker push ghcr.io/YOUR_GITHUB_USERNAME/civic-backend:v1
```
Set the package visibility to **Public** under GitHub → Profile → Packages → `civic-backend` → Package settings.

### Azure Container Apps Checklist
1. Create a **Consumption** Container App (`civic-api`) using `ghcr.io/<user>/civic-backend:v1`, port `8000`, CPU `0.25`, Memory `0.5 Gi`, Ingress **Enabled (external)**.
2. Add **Secrets**: `db-conn`, `storage-conn`, `jwt-secret`, `logic-url`, `internal-key`.
3. Map those 5 secrets + `STORAGE_CONTAINER=hazard-photos`, `APP_VERSION=v1`, `ALLOWED_ORIGINS=https://<your-swa>.azurestaticapps.net`, `DEMO_OTP=false` in a new revision.
4. Copy the Container App's **Outbound IP addresses** into your Azure SQL Server firewall and remove your laptop IP.
