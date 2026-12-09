import { config } from "../config.js";
import { mockRequest } from "../mock.js";
import { getToken, clearSession } from "./auth.js";
import { showToast } from "./ui.js";

export async function apiFetch(path, options = {}) {
  if (config.USE_MOCK) {
    return mockRequest(path, options);
  }

  const headers = new Headers(options.headers || {});
  const token = getToken();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (!(options.body instanceof FormData) && options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const resp = await fetch(`${config.API_BASE_URL}${path}`, {
    ...options,
    headers,
  });

  const data = await resp.json().catch(() => ({}));

  if (resp.status === 401) {
    clearSession();
    showToast(data.error || "Session expired. Please sign in.", "error");
    window.location.hash = "#/login";
    throw new Error(data.error || "Unauthorized");
  }

  if (resp.status === 403) {
    showToast(data.error || "You do not have permission for this action.", "error");
    throw new Error(data.error || "Forbidden");
  }

  if (!resp.ok) {
    const msg = data.error || `Request failed (${resp.status})`;
    throw new Error(msg);
  }

  return data;
}
