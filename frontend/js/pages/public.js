import { apiFetch } from "../api.js";
import { config } from "../../config.js";
import { escapeHtml, statusBadge, renderTimeline, renderSkeletonCards, renderEmptyState, STATUS_META } from "../ui.js";

let refreshTimer = null;
let tickTimer = null;

export function unmountPublic() {
  if (refreshTimer) clearInterval(refreshTimer);
  if (tickTimer) clearInterval(tickTimer);
  refreshTimer = null;
  tickTimer = null;
}

export async function renderPublicPage(container) {
  unmountPublic();
  let tickets = [];
  let stats = null;
  let lastUpdated = Date.now();
  let selectedCategory = "ALL";
  let selectedStatus = "ALL";
  const expanded = new Set();

  container.innerHTML = `
    <section class="space-y-6">
      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 class="text-2xl sm:text-3xl font-extrabold tracking-tight">Live Civic Issues</h1>
          <p class="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Public transparency board — no login required. Personal data is never shown.
          </p>
        </div>
        <div class="flex items-center gap-3">
          <span id="public-updated-label" class="text-xs font-medium text-slate-500 dark:text-slate-400">Updating...</span>
          <a href="#/report" class="inline-flex items-center justify-center px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold shadow-sm transition">
            + Report an Issue
          </a>
        </div>
      </div>

      <div id="public-stats" class="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div class="skeleton h-24 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"></div>
        <div class="skeleton h-24 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"></div>
        <div class="skeleton h-24 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"></div>
      </div>

      <div id="dept-stats-wrap" class="hidden bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5">
        <h2 class="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3">Department Resolution Summary</h2>
        <div id="dept-stats-grid" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"></div>
      </div>

      <div class="flex flex-col sm:flex-row gap-3">
        <select id="filter-category" aria-label="Filter by category"
          class="px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm">
          <option value="ALL">All Categories</option>
        </select>
        <select id="filter-status" aria-label="Filter by status"
          class="px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm">
          <option value="ALL">All Statuses</option>
          ${Object.entries(STATUS_META)
            .map(([k, v]) => `<option value="${k}">${escapeHtml(v.label)}</option>`)
            .join("")}
        </select>
      </div>

      <div id="public-ticket-list">${renderSkeletonCards(4)}</div>
    </section>
  `;

  const catSelect = container.querySelector("#filter-category");
  const statusSelect = container.querySelector("#filter-status");
  catSelect.onchange = () => {
    selectedCategory = catSelect.value;
    drawList();
  };
  statusSelect.onchange = () => {
    selectedStatus = statusSelect.value;
    drawList();
  };

  function drawStats() {
    if (!stats) return;
    container.querySelector("#public-stats").innerHTML = `
      <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs">
        <p class="text-xs font-semibold uppercase tracking-wider text-slate-500">Open Issues</p>
        <p class="text-3xl font-extrabold mt-1 text-brand-600">${stats.open}</p>
      </div>
      <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs">
        <p class="text-xs font-semibold uppercase tracking-wider text-slate-500">Closed Issues</p>
        <p class="text-3xl font-extrabold mt-1 text-emerald-600">${stats.closed}</p>
      </div>
      <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs">
        <p class="text-xs font-semibold uppercase tracking-wider text-slate-500">Avg Resolution Time</p>
        <p class="text-3xl font-extrabold mt-1">${stats.avg_resolution_days != null ? `${stats.avg_resolution_days}d` : "—"}</p>
      </div>
    `;

    if (stats.by_department?.length) {
      container.querySelector("#dept-stats-wrap").classList.remove("hidden");
      container.querySelector("#dept-stats-grid").innerHTML = stats.by_department
        .map(
          (d) => `
        <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between text-sm">
          <span class="font-semibold">${escapeHtml(d.department)}</span>
          <span class="text-xs text-slate-600 dark:text-slate-300">
            ${d.open} open · ${d.closed} closed · ${d.avg_resolution_days != null ? `${d.avg_resolution_days}d avg` : "—"}
          </span>
        </div>`
        )
        .join("");
    }
  }

  function drawList() {
    const filtered = tickets.filter((t) => {
      if (selectedCategory !== "ALL" && t.category !== selectedCategory) return false;
      if (selectedStatus !== "ALL" && t.status !== selectedStatus) return false;
      return true;
    });

    const listEl = container.querySelector("#public-ticket-list");
    if (!filtered.length) {
      listEl.innerHTML = renderEmptyState("No matching issues found", "Try adjusting your category or status filters.");
      return;
    }

    listEl.innerHTML = `
      <div class="space-y-3">
        ${filtered
          .map((t) => {
            const isOpen = expanded.has(t.ticket_id);
            return `
              <article class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xs">
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div class="space-y-1">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="text-xs font-bold uppercase tracking-wider text-brand-600 dark:text-brand-500">${escapeHtml(t.category)}</span>
                      ${statusBadge(t.status)}
                      <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                        ${t.report_count} ${t.report_count === 1 ? "report" : "reports"}
                      </span>
                    </div>
                    <h3 class="text-base font-bold text-slate-900 dark:text-white">${escapeHtml(t.title)}</h3>
                  </div>
                  <button type="button" data-toggle-id="${t.ticket_id}"
                    class="self-start sm:self-center px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 transition">
                    ${isOpen ? "Hide Timeline ▲" : "View Timeline ▼"}
                  </button>
                </div>
                ${
                  isOpen
                    ? `<div class="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">${renderTimeline(t.timeline)}</div>`
                    : ""
                }
              </article>
            `;
          })
          .join("")}
      </div>
    `;

    listEl.querySelectorAll("[data-toggle-id]").forEach((btn) => {
      btn.onclick = () => {
        const id = Number(btn.dataset.toggleId);
        if (expanded.has(id)) expanded.delete(id);
        else expanded.add(id);
        drawList();
      };
    });
  }

  async function loadData() {
    try {
      const [tRes, sRes] = await Promise.all([apiFetch("/public/tickets"), apiFetch("/public/stats")]);
      tickets = tRes.tickets || [];
      stats = sRes;
      lastUpdated = Date.now();

      const cats = [...new Set(tickets.map((t) => t.category))].sort();
      const prev = catSelect.value;
      catSelect.innerHTML =
        `<option value="ALL">All Categories</option>` +
        cats.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
      catSelect.value = cats.includes(prev) ? prev : "ALL";

      drawStats();
      drawList();
      updateTick();
    } catch (err) {
      container.querySelector("#public-ticket-list").innerHTML = renderEmptyState(
        "Unable to load live issues",
        err.message
      );
    }
  }

  function updateTick() {
    const el = container.querySelector("#public-updated-label");
    if (!el) return;
    const secs = Math.max(0, Math.floor((Date.now() - lastUpdated) / 1000));
    el.textContent = `Updated ${secs}s ago · auto-refreshes every ${config.PUBLIC_REFRESH_SECONDS}s`;
  }

  await loadData();
  refreshTimer = setInterval(loadData, config.PUBLIC_REFRESH_SECONDS * 1000);
  tickTimer = setInterval(updateTick, 1000);
}
