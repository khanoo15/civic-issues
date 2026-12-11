// Uses the local Flask backend when the site is opened on localhost,
// and the Azure Container App backend everywhere else (e.g. Azure Static Web Apps).
// Switch USE_MOCK to true to run the UI without any backend.
const isLocal = ["localhost", "127.0.0.1"].includes(window.location.hostname);

export const config = {
  API_BASE_URL: isLocal
    ? "http://localhost:8000/api"
    : "https://civic-api.redpebble-768b0df8.eastasia.azurecontainerapps.io/api",
  USE_MOCK: false,
  PUBLIC_REFRESH_SECONDS: 30,
};
