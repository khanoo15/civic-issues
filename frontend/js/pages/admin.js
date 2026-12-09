import { apiFetch } from "../api.js";
import { escapeHtml, statusBadge, renderSkeletonCards, renderEmptyState, showToast } from "../ui.js";

export async function renderAdminPage(container) {
  container.innerHTML = renderSkeletonCards(3);
  let departments = [], deptAdmins = [], triage = [], categories = [];
  try {
    const [dRes, daRes, tRes, cRes] = await Promise.all([
      apiFetch("/admin/departments"),
      apiFetch("/admin/dept-admins"),
      apiFetch("/admin/triage"),
      apiFetch("/categories"),
    ]);
    departments = dRes.departments || [];
    deptAdmins = daRes.dept_admins || [];
    triage = tRes.tickets || [];
    categories = cRes.categories || [];
  } catch (err) {
    container.innerHTML = renderEmptyState("Unable to load admin console", err.message);
    return;
  }

  container.innerHTML = `
    <div class="space-y-8">
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold">Super Admin Console</h1>
        <p class="text-sm text-slate-600 dark:text-slate-400">Manage triage queue, departments, department admins, and categories.</p>
      </div>

      <!-- 1. Needs Triage Queue -->
      <section class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <h2 class="text-lg font-bold">Needs Triage (${triage.length})</h2>
        ${
          triage.length
            ? `<div class="space-y-3">
                ${triage
                  .map(
                    (t) => `
                  <div class="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div class="flex items-center gap-2">${statusBadge(t.status)} <span class="text-xs font-semibold text-slate-500">#${t.ticket_id}</span></div>
                      <p class="font-bold mt-1">${escapeHtml(t.title)}</p>
                      <p class="text-xs text-slate-500">Suggested dept: <strong>${escapeHtml(t.category_other_text || "None")}</strong></p>
                    </div>
                    <div class="flex items-center gap-2">
                      <select data-triage-select="${t.ticket_id}" class="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm">
                        ${departments.map((d) => `<option value="${d.dept_id}">${escapeHtml(d.name)}</option>`).join("")}
                      </select>
                      <button type="button" data-triage-assign="${t.ticket_id}" class="px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold">
                        Assign
                      </button>
                    </div>
                  </div>`
                  )
                  .join("")}
               </div>`
            : `<p class="text-sm text-slate-500">No tickets waiting for triage.</p>`
        }
      </section>

      <!-- 2. Departments -->
      <section class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <h2 class="text-lg font-bold">Departments</h2>
        <form id="create-dept-form" class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input id="dept-name" type="text" required placeholder="Department name" class="px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" />
          <input id="dept-email" type="email" required placeholder="contact@city.gov" class="px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" />
          <button type="submit" class="px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold">+ Add Department</button>
        </form>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          ${departments
            .map(
              (d) => `
            <div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 text-sm">
              <p class="font-bold">${escapeHtml(d.name)}</p>
              <p class="text-xs text-slate-500">${escapeHtml(d.contact_email)}</p>
            </div>`
            )
            .join("")}
        </div>
      </section>

      <!-- 3. Department Admins -->
      <section class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <h2 class="text-lg font-bold">Department Admins</h2>
        <form id="create-da-form" class="grid grid-cols-1 sm:grid-cols-5 gap-3 items-center">
          <input id="da-name" type="text" required placeholder="Full name" class="px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" />
          <input id="da-email" type="email" required placeholder="admin@city.gov" class="px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" />
          <select id="da-dept" required class="px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm">
            ${departments.map((d) => `<option value="${d.dept_id}">${escapeHtml(d.name)}</option>`).join("")}
          </select>
          <label class="flex items-center gap-2 text-xs font-semibold">
            <input id="da-can-add" type="checkbox" checked class="w-4 h-4 rounded" /> Can add staff
          </label>
          <button type="submit" class="px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold">+ Add Admin</button>
        </form>
        <div class="space-y-2">
          ${deptAdmins
            .map(
              (a) => `
            <div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-sm">
              <div>
                <p class="font-bold">${escapeHtml(a.name)} <span class="text-xs font-normal text-slate-500">(${escapeHtml(a.dept_name || "No dept")})</span></p>
                <p class="text-xs text-slate-500">${escapeHtml(a.email)}</p>
              </div>
              <div class="flex items-center gap-3">
                <label class="flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                  <input type="checkbox" data-da-can-add="${a.user_id}" ${a.can_add_staff ? "checked" : ""} class="w-4 h-4 rounded" />
                  can_add_staff
                </label>
                <button type="button" data-da-active="${a.user_id}" data-is-active="${a.is_active ? 1 : 0}"
                  class="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700">
                  ${a.is_active ? "Deactivate" : "Activate"}
                </button>
              </div>
            </div>`
            )
            .join("")}
        </div>
      </section>

      <!-- 4. Categories -->
      <section class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <h2 class="text-lg font-bold">Categories Mapping</h2>
        <form id="create-cat-form" class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input id="cat-name" type="text" required placeholder="Category name" class="px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" />
          <select id="cat-dept" class="px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm">
            <option value="">None (Needs Triage)</option>
            ${departments.map((d) => `<option value="${d.dept_id}">${escapeHtml(d.name)}</option>`).join("")}
          </select>
          <button type="submit" class="px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold">+ Add Category</button>
        </form>
        <div class="flex flex-wrap gap-2">
          ${categories
            .map(
              (c) => `
            <span class="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold">
              ${escapeHtml(c.name)} → <span class="text-brand-600 dark:text-brand-500">${escapeHtml(c.dept_name || "Triage")}</span>
            </span>`
            )
            .join("")}
        </div>
      </section>
    </div>
  `;

  container.querySelectorAll("[data-triage-assign]").forEach((btn) => {
    btn.onclick = async () => {
      const tid = btn.dataset.triageAssign;
      const dept_id = Number(container.querySelector(`[data-triage-select="${tid}"]`).value);
      try {
        await apiFetch(`/tickets/${tid}/assign`, { method: "POST", body: JSON.stringify({ dept_id }) });
        showToast(`Ticket #${tid} assigned!`, "success");
        renderAdminPage(container);
      } catch (err) {
        showToast(err.message, "error");
      }
    };
  });

  container.querySelector("#create-dept-form").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await apiFetch("/admin/departments", {
        method: "POST",
        body: JSON.stringify({
          name: container.querySelector("#dept-name").value.trim(),
          contact_email: container.querySelector("#dept-email").value.trim(),
        }),
      });
      showToast("Department created!", "success");
      renderAdminPage(container);
    } catch (err) {
      showToast(err.message, "error");
    }
  };

  container.querySelector("#create-da-form").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await apiFetch("/admin/dept-admins", {
        method: "POST",
        body: JSON.stringify({
          name: container.querySelector("#da-name").value.trim(),
          email: container.querySelector("#da-email").value.trim(),
          dept_id: Number(container.querySelector("#da-dept").value),
          can_add_staff: container.querySelector("#da-can-add").checked,
        }),
      });
      showToast("Department admin created!", "success");
      renderAdminPage(container);
    } catch (err) {
      showToast(err.message, "error");
    }
  };

  container.querySelectorAll("[data-da-can-add]").forEach((cb) => {
    cb.onchange = async () => {
      try {
        await apiFetch(`/admin/dept-admins/${cb.dataset.daCanAdd}`, {
          method: "PATCH",
          body: JSON.stringify({ can_add_staff: cb.checked }),
        });
        showToast("Updated can_add_staff permission", "success");
      } catch (err) {
        showToast(err.message, "error");
        renderAdminPage(container);
      }
    };
  });

  container.querySelectorAll("[data-da-active]").forEach((btn) => {
    btn.onclick = async () => {
      const isActive = btn.dataset.isActive === "1";
      try {
        await apiFetch(`/admin/dept-admins/${btn.dataset.daActive}`, {
          method: "PATCH",
          body: JSON.stringify({ is_active: !isActive }),
        });
        showToast("Updated admin status", "success");
        renderAdminPage(container);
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
      renderAdminPage(container);
    } catch (err) {
      showToast(err.message, "error");
    }
  };
}
