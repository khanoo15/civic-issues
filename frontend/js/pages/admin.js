import { apiFetch } from "../api.js";
import { escapeHtml, statusBadge, renderTimeline, renderSkeletonCards, renderEmptyState, openModal, showToast, STATUS_META } from "../ui.js";

export async function renderAdminPage(container) {
  let activeTab = "tickets";
  let deptFilter = "";
  let statusFilter = "";

  container.innerHTML = renderSkeletonCards(3);
  let departments = [], users = [], triage = [], categories = [], allTickets = [];

  async function loadAll() {
    try {
      const [dRes, uRes, tRes, cRes, allRes] = await Promise.all([
        apiFetch("/admin/departments"),
        apiFetch("/admin/users"),
        apiFetch("/admin/triage"),
        apiFetch("/categories"),
        apiFetch("/admin/tickets"),
      ]);
      departments = dRes.departments || [];
      users = uRes.users || [];
      triage = tRes.tickets || [];
      categories = cRes.categories || [];
      allTickets = allRes.tickets || [];
      draw();
    } catch (err) {
      container.innerHTML = renderEmptyState("Unable to load admin console", err.message);
    }
  }

  async function openAdminTicketModal(ticketId) {
    openModal(
      `Admin Inspector — Ticket #${ticketId}`,
      renderSkeletonCards(2),
      async (root, close) => {
        try {
          const res = await apiFetch(`/tickets/${ticketId}`);
          const t = res.ticket;
          const timeline = [
            ...(t.history || []).map((h) => ({ type: "status", status: h.new_status, note: h.note, visibility: h.visibility, timestamp: h.changed_at })),
            ...(t.handoffs || []).map((ho) => ({ type: "handoff", label: `Moved to ${ho.to_dept_name}`, note: ho.note, timestamp: ho.created_at })),
          ].sort((a, b) => a.timestamp.localeCompare(b.timestamp));

          root.querySelector("div > div:last-child").innerHTML = `
            <div class="space-y-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  ${statusBadge(t.status)}
                  <span class="text-xs font-bold text-brand-500">${escapeHtml(t.category_name)}</span>
                  <span class="text-xs text-slate-500">${t.report_count} reports</span>
                </div>
                <span class="text-xs text-slate-500">${escapeHtml(t.dept_name || "Unassigned")}</span>
              </div>

              <h4 class="text-lg font-extrabold">${escapeHtml(t.title)}</h4>
              <p class="text-sm text-slate-600 dark:text-slate-300">${escapeHtml(t.description)}</p>
              <div class="p-3 rounded-xl bg-stone-100 dark:bg-slate-900/70 text-xs space-y-1">
                <p><strong>Reporter:</strong> ${escapeHtml(t.citizen_name)} (${escapeHtml(t.citizen_email)})</p>
                <p><strong>Location:</strong> ${escapeHtml(t.address_text || "GPS")}${t.landmark ? ` · ${escapeHtml(t.landmark)}` : ""}</p>
              </div>

              ${
                t.photo_url || t.resolution_photo_url
                  ? `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      ${t.photo_url ? `<div><p class="text-xs font-semibold mb-1">Issue Photo</p><img src="${escapeHtml(t.photo_url)}" class="w-full max-h-48 object-cover rounded-xl" /></div>` : ""}
                      ${t.resolution_photo_url ? `<div><p class="text-xs font-semibold text-emerald-500 mb-1">Resolution Proof</p><img src="${escapeHtml(t.resolution_photo_url)}" class="w-full max-h-48 object-cover rounded-xl" /></div>` : ""}
                    </div>`
                  : ""
              }

              <!-- Change Status / Upload Resolution Proof -->
              <form id="adm-status-form" class="p-3.5 rounded-xl border border-stone-200 dark:border-slate-800 space-y-2.5">
                <p class="text-xs font-bold uppercase tracking-wider text-slate-500">Override Status &amp; Resolution Photo</p>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select id="adm-st-select" class="px-3 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold">
                    ${Object.entries(STATUS_META).map(([k, v]) => `<option value="${k}" ${k === t.status ? "selected" : ""}>${escapeHtml(v.label)}</option>`).join("")}
                  </select>
                  <input id="adm-st-note" type="text" placeholder="Status note..." class="px-3 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs" />
                </div>
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <input id="adm-res-photo" type="file" accept="image/jpeg,image/png" class="text-xs" />
                  <button type="submit" class="px-4 py-2 rounded-xl bg-brand-600 text-white text-xs font-semibold">Update Status</button>
                </div>
              </form>

              <!-- Reassign Dept -->
              <form id="adm-dept-form" class="flex flex-wrap gap-2 items-center">
                <select id="adm-dept-select" class="px-3 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs">
                  ${departments.map((d) => `<option value="${d.dept_id}" ${d.dept_id === t.current_dept_id ? "selected" : ""}>${escapeHtml(d.name)}</option>`).join("")}
                </select>
                <input id="adm-dept-note" type="text" required placeholder="Reassignment reason..." class="flex-1 px-3 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs" />
                <button type="submit" class="px-3.5 py-2 rounded-xl bg-amber-600 text-white text-xs font-semibold">Move Dept</button>
              </form>

              <!-- Scoped Admin Note -->
              <form id="adm-note-form" class="flex flex-wrap gap-2 items-center">
                <input id="adm-note-text" type="text" required placeholder="Add note..." class="flex-1 px-3 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs" />
                <select id="adm-note-vis" class="px-3 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold">
                  <option value="public">Visible: All (Public)</option>
                  <option value="dept">Visible: Department Only</option>
                  <option value="reporter">Visible: Reporter Only</option>
                </select>
                <button type="submit" class="px-3.5 py-2 rounded-xl bg-slate-800 dark:bg-slate-700 text-white text-xs font-semibold">Post Note</button>
              </form>

              <div class="flex justify-between items-center pt-2 border-t border-stone-200 dark:border-slate-800">
                <button type="button" id="adm-del-ticket" class="px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-500 border border-rose-500/40 hover:bg-rose-500/10">Delete Ticket</button>
              </div>

              <div>
                <h5 class="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">Full Timeline</h5>
                ${renderTimeline(timeline)}
              </div>
            </div>
          `;

          root.querySelector("#adm-status-form").onsubmit = async (e) => {
            e.preventDefault();
            const status = root.querySelector("#adm-st-select").value;
            const note = root.querySelector("#adm-st-note").value.trim();
            const file = root.querySelector("#adm-res-photo").files?.[0];
            try {
              if (file) {
                const fd = new FormData();
                fd.append("status", status);
                fd.append("note", note);
                fd.append("resolution_photo", file);
                await apiFetch(`/tickets/${ticketId}/status`, { method: "PATCH", body: fd });
              } else {
                await apiFetch(`/tickets/${ticketId}/status`, { method: "PATCH", body: JSON.stringify({ status, note }) });
              }
              showToast("Status updated", "success");
              close();
              loadAll();
            } catch (err) {
              showToast(err.message, "error");
            }
          };

          root.querySelector("#adm-dept-form").onsubmit = async (e) => {
            e.preventDefault();
            try {
              await apiFetch(`/tickets/${ticketId}/reassign`, {
                method: "POST",
                body: JSON.stringify({
                  dept_id: Number(root.querySelector("#adm-dept-select").value),
                  note: root.querySelector("#adm-dept-note").value.trim(),
                }),
              });
              showToast("Moved to new department", "success");
              close();
              loadAll();
            } catch (err) {
              showToast(err.message, "error");
            }
          };

          root.querySelector("#adm-note-form").onsubmit = async (e) => {
            e.preventDefault();
            try {
              await apiFetch(`/tickets/${ticketId}/notes`, {
                method: "POST",
                body: JSON.stringify({
                  note: root.querySelector("#adm-note-text").value.trim(),
                  visibility: root.querySelector("#adm-note-vis").value,
                }),
              });
              showToast("Note added", "success");
              openAdminTicketModal(ticketId);
            } catch (err) {
              showToast(err.message, "error");
            }
          };

          root.querySelector("#adm-del-ticket").onclick = async () => {
            if (!confirm(`Delete ticket #${ticketId}?`)) return;
            try {
              await apiFetch(`/tickets/${ticketId}`, { method: "DELETE" });
              close();
              showToast("Ticket deleted", "success");
              loadAll();
            } catch (err) {
              showToast(err.message, "error");
            }
          };
        } catch (err) {
          root.querySelector("div > div:last-child").innerHTML = renderEmptyState("Error", err.message);
        }
      },
      "max-w-2xl"
    );
  }

  function draw() {
    const tabs = [
      { id: "tickets", label: `All Tickets (${allTickets.length})` },
      { id: "triage", label: `Needs Triage (${triage.length})` },
      { id: "departments", label: `Departments (${departments.length})` },
      { id: "users", label: `Dept Users (${users.length})` },
      { id: "categories", label: `Categories (${categories.length})` },
    ];

    const filteredTickets = allTickets.filter((t) => {
      if (deptFilter && String(t.current_dept_id) !== deptFilter) return false;
      if (statusFilter && t.status !== statusFilter) return false;
      return true;
    });

    container.innerHTML = `
      <div class="space-y-6">
        <div>
          <h1 class="text-2xl sm:text-3xl font-extrabold">Super Admin Console</h1>
          <p class="text-sm text-slate-600 dark:text-slate-400">Full visibility across all departments, tickets, users, and routing.</p>
        </div>

        <div class="flex flex-wrap gap-2 border-b border-stone-200 dark:border-slate-800 pb-3">
          ${tabs
            .map(
              (tb) => `
            <button type="button" data-adm-tab="${tb.id}"
              class="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition ${
                activeTab === tb.id ? "bg-brand-600 text-white shadow-sm" : "text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/5"
              }">
              ${tb.label}
            </button>`
            )
            .join("")}
        </div>

        <!-- ALL TICKETS TAB -->
        <section class="${activeTab === "tickets" ? "" : "hidden"} space-y-4">
          <div class="flex flex-wrap gap-3">
            <select id="adm-filter-dept" class="px-3.5 py-2 rounded-xl bg-white dark:bg-[#0f172a] border border-stone-300 dark:border-slate-800 text-sm">
              <option value="">All Departments</option>
              ${departments.map((d) => `<option value="${d.dept_id}" ${deptFilter === String(d.dept_id) ? "selected" : ""}>${escapeHtml(d.name)}</option>`).join("")}
            </select>
            <select id="adm-filter-status" class="px-3.5 py-2 rounded-xl bg-white dark:bg-[#0f172a] border border-stone-300 dark:border-slate-800 text-sm">
              <option value="">All Statuses (Open &amp; Closed)</option>
              ${Object.entries(STATUS_META).map(([k, v]) => `<option value="${k}" ${statusFilter === k ? "selected" : ""}>${escapeHtml(v.label)}</option>`).join("")}
            </select>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
            ${
              filteredTickets.length
                ? filteredTickets
                    .map(
                      (t) => `
                  <div data-adm-open="${t.ticket_id}" class="dash-card p-4 cursor-pointer hover:border-brand-500 flex gap-3">
                    ${
                      t.resolution_photo_url || t.photo_url
                        ? `<img src="${escapeHtml(t.resolution_photo_url || t.photo_url)}" class="w-16 h-16 rounded-xl object-cover shrink-0" />`
                        : ""
                    }
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center justify-between gap-2">
                        <div class="flex items-center gap-1.5 flex-wrap">
                          ${statusBadge(t.status)}
                          <span class="text-xs font-semibold text-brand-500">${escapeHtml(t.dept_name || "Triage")}</span>
                        </div>
                        <span class="text-xs text-slate-500">#${t.ticket_id}</span>
                      </div>
                      <p class="font-bold text-sm mt-1 truncate">${escapeHtml(t.title)}</p>
                      <p class="text-xs text-slate-500 truncate">${escapeHtml(t.citizen_email)} · ${t.report_count} reports</p>
                    </div>
                  </div>`
                    )
                    .join("")
                : renderEmptyState("No matching tickets")
            }
          </div>
        </section>

        <!-- TRIAGE TAB -->
        <section class="${activeTab === "triage" ? "" : "hidden"} dash-card p-6 space-y-4">
          <h2 class="text-lg font-bold">Needs Triage (${triage.length})</h2>
          ${
            triage.length
              ? `<div class="space-y-3">
                  ${triage
                    .map(
                      (t) => `
                    <div class="p-4 rounded-xl border border-stone-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div class="flex items-center gap-2">${statusBadge(t.status)} <span class="text-xs text-slate-500">#${t.ticket_id}</span></div>
                        <p class="font-bold mt-1">${escapeHtml(t.title)}</p>
                        <p class="text-xs text-slate-500">Suggested dept: <strong>${escapeHtml(t.category_other_text || "None")}</strong></p>
                      </div>
                      <div class="flex items-center gap-2">
                        <select data-triage-select="${t.ticket_id}" class="px-3 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm">
                          ${departments.map((d) => `<option value="${d.dept_id}">${escapeHtml(d.name)}</option>`).join("")}
                        </select>
                        <button type="button" data-triage-assign="${t.ticket_id}" class="px-3.5 py-2 rounded-xl bg-brand-600 text-white text-xs font-semibold">Assign</button>
                      </div>
                    </div>`
                    )
                    .join("")}
                 </div>`
              : `<p class="text-sm text-slate-500">No tickets waiting for triage.</p>`
          }
        </section>

        <!-- DEPARTMENTS TAB -->
        <section class="${activeTab === "departments" ? "" : "hidden"} dash-card p-6 space-y-5">
          <h2 class="text-lg font-bold">Departments</h2>
          <form id="create-dept-form" class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input id="dept-name" type="text" required placeholder="Department name" class="px-3.5 py-2.5 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" />
            <input id="dept-email" type="email" required placeholder="contact@city.gov" class="px-3.5 py-2.5 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" />
            <button type="submit" class="px-4 py-2.5 rounded-xl bg-brand-600 text-white text-sm font-semibold">+ Add Department</button>
          </form>
          <div class="space-y-3">
            ${departments
              .map(
                (d) => `
              <div class="p-4 rounded-xl border border-stone-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div>
                  <p class="font-bold">${escapeHtml(d.name)}</p>
                  <p class="text-xs text-slate-500">${escapeHtml(d.contact_email)} · ${d.open_count ?? 0} open · ${d.closed_count ?? 0} closed</p>
                </div>
                <div class="flex gap-2">
                  <button type="button" data-edit-dept="${d.dept_id}" class="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 text-xs font-semibold">Edit</button>
                  <button type="button" data-del-dept="${d.dept_id}" class="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-500 text-xs font-semibold">Remove</button>
                </div>
              </div>`
              )
              .join("")}
          </div>
        </section>

        <!-- DEPARTMENT USERS TAB -->
        <section class="${activeTab === "users" ? "" : "hidden"} dash-card p-6 space-y-5">
          <h2 class="text-lg font-bold">Department Users (Staff &amp; Admins)</h2>
          <form id="create-user-form" class="grid grid-cols-1 sm:grid-cols-5 gap-3 items-center">
            <input id="u-name" type="text" required placeholder="Full name" class="px-3.5 py-2.5 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" />
            <input id="u-email" type="email" required placeholder="email@domain.com" class="px-3.5 py-2.5 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" />
            <select id="u-dept" required class="px-3.5 py-2.5 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm">
              ${departments.map((d) => `<option value="${d.dept_id}">${escapeHtml(d.name)}</option>`).join("")}
            </select>
            <select id="u-role" class="px-3.5 py-2.5 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm">
              <option value="staff">Staff</option>
              <option value="dept_admin">Dept Admin</option>
            </select>
            <button type="submit" class="px-4 py-2.5 rounded-xl bg-brand-600 text-white text-sm font-semibold">+ Add to Dept</button>
          </form>
          <div class="space-y-2">
            ${users
              .map(
                (u) => `
              <div class="p-3.5 rounded-xl border border-stone-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div>
                  <p class="font-bold">${escapeHtml(u.name)} <span class="text-xs font-semibold text-brand-500">(${escapeHtml(u.role)} · ${escapeHtml(u.dept_name || "None")})</span></p>
                  <p class="text-xs text-slate-500">${escapeHtml(u.email)}</p>
                </div>
                <div class="flex items-center gap-2">
                  <button type="button" data-edit-user="${u.user_id}" class="px-3 py-1.5 rounded-lg border border-stone-300 dark:border-slate-700 text-xs font-semibold">Edit</button>
                  <button type="button" data-del-user="${u.user_id}" class="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-500 text-xs font-semibold">Remove</button>
                </div>
              </div>`
              )
              .join("")}
          </div>
        </section>

        <!-- CATEGORIES TAB -->
        <section class="${activeTab === "categories" ? "" : "hidden"} dash-card p-6 space-y-4">
          <h2 class="text-lg font-bold">Categories Mapping</h2>
          <form id="create-cat-form" class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input id="cat-name" type="text" required placeholder="Category name" class="px-3.5 py-2.5 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" />
            <select id="cat-dept" class="px-3.5 py-2.5 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm">
              <option value="">None (Needs Triage)</option>
              ${departments.map((d) => `<option value="${d.dept_id}">${escapeHtml(d.name)}</option>`).join("")}
            </select>
            <button type="submit" class="px-4 py-2.5 rounded-xl bg-brand-600 text-white text-sm font-semibold">+ Add Category</button>
          </form>
          <div class="flex flex-wrap gap-2">
            ${categories
              .map(
                (c) => `
              <span class="px-3 py-1.5 rounded-xl bg-stone-100 dark:bg-slate-800 text-xs font-semibold">
                ${escapeHtml(c.name)} → <span class="text-brand-500">${escapeHtml(c.dept_name || "Triage")}</span>
              </span>`
              )
              .join("")}
          </div>
        </section>
      </div>
    `;

    container.querySelectorAll("[data-adm-tab]").forEach((btn) => {
      btn.onclick = () => {
        activeTab = btn.dataset.admTab;
        draw();
      };
    });

    container.querySelector("#adm-filter-dept").onchange = (e) => {
      deptFilter = e.target.value;
      draw();
    };
    container.querySelector("#adm-filter-status").onchange = (e) => {
      statusFilter = e.target.value;
      draw();
    };
    container.querySelectorAll("[data-adm-open]").forEach((card) => {
      card.onclick = () => openAdminTicketModal(Number(card.dataset.admOpen));
    });

    container.querySelectorAll("[data-triage-assign]").forEach((btn) => {
      btn.onclick = async () => {
        const tid = btn.dataset.triageAssign;
        const dept_id = Number(container.querySelector(`[data-triage-select="${tid}"]`).value);
        try {
          await apiFetch(`/tickets/${tid}/assign`, { method: "POST", body: JSON.stringify({ dept_id }) });
          showToast(`Ticket #${tid} assigned!`, "success");
          loadAll();
        } catch (err) {
          showToast(err.message, "error");
        }
      };
    });

    container.querySelector("#create-dept-form").onsubmit = async (e) => {
      e.preventDefault();
      const name = container.querySelector("#dept-name").value.trim();
      const contact_email = container.querySelector("#dept-email").value.trim();
      try {
        const res = await apiFetch("/admin/departments", {
          method: "POST",
          body: JSON.stringify({ name, contact_email }),
        });
        if (res.department?.dept_id) {
          await apiFetch("/admin/users", {
            method: "POST",
            body: JSON.stringify({
              name: `${name} Admin`,
              email: contact_email,
              dept_id: res.department.dept_id,
              role: "dept_admin",
            }),
          }).catch(() => {});
        }
        showToast("Department & admin user created!", "success");
        loadAll();
      } catch (err) {
        showToast(err.message, "error");
      }
    };

    container.querySelectorAll("[data-edit-dept]").forEach((btn) => {
      btn.onclick = () => {
        const d = departments.find((x) => x.dept_id === Number(btn.dataset.editDept));
        if (!d) return;
        openModal(
          `Edit Department: ${d.name}`,
          `
          <form id="ed-dept-form" class="space-y-4">
            <div><label class="block text-xs font-semibold mb-1">Name</label><input id="ed-d-name" type="text" required value="${escapeHtml(d.name)}" class="w-full px-3.5 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" /></div>
            <div><label class="block text-xs font-semibold mb-1">Contact Email</label><input id="ed-d-email" type="email" required value="${escapeHtml(d.contact_email)}" class="w-full px-3.5 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" /></div>
            <button type="submit" class="w-full py-2.5 rounded-xl bg-brand-600 text-white text-sm font-semibold">Save</button>
          </form>
          `,
          (root, close) => {
            root.querySelector("#ed-dept-form").onsubmit = async (e) => {
              e.preventDefault();
              const name = root.querySelector("#ed-d-name").value.trim();
              const contact_email = root.querySelector("#ed-d-email").value.trim();
              try {
                await apiFetch(`/admin/departments/${d.dept_id}`, {
                  method: "PATCH",
                  body: JSON.stringify({ name, contact_email }),
                });
                if (contact_email.toLowerCase() !== (d.contact_email || "").toLowerCase()) {
                  await apiFetch("/admin/users", {
                    method: "POST",
                    body: JSON.stringify({
                      name: `${name} Admin`,
                      email: contact_email,
                      dept_id: d.dept_id,
                      role: "dept_admin",
                    }),
                  }).catch(() => {});
                }
                close();
                showToast("Department updated!", "success");
                loadAll();
              } catch (err) {
                showToast(err.message, "error");
              }
            };
          }
        );
      };
    });

    container.querySelectorAll("[data-del-dept]").forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm("Remove this department? Open tickets will move to Triage.")) return;
        try {
          await apiFetch(`/admin/departments/${btn.dataset.delDept}`, { method: "DELETE" });
          showToast("Department removed", "success");
          loadAll();
        } catch (err) {
          showToast(err.message, "error");
        }
      };
    });

    container.querySelector("#create-user-form").onsubmit = async (e) => {
      e.preventDefault();
      try {
        await apiFetch("/admin/users", {
          method: "POST",
          body: JSON.stringify({
            name: container.querySelector("#u-name").value.trim(),
            email: container.querySelector("#u-email").value.trim(),
            dept_id: Number(container.querySelector("#u-dept").value),
            role: container.querySelector("#u-role").value,
          }),
        });
        showToast("User added to department!", "success");
        loadAll();
      } catch (err) {
        showToast(err.message, "error");
      }
    };

    container.querySelectorAll("[data-edit-user]").forEach((btn) => {
      btn.onclick = () => {
        const u = users.find((x) => x.user_id === Number(btn.dataset.editUser));
        if (!u) return;
        openModal(
          `Edit User: ${u.name}`,
          `
          <form id="ed-user-form" class="space-y-3">
            <div><label class="block text-xs font-semibold mb-1">Name</label><input id="ed-u-name" type="text" required value="${escapeHtml(u.name)}" class="w-full px-3.5 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" /></div>
            <div><label class="block text-xs font-semibold mb-1">Email</label><input id="ed-u-email" type="email" required value="${escapeHtml(u.email)}" class="w-full px-3.5 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" /></div>
            <div><label class="block text-xs font-semibold mb-1">Department</label><select id="ed-u-dept" class="w-full px-3.5 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm">${departments.map((d) => `<option value="${d.dept_id}" ${d.dept_id === u.dept_id ? "selected" : ""}>${escapeHtml(d.name)}</option>`).join("")}</select></div>
            <div><label class="block text-xs font-semibold mb-1">Role</label><select id="ed-u-role" class="w-full px-3.5 py-2 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"><option value="staff" ${u.role === "staff" ? "selected" : ""}>Staff</option><option value="dept_admin" ${u.role === "dept_admin" ? "selected" : ""}>Dept Admin</option></select></div>
            <button type="submit" class="w-full py-2.5 rounded-xl bg-brand-600 text-white text-sm font-semibold">Save</button>
          </form>
          `,
          (root, close) => {
            root.querySelector("#ed-user-form").onsubmit = async (e) => {
              e.preventDefault();
              try {
                await apiFetch(`/admin/users/${u.user_id}`, {
                  method: "PATCH",
                  body: JSON.stringify({
                    name: root.querySelector("#ed-u-name").value.trim(),
                    email: root.querySelector("#ed-u-email").value.trim(),
                    dept_id: Number(root.querySelector("#ed-u-dept").value),
                    role: root.querySelector("#ed-u-role").value,
                  }),
                });
                close();
                showToast("User updated!", "success");
                loadAll();
              } catch (err) {
                showToast(err.message, "error");
              }
            };
          }
        );
      };
    });

    container.querySelectorAll("[data-del-user]").forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm("Remove this user from their department?")) return;
        try {
          await apiFetch(`/admin/users/${btn.dataset.delUser}`, { method: "DELETE" });
          showToast("User removed", "success");
          loadAll();
        } catch (err) {
          showToast(err.message, "error");
        }
      };
    });

    container.querySelector("#create-cat-form").onsubmit = async (e) => {
      e.preventDefault();
      const deptVal = container.querySelector("#cat-dept").value;
      try {
        await apiFetch("/admin/categories", {
          method: "POST",
          body: JSON.stringify({
            name: container.querySelector("#cat-name").value.trim(),
            dept_id: deptVal ? Number(deptVal) : null,
          }),
        });
        showToast("Category created!", "success");
        loadAll();
      } catch (err) {
        showToast(err.message, "error");
      }
    };
  }

  await loadAll();
}
