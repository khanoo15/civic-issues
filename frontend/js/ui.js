export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export const STATUS_META = {
  submitted: { label: "Submitted", color: "#64748b", cls: "bg-slate-200/80 text-slate-800 dark:bg-slate-800 dark:text-slate-300" },
  in_review: { label: "In Review", color: "#0ea5e9", cls: "bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-300" },
  in_queue: { label: "In Queue", color: "#6366f1", cls: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-300" },
  in_progress: { label: "In Progress", color: "#f59e0b", cls: "bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300" },
  resolved_pending: { label: "Marked Resolved", color: "#14b8a6", cls: "bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-300" },
  closed: { label: "Closed", color: "#10b981", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300" },
  disputed: { label: "Admin Review", color: "#f43f5e", cls: "bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-300" },
  needs_triage: { label: "Needs Triage", color: "#a855f7", cls: "bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-300" },
};

export function statusBadge(status) {
  const meta = STATUS_META[status] || { label: status, cls: "bg-slate-100 text-slate-700" };
  return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${meta.cls}">${escapeHtml(meta.label)}</span>`;
}

export function formatDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function formatDistance(meters) {
  if (meters == null) return null;
  if (meters < 1000) return `${meters} m away`;
  return `${(meters / 1000).toFixed(1)} km away`;
}

export function daysUntilAutoClose(resolvedAtIso) {
  if (!resolvedAtIso) return 7;
  const res = new Date(resolvedAtIso).getTime();
  const deadline = res + 7 * 86400000;
  const remaining = Math.ceil((deadline - Date.now()) / 86400000);
  return Math.max(0, remaining);
}

export function renderTimeline(items = []) {
  if (!items.length) {
    return `<p class="text-sm text-slate-500 dark:text-slate-400">No timeline events yet.</p>`;
  }
  return `
    <ol class="timeline-line space-y-4 pl-6">
      ${items
        .map((ev) => {
          const isHandoff = ev.type === "handoff";
          const dotColor = isHandoff ? "bg-amber-500" : "bg-brand-500";
          const stKey = ev.status || ev.new_status;
          const title = isHandoff
            ? escapeHtml(ev.label || `Moved to ${ev.to_dept_name || "another dept"}`)
            : STATUS_META[stKey]?.label || escapeHtml(stKey);
          const visTag =
            ev.visibility && ev.visibility !== "public"
              ? `<span class="ml-1.5 text-[10px] uppercase px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300">${escapeHtml(ev.visibility)}</span>`
              : "";
          const note = ev.note ? `<p class="text-xs text-slate-600 dark:text-slate-400 mt-0.5">${escapeHtml(ev.note)}</p>` : "";
          const ts = formatDateTime(ev.timestamp || ev.changed_at || ev.created_at);
          return `
            <li class="relative">
              <span class="absolute -left-6 top-1.5 w-3.5 h-3.5 rounded-full ${dotColor} ring-4 ring-white dark:ring-[#0a1122]"></span>
              <div class="flex flex-wrap items-baseline justify-between gap-2">
                <span class="text-sm font-semibold">${title}${visTag}</span>
                <time class="text-xs text-slate-500 dark:text-slate-400">${escapeHtml(ts)}</time>
              </div>
              ${note}
            </li>
          `;
        })
        .join("")}
    </ol>
  `;
}

export function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const colors = {
    success: "bg-emerald-600 text-white",
    error: "bg-rose-600 text-white",
    info: "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900",
  };
  const el = document.createElement("div");
  el.className = `px-4 py-3 rounded-xl shadow-lg text-sm font-medium flex items-center justify-between gap-3 ${colors[type] || colors.info}`;
  el.innerHTML = `<span>${escapeHtml(message)}</span><button type="button" class="opacity-80 hover:opacity-100 font-bold">✕</button>`;
  el.querySelector("button").onclick = () => el.remove();
  container.appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

export function renderSkeletonCards(count = 4) {
  return `
    <div class="space-y-3">
      ${Array.from({ length: count })
        .map(
          () => `
        <div class="skeleton dash-card p-5">
          <div class="h-4 w-32 bg-slate-200 dark:bg-slate-800 rounded mb-3"></div>
          <div class="h-5 w-3/4 bg-slate-200 dark:bg-slate-800 rounded mb-2"></div>
          <div class="h-3 w-48 bg-slate-200 dark:bg-slate-800 rounded"></div>
        </div>`
        )
        .join("")}
    </div>
  `;
}

export function renderEmptyState(title, subtitle = "") {
  return `
    <div class="text-center py-12 px-4 dash-card">
      <p class="text-base font-semibold">${escapeHtml(title)}</p>
      ${subtitle ? `<p class="text-sm text-slate-500 dark:text-slate-400 mt-1">${escapeHtml(subtitle)}</p>` : ""}
    </div>
  `;
}

export function openModal(title, bodyHtml, onMount, maxWidthClass = "max-w-lg") {
  const root = document.getElementById("modal-root");
  root.innerHTML = `
    <div class="dash-card ${maxWidthClass} w-full p-6 my-auto max-h-[90vh] overflow-y-auto">
      <div class="flex items-center justify-between mb-4 pb-3 border-b border-stone-200 dark:border-slate-800">
        <h3 class="text-lg font-bold">${escapeHtml(title)}</h3>
        <button id="modal-close" type="button" class="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10">✕</button>
      </div>
      <div>${bodyHtml}</div>
    </div>
  `;
  root.classList.remove("hidden");
  const close = () => {
    root.classList.add("hidden");
    root.innerHTML = "";
  };
  root.querySelector("#modal-close").onclick = close;
  root.onclick = (e) => {
    if (e.target === root) close();
  };
  if (onMount) onMount(root, close);
}
