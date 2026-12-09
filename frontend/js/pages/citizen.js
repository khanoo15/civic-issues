import { apiFetch } from "../api.js";
import {
  escapeHtml,
  statusBadge,
  renderTimeline,
  renderSkeletonCards,
  renderEmptyState,
  daysUntilAutoClose,
  showToast,
} from "../ui.js";

export async function renderReportPage(container) {
  container.innerHTML = `<div class="max-w-2xl mx-auto">${renderSkeletonCards(2)}</div>`;
  let categories = [];
  try {
    const res = await apiFetch("/categories");
    categories = res.categories || [];
  } catch (err) {
    container.innerHTML = renderEmptyState("Could not load categories", err.message);
    return;
  }

  container.innerHTML = `
    <div class="max-w-2xl mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-sm">
      <h1 class="text-2xl font-extrabold">Report a Civic Issue</h1>
      <p class="text-sm text-slate-600 dark:text-slate-400 mt-1">
        Provide accurate details and location so the right department can respond quickly.
      </p>

      <form id="report-form" class="mt-6 space-y-5">
        <div>
          <label for="cat-select" class="block text-sm font-semibold mb-1.5">Category *</label>
          <select id="cat-select" name="category_id" required
            class="w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
            <option value="">Select a category...</option>
            ${categories.map((c) => `<option value="${c.category_id}" data-other="${c.dept_id == null}">${escapeHtml(c.name)}</option>`).join("")}
          </select>
        </div>

        <div id="other-dept-wrap" class="hidden">
          <label for="other-dept" class="block text-sm font-semibold mb-1.5">Suggest a department *</label>
          <input id="other-dept" name="category_other_text" type="text" placeholder="e.g. Parks & Forestry, Animal Control"
            class="w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
        </div>

        <div>
          <label for="issue-title" class="block text-sm font-semibold mb-1.5">Short Title *</label>
          <input id="issue-title" name="title" type="text" required maxlength="160" placeholder="e.g. Deep pothole near Main & 4th"
            class="w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
        </div>

        <div>
          <label for="issue-desc" class="block text-sm font-semibold mb-1.5">Description *</label>
          <textarea id="issue-desc" name="description" required rows="3" placeholder="Describe the hazard and severity..."
            class="w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"></textarea>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label for="m-val" class="block text-sm font-semibold mb-1.5">Measurement (optional)</label>
            <input id="m-val" name="measurement_value" type="number" step="any" min="0" placeholder="e.g. 50"
              class="w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950" />
          </div>
          <div>
            <label for="m-unit" class="block text-sm font-semibold mb-1.5">Unit</label>
            <select id="m-unit" name="measurement_unit"
              class="w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950">
              <option value="">None</option>
              <option value="cm">cm</option>
              <option value="m">m</option>
              <option value="sq m">sq m</option>
              <option value="count">count</option>
            </select>
          </div>
        </div>

        <div class="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-sm font-semibold">Location *</span>
            <button type="button" id="geo-btn"
              class="px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold transition">
              📍 Use my current location
            </button>
          </div>
          <p id="geo-status" class="text-xs text-slate-500 dark:text-slate-400">Use GPS or enter a manual address below.</p>
          <input type="hidden" name="latitude" id="lat-input" />
          <input type="hidden" name="longitude" id="lon-input" />
          <input id="addr-input" name="address_text" type="text" placeholder="Street address or intersection"
            class="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" />
          <input id="landmark-input" name="landmark" type="text" placeholder="Nearby landmark (optional)"
            class="w-full px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm" />
        </div>

        <div>
          <label for="photo-input" class="block text-sm font-semibold mb-1.5">Photo (optional, JPG/PNG, max 5 MB)</label>
          <input id="photo-input" name="photo" type="file" accept="image/jpeg,image/png"
            class="block w-full text-sm text-slate-500 file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:bg-brand-50 file:text-brand-700 hover:file:bg-brand-100" />
          <img id="photo-preview" alt="Selected photo preview" class="hidden mt-3 max-h-56 rounded-xl border border-slate-200 dark:border-slate-700 object-cover" />
        </div>

        <button type="submit" id="submit-ticket-btn"
          class="w-full py-3.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-bold shadow-sm transition">
          Submit Issue Report
        </button>
      </form>
    </div>
  `;

  const catSelect = container.querySelector("#cat-select");
  const otherWrap = container.querySelector("#other-dept-wrap");
  const otherInput = container.querySelector("#other-dept");
  catSelect.onchange = () => {
    const isOther = catSelect.selectedOptions[0]?.dataset.other === "true";
    otherWrap.classList.toggle("hidden", !isOther);
    otherInput.required = isOther;
  };

  container.querySelector("#geo-btn").onclick = () => {
    const status = container.querySelector("#geo-status");
    if (!navigator.geolocation) {
      status.textContent = "Geolocation is not supported by your browser.";
      return;
    }
    status.textContent = "Detecting location...";
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        container.querySelector("#lat-input").value = pos.coords.latitude.toFixed(6);
        container.querySelector("#lon-input").value = pos.coords.longitude.toFixed(6);
        status.textContent = `GPS captured: ${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`;
      },
      () => {
        status.textContent = "Could not get GPS location. Please enter a manual address.";
      }
    );
  };

  const photoInput = container.querySelector("#photo-input");
  const preview = container.querySelector("#photo-preview");
  photoInput.onchange = () => {
    const file = photoInput.files?.[0];
    if (!file) {
      preview.classList.add("hidden");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showToast("Photo must be under 5 MB.", "error");
      photoInput.value = "";
      preview.classList.add("hidden");
      return;
    }
    preview.src = URL.createObjectURL(file);
    preview.classList.remove("hidden");
  };

  container.querySelector("#report-form").onsubmit = async (e) => {
    e.preventDefault();
    const lat = container.querySelector("#lat-input").value;
    const addr = container.querySelector("#addr-input").value.trim();
    if (!lat && !addr) {
      showToast("Please capture GPS location or enter an address.", "error");
      return;
    }
    const btn = container.querySelector("#submit-ticket-btn");
    btn.disabled = true;
    btn.textContent = "Submitting...";
    try {
      const formData = new FormData(e.target);
      const res = await apiFetch("/tickets", { method: "POST", body: formData });
      showToast(
        res.duplicate_of
          ? `Report linked to existing issue #${res.duplicate_of} (priority increased)!`
          : `Issue #${res.ticket.ticket_id} submitted!`,
        "success"
      );
      window.location.hash = "#/my-tickets";
    } catch (err) {
      showToast(err.message, "error");
      btn.disabled = false;
      btn.textContent = "Submit Issue Report";
    }
  };
}

