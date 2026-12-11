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
const SECTION_ORDER = [
  "disputed",
  "submitted",
  "in_review",
  "in_queue",
  "in_progress",
  "resolved_pending",
  "closed",
];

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
  let activeTab = "queue";

  container.innerHTML = `
    <section class="space-y-5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-2xl font-extrabold">Department Priority Queue</h1>
          <p class="text-sm text-slate-600 dark:text-slate-400">Grouped by status and ordered by report priority.</p>
        </div>
        ${
          isDeptAdmin
            ? `<a href="#/dept/staff" class="px-4 py-2.5 rounded-xl border border-stone-300 dark:border-slate-700 text-sm font-semibold hover:bg-black/5 dark:hover:bg-white/5">👥 Manage Staff</a>`
            : ""
        }
      </div>

      ${
        isDeptAdmin
          ? `
        <div class="flex gap-2 border-b border-stone-200 dark:border-slate-800 pb-2">
          <button id="tab-queue" type="button" class="px-4 py-2 rounded-xl text-sm font-semibold bg-brand-600 text-white">All Sections</button>
          <button id="tab-disputed" type="button" class="px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/5">Disputed Tickets</button>
        </div>`
          : ""
      }

      <div id="dept-filter-row" class="flex items-center gap-3">
        <select id="dept-status-filter" class="px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#0f172a] border border-stone-300 dark:border-slate-800 text-sm">
          <option value="">All Statuses (Grouped)</option>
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
        listEl.innerHTML = renderEmptyState("No tickets in this queue", "Everything here is clear.");
        return;
      }

      const groups = {};
      tickets.forEach((t) => {
        (groups[t.status] = groups[t.status] || []).push(t);
      });

      const orderedKeys = [
        ...SECTION_ORDER.filter((k) => groups[k]?.length),
        ...Object.keys(groups).filter((k) => !SECTION_ORDER.includes(k)),
      ];

      listEl.innerHTML = `
        <div class="space-y-8">
          ${orderedKeys
            .map((st) => {
              const label = STATUS_META[st]?.label || st;
              const items = groups[st];
              return `
                <section class="space-y-3">
                  <div class="flex items-center justify-between border-b border-stone-200 dark:border-slate-800 pb-2">
                    <div class="flex items-center gap-2">
                      ${statusBadge(st)}
                      <h2 class="text-base font-extrabold">${escapeHtml(label)}</h2>
                    </div>
                    <span class="text-xs font-semibold text-slate-500">${items.length} ${items.length === 1 ? "ticket" : "tickets"}</span>
                  </div>
                  <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                    ${items
                      .map((t) => {
                        const thumb = t.resolution_photo_url || t.photo_url;
                        return `
                        <a href="#/dept/ticket/${t.ticket_id}" class="dash-card p-5 hover:border-brand-500 flex gap-4">
                          ${
                            thumb
                              ? `<img src="${escapeHtml(thumb)}" alt="Issue" class="w-16 h-16 rounded-xl object-cover shrink-0 border border-slate-700/30" />`
                              : ""
                          }
                          <div class="min-w-0 flex-1">
                            <div class="flex flex-wrap items-center justify-between gap-2">
                              <span class="px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-brand-50 dark:bg-brand-600/20 text-brand-700 dark:text-brand-400">
                                ${t.report_count} ${t.report_count === 1 ? "report" : "similar reports"}
                              </span>
                              <span class="text-xs text-slate-500">#${t.ticket_id}</span>
                            </div>
                            <h3 class="text-base font-bold mt-1.5 truncate">${escapeHtml(t.title)}</h3>
                            <p class="text-xs text-slate-500 mt-1 truncate">📍 ${escapeHtml(t.address_text || "GPS location")} ${t.landmark ? `· ${escapeHtml(t.landmark)}` : ""}</p>
                          </div>
                        </a>`;
                      })
                      .join("")}
                  </div>
                </section>
              `;
            })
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
      tabD.className = "px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/5";
      filterRow.classList.remove("hidden");
      loadQueue();
    };
    tabD.onclick = () => {
      activeTab = "disputed";
      tabD.className = "px-4 py-2 rounded-xl text-sm font-semibold bg-rose-600 text-white";
      tabQ.className = "px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/5";
      filterRow.classList.add("hidden");
      loadQueue();
    };
  }

  await loadQueue();
}

