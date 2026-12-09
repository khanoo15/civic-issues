import { getUser, clearSession, isLoggedIn } from "./auth.js";
import { renderPublicPage, unmountPublic } from "./pages/public.js";
import { renderLoginPage } from "./pages/login.js";
import { renderReportPage, renderMyTicketsPage, renderCitizenTicketDetail } from "./pages/citizen.js";
import { renderDeptQueuePage, renderDeptTicketDetail, renderDeptStaffPage } from "./pages/staff.js";
import { renderAdminPage } from "./pages/admin.js";
import { escapeHtml, showToast } from "./ui.js";

// Theme handling
function initTheme() {
  const saved = localStorage.getItem("cp_theme");
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const isDark = saved ? saved === "dark" : prefersDark;
  document.documentElement.classList.toggle("dark", isDark);
  updateThemeIcon(isDark);

  document.getElementById("theme-toggle").onclick = () => {
    const nextDark = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", nextDark);
    localStorage.setItem("cp_theme", nextDark ? "dark" : "light");
    updateThemeIcon(nextDark);
  };
}

function updateThemeIcon(isDark) {
  const icon = document.getElementById("theme-icon");
  if (icon) icon.textContent = isDark ? "☀️" : "🌙";
}

function renderNav() {
  const user = getUser();
  const role = user?.role;
  const links = [{ href: "#/", label: "Live Board" }];

  if (role === "citizen") {
    links.push({ href: "#/report", label: "Report Issue" });
    links.push({ href: "#/my-tickets", label: "My Tickets" });
  } else if (role === "staff" || role === "dept_admin") {
    links.push({ href: "#/dept", label: "Dept Queue" });
    if (role === "dept_admin") links.push({ href: "#/dept/staff", label: "Staff" });
  } else if (role === "super_admin") {
    links.push({ href: "#/admin", label: "Admin Console" });
    links.push({ href: "#/report", label: "Report Issue" });
  }

  const current = window.location.hash || "#/";
  const navHtml = links
    .map((l) => {
      const active = current === l.href;
      return `<a href="${l.href}" class="px-3 py-2 rounded-lg transition ${
        active
          ? "bg-brand-50 dark:bg-brand-600/20 text-brand-700 dark:text-brand-100 font-semibold"
          : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
      }">${l.label}</a>`;
    })
    .join("");

  document.getElementById("main-nav").innerHTML = navHtml;
  document.getElementById("mobile-nav").innerHTML = links
    .map((l) => `<a href="${l.href}" class="block px-3 py-2.5 rounded-lg text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-800">${l.label}</a>`)
    .join("");

  const authControls = document.getElementById("auth-controls");
  if (isLoggedIn()) {
    authControls.innerHTML = `
      <span class="hidden sm:inline text-xs font-semibold text-slate-500 dark:text-slate-400">${escapeHtml(user.name || user.email)}</span>
      <button id="logout-btn" type="button" class="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800">
        Sign Out
      </button>
    `;
    document.getElementById("logout-btn").onclick = () => {
      clearSession();
      showToast("Signed out", "info");
      window.location.hash = "#/";
      route();
    };
  } else {
    authControls.innerHTML = `
      <a href="#/login" class="px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs sm:text-sm font-semibold shadow-sm transition">
        Sign In
      </a>
    `;
  }
}

function route() {
  unmountPublic();
  renderNav();
  document.getElementById("mobile-nav").classList.add("hidden");

  const app = document.getElementById("app");
  const hash = (window.location.hash || "#/").replace(/^#/, "");
  const user = getUser();
  const role = user?.role;

  if (hash === "/" || hash === "") {
    renderPublicPage(app);
    return;
  }
  if (hash === "/login") {
    renderLoginPage(app);
    return;
  }
  if (!isLoggedIn()) {
    window.location.hash = "#/login";
    return;
  }
  if (hash === "/report") {
    renderReportPage(app);
    return;
  }
  if (hash === "/my-tickets") {
    renderMyTicketsPage(app);
    return;
  }
  const ticketMatch = hash.match(/^\/ticket\/(\d+)$/);
  if (ticketMatch) {
    renderCitizenTicketDetail(app, Number(ticketMatch[1]));
    return;
  }
  if (hash === "/dept") {
    if (role !== "staff" && role !== "dept_admin") {
      showToast("Department access required", "error");
      window.location.hash = "#/";
      return;
    }
    renderDeptQueuePage(app);
    return;
  }
  if (hash === "/dept/staff") {
    if (role !== "dept_admin") {
      showToast("Department Admin access required", "error");
      window.location.hash = "#/";
      return;
    }
    renderDeptStaffPage(app);
    return;
  }
  const deptTicketMatch = hash.match(/^\/dept\/ticket\/(\d+)$/);
  if (deptTicketMatch) {
    renderDeptTicketDetail(app, Number(deptTicketMatch[1]));
    return;
  }
  if (hash === "/admin") {
    if (role !== "super_admin") {
      showToast("Super Admin access required", "error");
      window.location.hash = "#/";
      return;
    }
    renderAdminPage(app);
    return;
  }

  window.location.hash = "#/";
}

document.getElementById("mobile-menu-btn").onclick = () => {
  document.getElementById("mobile-nav").classList.toggle("hidden");
};

initTheme();
window.addEventListener("hashchange", route);
window.addEventListener("DOMContentLoaded", route);
route();