export async function renderMyTicketsPage(container) {
  container.innerHTML = `
    <div class="space-y-5">
      <div class="flex items-center justify-between">
        <h1 class="text-2xl font-extrabold">My Reported Issues</h1>
        <a href="#/report" class="px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold">+ New Report</a>
      </div>
      <div id="my-tickets-list">${renderSkeletonCards(3)}</div>
    </div>
  `;

  try {
    const res = await apiFetch("/tickets/mine");
    const tickets = res.tickets || [];
    const listEl = container.querySelector("#my-tickets-list");
    if (!tickets.length) {
      listEl.innerHTML = renderEmptyState("You haven't reported any issues yet", "Click '+ New Report' to submit your first issue.");
      return;
    }
    listEl.innerHTML = `
      <div class="space-y-3">
        ${tickets
          .map(
            (t) => `
          <a href="#/ticket/${t.ticket_id}" class="block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-brand-500 rounded-2xl p-5 transition">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <span class="text-xs font-bold uppercase text-brand-600">${escapeHtml(t.category_name)}</span>
                ${statusBadge(t.status)}
              </div>
              <span class="text-xs text-slate-500">#${t.ticket_id}</span>
            </div>
            <h3 class="text-base font-bold mt-1.5">${escapeHtml(t.title)}</h3>
            <p class="text-sm text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">${escapeHtml(t.description)}</p>
          </a>`
          )
          .join("")}
      </div>
    `;
  } catch (err) {
    container.querySelector("#my-tickets-list").innerHTML = renderEmptyState("Error loading tickets", err.message);
  }
}

