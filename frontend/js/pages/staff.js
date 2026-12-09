import { apiFetch } from "../api.js";
import { getUser } from "../auth.js";
import {
  escapeHtml,
  statusBadge,
  renderTimeline,
  renderSkeletonCards,
  renderEmptyState,
  openModal,
  showToast,
  STATUS_META,
} from "../ui.js";

const FORWARD_ORDER = ["submitted", "in_review", "in_queue", "in_progress", "resolved_pending"];

function getValidNextStatuses(currentStatus, role) {
  if (role === "dept_admin" && currentStatus === "disputed") {
    return ["in_progress"];
  }
  const idx = FORWARD_ORDER.indexOf(currentStatus);
  if (idx === -1) return [];
  return FORWARD_ORDER.slice(idx + 1);
}

export async function renderDeptQueuePage(container) {
  const user = getUser();
  const isDeptAdmin = user?.role === "dept_admin";
  let statusFilter = "";
  let activeTab = "queue"; // "queue" | "disputed"

  container.innerHTML = `
    <section class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-2xl font-extrabold">Department Priority Queue</h1>
          <p class="text-sm text-slate-600 dark:text-slate-400">Ordered by report count (highest priority first).</p>
        </div>
        <div class="flex items-center gap-2">
          ${
            isDeptAdmin
              ? `<a href="#/dept/staff" class="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold hover:bg-slate-100 dark:hover:bg-slate-800">Manage Staff</a>`
              : ""
          }
        </div>
      </div>

      ${
        isDeptAdmin
          ? `
        <div class="flex gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
          <button id="tab-queue" type="button" class="px-4 py-2 rounded-xl text-sm font-semibold bg-brand-600 text-white">All Queue</button>
          <button id="tab-disputed" type="button" class="px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">Disputed Tickets</button>
        </div>`
          : ""
      }

      <div id="dept-filter-row" class="flex items-center gap-3">
        <select id="dept-status-filter" class="px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm">
          <option value="">All Statuses</option>
          ${Object.entries(STATUS_META)
            .map(([k, v]) => `<option value="${k}">${escapeHtml(v.label)}</option>`)
            .join("")}
        </select>
      </div>

      <div id="dept-ticket-list">${renderSkeletonCards(4)}</div>
    </section>
  `;

  async function loadQueue() {
    const listEl = container.querySelector("#dept-ticket-list");
    listEl.innerHTML = renderSkeletonCards(3);
    const effectiveStatus = activeTab === "disputed" ? "disputed" : statusFilter;
    const qs = effectiveStatus ? `?status=${encodeURIComponent(effectiveStatus)}` : "";
    try {
      const res = await apiFetch(`/dept/tickets${qs}`);
      const tickets = res.tickets || [];
      if (!tickets.length) {
        listEl.innerHTML = renderEmptyState("No tickets in this queue", "Great job! Everything here is clear.");
        return;
      }
      listEl.innerHTML = `
        <div class="space-y-3">
          ${tickets
            .map(
              (t) => `
            <a href="#/dept/ticket/${t.ticket_id}" class="block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-brand-500 rounded-2xl p-5 transition">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-brand-50 dark:bg-brand-600/20 text-brand-700 dark:text-brand-100">
                    ${t.report_count} ${t.report_count === 1 ? "report" : "similar reports"}
                  </span>
                  ${statusBadge(t.status)}
                  <span class="text-xs font-semibold text-slate-500">${escapeHtml(t.category_name)}</span>
                </div>
                <span class="text-xs text-slate-500">#${t.ticket_id}</span>
              </div>
              <h3 class="text-base font-bold mt-2">${escapeHtml(t.title)}</h3>
              <p class="text-xs text-slate-500 mt-1">${escapeHtml(t.address_text || "GPS location provided")} ${t.landmark ? `· ${escapeHtml(t.landmark)}` : ""}</p>
            </a>`
            )
            .join("")}
        </div>
      `;
    } catch (err) {
      listEl.innerHTML = renderEmptyState("Error loading department queue", err.message);
    }
  }

  container.querySelector("#dept-status-filter").onchange = (e) => {
    statusFilter = e.target.value;
    loadQueue();
  };

  if (isDeptAdmin) {
    const tabQ = container.querySelector("#tab-queue");
    const tabD = container.querySelector("#tab-disputed");
    const filterRow = container.querySelector("#dept-filter-row");
    tabQ.onclick = () => {
      activeTab = "queue";
      tabQ.className = "px-4 py-2 rounded-xl text-sm font-semibold bg-brand-600 text-white";
      tabD.className = "px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800";
      filterRow.classList.remove("hidden");
      loadQueue();
    };
    tabD.onclick = () => {
      activeTab = "disputed";
      tabD.className = "px-4 py-2 rounded-xl text-sm font-semibold bg-rose-600 text-white";
      tabQ.className = "px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800";
      filterRow.classList.add("hidden");
      loadQueue();
    };
  }

  await loadQueue();
}

