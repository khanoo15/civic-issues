import { apiFetch } from "../api.js";
import { isLoggedIn, getUser } from "../auth.js";
import { config } from "../../config.js";
import {
  escapeHtml,
  statusBadge,
  renderTimeline,
  renderSkeletonCards,
  renderEmptyState,
  formatDateTime,
  formatDistance,
  openModal,
  showToast,
  STATUS_META,
} from "../ui.js";

let refreshTimer = null;
let tickTimer = null;

export function unmountPublic() {
  if (refreshTimer) clearInterval(refreshTimer);
  if (tickTimer) clearInterval(tickTimer);
  refreshTimer = null;
  tickTimer = null;
}

function buildStatusDonutSvg(tickets) {
  const counts = {};
  tickets.forEach((t) => {
    counts[t.status] = (counts[t.status] || 0) + 1;
  });
  const total = tickets.length || 1;
  const r = 42;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  const segments = Object.entries(counts)
    .map(([st, cnt]) => {
      const len = (cnt / total) * circ;
      const color = STATUS_META[st]?.color || "#64748b";
      const seg = `<circle cx="54" cy="54" r="${r}" fill="transparent" stroke="${color}" stroke-width="14"
        stroke-dasharray="${len.toFixed(2)} ${circ.toFixed(2)}" stroke-dashoffset="-${offset.toFixed(2)}" />`;
      offset += len;
      return seg;
    })
    .join("");

  const legend = Object.entries(counts)
    .slice(0, 5)
    .map(([st, cnt]) => {
      const meta = STATUS_META[st] || { label: st, color: "#64748b" };
      return `
        <div class="flex items-center justify-between text-xs gap-2">
          <span class="flex items-center gap-1.5 truncate">
            <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${meta.color}"></span>
            <span class="truncate">${escapeHtml(meta.label)}</span>
          </span>
          <span class="font-bold">${cnt}</span>
        </div>`;
    })
    .join("");

  return `
    <div class="flex items-center gap-4">
      <div class="relative w-[108px] h-[108px] shrink-0">
        <svg viewBox="0 0 108 108" class="-rotate-90 w-full h-full">
          <circle cx="54" cy="54" r="${r}" fill="transparent" stroke="currentColor" stroke-opacity="0.1" stroke-width="14" />
          ${segments}
        </svg>
        <div class="absolute inset-0 flex flex-col items-center justify-center">
          <span class="text-xl font-extrabold">${tickets.length}</span>
          <span class="text-[10px] uppercase tracking-wider text-slate-500">Total</span>
        </div>
      </div>
      <div class="flex-1 space-y-1.5 min-w-0">${legend || '<p class="text-xs text-slate-500">No data</p>'}</div>
    </div>
  `;
}