export async function renderCitizenTicketDetail(container, ticketId) {
  container.innerHTML = renderSkeletonCards(2);
  let ticket;
  try {
    const res = await apiFetch(`/tickets/${ticketId}`);
    ticket = res.ticket;
  } catch (err) {
    container.innerHTML = renderEmptyState("Unable to load ticket", err.message);
    return;
  }

  const timeline = [
    ...(ticket.history || []).map((h) => ({ type: "status", status: h.new_status, note: h.note, timestamp: h.changed_at })),
    ...(ticket.handoffs || []).map((ho) => ({
      type: "handoff",
      label: `Moved to ${ho.to_dept_name}`,
      note: ho.note,
      timestamp: ho.created_at,
    })),
  ].sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  const isPending = ticket.status === "resolved_pending";
  const remainingDays = daysUntilAutoClose(ticket.resolved_at || ticket.updated_at);

  container.innerHTML = `
    <div class="max-w-3xl mx-auto space-y-6">
      <a href="#/my-tickets" class="text-sm font-semibold text-brand-600 hover:underline">← Back to My Tickets</a>
      <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <span class="text-xs font-bold uppercase text-brand-600">${escapeHtml(ticket.category_name)}</span>
            ${statusBadge(ticket.status)}
          </div>
          <span class="text-xs text-slate-500">Ticket #${ticket.ticket_id}</span>
        </div>
        <h1 class="text-2xl font-extrabold">${escapeHtml(ticket.title)}</h1>
        <p class="text-sm text-slate-700 dark:text-slate-300">${escapeHtml(ticket.description)}</p>
        ${
          ticket.photo_url
            ? `<img src="${escapeHtml(ticket.photo_url)}" alt="Issue photo" class="max-h-72 rounded-xl border border-slate-200 dark:border-slate-700 object-cover" />`
            : ""
        }
        ${
          isPending
            ? `
          <div class="p-4 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <p class="text-sm font-bold text-teal-900 dark:text-teal-200">Department marked this issue as resolved.</p>
              <span class="text-xs font-semibold px-2.5 py-1 rounded-full bg-teal-100 dark:bg-teal-900 text-teal-800 dark:text-teal-200">
                Auto-closes in ${remainingDays} ${remainingDays === 1 ? "day" : "days"}
              </span>
            </div>
            <textarea id="confirm-note" rows="2" placeholder="Optional note for accept; required if not complete..."
              class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"></textarea>
            <div class="flex flex-wrap gap-3">
              <button type="button" id="btn-accept" class="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold">
                ✓ Accept &amp; Close
              </button>
              <button type="button" id="btn-reject" class="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold">
                ✕ Not Complete (Dispute)
              </button>
            </div>
          </div>`
            : ""
        }
      </div>

      <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
        <h2 class="text-base font-bold mb-4">Timeline</h2>
        ${renderTimeline(timeline)}
      </div>
    </div>
  `;

  if (isPending) {
    const sendConfirm = async (accept) => {
      const note = container.querySelector("#confirm-note").value.trim();
      if (!accept && !note) {
        showToast("Please explain why the issue is not complete.", "error");
        return;
      }
      try {
        await apiFetch(`/tickets/${ticketId}/confirm`, {
          method: "POST",
          body: JSON.stringify({ accept, note }),
        });
        showToast(accept ? "Ticket closed. Thank you!" : "Ticket sent to Admin Review.", "success");
        renderCitizenTicketDetail(container, ticketId);
      } catch (err) {
        showToast(err.message, "error");
      }
    };
    container.querySelector("#btn-accept").onclick = () => sendConfirm(true);
    container.querySelector("#btn-reject").onclick = () => sendConfirm(false);
  }
}