export async function renderDeptTicketDetail(container, ticketId) {
  const user = getUser();
  container.innerHTML = renderSkeletonCards(2);
  let ticket, departments, deptTickets;
  try {
    const [tRes, dRes, qRes] = await Promise.all([
      apiFetch(`/tickets/${ticketId}`),
      apiFetch("/admin/departments"),
      apiFetch("/dept/tickets"),
    ]);
    ticket = tRes.ticket;
    departments = (dRes.departments || []).filter((d) => d.dept_id !== ticket.current_dept_id);
    deptTickets = (qRes.tickets || []).filter((t) => t.ticket_id !== ticket.ticket_id && t.status !== "closed");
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
    ...(ticket.history || []).map((h) => ({ type: "status", status: h.new_status, note: h.note, visibility: h.visibility, timestamp: h.changed_at })),
    ...(ticket.handoffs || []).map((ho) => ({
      type: "handoff",
      label: `Moved to ${ho.to_dept_name}`,
      note: ho.note,
      timestamp: ho.created_at,
    })),
  ].sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  container.innerHTML = `
    <div class="max-w-3xl mx-auto space-y-6">
      <a href="#/dept" class="text-sm font-semibold text-brand-500 hover:underline">← Back to Department Queue</a>
      <div class="dash-card p-6 space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <span class="px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-brand-50 dark:bg-brand-600/20 text-brand-700 dark:text-brand-400">
              ${ticket.report_count} ${ticket.report_count === 1 ? "report" : "similar reports"}
            </span>
            ${statusBadge(ticket.status)}
          </div>
          <span class="text-xs text-slate-500">#${ticket.ticket_id}</span>
        </div>

        <h1 class="text-2xl font-extrabold">${escapeHtml(ticket.title)}</h1>
        <p class="text-sm text-slate-600 dark:text-slate-300">${escapeHtml(ticket.description)}</p>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm bg-stone-100 dark:bg-slate-900/70 p-4 rounded-xl border border-stone-200 dark:border-slate-800">
          <div>
            <span class="text-xs text-slate-500 block">Reporter</span>
            <strong>${escapeHtml(ticket.citizen_name || "Citizen")}</strong>
            <span class="block text-xs text-slate-500">${escapeHtml(ticket.citizen_email || "")}</span>
            <button type="button" id="btn-contact-reporter" class="mt-2 px-3 py-1.5 rounded-lg bg-brand-600/15 text-brand-500 text-xs font-semibold hover:bg-brand-600/25">
              ✉️ Contact Reporter
            </button>
          </div>
          <div>
            <span class="text-xs text-slate-500 block">Location</span>
            <strong>${escapeHtml(ticket.address_text || "GPS coordinates")}</strong>
            ${ticket.landmark ? `<span class="block text-xs text-slate-500">${escapeHtml(ticket.landmark)}</span>` : ""}
            ${
              mapsUrl
                ? `<a href="${mapsUrl}" target="_blank" rel="noopener noreferrer" class="inline-block mt-1 text-xs font-semibold text-brand-500 hover:underline">Open in Google Maps ↗</a>`
                : ""
            }
          </div>
        </div>

        ${
          ticket.photo_url || ticket.resolution_photo_url
            ? `<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                ${
                  ticket.photo_url
                    ? `<div><p class="text-xs font-semibold text-slate-500 mb-1">Citizen Photo</p><img src="${escapeHtml(ticket.photo_url)}" alt="Hazard photo" class="w-full max-h-72 rounded-xl border border-slate-700/40 object-cover" /></div>`
                    : ""
                }
                ${
                  ticket.resolution_photo_url
                    ? `<div><p class="text-xs font-semibold text-emerald-500 mb-1">Resolution Proof Photo</p><img src="${escapeHtml(ticket.resolution_photo_url)}" alt="Resolution proof" class="w-full max-h-72 rounded-xl border border-emerald-500/40 object-cover" /></div>`
                    : ""
                }
              </div>`
            : ""
        }

        <!-- Status Update + Resolution Proof -->
        <div class="pt-4 border-t border-stone-200 dark:border-slate-800 space-y-3">
          <h2 class="text-xs font-bold uppercase tracking-wider text-slate-500">Update Status &amp; Upload Resolution Proof</h2>
          <input id="status-note" type="text" placeholder="Optional progress note..."
            class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" />
          <div>
            <label class="block text-xs font-semibold text-slate-500 mb-1">Resolution Proof Photo (optional, JPG/PNG)</label>
            <input id="res-photo-input" type="file" accept="image/jpeg,image/png" class="text-xs" />
          </div>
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
              class="px-4 py-2.5 rounded-xl border border-amber-500/60 text-amber-500 hover:bg-amber-500/10 text-sm font-semibold transition">
              Hand over to another dept
            </button>
            ${
              deptTickets.length && ticket.status !== "closed"
                ? `<button type="button" id="btn-merge"
                    class="px-4 py-2.5 rounded-xl border border-cyan-500/60 text-cyan-500 hover:bg-cyan-500/10 text-sm font-semibold transition">
                    🔗 Merge Duplicate
                  </button>`
                : ""
            }
          </div>
        </div>

        <!-- Scoped Note Composer -->
        <form id="dept-note-form" class="pt-4 border-t border-stone-200 dark:border-slate-800 space-y-2.5">
          <h2 class="text-xs font-bold uppercase tracking-wider text-slate-500">Add Timeline Note</h2>
          <div class="flex flex-col sm:flex-row gap-2">
            <input id="dept-note-text" type="text" required placeholder="Write a note..."
              class="flex-1 px-3.5 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" />
            <select id="dept-note-vis" class="px-3 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold">
              <option value="public">Visible to Public</option>
              <option value="dept">Dept &amp; Admin Only</option>
              <option value="reporter">Reporter &amp; Admin Only</option>
            </select>
            <button type="submit" class="px-4 py-2 rounded-xl bg-slate-800 dark:bg-slate-700 text-white text-xs font-semibold">Post Note</button>
          </div>
        </form>
      </div>

      <div class="dash-card p-6">
        <h2 class="text-base font-bold mb-4">Timeline</h2>
        ${renderTimeline(timeline)}
      </div>
    </div>
  `;

  container.querySelectorAll("[data-next-status]").forEach((btn) => {
    btn.onclick = async () => {
      const status = btn.dataset.nextStatus;
      const note = container.querySelector("#status-note").value.trim();
      const file = container.querySelector("#res-photo-input").files?.[0];
      try {
        if (file) {
          const fd = new FormData();
          fd.append("status", status);
          fd.append("note", note);
          fd.append("resolution_photo", file);
          await apiFetch(`/tickets/${ticketId}/status`, { method: "PATCH", body: fd });
        } else {
          await apiFetch(`/tickets/${ticketId}/status`, {
            method: "PATCH",
            body: JSON.stringify({ status, note }),
          });
        }
        showToast(`Status updated to ${STATUS_META[status]?.label || status}`, "success");
        renderDeptTicketDetail(container, ticketId);
      } catch (err) {
        showToast(err.message, "error");
      }
    };
  });

  container.querySelector("#dept-note-form").onsubmit = async (e) => {
    e.preventDefault();
    const note = container.querySelector("#dept-note-text").value.trim();
    const visibility = container.querySelector("#dept-note-vis").value;
    try {
      await apiFetch(`/tickets/${ticketId}/notes`, {
        method: "POST",
        body: JSON.stringify({ note, visibility }),
      });
      showToast("Note posted!", "success");
      renderDeptTicketDetail(container, ticketId);
    } catch (err) {
      showToast(err.message, "error");
    }
  };

  container.querySelector("#btn-contact-reporter").onclick = () => {
    openModal(
      "Contact Reporter",
      `
      <form id="contact-form" class="space-y-4">
        <p class="text-xs text-slate-500">Send an email to <strong>${escapeHtml(ticket.citizen_email || "the reporter")}</strong> asking for clarification.</p>
        <textarea id="contact-msg" required rows="3" placeholder="e.g. Could you clarify the exact landmark? Our crew couldn't locate the issue."
          class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"></textarea>
        <button type="submit" class="w-full py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold">Send Email</button>
      </form>
      `,
      (root, close) => {
        root.querySelector("#contact-form").onsubmit = async (e) => {
          e.preventDefault();
          try {
            await apiFetch(`/tickets/${ticketId}/contact`, {
              method: "POST",
              body: JSON.stringify({ message: root.querySelector("#contact-msg").value.trim() }),
            });
            close();
            showToast("Email sent to reporter!", "success");
            renderDeptTicketDetail(container, ticketId);
          } catch (err) {
            showToast(err.message, "error");
          }
        };
      }
    );
  };

  const mergeBtn = container.querySelector("#btn-merge");
  if (mergeBtn) {
    mergeBtn.onclick = () => {
      openModal(
        `Merge Duplicate Into #${ticketId}`,
        `
        <form id="merge-form" class="space-y-4">
          <div>
            <label class="block text-xs font-semibold mb-1">Select Duplicate Ticket to Merge *</label>
            <select id="merge-src" required class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm">
              <option value="">Choose ticket...</option>
              ${deptTickets.map((t) => `<option value="${t.ticket_id}">#${t.ticket_id} — ${escapeHtml(t.title)} (${t.report_count} reports)</option>`).join("")}
            </select>
          </div>
          <div>
            <label class="block text-xs font-semibold mb-1">Merge Note (optional)</label>
            <input id="merge-note" type="text" placeholder="Same physical pothole" class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" />
          </div>
          <button type="submit" class="w-full py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-700 text-white text-sm font-semibold">Merge Into #${ticketId}</button>
        </form>
        `,
        (root, close) => {
          root.querySelector("#merge-form").onsubmit = async (e) => {
            e.preventDefault();
            try {
              await apiFetch(`/tickets/${ticketId}/merge`, {
                method: "POST",
                body: JSON.stringify({
                  source_ticket_id: Number(root.querySelector("#merge-src").value),
                  note: root.querySelector("#merge-note").value.trim(),
                }),
              });
              close();
              showToast("Tickets merged!", "success");
              renderDeptTicketDetail(container, ticketId);
            } catch (err) {
              showToast(err.message, "error");
            }
          };
        }
      );
    };
  }

  container.querySelector("#btn-handoff").onclick = () => {
    openModal(
      "Hand Over Ticket",
      `
      <form id="handoff-form" class="space-y-4">
        <div>
          <label class="block text-sm font-semibold mb-1">Target Department *</label>
          <select id="ho-dept" required class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950">
            <option value="">Select department...</option>
            ${departments.map((d) => `<option value="${d.dept_id}">${escapeHtml(d.name)}</option>`).join("")}
          </select>
        </div>
        <div>
          <label class="block text-sm font-semibold mb-1">Handoff Note *</label>
          <textarea id="ho-note" required rows="3" placeholder="Explain why this belongs to the target department..."
            class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950"></textarea>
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
  try {
    const res = await apiFetch("/dept/staff");
    staffList = res.staff || [];
  } catch (err) {
    container.innerHTML = renderEmptyState("Unable to load staff", err.message);
    return;
  }

  container.innerHTML = `
    <div class="max-w-3xl mx-auto space-y-6">
      <div class="flex items-center justify-between">
        <div>
          <a href="#/dept" class="text-xs font-semibold text-brand-500 hover:underline">← Back to Queue</a>
          <h1 class="text-2xl font-extrabold mt-1">Department Staff</h1>
        </div>
        <button id="add-staff-btn" type="button"
          class="px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold">
          + Add Staff
        </button>
      </div>
      <div class="space-y-3">
        ${
          staffList.length
            ? staffList
                .map(
                  (s) => `
              <div class="dash-card p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p class="font-bold">${escapeHtml(s.name)}</p>
                  <p class="text-xs text-slate-500">${escapeHtml(s.email)}</p>
                </div>
                <div class="flex items-center gap-2">
                  <button type="button" data-toggle-staff="${s.user_id}" data-active="${s.is_active ? 1 : 0}"
                    class="px-3.5 py-2 rounded-xl text-xs font-semibold border border-stone-300 dark:border-slate-700">
                    ${s.is_active ? "Deactivate" : "Reactivate"}
                  </button>
                  <button type="button" data-delete-staff="${s.user_id}"
                    class="px-3.5 py-2 rounded-xl text-xs font-semibold border border-rose-500/40 text-rose-500 hover:bg-rose-500/10">
                    Remove
                  </button>
                </div>
              </div>`
                )
                .join("")
            : renderEmptyState("No staff members yet")
        }
      </div>
    </div>
  `;

  container.querySelector("#add-staff-btn").onclick = () => {
    openModal(
      "Add Department Staff",
      `
      <form id="new-staff-form" class="space-y-4">
        <div>
          <label class="block text-sm font-semibold mb-1">Full Name *</label>
          <input id="st-name" type="text" required class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
        </div>
        <div>
          <label class="block text-sm font-semibold mb-1">Email *</label>
          <input id="st-email" type="email" required class="w-full px-3.5 py-2.5 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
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

  container.querySelectorAll("[data-delete-staff]").forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm("Remove this staff member from your department?")) return;
      try {
        await apiFetch(`/dept/staff/${btn.dataset.deleteStaff}`, { method: "DELETE" });
        showToast("Staff removed", "success");
        renderDeptStaffPage(container);
      } catch (err) {
        showToast(err.message, "error");
      }
    };
  });
}