export async function renderPublicPage(container) {
  unmountPublic();
  let tickets = [];
  let stats = null;
  let lastUpdated = Date.now();
  let selectedCategory = "ALL";
  let selectedStatus = "ALL";
  let sortMode = "recent";
  let userLat = null;
  let userLon = null;
  let searchQuery = (document.getElementById("global-search")?.value || "").trim().toLowerCase();

  const userRole = getUser()?.role;
  const canCitizenReport = !isLoggedIn() || userRole === "citizen";

  container.innerHTML = `
    <section class="space-y-6">
      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 class="text-2xl sm:text-3xl font-extrabold tracking-tight">Live Civic Dashboard</h1>
          <p id="public-updated-label" class="text-xs font-medium text-slate-500 dark:text-slate-400 mt-1">Loading live feed...</p>
        </div>
        ${
          canCitizenReport
            ? `<a href="#/report" class="inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold shadow-lg shadow-brand-600/25 transition">
                + Report an Issue
              </a>`
            : ""
        }
      </div>

      <!-- KPI + Donut Row -->
      <div id="public-kpi-row" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div class="skeleton dash-card h-28"></div>
        <div class="skeleton dash-card h-28"></div>
        <div class="skeleton dash-card h-28"></div>
        <div class="skeleton dash-card h-28"></div>
      </div>

      <!-- Clickable Department Cards -->
      <div id="dept-stats-wrap" class="hidden dash-card p-5">
        <div class="flex items-center justify-between mb-3">
          <h2 class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Departments</h2>
        </div>
        <div id="dept-stats-grid" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"></div>
      </div>

      <!-- Controls Bar -->
      <div class="flex flex-wrap items-center gap-3">
        <select id="sort-select" aria-label="Sort issues"
          class="px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#0f172a] border border-stone-300 dark:border-slate-800 text-sm font-medium">
          <option value="recent">Sort: Most Recent</option>
          <option value="reports">Sort: Most Reported</option>
          <option value="nearby">Sort: Nearby My Location</option>
        </select>
        <select id="filter-category" aria-label="Filter by category"
          class="px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#0f172a] border border-stone-300 dark:border-slate-800 text-sm font-medium">
          <option value="ALL">All Categories</option>
        </select>
        <select id="filter-status" aria-label="Filter by status"
          class="px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#0f172a] border border-stone-300 dark:border-slate-800 text-sm font-medium">
          <option value="ALL">All Statuses</option>
          ${Object.entries(STATUS_META)
            .map(([k, v]) => `<option value="${k}">${escapeHtml(v.label)}</option>`)
            .join("")}
        </select>
      </div>

      <div id="public-ticket-list">${renderSkeletonCards(4)}</div>
    </section>
  `;

  const searchInput = document.getElementById("global-search");
  if (searchInput) {
    searchInput.oninput = () => {
      searchQuery = searchInput.value.trim().toLowerCase();
      drawList();
    };
  }

  const sortSelect = container.querySelector("#sort-select");
  const catSelect = container.querySelector("#filter-category");
  const statusSelect = container.querySelector("#filter-status");

  sortSelect.onchange = () => {
    sortMode = sortSelect.value;
    if (sortMode === "nearby" && (userLat == null || userLon == null)) {
      if (!navigator.geolocation) {
        showToast("Geolocation is not supported by your browser.", "error");
        sortMode = "recent";
        sortSelect.value = "recent";
        return;
      }
      showToast("Detecting your location...", "info");
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          userLat = pos.coords.latitude;
          userLon = pos.coords.longitude;
          loadData();
        },
        () => {
          showToast("Location access denied. Showing most recent issues.", "error");
          sortMode = "recent";
          sortSelect.value = "recent";
        }
      );
      return;
    }
    loadData();
  };

  catSelect.onchange = () => {
    selectedCategory = catSelect.value;
    drawList();
  };
  statusSelect.onchange = () => {
    selectedStatus = statusSelect.value;
    drawList();
  };

  async function openDepartmentModal(deptId, deptName) {
    openModal(
      `${deptName} — Issues Overview`,
      renderSkeletonCards(2),
      async (root) => {
        try {
          const data = await apiFetch(`/public/departments/${deptId}/issues`);
          const unresolved = data.unresolved || [];
          const resolved = data.resolved_last_3_months || [];

          const groupByCat = (list) => {
            const groups = {};
            list.forEach((item) => {
              (groups[item.category] = groups[item.category] || []).push(item);
            });
            return Object.entries(groups);
          };

          const renderGrouped = (list, emptyText) => {
            if (!list.length) return `<p class="text-sm text-slate-500 py-4">${escapeHtml(emptyText)}</p>`;
            return groupByCat(list)
              .map(
                ([cat, items]) => `
                <div class="mb-4">
                  <h4 class="text-xs font-bold uppercase tracking-wider text-brand-500 mb-2">${escapeHtml(cat)} (${items.length})</h4>
                  <div class="space-y-2">
                    ${items
                      .map(
                        (it) => `
                      <div class="p-3 rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-900/60 flex items-start justify-between gap-3">
                        <div class="min-w-0">
                          <div class="flex items-center gap-2 flex-wrap">
                            ${statusBadge(it.status)}
                            <span class="text-xs font-semibold text-slate-500">${it.report_count} reports</span>
                          </div>
                          <p class="font-bold text-sm mt-1">${escapeHtml(it.title)}</p>
                          <p class="text-xs text-slate-500 mt-0.5">${escapeHtml(it.address_text || "Location on file")}</p>
                        </div>
                        ${
                          it.resolution_photo_url || it.photo_url
                            ? `<img src="${escapeHtml(it.resolution_photo_url || it.photo_url)}" alt="Issue" class="w-14 h-14 rounded-lg object-cover shrink-0 border border-slate-700/40" />`
                            : ""
                        }
                      </div>`
                      )
                      .join("")}
                  </div>
                </div>`
              )
              .join("");
          };

          root.querySelector("div > div:last-child").innerHTML = `
            <div class="space-y-4">
              <div class="flex gap-2 border-b border-stone-200 dark:border-slate-800 pb-2">
                <button type="button" id="dm-tab-open" class="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-brand-600 text-white">
                  Unresolved (${unresolved.length})
                </button>
                <button type="button" id="dm-tab-res" class="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-slate-500 hover:bg-black/5 dark:hover:bg-white/5">
                  Resolved (Last 3 Months: ${resolved.length})
                </button>
              </div>
              <div id="dm-open-panel">${renderGrouped(unresolved, "No unresolved issues in this department.")}</div>
              <div id="dm-res-panel" class="hidden">${renderGrouped(resolved, "No resolved issues in the past 3 months.")}</div>
            </div>
          `;

          const btnOpen = root.querySelector("#dm-tab-open");
          const btnRes = root.querySelector("#dm-tab-res");
          const pOpen = root.querySelector("#dm-open-panel");
          const pRes = root.querySelector("#dm-res-panel");

          btnOpen.onclick = () => {
            btnOpen.className = "px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-brand-600 text-white";
            btnRes.className = "px-3.5 py-1.5 rounded-xl text-xs font-semibold text-slate-500 hover:bg-black/5 dark:hover:bg-white/5";
            pOpen.classList.remove("hidden");
            pRes.classList.add("hidden");
          };
          btnRes.onclick = () => {
            btnRes.className = "px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 text-white";
            btnOpen.className = "px-3.5 py-1.5 rounded-xl text-xs font-semibold text-slate-500 hover:bg-black/5 dark:hover:bg-white/5";
            pRes.classList.remove("hidden");
            pOpen.classList.add("hidden");
          };
        } catch (err) {
          root.querySelector("div > div:last-child").innerHTML = renderEmptyState("Unable to load department issues", err.message);
        }
      },
      "max-w-2xl"
    );
  }

  function openIssueModal(t) {
    const distLabel = formatDistance(t.distance_meters);
    openModal(
      `#${t.ticket_id} — ${t.category}`,
      `
      <div class="space-y-4">
        <div class="flex flex-wrap items-center gap-2">
          ${statusBadge(t.status)}
          <span class="px-2.5 py-0.5 rounded-full text-xs font-bold bg-brand-50 dark:bg-brand-600/20 text-brand-700 dark:text-brand-400">
            ${t.report_count} ${t.report_count === 1 ? "report" : "reports"}
          </span>
          <span class="text-xs text-slate-500">${escapeHtml(t.dept_name || "")}</span>
          ${distLabel ? `<span class="text-xs font-semibold text-cyan-500">📍 ${escapeHtml(distLabel)}</span>` : ""}
        </div>

        <h4 class="text-xl font-extrabold">${escapeHtml(t.title)}</h4>
        <p class="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">${escapeHtml(t.description || "No description provided.")}</p>

        <div class="p-3.5 rounded-xl bg-stone-100 dark:bg-slate-900/80 border border-stone-200 dark:border-slate-800 text-xs space-y-1">
          <p><strong>Location:</strong> ${escapeHtml(t.address_text || "Reported via GPS")}</p>
          ${t.landmark ? `<p><strong>Landmark:</strong> ${escapeHtml(t.landmark)}</p>` : ""}
          <p><strong>Posted:</strong> ${escapeHtml(formatDateTime(t.created_at))}</p>
        </div>

        ${
          t.photo_url || t.resolution_photo_url
            ? `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                ${
                  t.photo_url
                    ? `<div><p class="text-xs font-semibold text-slate-500 mb-1">Reported Photo</p><img src="${escapeHtml(t.photo_url)}" alt="Reported issue" class="w-full max-h-56 object-cover rounded-xl border border-slate-700/40" /></div>`
                    : ""
                }
                ${
                  t.resolution_photo_url
                    ? `<div><p class="text-xs font-semibold text-emerald-500 mb-1">Resolution Proof</p><img src="${escapeHtml(t.resolution_photo_url)}" alt="Resolution proof" class="w-full max-h-56 object-cover rounded-xl border border-emerald-500/40" /></div>`
                    : ""
                }
              </div>`
            : ""
        }

        ${
          t.status !== "closed" && canCitizenReport
            ? `<div class="pt-2">
                <button type="button" id="modal-me-too"
                  class="w-full py-3 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold shadow-lg shadow-brand-600/20 transition">
                  + Report Same Issue (Increases Priority &amp; Subscribes to Updates)
                </button>
              </div>`
            : ""
        }

        <div class="pt-3 border-t border-stone-200 dark:border-slate-800">
          <h5 class="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">Timeline</h5>
          ${renderTimeline(t.timeline)}
        </div>
      </div>
      `,
      (root, close) => {
        const btn = root.querySelector("#modal-me-too");
        if (btn) {
          btn.onclick = async () => {
            if (!isLoggedIn()) {
              sessionStorage.setItem("cp_pending_coreport", String(t.ticket_id));
              close();
              showToast("Please sign in with your email to co-report this issue.", "info");
              window.location.hash = "#/login";
              return;
            }
            btn.disabled = true;
            btn.textContent = "Submitting...";
            try {
              const res = await apiFetch(`/tickets/${t.ticket_id}/me-too`, { method: "POST" });
              showToast(`Added your report! Total reports: ${res.report_count}`, "success");
              close();
              loadData();
            } catch (err) {
              showToast(err.message, "error");
              btn.disabled = false;
              btn.textContent = "+ Report Same Issue (Increases Priority & Subscribes to Updates)";
            }
          };
        }
      },
      "max-w-2xl"
    );
  }

  function drawStats() {
    if (!stats) return;
    container.querySelector("#public-kpi-row").innerHTML = `
      <div class="dash-card p-5 flex flex-col justify-between">
        <p class="text-xs font-bold uppercase tracking-wider text-slate-500">Open Issues</p>
        <p class="text-3xl font-extrabold text-brand-500 mt-2">${stats.open}</p>
        <p class="text-xs text-slate-500 mt-1">Active across departments</p>
      </div>
      <div class="dash-card p-5 flex flex-col justify-between">
        <p class="text-xs font-bold uppercase tracking-wider text-slate-500">Resolved &amp; Closed</p>
        <p class="text-3xl font-extrabold text-emerald-500 mt-2">${stats.closed}</p>
        <p class="text-xs text-slate-500 mt-1">Verified complete</p>
      </div>
      <div class="dash-card p-5 flex flex-col justify-between">
        <p class="text-xs font-bold uppercase tracking-wider text-slate-500">Avg Resolution Time</p>
        <p class="text-3xl font-extrabold text-cyan-500 mt-2">${stats.avg_resolution_days != null ? `${stats.avg_resolution_days}d` : "—"}</p>
        <p class="text-xs text-slate-500 mt-1">From submission to close</p>
      </div>
      <div class="dash-card p-4">
        <p class="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">Status Distribution</p>
        ${buildStatusDonutSvg(tickets)}
      </div>
    `;

    if (stats.by_department?.length) {
      container.querySelector("#dept-stats-wrap").classList.remove("hidden");
      container.querySelector("#dept-stats-grid").innerHTML = stats.by_department
        .filter((d) => d.dept_id != null)
        .map(
          (d) => `
        <button type="button" data-dept-id="${d.dept_id}" data-dept-name="${escapeHtml(d.department)}"
          class="text-left p-3.5 rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-900/60 hover:border-brand-500 transition flex items-center justify-between gap-2">
          <div>
            <p class="font-bold text-sm">${escapeHtml(d.department)}</p>
            <p class="text-xs text-slate-500 mt-0.5">${d.open} open · ${d.closed} closed · ${d.avg_resolution_days != null ? `${d.avg_resolution_days}d avg` : "—"}</p>
          </div>
          <span class="text-xs font-semibold text-brand-500">View →</span>
        </button>`
        )
        .join("");

      container.querySelectorAll("[data-dept-id]").forEach((btn) => {
        btn.onclick = () => openDepartmentModal(Number(btn.dataset.deptId), btn.dataset.deptName);
      });
    }
  }

  function drawList() {
    const filtered = tickets.filter((t) => {
      if (selectedCategory !== "ALL" && t.category !== selectedCategory) return false;
      if (selectedStatus !== "ALL" && t.status !== selectedStatus) return false;
      if (searchQuery) {
        const hay = `${t.title} ${t.description || ""} ${t.address_text || ""} ${t.landmark || ""} ${t.category} ${t.dept_name || ""}`.toLowerCase();
        if (!hay.includes(searchQuery)) return false;
      }
      return true;
    });

    const listEl = container.querySelector("#public-ticket-list");
    if (!filtered.length) {
      listEl.innerHTML = renderEmptyState("No matching issues found", "Try adjusting your search or filters.");
      return;
    }

    listEl.innerHTML = `
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        ${filtered
          .map((t) => {
            const distLabel = formatDistance(t.distance_meters);
            const thumb = t.resolution_photo_url || t.photo_url;
            return `
              <article data-open-ticket="${t.ticket_id}"
                class="dash-card p-5 cursor-pointer hover:border-brand-500 flex flex-col justify-between gap-4">
                <div class="flex gap-4">
                  ${
                    thumb
                      ? `<img src="${escapeHtml(thumb)}" alt="Issue preview" class="w-20 h-20 rounded-xl object-cover shrink-0 border border-slate-700/30" />`
                      : ""
                  }
                  <div class="min-w-0 flex-1 space-y-1.5">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="text-xs font-bold uppercase tracking-wider text-brand-500">${escapeHtml(t.category)}</span>
                      ${statusBadge(t.status)}
                      <span class="px-2 py-0.5 rounded-full text-xs font-bold bg-slate-200/70 dark:bg-slate-800">${t.report_count} ${t.report_count === 1 ? "report" : "reports"}</span>
                    </div>
                    <h3 class="text-base font-bold leading-snug">${escapeHtml(t.title)}</h3>
                    <p class="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">${escapeHtml(t.description || "")}</p>
                  </div>
                </div>
                <div class="flex items-center justify-between gap-2 pt-3 border-t border-stone-200/70 dark:border-slate-800/80 text-xs text-slate-500">
                  <span class="truncate">📍 ${escapeHtml(t.address_text || "GPS location")}${distLabel ? ` · ${escapeHtml(distLabel)}` : ""}</span>
                  <span class="font-semibold text-brand-500 shrink-0">${canCitizenReport ? "Details &amp; Report →" : "View Details →"}</span>
                </div>
              </article>
            `;
          })
          .join("")}
      </div>
    `;

    listEl.querySelectorAll("[data-open-ticket]").forEach((card) => {
      card.onclick = () => {
        const id = Number(card.dataset.openTicket);
        const ticket = tickets.find((x) => x.ticket_id === id);
        if (ticket) openIssueModal(ticket);
      };
    });
  }

  async function loadData() {
    try {
      let url = `/public/tickets?sort=${encodeURIComponent(sortMode)}`;
      if (sortMode === "nearby" && userLat != null && userLon != null) {
        url += `&lat=${encodeURIComponent(userLat)}&lon=${encodeURIComponent(userLon)}`;
      }
      const [tRes, sRes] = await Promise.all([apiFetch(url), apiFetch("/public/stats")]);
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

      const pendingId = sessionStorage.getItem("cp_pending_coreport");
      if (pendingId && isLoggedIn()) {
        sessionStorage.removeItem("cp_pending_coreport");
        if (canCitizenReport) {
          const target = tickets.find((x) => x.ticket_id === Number(pendingId));
          if (target) {
            openIssueModal(target);
            showToast("Signed in! Click '+ Report Same Issue' below to submit.", "info");
          }
        }
      }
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
