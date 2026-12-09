# Civic Issue Reporting Platform — Backend

Flask + SQLAlchemy Core API supporting both **Azure SQL** (`mssql+pymssql://`) and **local SQLite** (default when `DB_CONNECTION_STRING` is empty).

## Quick Start (Local SQLite)

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate      # Windows
pip install -r requirements.txt
copy .env.example .env
python seed.py
python app.py               # Runs on http://localhost:8000
```

## Run Tests

```bash
pytest -v
```

## Environment Variables

| Variable | Description |
|---|---|
| `DB_CONNECTION_STRING` | Azure SQL (`mssql+pymssql://...`). Empty = local SQLite `civic_issues.db`. |
| `STORAGE_CONNECTION_STRING` | Azure Blob Storage connection string. Empty = local `./local_uploads`. |
| `STORAGE_CONTAINER` | Private blob container name (default `hazard-photos`). |
| `JWT_SECRET` | HS256 signing secret. |
| `LOGIC_APP_URL` | Azure Logic App HTTP trigger for emails. Empty = console log. |
| `INTERNAL_KEY` | Shared secret for `POST /api/internal/auto-close` (`X-Internal-Key`). |
| `APP_VERSION` | Returned by `GET /api/health` for revision/CI-CD demos. |
| `APPLICATIONINSIGHTS_CONNECTION_STRING` | Optional Azure Monitor OpenTelemetry string. |
| `ALLOWED_ORIGINS` | Comma-separated CORS origins. |
| `DEMO_OTP` | `true` returns `demo_otp` in `request-otp` response (emergencies/demos only). |

## Seeded Demo Accounts (OTP Login)

- **Super Admin**: `super@city.gov`
- **Roads Dept Admin** (`can_add_staff=1`): `admin.roads@city.gov`
- **Water Dept Admin** (`can_add_staff=0`): `admin.water@city.gov`
- **Roads Staff**: `staff1.roads@city.gov`, `staff2.roads@city.gov`
- **Citizen**: `alice@example.com` (or any new email!)

## Curl Examples

```bash
# 1. Health & Error
curl http://localhost:8000/api/health
curl http://localhost:8000/api/error

# 2. Public
curl http://localhost:8000/api/public/tickets
curl http://localhost:8000/api/public/stats

# 3. Auth (OTP -> JWT)
curl -X POST http://localhost:8000/api/auth/request-otp -H "Content-Type: application/json" -d '{"email":"alice@example.com"}'
curl -X POST http://localhost:8000/api/auth/verify-otp -H "Content-Type: application/json" -d '{"email":"alice@example.com","code":"123456"}'
curl http://localhost:8000/api/me -H "Authorization: Bearer $TOKEN"

# 4. Citizen
curl http://localhost:8000/api/categories
curl -X POST http://localhost:8000/api/tickets -H "Authorization: Bearer $TOKEN" \
  -F "category_id=1" -F "title=Broken pavement" -F "description=Cracked sidewalk" \
  -F "measurement_value=2" -F "measurement_unit=m" -F "address_text=12 Main St"
curl http://localhost:8000/api/tickets/mine -H "Authorization: Bearer $TOKEN"
curl http://localhost:8000/api/tickets/1 -H "Authorization: Bearer $TOKEN"
curl -X POST http://localhost:8000/api/tickets/3/confirm -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"accept":true,"note":"Looks good"}'

# 5. Staff / Dept Admin
curl "http://localhost:8000/api/dept/tickets?status=in_progress" -H "Authorization: Bearer $STAFF_TOKEN"
curl -X PATCH http://localhost:8000/api/tickets/1/status -H "Authorization: Bearer $STAFF_TOKEN" \
  -H "Content-Type: application/json" -d '{"status":"resolved_pending","note":"Patched pothole"}'
curl -X POST http://localhost:8000/api/tickets/1/reassign -H "Authorization: Bearer $STAFF_TOKEN" \
  -H "Content-Type: application/json" -d '{"dept_id":2,"note":"Actually a water leak"}'
curl http://localhost:8000/api/dept/staff -H "Authorization: Bearer $DEPT_ADMIN_TOKEN"
curl -X POST http://localhost:8000/api/dept/staff -H "Authorization: Bearer $DEPT_ADMIN_TOKEN" \
  -H "Content-Type: application/json" -d '{"email":"staff3.roads@city.gov","name":"Roads Staff 3"}'
curl -X PATCH http://localhost:8000/api/dept/staff/5 -H "Authorization: Bearer $DEPT_ADMIN_TOKEN" \
  -H "Content-Type: application/json" -d '{"is_active":false}'

# 6. Super Admin
curl http://localhost:8000/api/admin/departments -H "Authorization: Bearer $SUPER_TOKEN"
curl -X POST http://localhost:8000/api/admin/departments -H "Authorization: Bearer $SUPER_TOKEN" \
  -H "Content-Type: application/json" -d '{"name":"Parks","contact_email":"parks@city.gov"}'
curl -X POST http://localhost:8000/api/admin/dept-admins -H "Authorization: Bearer $SUPER_TOKEN" \
  -H "Content-Type: application/json" -d '{"email":"admin.parks@city.gov","name":"Parks Admin","dept_id":7,"can_add_staff":true}'
curl -X PATCH http://localhost:8000/api/admin/dept-admins/2 -H "Authorization: Bearer $SUPER_TOKEN" \
  -H "Content-Type: application/json" -d '{"can_add_staff":true,"is_active":true}'
curl http://localhost:8000/api/admin/triage -H "Authorization: Bearer $SUPER_TOKEN"
curl -X POST http://localhost:8000/api/tickets/29/assign -H "Authorization: Bearer $SUPER_TOKEN" \
  -H "Content-Type: application/json" -d '{"dept_id":1}'
curl -X POST http://localhost:8000/api/admin/categories -H "Authorization: Bearer $SUPER_TOKEN" \
  -H "Content-Type: application/json" -d '{"name":"Parks & Trees","dept_id":7}'

# 7. Internal Auto-Close
curl -X POST http://localhost:8000/api/internal/auto-close -H "X-Internal-Key: dev-internal-key"
```