export async function renderDeptTicketDetail(container, ticketId) {
  const user = getUser();
  container.innerHTML = renderSkeletonCards(2);
  let ticket, departments;
  try {
    const [tRes, dRes] = await Promise.all([apiFetch(`/tickets/${ticketId}`), apiFetch("/admin/departments")]);
    ticket = tRes.ticket;
    departments = (dRes.departments || []).filter((d) => d.dept_id !== ticket.current_dept_id);
  } catch (err) {
    container.innerHTML = renderEmptyState("Unable to load ticket", err.message);
    return;
  }

  const nextStatuses = getValidNextStatuses(ticket.status, user?.role);
  const mapsUrl =
    ticket.latitude != null && ticket.longitude != null
      ? `https://www.google.com/maps?q=${ticket.latitude},${ticket.longitude}`
      : ticket.address_text
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ticket.address_text)}`
      : null;

  const timeline = [
    ...(ticket.history || []).map((h) => ({ type: "status", status: h.new_status, note: h.note, timestamp: h.changed_at })),
    ...(ticket.handoffs || []).map((ho) => ({
      type: "handoff",
      label: `Moved to ${ho.to_dept_name}`,
      note: ho.note,
      timestamp: ho.created_at,
    })),
  ].sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  container.innerHTML = `
    <div class="max-w-3xl mx-auto space-y-6">
      <a href="#/dept" class="text-sm font-semibold text-brand-600 hover:underline">← Back to Department Queue</a>
      <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <span class="px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-brand-50 dark:bg-brand-600/20 text-brand-700 dark:text-brand-100">
              ${ticket.report_count} ${ticket.report_count === 1 ? "report" : "similar reports"}
            </span>
            ${statusBadge(ticket.status)}
          </div>
          <span class="text-xs text-slate-500">#${ticket.ticket_id}</span>
        </div>

        <h1 class="text-2xl font-extrabold">${escapeHtml(ticket.title)}</h1>
        <p class="text-sm text-slate-700 dark:text-slate-300">${escapeHtml(ticket.description)}</p>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm bg-slate-50 dark:bg-slate-800/60 p-4 rounded-xl">
          <div>
            <span class="text-xs text-slate-500 block">Measurement</span>
            <strong>${ticket.measurement_value != null ? `${ticket.measurement_value} ${escapeHtml(ticket.measurement_unit || "")}` : "Not specified"}</strong>
          </div>
          <div>
            <span class="text-xs text-slate-500 block">Location</span>
            <strong>${escapeHtml(ticket.address_text || "GPS coordinates")}</strong>
            ${ticket.landmark ? `<span class="block text-xs text-slate-500">${escapeHtml(ticket.landmark)}</span>` : ""}
            ${
              mapsUrl
                ? `<a href="${mapsUrl}" target="_blank" rel="noopener noreferrer" class="inline-block mt-1 text-xs font-semibold text-brand-600 hover:underline">Open in Google Maps ↗</a>`
                : ""
            }
          </div>
        </div>

        ${
          ticket.photo_url
            ? `<img src="${escapeHtml(ticket.photo_url)}" alt="Hazard photo" class="max-h-80 rounded-xl border border-slate-200 dark:border-slate-700 object-cover" />`
            : ""
        }

        <div class="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <h2 class="text-sm font-bold uppercase tracking-wider text-slate-500">Update Status</h2>
          <input id="status-note" type="text" placeholder="Optional progress note..."
            class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" />
          <div class="flex flex-wrap gap-2">
            ${
              nextStatuses.length
                ? nextStatuses
                    .map(
                      (st) => `
                  <button type="button" data-next-status="${st}"
                    class="px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold transition">
                    Move to ${escapeHtml(STATUS_META[st]?.label || st)}
                  </button>`
                    )
                    .join("")
                : `<p class="text-xs text-slate-500">No further forward status actions available.</p>`
            }
            <button type="button" id="btn-handoff"
              class="px-4 py-2.5 rounded-xl border border-amber-500 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-sm font-semibold transition">
              Hand over to another department
            </button>
          </div>
        </div>
      </div>

      <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
        <h2 class="text-base font-bold mb-4">Timeline</h2>
        ${renderTimeline(timeline)}
      </div>
    </div>
  `;

  container.querySelectorAll("[data-next-status]").forEach((btn) => {
    btn.onclick = async () => {
      const status = btn.dataset.nextStatus;
      const note = container.querySelector("#status-note").value.trim();
      try {
        await apiFetch(`/tickets/${ticketId}/status`, {
          method: "PATCH",
          body: JSON.stringify({ status, note }),
        });
        showToast(`Status updated to ${STATUS_META[status]?.label || status}`, "success");
        renderDeptTicketDetail(container, ticketId);
      } catch (err) {
        showToast(err.message, "error");
      }
    };
  });

  container.querySelector("#btn-handoff").onclick = () => {
    openModal(
      "Hand Over Ticket",
      `
      <form id="handoff-form" class="space-y-4">
        <div>
          <label class="block text-sm font-semibold mb-1">Target Department *</label>
          <select id="ho-dept" required class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
            <option value="">Select department...</option>
            ${departments.map((d) => `<option value="${d.dept_id}">${escapeHtml(d.name)}</option>`).join("")}
          </select>
        </div>
        <div>
          <label class="block text-sm font-semibold mb-1">Handoff Note *</label>
          <textarea id="ho-note" required rows="3" placeholder="Explain why this belongs to the target department..."
            class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"></textarea>
        </div>
        <button type="submit" class="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold">
          Confirm Handoff
        </button>
      </form>
      `,
      (root, close) => {
        root.querySelector("#handoff-form").onsubmit = async (e) => {
          e.preventDefault();
          const dept_id = Number(root.querySelector("#ho-dept").value);
          const note = root.querySelector("#ho-note").value.trim();
          try {
            await apiFetch(`/tickets/${ticketId}/reassign`, {
              method: "POST",
              body: JSON.stringify({ dept_id, note }),
            });
            close();
            showToast("Ticket handed over successfully.", "success");
            window.location.hash = "#/dept";
          } catch (err) {
            showToast(err.message, "error");
          }
        };
      }
    );
  };
}

export async function renderDeptStaffPage(container) {
  container.innerHTML = renderSkeletonCards(2);
  let staffList = [];
  let canAddStaff = false;
  try {
    const res = await apiFetch("/dept/staff");
    staffList = res.staff || [];
    canAddStaff = Boolean(res.can_add_staff);
  } catch (err) {
    container.innerHTML = renderEmptyState("Unable to load staff", err.message);
    return;
  }

  container.innerHTML = `
    <div class="max-w-3xl mx-auto space-y-6">
      <div class="flex items-center justify-between">
        <div>
          <a href="#/dept" class="text-xs font-semibold text-brand-600 hover:underline">← Back to Queue</a>
          <h1 class="text-2xl font-extrabold mt-1">Department Staff</h1>
        </div>
        <button id="add-staff-btn" type="button" ${canAddStaff ? "" : "disabled"}
          class="px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 text-white text-sm font-semibold">
          + Add Staff
        </button>
      </div>
      ${
        !canAddStaff
          ? `<div class="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
               Adding new staff is disabled for your account. Contact a Super Admin to enable <strong>can_add_staff</strong>.
             </div>`
          : ""
      }
      <div class="space-y-3">
        ${
          staffList.length
            ? staffList
                .map(
                  (s) => `
              <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
                <div>
                  <p class="font-bold">${escapeHtml(s.name)}</p>
                  <p class="text-xs text-slate-500">${escapeHtml(s.email)}</p>
                </div>
                <button type="button" data-toggle-staff="${s.user_id}" data-active="${s.is_active ? 1 : 0}"
                  class="px-3.5 py-2 rounded-xl text-xs font-semibold border ${
                    s.is_active
                      ? "border-rose-300 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      : "border-emerald-300 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                  }">
                  ${s.is_active ? "Deactivate" : "Reactivate"}
                </button>
              </div>`
                )
                .join("")
            : renderEmptyState("No staff members yet")
        }
      </div>
    </div>
  `;

  if (canAddStaff) {
    container.querySelector("#add-staff-btn").onclick = () => {
      openModal(
        "Add Department Staff",
        `
        <form id="new-staff-form" class="space-y-4">
          <div>
            <label class="block text-sm font-semibold mb-1">Full Name *</label>
            <input id="st-name" type="text" required class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label class="block text-sm font-semibold mb-1">Email *</label>
            <input id="st-email" type="email" required class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <button type="submit" class="w-full py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-semibold">Create Staff</button>
        </form>
        `,
        (root, close) => {
          root.querySelector("#new-staff-form").onsubmit = async (e) => {
            e.preventDefault();
            try {
              await apiFetch("/dept/staff", {
                method: "POST",
                body: JSON.stringify({
                  name: root.querySelector("#st-name").value.trim(),
                  email: root.querySelector("#st-email").value.trim(),
                }),
              });
              close();
              showToast("Staff member added!", "success");
              renderDeptStaffPage(container);
            } catch (err) {
              showToast(err.message, "error");
            }
          };
        }
      );
    };
  }

  container.querySelectorAll("[data-toggle-staff]").forEach((btn) => {
    btn.onclick = async () => {
      const id = btn.dataset.toggleStaff;
      const isActive = btn.dataset.active === "1";
      try {
        await apiFetch(`/dept/staff/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ is_active: !isActive }),
        });
        showToast(isActive ? "Staff deactivated" : "Staff reactivated", "success");
        renderDeptStaffPage(container);
      } catch (err) {
        showToast(err.message, "error");
      }
    };
  });
}
