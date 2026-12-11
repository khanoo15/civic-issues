# CivicPulse: Complete Project Guide and Presentation Plan

This guide explains **everything** in our Cloud Computing project in simple words: what we built, why we built it that way, how each piece works, the problems we hit and how we fixed them, and exactly how we will present it in 5 minutes.

> **Every member must read the whole guide, not just their own part.** The instructor grades the group by its **least-prepared member**, and saying "my teammate did that part" is not allowed. Read it all, then practise your own section.

> 🔒 **No passwords, keys or account emails appear in this file**, because this GitHub repo is public. All secrets are in `backend/.env`, which is **never** committed. Ask Hamna for it privately.

---

## Contents
1. [The problem we are solving](#1-the-problem-we-are-solving)
2. [Big picture: how everything connects](#2-big-picture-how-everything-connects)
3. [Every Azure resource we created](#3-every-azure-resource-we-created)
4. [Task 5 (our core task): Database on Azure](#4-task-5-our-core-task-database-on-azure)
5. [Backend (the API)](#5-backend-the-api)
6. [Frontend (the website)](#6-frontend-the-website)
7. [Photo storage (Blob Storage)](#7-photo-storage-blob-storage)
8. [Emails (Logic App)](#8-emails-logic-app)
9. [Deploying the backend (Docker, GHCR, Container Apps)](#9-deploying-the-backend-docker-ghcr-container-apps)
10. [Database firewall lock](#10-database-firewall-lock)
11. [Deploying the frontend (Static Web Apps and auto-deploy)](#11-deploying-the-frontend-static-web-apps-and-auto-deploy)
12. [Over and above: Microsoft Sentinel security monitoring](#12-over-and-above-microsoft-sentinel-security-monitoring)
13. [Problems we faced and how we fixed them](#13-problems-we-faced-and-how-we-fixed-them)
14. [Testing we did](#14-testing-we-did)
15. [5-minute presentation plan (who says and shows what)](#15-5-minute-presentation-plan)
16. [Before-presentation checklist (tabs, logins, scripts)](#16-before-presentation-checklist)
17. [All scripts, commands and queries in one place](#17-all-scripts-commands-and-queries-in-one-place)
18. [Questions the instructor may ask (with answers)](#18-questions-the-instructor-may-ask)
19. [After the project: cleanup](#19-after-the-project-cleanup)

---

## 1. The problem we are solving

**Real-life problem:** citizens have no clear, transparent way to report local problems such as potholes, water leaks, broken streetlights or overflowing garbage. When they do complain, they never find out what happened. Meanwhile, city departments don't know which problems affect the most people, so they can't prioritise repairs.

**Our solution, CivicPulse**, is a web platform where:
- **Citizens** report an issue with a photo and location, then track its progress.
- **City departments** (Roads, Water Supply, Electricity, and so on) get a **priority queue**. Issues reported by more people come first.
- **Everyone**, even without logging in, can see a **public live board** of all issues and how fast each department fixes things. This is transparency without showing anyone's personal data.
- **Emails** keep citizens informed at every step.
- **Microsoft Sentinel** watches for attackers and spammers (fake reports, login-code guessing) and alerts the admin automatically.

**One-line pitch:** *"CivicPulse turns citizen complaints into a prioritised, transparent, secure repair pipeline for the city, running fully on Azure."*

---

## 2. Big picture: how everything connects

```
                        ┌──────────────────────────────┐
   Citizen / Staff ───▶ │  FRONTEND (website)          │  Azure Static Web Apps
   (browser)            │  HTML + JavaScript           │  auto-deploys from GitHub
                        └──────────────┬───────────────┘
                                       │ HTTPS calls (fetch) to /api/...
                                       ▼
                        ┌──────────────────────────────┐
                        │  BACKEND (API)               │  Azure Container Apps
                        │  Python Flask in Docker      │  (image from GHCR)
                        └──┬─────────┬──────────┬──────┘
                           │         │          │ prints SECURITY_EVENT logs
            reads/writes   │         │ photos   ▼
                           ▼         ▼        ┌──────────────────────────┐
            ┌──────────────────┐ ┌─────────┐  │ Log Analytics (civic-logs)│
            │ Azure SQL        │ │  Blob   │  │   + Microsoft Sentinel    │
            │ Database (cividb)│ │ Storage │  │   rules → incidents       │
            │ 🔒 firewall: only│ │ private │  └────────────┬─────────────┘
            │ the backend's IPs│ └─────────┘               │ incident created
            └──────────────────┘                           ▼
                           │                    ┌──────────────────────┐
                           └── emails ────────▶ │ Logic App (email)    │ ◀── Playbook
                                                └──────────────────────┘
```

**In simple words:**
1. The **website** is just files (HTML/JS) hosted on **Static Web Apps**.
2. When you click something, the website calls the **backend API**, which runs in a **Container App**.
3. The backend saves and reads data in **Azure SQL**, stores photos in **Blob Storage**, and sends emails through a **Logic App**.
4. The backend also writes **security events** to its logs. **Sentinel** reads those logs, detects attacks, opens an **incident**, and a **playbook** emails the admin.

---

## 3. Every Azure resource we created

All of these are in resource group **`rgcivic`**.

| Resource | Azure service | Name | What it does |
|---|---|---|---|
| Database server | Azure SQL server | `iba123-nsg` | Holds the database and its firewall |
| Database | Azure SQL Database | `cividb` | All app data (tickets, users, departments…) |
| Photo storage | Storage account | `storageqwerty` (container `hazard-photos`) | Stores uploaded hazard photos privately |
| Email sender | Logic App | (our email Logic App) | Receives `{to, subject, body}` and sends a Gmail email |
| Backend host | Container App | `civic-api` | Runs our backend Docker image |
| Backend environment | Container Apps Environment | `managedEnvironment-rgcivic-aff8` | The "home" the Container App runs in |
| Frontend host | Static Web App | `civic-frontend` | Hosts the website |
| Logs | Log Analytics workspace | `civic-logs` | Stores the backend's logs |
| Security | Microsoft Sentinel | on `civic-logs` | Detects attacks and creates incidents |
| Alert email | Logic App (playbook) | `civic-incident-email` | Emails the admin when Sentinel opens an incident |

**Outside Azure:**
- **GitHub repo** `khanoo15/civic-issues`: all our code.
- **GitHub Container Registry (GHCR)** `ghcr.io/hamna-sajid/civic-backend`: stores our backend Docker image (versions `v1`, `v2`, `v3`; live is **v3**).

**Live links:**
- Website: https://black-wave-070d65900.3.azurestaticapps.net
- Backend health check: https://civic-api.redpebble-768b0df8.eastasia.azurecontainerapps.io/api/health

---

## 4. Task 5 (our core task): Database on Azure

The assignment asked for 4 things. All 4 are done:

| # | Requirement | What we did | Status |
|---|---|---|---|
| 1 | Choose a service and create it | **Azure SQL Database** `cividb` on server `iba123-nsg` | ✅ |
| 2 | Schema with 2+ related tables | **7 related tables** with foreign keys | ✅ |
| 3 | Web app reads and writes the database | The live website creates tickets, updates statuses and reads the board | ✅ |
| 4 | Firewall so only our app can reach it | Only the Container App's IPs are allowed; laptops are blocked | ✅ |

### Why Azure SQL (and not Cosmos DB)?
Our data is **relational**: a ticket *belongs to* a citizen, *has* a category, *is handled by* a department, and *has* a history. SQL tables with foreign keys fit this naturally, and SQL lets us JOIN tables, for example "show tickets with their department name and reporter".

### The 7 tables (schema in `backend/schema.sql`)

| Table | What one row means | Linked to |
|---|---|---|
| **Departments** | A city department, e.g. Roads, Water Supply, Electricity | n/a |
| **Users** | Anyone who logs in. The `role` column says who they are: `citizen`, `staff` (department repair crew), `dept_admin`, `super_admin` | Departments (staff belong to a department) |
| **Categories** | An issue type, mapped to the department that handles it ("Other" goes to the admin for triage) | Departments |
| **Tickets** | One citizen report: title, description, photo name, GPS/address, status, report count | Users (reporter), Categories, Departments, Tickets (parent, for duplicates) |
| **StatusHistory** | Every status change: who changed it, when, and a note | Tickets, Users |
| **Handoffs** | When a ticket is passed from one department to another | Tickets, Departments, Users |
| **OtpCodes** | Login codes, stored **hashed** (never in plain text) | n/a |

**"Where are Citizens and RepairCrews?"** Both are rows in **Users**, told apart by `role`. Citizens have role `citizen`; repair crews are `staff` users who belong to a department. One table for all people keeps login simple (everyone logs in the same way) and avoids duplicate data.

### Two extra columns added later (by our v2 update)
- `Tickets.resolution_photo_blob_name`: staff can upload a **"proof of repair" photo**.
- `StatusHistory.visibility`: notes can be **public** (shown on the board) or **internal** (staff only).

These are added **automatically** when the backend starts (`ensure_schema_migrations()` in `backend/db.py`), so we never had to change the database by hand.

### Demo data
`backend/seed.py` filled the database with 6 departments, 7 categories, 20 users and 30 demo tickets with history. It has **already been run; never run it again** on Azure.

---

## 5. Backend (the API)

**Folder:** `backend/`. **Language:** Python 3.11 with **Flask**.

The backend is the "brain". The website never touches the database directly; it always asks the backend, and the backend checks *who you are* and *whether you are allowed*.

### Main files
| File | What it does |
|---|---|
| `app.py` | Starts the app, connects all route files, handles errors |
| `config.py` | Reads settings (DB connection, keys…) from environment variables |
| `db.py` | Connects to Azure SQL (or local SQLite for testing), runs auto-migrations |
| `auth.py` | Login codes, JWT tokens, "must be logged in" and "must have role X" checks |
| `routes/*.py` | The API endpoints (auth, public, tickets, dept, admin, system) |
| `services/blobs.py` | Uploads photos to Blob Storage and creates temporary photo links |
| `services/notify.py` | Sends emails through the Logic App |
| `services/clustering.py` | Finds duplicate reports (same issue reported again) |
| `services/workflow.py` | Rules for which status can change to which |
| `services/security_log.py` | Writes `SECURITY_EVENT` lines for Sentinel |
| `tests/test_api.py` | 10 automatic tests |

### How login works (email one-time code)
1. The user types their email. The backend creates a random **6-digit code**, saves only a **hash** of it (like a fingerprint, so even someone reading the database can't see the code), and emails the code through the Logic App.
2. The user types the code. The backend compares hashes. After **5 wrong tries** the code is locked, and you can request a code at most **5 times per 10 minutes**. This stops guessing and spamming.
3. If correct, the backend gives the browser a **JWT token**, a signed "ID card" valid for 12 hours that says who you are and your role. Every later request carries this token.

**Why codes instead of passwords?** Citizens don't need to remember a password, and we never store passwords. Nothing to leak.

**`DEMO_OTP=true`:** our seeded demo accounts use fake emails like `staff1.roads@city.gov` that can't receive email. With this setting the code is **also shown on screen**, so we can log in as any demo account. Real emails still get the code by email.

### Roles: who can do what
| Role | Can do |
|---|---|
| Public (not logged in) | See the live board and stats (no personal data) |
| `citizen` | Report issues, see their own tickets, edit/delete their own report, "me too" an existing issue, accept or dispute a fix |
| `staff` | See their department's priority queue, move tickets forward, add notes, hand off to another department, upload proof of repair |
| `dept_admin` | Everything staff can do, plus handle disputes and manage department staff |
| `super_admin` | Manage departments, users, categories, all tickets, triage "Other" tickets |

Every endpoint checks the role. A citizen calling an admin endpoint gets **403 Forbidden**, and that attempt is **logged for Sentinel**.

### Ticket life cycle (statuses)
```
submitted → in_review → in_queue → in_progress → resolved_pending ("Marked Resolved")
                                                        │
                         citizen clicks Accept ─────────┼──▶ closed
                         citizen clicks Not Complete ───┴──▶ disputed → dept_admin reopens
```
- Staff can only move **forward**.
- If the citizen doesn't respond in 7 days, the ticket **auto-closes**.
- Every change is saved in **StatusHistory**, and **every reporter gets an email**.

### Smart features
- **Duplicate clustering:** if a new report is the **same category** and within **150 metres** of an open issue (or has the same address/landmark), it's linked to that issue and the issue's **report count** goes up.
- **Priority queue:** departments see issues sorted by **report count** (most reported first), then oldest first. 9 people reporting a burst water main beats 1 person reporting a small crack.
- **Public board without personal data:** the public endpoint only returns category, title, status, report count and timeline. No names, emails, photos or exact locations.

### Security events for Sentinel (added by us)
Whenever something suspicious happens, the backend prints one log line like:
```
SECURITY_EVENT {"event": "otp_failed", "ip": "1.2.3.4", "email": "x@y.com", "reason": "wrong_code", ...}
```
Events: `otp_failed`, `otp_locked`, `otp_rate_limited`, `access_denied`, `invalid_token`, `login_success`, `ticket_created`. Sentinel reads these (see section 12).

---

## 6. Frontend (the website)

**Folder:** `frontend/`. Plain **HTML + JavaScript + Tailwind CSS**, with **no build step**. The files are served as they are, which is why hosting is simple.

### Pages
| Page (link) | Who | What it shows |
|---|---|---|
| `#/` Live Board | Everyone | Open/closed counts, average fix time, per-department summary, all issues with timelines, auto-refresh every 30 s |
| `#/login` | Everyone | Email, then the 6-digit code (6 boxes, paste supported) |
| `#/report` | Citizens | Report form: category, title, description, measurement, GPS button or address, photo |
| `#/my-tickets`, `#/ticket/:id` | Citizen | Their tickets, timeline, Accept / Not Complete buttons |
| `#/dept`, `#/dept/ticket/:id` | Staff, dept admin | Priority queue, ticket detail with photo, Google Maps link, status buttons, hand-off |
| `#/dept/staff` | Dept admin | Manage department staff |
| `#/admin` | Super admin | Triage queue, departments, users, categories, all tickets |

### Important logic
- **`frontend/config.js` picks the backend automatically:** opened on `localhost`, it uses the local backend (`http://localhost:8000/api`); anywhere else it uses the Azure backend. Nobody has to edit it when deploying.
- **The token is stored in `sessionStorage`**, so it disappears when the tab closes.
- **Role guards:** the website hides pages you're not allowed to see. This is only for a nice experience; **the real security is in the backend**, which checks every request.
- All user text is **escaped** before display, to prevent script injection (XSS).

### v2 update (by our teammate)
Dark/light redesign, citizens saved only when they submit their first report ("deferred citizen auth"), edit/delete/merge reports, "me too" co-reporting, proof-of-repair photos, public/internal notes, and full admin controls.

---

## 7. Photo storage (Blob Storage)

- Photos go to storage account **`storageqwerty`**, container **`hazard-photos`**.
- The container is **private**: opening a photo's direct link gives `PublicAccessNotPermitted`.
- The database stores **only the file name**, not the photo itself (databases are expensive for big files).
- When an authorised user (the reporter or the department) opens a ticket, the backend creates a **SAS link**: a temporary link that works for **15 minutes** and only allows **reading**. The link ends with `?sv=...&sig=...`.

**Why?** Hazard photos may show people's homes or faces. Keeping them private and giving short-lived links means a leaked link stops working within minutes.

---

## 8. Emails (Logic App)

- The backend sends `{ "to": ..., "subject": ..., "body": ... }` to the **Logic App's HTTP URL** (`LOGIC_APP_URL`).
- The Logic App's flow is "When an HTTP request is received" → "Send email (Gmail)".
- Emails sent: **login codes**, **"ticket received"**, and **every status change** to all reporters.
- To check that emails went out: **Logic App → Overview → Runs history** (each green row is one email).

**Why a Logic App?** No email server code to write or maintain. Azure handles sending, and every run is logged.

---

## 9. Deploying the backend (Docker, GHCR, Container Apps)

### What and why
- **Docker image:** packs our backend and everything it needs (Python and libraries) into one box that runs the same everywhere. Recipe: `backend/Dockerfile` (Python 3.11, runs as a non-root user for safety, starts with Gunicorn on port 8000).
- **`.env` is NOT in the image** (`backend/.dockerignore` excludes it). This matters because the image is public. Secrets are given to Azure separately.
- **GHCR (GitHub Container Registry):** where we upload the image so Azure can download it. It's public, so Azure doesn't need a password to pull it.
- **Azure Container Apps:** runs the image on the internet 24/7 with HTTPS. We set **min 0 / max 2 replicas**: it scales down to zero when nobody uses it (saving money) and up to 2 copies during a traffic spike, for example a storm with many reports.

### Steps we did
1. Built and tested locally:
   ```powershell
   cd backend
   docker build -t civic-backend:v1 .
   docker run -p 8000:8000 --env-file .env civic-backend:v1
   # open http://localhost:8000/api/health
   ```
2. Pushed to GHCR (needs a GitHub token with `write:packages`):
   ```powershell
   echo <GITHUB_TOKEN> | docker login ghcr.io -u hamna-sajid --password-stdin
   docker tag civic-backend:v1 ghcr.io/hamna-sajid/civic-backend:v1
   docker push ghcr.io/hamna-sajid/civic-backend:v1
   ```
   Then on GitHub → Packages → civic-backend → Package settings → **Public**.
3. Created Container App `civic-api`: image `ghcr.io/hamna-sajid/civic-backend:v1`, port **8000**, ingress **external**, CPU 0.25, memory 0.5 Gi.
4. Added **5 secrets** (Container App → Settings → Secrets): `db-conn`, `storage-conn`, `jwt-secret`, `logic-url`, `internal-key`.
5. Added **environment variables** (Containers → Edit and deploy → Environment variables). The 5 secret-backed ones use "Reference a secret"; the plain ones are `STORAGE_CONTAINER=hazard-photos`, `APP_VERSION`, `DEMO_OTP=true`, `ALLOWED_ORIGINS=<website URL>`.
6. Scale: min 0, max 2.
7. Later versions: **v2** included the teammate's new backend features; **v3** added the Sentinel security logging. Updating means: build and push a new tag, then **Containers → Edit and deploy → change the tag → Create**. Each update creates a new **revision**.

**Why secrets instead of plain environment variables?** Secrets are hidden in the portal and stored encrypted, so someone looking at the settings can't read the database password.

**What is `ALLOWED_ORIGINS` (CORS)?** Browsers only let a website call an API if the API says that website is allowed. We set it to our Static Web App URL, so only our website can use the API from a browser.

---

## 10. Database firewall lock

**Goal:** only our backend can connect to the database. Nobody else, not even our own laptops.

### Steps we did
1. Found the backend's outgoing IPs: **civic-api → Settings → Properties → Outbound IP addresses**. There were **161 IPs**, because Container Apps on the Consumption plan share a pool of outgoing addresses and can use any of them.
2. Typing 161 rules by hand wasn't realistic, so we ran a script in the **Query editor of `cividb`** that adds one **database-level firewall rule** per IP (`EXEC sp_set_database_firewall_rule N'civic-api-001', 'ip', 'ip';` and so on, 161 lines). A final `SELECT COUNT(*)` confirmed **161 rules**.
3. On **SQL server `iba123-nsg` → Security → Networking**:
   - **Unticked "Allow Azure services and resources to access this server"**. If it stays ticked, *any* Azure customer's resource could try to connect.
   - **Deleted all laptop IP rules**.
   - Saved.
4. Proof:
   - `/api/health` → `"database": "connected"` ✅ (the app gets in).
   - Laptop → Query editor shows *"Client with IP address … is not allowed"* ✅ (everyone else is blocked).

**Database-level vs server-level rules:** our 161 rules are on the `cividb` database, not the whole server, so **they don't appear on the server's Networking page** (that page only lists server-level rules, and it's now empty). To see them, run in the Query editor: `SELECT * FROM sys.database_firewall_rules;`

**To use the Query editor again:** Networking → **+ Add your client IPv4 address** → Save, do your work, then **delete the rule again**.

---

## 11. Deploying the frontend (Static Web Apps and auto-deploy)

1. **`frontend/config.js`** points to the Azure backend automatically (see section 6).
2. Created **Static Web App `civic-frontend`**: Free plan, **Deployment source: Other**.
   - Why "Other" and not GitHub? The repo belongs to our teammate's GitHub account, so Azure couldn't list it for Hamna. With "Other" we deploy using a **deployment token** instead.
3. Copied the **deployment token** (Static Web App → Overview → Manage deployment token). The repo owner added it on GitHub as the secret **`AZURE_STATIC_WEB_APPS_API_TOKEN`** (repo → Settings → Secrets and variables → Actions).
4. Added the workflow file **`.github/workflows/azure-static-web-apps.yml`**:
   - **Every push to `main` deploys the website automatically** (about 1 minute).
   - Every pull request gets its own **preview website**.
   - It uploads the `frontend/` folder as it is (`skip_app_build: true`, since there is nothing to build).
5. Set `ALLOWED_ORIGINS` on the Container App to the website URL (CORS, see section 9).

**Where to see deploys:** GitHub repo → **Actions** tab. Green ✅ means deployed.

---

## 12. Over and above: Microsoft Sentinel security monitoring

### Why we chose this (the story)
A public civic app is a target: **bots can spam fake reports** to waste city resources, and attackers can **guess login codes** to take over accounts. The city needs a **security team view** that detects this automatically. **Microsoft Sentinel** is Azure's cloud **SIEM** (Security Information and Event Management: it collects and analyses security logs) and **SOAR** (Security Orchestration, Automation and Response: it reacts automatically). It was also an example the instructor approved.

### How it works (the flow)
```
Attacker guesses codes ─▶ Backend blocks it AND prints SECURITY_EVENT log
   ─▶ Container Apps sends console logs to Log Analytics (civic-logs) via a Diagnostic setting
   ─▶ Sentinel analytics rule runs every 5 min (KQL query over the last 10 min)
   ─▶ Threshold crossed ─▶ Sentinel creates an INCIDENT (with attacker IP + account)
   ─▶ Automation rule runs the PLAYBOOK (Logic App) ─▶ Email to the admin
```

### Steps we did
1. **Backend code:** added `services/security_log.py` and hooked it into login, rate limiting, access checks and ticket creation. Tested with a new automatic test. Deployed as image **v3**.
2. **Log Analytics workspace** `civic-logs` (East Asia, rgcivic).
3. **Diagnostic setting** on the Container Apps environment (`managedEnvironment-rgcivic-aff8` → Monitoring → Diagnostic settings → `to-sentinel`): ticked **Container App console logs** and **system logs**, sent to `civic-logs`, table type **Resource specific**. The logs land in table **`ContainerAppConsoleLogs`**.
4. **Enabled Microsoft Sentinel** on `civic-logs` (Microsoft Sentinel → + Create → civic-logs → Add).
5. **3 analytics rules** (Sentinel → Configuration → Analytics → + Create → Scheduled query rule), each run every 5 min over the last 10 min, threshold > 0, incidents enabled, entity mapping **IP → Address** and **Account → FullName (Email)**:

   | Rule | Severity | MITRE tactic | Fires when |
   |---|---|---|---|
   | Login code brute force | High | Credential Access | ≥ 5 wrong/locked login codes from one IP |
   | Report spam / flooding | Medium | Impact | ≥ 5 reports from one user in 10 min |
   | Unauthorized admin access attempts | Medium | Privilege Escalation | ≥ 3 forbidden/invalid-token requests from one user/IP |

6. **Playbook** `civic-incident-email` (Sentinel → Automation → + Create → Playbook with incident trigger). Its action is an **HTTP POST** to our existing email Logic App with the incident title, severity and URL.
7. **Playbook permissions** (Sentinel → Settings → Playbook permissions → rgcivic) and an **automation rule** "Email admin on new incident" (When incident is created → Run playbook).
8. **Tested:** ran the attack script, got incident **"ID 2: Login code brute force"** (High) with the attacker account and IP in the attack graph, and the admin email arrived.

### Where things are
| What | Where |
|---|---|
| Raw security logs | Azure portal → Microsoft Sentinel → civic-logs → General → **Logs** (KQL mode) |
| The 3 rules | Sentinel → Configuration → **Analytics** → Active rules |
| Incidents | Azure portal: Sentinel → Threat management → **Incidents**. Defender portal (security.microsoft.com): **Cases** / Incidents |
| Automation rule and playbook | Sentinel → Configuration → **Automation** |
| Playbook run history | Logic Apps → `civic-incident-email` → Overview → **Runs history** |

**Timing:** logs take about 2–5 min to arrive, and rules run every 5 min, so **an incident appears about 10–15 min after an attack**. That's why we run the attack **before** presenting.

---

## 13. Problems we faced and how we fixed them

| # | Problem | Cause | Fix |
|---|---|---|---|
| 1 | Website said **"Failed to fetch"** on login | The backend crashed connecting to the DB, so the browser hid the real error | Found 3 causes below |
| 2 | *"Client with IP … is not allowed"* | Laptop IP not in the SQL firewall | Networking → Add your client IPv4 address (temporarily) |
| 3 | *"Login failed for user 'sqladmin'"* | The real admin username is `iba123-nsg`, not `sqladmin` | Reset the password and used the correct username |
| 4 | Still failing after the fix | Database name was wrong: real name **`cividb`**, we had typed `civicdb` | Listed the databases on the server, found `cividb` (has our 31 tickets) |
| 5 | DB connection timed out at first | Serverless DB **auto-pauses** when idle and takes ~1 min to wake | Retry; open the site a few minutes before the demo |
| 6 | *AuthorizationFailed … Microsoft.App/register/action* | Container Apps service never enabled in the subscription | Subscriptions → Resource providers → **Register Microsoft.App** (+ OperationalInsights) |
| 7 | Couldn't find "Secrets" (only Key Vault) | Secrets live **inside** the Container App, not in Key Vault | Container App → left-menu search "secrets" |
| 8 | Backend `/api/health` showed `"database": "error"` | SQL firewall didn't know the Container App's IPs | Added all 161 outbound IPs with a SQL script |
| 9 | 161 outbound IPs! | Consumption plan uses a shared IP pool | Database-level rules via one script instead of 161 manual rules |
| 10 | Azure couldn't list the teammate's GitHub repo | Repo belongs to another account | SWA "Other" + deployment token as a repo secret + our own workflow file |
| 11 | First GitHub Actions run failed ❌ | Ran before the token secret existed | Re-ran the job after the secret was added |
| 12 | After teammate's v2 push, new features gave **404** | Website auto-updated, but the backend in Azure was still the old image | Rebuilt the image as v2/v3 and deployed the new revision |
| 13 | No workspace name in "Logging options" | Environment uses **Azure Monitor** mode, so logs only go where a Diagnostic setting sends them | Created `civic-logs` and a Diagnostic setting |
| 14 | Sentinel *"…SecurityInsights/register/action"* error | Sentinel service not enabled in the subscription | Registered **Microsoft.SecurityInsights** + **Microsoft.OperationsManagement** |
| 15 | Opening `#/admin` as a citizen didn't trigger Rule 3 | The website blocks it in the browser, so the backend never sees it | Test by calling the backend directly with PowerShell (script in section 17) |
| 16 | Demo accounts can't receive email | Seeded emails like `@city.gov` are fake | `DEMO_OTP=true` shows the code on screen; real emails still receive it |

---

## 14. Testing we did

- **Automatic tests:** `cd backend` then `python -m pytest -v`, giving **10 passed**. They cover login, 403 for wrong roles, invalid status changes, duplicate clustering and priority order, no personal data on the public board, edit/delete, notes/merge/admin, and security event logging.
- **End-to-end on the live site (all passed ✅):**
  1. Public board loads with stats and timelines.
  2. Login code arrived **by email** (Logic App).
  3. Citizen reported "large pothole near main gate" (Roads) with a photo.
  4. Staff `staff1.roads@city.gov` saw it in the queue and moved it through In Review → In Queue → In Progress → Marked Resolved, with notes.
  5. Citizen saw "Auto-closes in 7 days" and clicked **Accept & Close**.
  6. Emails arrived for **every** status change.
  7. Blob proof: direct link → `PublicAccessNotPermitted`; in-app photo works (SAS link).
  8. Query editor: `StatusHistory` for ticket 36 showed all 6 changes.
- **Sentinel:** brute-force attack → High incident + attack graph + admin email ✅.

---

## 15. 5-minute presentation plan

**Total: 5:00. About 1:40 each.** Practise with a timer. Speak in "problem → what we built → show it" order.

> Fill in names: **Member 1 = ________**, **Member 2 = ________**, **Member 3 = ________**

### Member 1 (0:00–1:40): Problem, architecture and the app (citizen side)
**Say:**
1. *"Citizens can't easily report potholes or leaks, and never know what happened. Departments don't know what to fix first. CivicPulse solves this on Azure."*
2. Architecture, pointing at the resource group: *"The website is on Static Web Apps, the backend API runs as a Docker container on Container Apps, data is in Azure SQL, photos in private Blob Storage, emails via a Logic App, and Sentinel watches for attacks."*
3. Live demo: *"Anyone can see the public board, with no personal data shown."* Then *"A citizen logs in with an email code (no passwords), and reports an issue with a photo and GPS."*

**Show (tabs in order):**
- Tab A: Azure portal → **resource group `rgcivic`** (the list of all resources), about 15 s.
- Tab B: **Live Board** (website home), about 15 s.
- Tab C: **Citizen** window (already logged in) → **Report Issue** → fill in quickly and submit with a photo → **My Tickets**, about 40 s.

### Member 2 (1:40–3:20): Database (Task 5), firewall, backend logic, staff side
**Say:**
1. *"Our core task was the database. We used Azure SQL with 7 related tables: Departments, Users, Categories, Tickets, StatusHistory, Handoffs and OtpCodes."*
2. *"Staff see a priority queue. Issues reported by more people come first, and duplicates within 150 m are merged."* Move the ticket forward.
3. *"Every change is written to the database."* Show the Query editor result.
4. *"Firewall: only our backend's IPs are allowed, 'Allow Azure services' is off, and laptops are blocked."* Show the Networking page and the blocked error.
5. *"Photos are private; the direct link fails, and the app gives a 15-minute SAS link."*

**Show (tabs in order):**
- Tab D: **Staff** window (logged in as `staff1.roads@city.gov`) → open the new ticket → **Move to In Review** with a note, about 25 s.
- Tab E: **cividb → Query editor** with the query already run (StatusHistory of the ticket), about 20 s.
- Tab F: **SQL server → Networking** (no laptop rules, checkbox unticked), about 15 s.
- Tab G: **`/api/health`** → "connected", about 5 s.
- Tab H: **Blob direct link** showing `PublicAccessNotPermitted`, about 10 s.

### Member 3 (3:20–5:00): Deployment and over and above (Sentinel)
**Say:**
1. *"The backend is a Docker image on GHCR running on Container Apps with secrets and autoscaling 0–2. The website auto-deploys from GitHub on every push."* (Show GitHub Actions for 5 s.)
2. *"Over and above: Microsoft Sentinel. A civic app attracts bots spamming fake reports and guessing login codes. Our backend writes security events; Sentinel analyses them every 5 minutes with 3 detection rules, opens an incident with the attacker's IP, and a playbook emails the admin automatically."*
3. Show the incident and its attack graph. *"Before presenting we ran an attack script that guessed codes; here's the High-severity incident Sentinel created."*
4. Show the email. *"And this is the automatic alert email."*
5. Close: *"So CivicPulse is a full Azure solution: transparent for citizens, prioritised for departments, and monitored for security."*

**Show (tabs in order):**
- Tab I: **GitHub → Actions** (green runs), about 5 s.
- Tab J: **Sentinel → Logs** with the SECURITY_EVENT query already run, about 15 s.
- Tab K: **Sentinel → Analytics** (3 active rules), about 10 s.
- Tab L: **Incident page** with the attack graph, about 25 s.
- Tab M: **Email inbox** with "Sentinel security alert…", about 10 s.

> **If time is short:** Member 2 skips the Blob tab; Member 3 skips the Logs tab. Never skip the incident and the database proof.

---

## 16. Before-presentation checklist

### The day before
- [ ] Everyone reads this whole guide and practises once with a timer.
- [ ] Check that the live site and `/api/health` work.
- [ ] Prepare a **test photo** (any JPG/PNG of a pothole, under 5 MB) on the demo laptop.

### 30 minutes before
1. **Wake the database:** open the website and the health link. If the first load fails, wait 30–60 s and refresh (the serverless DB auto-pauses).
2. **Run the attack script** (section 17, script 1) in PowerShell, so the Sentinel incident and email exist by presentation time. Optionally run script 2 too.
3. **Add your laptop IP to the SQL firewall** (only for the Query editor tab): SQL server `iba123-nsg` → Security → Networking → **+ Add your client IPv4 address** → Save. **Remove it right after the presentation.**
   - Alternative if you prefer the laptop stays blocked: use a screenshot of the query result instead, and show the live "not allowed" error.

### 15 minutes before: open these tabs IN THIS ORDER
Use **one browser window per role**: a normal window for the Azure portal and staff, an **Incognito** window for the citizen.

| Tab | How to open it | State it should be in |
|---|---|---|
| A | portal.azure.com → search **rgcivic** → open the resource group | Overview showing all resources |
| B | https://black-wave-070d65900.3.azurestaticapps.net | Live Board |
| C (Incognito) | Same site → **Sign In** → your real email → type the code from your inbox | Logged in as citizen, on **Report Issue** |
| D | Same site (normal window) → Sign In → `staff1.roads@city.gov` → code shown on screen | Logged in as staff, on the **Roads queue** |
| E | Portal → search **cividb** → **Query editor (preview)** → SQL authentication (username/password from `.env` / Hamna) | Query from section 17 (query 2) pasted and **run once** |
| F | Portal → search **iba123-nsg** → open the **SQL server** → Security → **Networking** | Firewall rules list visible |
| G | https://civic-api.redpebble-768b0df8.eastasia.azurecontainerapps.io/api/health | Shows `"database": "connected"` |
| H | Portal → **storageqwerty** → Containers → **hazard-photos** → click a file → copy URL → paste in a new tab | Shows `PublicAccessNotPermitted` |
| I | github.com/khanoo15/civic-issues → **Actions** | List of green runs |
| J | Portal → **Microsoft Sentinel** → civic-logs → General → **Logs** → KQL mode | Query 3 from section 17 pasted and run |
| K | Same Sentinel → Configuration → **Analytics** | "Active rules" tab showing the 3 rules |
| L | Defender portal **security.microsoft.com** → **Cases/Incidents** → open the newest "Login code brute force" | Attack graph visible |
| M | Gmail inbox of the playbook email address | "Sentinel security alert: Login code brute force" email open |

### Right before you start
- [ ] Zoom the browser to 110–125% so the instructor can read it.
- [ ] Close unrelated tabs, mute notifications.
- [ ] All 3 members stand at the front (attendance rule).

### After presenting
- [ ] Remove your laptop IP rule from the SQL firewall (Networking → 🗑️ → Save).

---

## 17. All scripts, commands and queries in one place

### Script 1: Brute-force attack demo (PowerShell) → "Login code brute force" incident
```powershell
$api = "https://civic-api.redpebble-768b0df8.eastasia.azurecontainerapps.io/api"
Invoke-RestMethod -Method Post "$api/auth/request-otp" -ContentType "application/json" -Body '{"email":"attacker@example.com"}'
1..6 | ForEach-Object {
  try { Invoke-RestMethod -Method Post "$api/auth/verify-otp" -ContentType "application/json" -Body '{"email":"attacker@example.com","code":"000000"}' }
  catch { "Attempt $_ rejected: $($_.Exception.Response.StatusCode)" }
}
```
Expected: 6 lines of "rejected: Unauthorized". Incident appears in about 10–15 min.

### Script 2: Unauthorized admin access demo (PowerShell) → "Unauthorized admin access attempts" incident
```powershell
$api = "https://civic-api.redpebble-768b0df8.eastasia.azurecontainerapps.io/api"
$otp = Invoke-RestMethod -Method Post "$api/auth/request-otp" -ContentType "application/json" -Body '{"email":"alice@example.com"}'
$login = Invoke-RestMethod -Method Post "$api/auth/verify-otp" -ContentType "application/json" -Body (@{ email = "alice@example.com"; code = $otp.demo_otp } | ConvertTo-Json)
$h = @{ Authorization = "Bearer $($login.token)" }
"/admin/triage", "/admin/departments", "/admin/users", "/admin/tickets" | ForEach-Object {
  try { Invoke-RestMethod "$api$_" -Headers $h } catch { "$_ -> blocked: $($_.Exception.Response.StatusCode)" }
}
```
Expected: 4 lines of "blocked: Forbidden".

> Note: opening `#/admin` in the browser as a citizen does **not** trigger this rule, because the website blocks it before contacting the backend. A real attacker calls the API directly, which is what this script does.

### Query 1 (SQL, Query editor of cividb): show tickets with department and reporter (JOIN proof)
```sql
SELECT TOP 5 t.ticket_id, t.title, t.status, t.report_count, d.name AS department, u.email AS reporter
FROM Tickets t
JOIN Departments d ON d.dept_id = t.current_dept_id
JOIN Users u ON u.user_id = t.citizen_id
ORDER BY t.ticket_id DESC;
```

### Query 2 (SQL): full history of one ticket (change 36 to your ticket number)
```sql
SELECT * FROM StatusHistory WHERE ticket_id = 36 ORDER BY changed_at;
```

### Query 2b (SQL): count the backend firewall rules
```sql
SELECT COUNT(*) AS civic_api_rules FROM sys.database_firewall_rules WHERE name LIKE 'civic-api-%';
```

### Query 3 (KQL, Sentinel → Logs): see all security events
```kusto
ContainerAppConsoleLogs
| where Log has "SECURITY_EVENT"
| extend e = parse_json(substring(Log, indexof(Log, "{")))
| project TimeGenerated, Event = tostring(e.event), Email = tostring(e.email), IP = tostring(e.ip), Reason = tostring(e.reason)
| order by TimeGenerated desc
```

### Sentinel rule queries (already created; here for explaining)
**Rule 1: Login code brute force (High)**
```kusto
ContainerAppConsoleLogs
| where Log has "SECURITY_EVENT"
| extend e = parse_json(substring(Log, indexof(Log, "{")))
| extend Event = tostring(e.event), Email = tostring(e.email), IP = tostring(e.ip)
| where Event in ("otp_failed", "otp_locked")
| summarize FailedAttempts = count(), Email = take_any(Email), TargetEmails = make_set(Email), FirstSeen = min(TimeGenerated), LastSeen = max(TimeGenerated) by IP
| where FailedAttempts >= 5
```
**Rule 2: Report spam / flooding (Medium)**
```kusto
ContainerAppConsoleLogs
| where Log has "SECURITY_EVENT"
| extend e = parse_json(substring(Log, indexof(Log, "{")))
| extend Event = tostring(e.event), Email = tostring(e.email), IP = tostring(e.ip)
| where Event == "ticket_created"
| summarize Reports = count(), FirstSeen = min(TimeGenerated), LastSeen = max(TimeGenerated) by Email, IP
| where Reports >= 5
```
**Rule 3: Unauthorized admin access attempts (Medium)**
```kusto
ContainerAppConsoleLogs
| where Log has "SECURITY_EVENT"
| extend e = parse_json(substring(Log, indexof(Log, "{")))
| extend Event = tostring(e.event), Email = tostring(e.email), IP = tostring(e.ip), Path = tostring(e.path)
| where Event in ("access_denied", "invalid_token")
| summarize Attempts = count(), Paths = make_set(Path), FirstSeen = min(TimeGenerated) by Email, IP
| where Attempts >= 3
```
**How to read a rule:** take the app's console logs → keep only SECURITY_EVENT lines → turn the JSON into columns → keep the event types we care about → count them per IP/user → alert if the count reaches the limit.

### Run the project locally (for development)
```powershell
# Terminal 1: backend (needs backend/.env and your IP allowed in the SQL firewall)
cd backend
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
python app.py              # http://localhost:8000/api/health

# Terminal 2: frontend
cd frontend
python -m http.server 5500 # open http://localhost:5500
```
Tests: `cd backend` then `python -m pytest -v`.

### Release a new backend version
```powershell
cd backend
docker build -t ghcr.io/hamna-sajid/civic-backend:v4 .
docker push ghcr.io/hamna-sajid/civic-backend:v4
```
Then: Portal → civic-api → Containers → **Edit and deploy** → click the container → change the tag to `v4` → Save → **Create**.

### Release a new frontend version
Just commit and push to `main`. GitHub Actions deploys it automatically (check the **Actions** tab).

---

## 18. Questions the instructor may ask

**Q: Why Azure SQL instead of Cosmos DB?**
Our data is relational (tickets belong to users, categories and departments, with history). SQL gives foreign keys, JOINs and consistent transactions.

**Q: Show me the related tables.**
Run Query 1: it JOINs Tickets with Departments and Users.

**Q: How do you make sure only your app reaches the database?**
Firewall rules only for the Container App's 161 outbound IPs (database-level), "Allow Azure services" turned off, laptop rules deleted. Proof: health says connected, laptop gets "not allowed".

**Q: Why 161 IPs?**
The Consumption plan shares a pool of outgoing IPs, and our app can use any of them. If we only allowed one, the app would randomly lose the database. (Improvement for production: a dedicated environment with a NAT gateway or a Private Endpoint gives one fixed IP or a fully private network.)

**Q: Where are the passwords stored?**
In Container App **secrets** (encrypted, hidden), never in code or in the Docker image. Locally in `.env`, which git ignores.

**Q: How does login work without passwords?**
A 6-digit email code, stored hashed, valid for 10 min, max 5 tries, max 5 requests per 10 min. Then a signed JWT token valid for 12 h.

**Q: What stops a citizen from using admin functions?**
Every API endpoint checks the role in the JWT. A wrong role gets 403, and the attempt is logged and detected by Sentinel Rule 3.

**Q: Why are photos private? How does the app show them?**
They may show private property. The container is private; the backend creates 15-minute read-only SAS links only for authorised users.

**Q: What happens during a storm with many reports?**
Container Apps autoscales up to 2 replicas (scale 0–2), and duplicate reports within 150 m are merged, raising the issue's priority instead of flooding the queue.

**Q: What is Sentinel actually doing?**
It reads our app's security logs from Log Analytics. Every 5 minutes, 3 KQL rules check for brute force, spam and unauthorized access. When a limit is crossed it creates an incident with the attacker's IP and account, and the automation rule runs a playbook (Logic App) that emails the admin.

**Q: What is a SIEM / SOAR?**
SIEM collects and analyses security logs to find threats; SOAR responds automatically (our email playbook).

**Q: Why not just block the attacker in the app?**
The app **does** block it (5-try lock, rate limit, 403). Sentinel gives the **security team visibility**: who attacked, from where, how often, across all users, with an investigation graph and alerts.

**Q: How does the website get updated?**
GitHub Actions: every push to `main` deploys to Static Web Apps automatically. The backend is updated by pushing a new Docker image tag and creating a new Container App revision.

**Q: What's CORS / ALLOWED_ORIGINS?**
The browser only lets our website call our API because the API lists our website's URL as allowed.

**Q: What if the database is slow at first?**
The serverless tier auto-pauses when idle to save cost and takes about a minute to wake up.

---

## 19. After the project: cleanup

These were shared in chat during the project, so change them once grading is done:
- [ ] Delete the GitHub personal access token (GitHub → Settings → Developer settings → Personal access tokens).
- [ ] Rotate the storage key (storageqwerty → Access keys → Rotate) and update the `storage-conn` secret.
- [ ] Reset the SQL admin password and update the `db-conn` secret.
- [ ] Turn off Sentinel / delete `civic-logs` before the free trial ends, to avoid charges.
- [ ] Optionally delete the unused database `civic-work` and the typo container `hazar-photos`.
