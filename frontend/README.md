# CivicPulse — Frontend

Static HTML + Vanilla JS (ES Modules) + Tailwind CSS (CDN), hash-based routing, zero build step. Ready for **Azure Static Web Apps**.

## Run Locally

Serve `/frontend` with any static server (needed for ES modules):

```bash
cd frontend
python -m http.server 5500
# Open http://localhost:5500
```

## Mock Mode vs Real Backend

Edit `frontend/config.js`:
- `USE_MOCK: true` — uses realistic sample data from `mock.js` (no backend required).
- `USE_MOCK: false` — connects to `API_BASE_URL` (default `http://localhost:8000/api`).

## Azure Static Web Apps Deploy Checklist

1. Update `frontend/config.js` with your deployed backend URL:
   ```js
   export const config = {
     API_BASE_URL: "https://<your-backend-app>.azurewebsites.net/api",
     USE_MOCK: false,
     PUBLIC_REFRESH_SECONDS: 30,
   };
   ```
2. Add your Azure Static Web App origin (`https://<your-swa>.azurestaticapps.net`) to the backend's `ALLOWED_ORIGINS` env var.
3. In Azure Static Web Apps deployment settings:
   - **App location**: `/frontend`
   - **Output location**: `` (empty, no build step)
4. Verify `staticwebapp.config.json` is in `/frontend` for SPA fallback.
5. Test `#/` (public board), `#/login` (OTP flow), `#/report`, `#/dept`, and `#/admin`.
