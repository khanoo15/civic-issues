# CivicPulse — Web Frontend

A mobile-first, zero-build single-page application (SPA) for the **Civic Issue Reporting Platform**, built with **HTML5**, **Vanilla JavaScript (ES Modules)**, and **Tailwind CSS (CDN)**. It uses hash-based routing (`#/`) and deploys directly to **Azure Static Web Apps** with no Node/bundler step.

---

## Table of Contents
1. [Architecture & Tech Stack](#architecture--tech-stack)
2. [Folder Structure](#folder-structure)
3. [Configuration & Mock Mode](#configuration--mock-mode)
4. [Routes & Role-Based Access](#routes--role-based-access)
5. [Pages & Features](#pages--features)
6. [Design System & Shared UI Helpers](#design-system--shared-ui-helpers)
7. [Auth, Session & Error Handling](#auth-session--error-handling)
8. [Running Locally](#running-locally)
9. [Azure Static Web Apps Deployment Checklist](#azure-static-web-apps-deployment-checklist)

---

## Architecture & Tech Stack

| Aspect | Choice | Why |
|---|---|---|
| Styling | Tailwind CSS (CDN) + `css/styles.css` | Fast iteration, responsive mobile-first cards, class-based dark mode, zero build step |
| Scripting | Native ES Modules (`type="module"`) | Clean separation into `api.js`, `auth.js`, `router.js`, `ui.js`, and `pages/*.js` |
| Routing | Hash-based (`window.location.hash`) + `staticwebapp.config.json` fallback | Works identically on local `http.server` and Azure Static Web Apps |
| State & Auth | In-memory + `sessionStorage` JWT | Survives page refreshes while clearing cleanly when the browser tab closes |
| Offline / Demo Dev | Built-in `mock.js` (`config.USE_MOCK`) | Allows full UI development and testing even when the backend is offline |

---

## Folder Structure

```text
frontend/
├── index.html                   # App shell: sticky nav, dark-mode toggle, mobile drawer, toast & modal roots
├── config.js                    # API_BASE_URL, USE_MOCK toggle, PUBLIC_REFRESH_SECONDS
├── mock.js                      # Realistic sample API responses for offline mock mode
├── staticwebapp.config.json     # Azure Static Web Apps SPA fallback & 404 rewrite
├── css/
│   └── styles.css               # OTP box sizing, vertical timeline connector line, loading skeleton animation
└── js/
    ├── api.js                   # Centralized fetch wrapper (Bearer JWT, JSON/FormData, 401/403 handling, mock switch)
    ├── auth.js                  # JWT + user object storage (memory + sessionStorage)
    ├── ui.js                    # Status badges, vertical timeline, toasts, skeletons, empty states, modals, XSS escape
    ├── router.js                # Hash router, role guards, dynamic role-aware navigation bar, dark mode init
    └── pages/
        ├── public.js            # Live public transparency board (no login, 30s auto-refresh, strictly no PII)
        ├── login.js             # 2-step email -> 6-box OTP verification with paste support & resend cooldown
        ├── citizen.js           # Report form (GPS/address + photo preview), My Tickets, Ticket Detail + Accept/Dispute
        ├── staff.js             # Dept Priority Queue, Disputed tab, Ticket Detail (SAS photo, Maps, Handoff), Staff Mgmt
        └── admin.js             # Super Admin Console: Needs Triage, Departments, Dept Admins toggle, Categories
```

---

## Configuration & Mock Mode

Edit [`config.js`](config.js):

```js
export const config = {
  API_BASE_URL: "http://localhost:8000/api",
  USE_MOCK: false,
  PUBLIC_REFRESH_SECONDS: 30,
};
```

- **`USE_MOCK: true`**: All `apiFetch()` calls are routed to [`mock.js`](mock.js) instead of the network, returning realistic sample tickets, stats, categories, and role-based mock logins (OTP `123456`).
- **`USE_MOCK: false`**: Connects to the live Flask backend at `API_BASE_URL`.

---

## Routes & Role-Based Access

The navigation bar dynamically renders only links permitted for the signed-in role, and [`js/router.js`](js/router.js) enforces route guards:

| Hash Route | Allowed Roles | View |
|---|---|---|
| `#/` | Everyone (no login) | Public Live Board + stats + expandable timelines |
| `#/login` | Everyone | Email + 6-digit OTP login |
| `#/report` | `citizen`, `super_admin` | Submit a new civic issue report |
| `#/my-tickets` | Logged-in users | Citizen's submitted tickets list |
| `#/ticket/:id` | Owning `citizen` (or authorized role) | Citizen ticket detail, timeline, Accept / Dispute |
| `#/dept` | `staff`, `dept_admin` | Department priority queue (+ Disputed tab for `dept_admin`) |
| `#/dept/ticket/:id` | `staff`, `dept_admin` | Ticket detail with SAS photo, Google Maps, status actions, Handoff modal |
| `#/dept/staff` | `dept_admin` | Department staff list, Add Staff (guarded by `can_add_staff`), Deactivate/Reactivate |
| `#/admin` | `super_admin` | Triage queue, Departments, Dept Admins (`can_add_staff` toggle), Categories |

---

## Pages & Features

### 1. Public Live Page (`#/`, [`js/pages/public.js`](js/pages/public.js))
- **No login required**; strictly displays whitelisted public data (category, title, status badge, report count, and sanitized timeline — zero names, emails, photos, or coordinates).
- **Summary stat cards**: Open Issues, Closed Issues, Average Resolution Time, plus a per-department breakdown.
- **Category & Status filters** and expandable vertical timelines showing status changes and department handoffs (`moved to <dept>`).
- **Auto-refresh every 30 seconds** with a live `"Updated Xs ago · auto-refreshes every 30s"` indicator (timers automatically clean up on route change).

### 2. Email OTP Login (`#/login`, [`js/pages/login.js`](js/pages/login.js))
- Step 1: Enter email → calls `POST /api/auth/request-otp`.
- Step 2: 6 individual digit inputs with auto-advance, backspace navigation, and full 6-digit clipboard paste support.
- 30-second resend cooldown timer, optional name field for first-time citizens, and automatic display of `demo_otp` when backend `DEMO_OTP=true`.
- Redirects automatically to `#/admin`, `#/dept`, or `#/my-tickets` based on the returned user role.

### 3. Citizen Pages ([`js/pages/citizen.js`](js/pages/citizen.js))
- **Report Issue (`#/report`)**:
  - Category dropdown that reveals a required **"Suggest a department"** input when **Other** is selected.
  - Short title, description, optional measurement value + unit (`cm`, `m`, `sq m`, `count`).
  - **"Use my current location"** button using the browser Geolocation API **OR** manual street address + optional landmark.
  - Optional photo upload (`JPG`/`PNG`, client-side 5 MB size check + live image preview).
  - Submits `multipart/form-data` and notifies the citizen if their report clustered with an existing open issue.
- **My Tickets (`#/my-tickets`) & Detail (`#/ticket/:id`)**:
  - Shows ticket details, SAS photo (if attached), and full chronological timeline (status changes + handoffs).
  - When status is **Marked Resolved (`resolved_pending`)**, displays a **"Auto-closes in N days"** countdown badge and **Accept & Close** / **Not Complete (Dispute)** buttons (with a required note for disputes).

### 4. Staff & Department Admin Pages ([`js/pages/staff.js`](js/pages/staff.js))
- **Priority Queue (`#/dept`)**: Displays parent tickets in the API's priority order (`report_count DESC, created_at ASC`) with `"X similar reports"` badges and status filter. `dept_admin` also sees a dedicated **Disputed Tickets** tab.
- **Ticket Detail (`#/dept/ticket/:id`)**: Shows hazard photo (via 15-min SAS URL), measurement, address/landmark with **"Open in Google Maps ↗"** link, status buttons limited strictly to valid forward transitions (plus `disputed -> in_progress` for `dept_admin`), and a **"Hand over to another department"** modal requiring a note.
- **Staff Management (`#/dept/staff`, `dept_admin` only)**: Lists department staff with Deactivate/Reactivate toggles. The **+ Add Staff** button is disabled with an explanatory banner whenever `can_add_staff` is `0`.

### 5. Super Admin Console (`#/admin`, [`js/pages/admin.js`](js/pages/admin.js))
- **Needs Triage Queue**: Lists `Other`-category tickets with the citizen's suggested department and an inline department selector + **Assign** action.
- **Departments**: Create new departments and view existing ones.
- **Department Admins**: Create department admins, toggle `can_add_staff` live, and activate/deactivate accounts.
- **Categories Mapping**: Create new categories mapped to a department (or `None` for triage) and view all mappings.

---

## Design System & Shared UI Helpers

[`js/ui.js`](js/ui.js) provides reusable primitives across all pages:
- **Dark Mode**: Persisted in `localStorage` (`cp_theme`), defaulting to OS preference, toggled from the header.
- **Status Badges (`statusBadge`)**: Consistent color-coded pills for all 8 statuses (`resolved_pending` displays as **Marked Resolved**, `disputed` as **Admin Review**).
- **Vertical Timeline (`renderTimeline`)**: Unified chronological feed merging `StatusHistory` (brand-blue dots) and `Handoffs` (amber dots).
- **Toasts (`showToast`)**: Non-blocking success/error/info notifications.
- **Loading Skeletons (`renderSkeletonCards`) & Empty States (`renderEmptyState`)**.
- **XSS Safety (`escapeHtml`)**: All user-generated text is HTML-escaped before insertion into templates.

---

## Auth, Session & Error Handling

- [`js/auth.js`](js/auth.js) stores the JWT and user profile in memory and `sessionStorage` (`cp_token`, `cp_user`).
- [`js/api.js`](js/api.js) attaches `Authorization: Bearer <token>` to every request:
  - **`401 Unauthorized`**: Clears session, shows a toast, and redirects to `#/login`.
  - **`403 Forbidden`**: Shows a permission error toast without wiping the session.
  - **Other errors**: Surfaces the backend's `{"error": "..."}` message cleanly.

---

## Running Locally

Because the app uses ES modules (`import`/`export`), serve `/frontend` over HTTP rather than opening `index.html` via `file://`:

```powershell
cd frontend
python -m http.server 5500
```

Open **`http://localhost:5500`** in your browser. Ensure the backend is running on `http://localhost:8000` (or set `USE_MOCK: true` in `config.js`).

---

## Azure Static Web Apps Deployment Checklist

1. **Point to Production API**: Update [`config.js`](config.js):
   ```js
   export const config = {
     API_BASE_URL: "https://<your-container-app-url>/api",
     USE_MOCK: false,
     PUBLIC_REFRESH_SECONDS: 30,
   };
   ```
   Commit and push to GitHub.
2. **Create Static Web App in Azure Portal**:
   - Plan: **Free**
   - Source: **GitHub** (select your repo & `main` branch)
   - Build presets: **Custom**
   - App location: `/frontend`
   - API location: *(leave empty)*
   - Output location: *(leave empty)*
3. **Verify SPA Fallback**: [`staticwebapp.config.json`](staticwebapp.config.json) is already in `/frontend`.
4. **Tighten Backend CORS**: On your Azure Container App, set `ALLOWED_ORIGINS` to your exact Static Web App URL (e.g. `https://<name>.azurestaticapps.net`, no trailing slash) and deploy a new revision.
5. **PR Preview / Merge / Revert Verification**:
   - Push a small UI change on a new branch → open a Pull Request → GitHub Actions automatically posts a staging preview URL.
   - Merge the PR to update production, then use GitHub's **Revert** button to verify rollback.
