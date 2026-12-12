import { getUser, clearSession, isLoggedIn } from "./auth.js";
import { renderPublicPage, unmountPublic } from "./pages/public.js";
import { renderLoginPage } from "./pages/login.js";
import { renderReportPage, renderMyTicketsPage, renderCitizenTicketDetail } from "./pages/citizen.js";
import { renderDeptQueuePage, renderDeptTicketDetail, renderDeptStaffPage } from "./pages/staff.js";
import { renderAdminPage } from "./pages/admin.js";
import { escapeHtml, showToast } from "./ui.js";

// Dark mode by default; light mode saved in localStorage
function initTheme() {
  const saved = localStorage.getItem("cp_theme");
  const isDark = saved ? saved === "dark" : true;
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
  const links = [{ href: "#/", icon: "📊", label: "Live Dashboard" }];

  if (role === "citizen") {
    links.push({ href: "#/report", icon: "➕", label: "Report Issue" });
    links.push({ href: "#/my-tickets", icon: "🎫", label: "My Tickets" });
  } else if (role === "staff" || role === "dept_admin") {
    links.push({ href: "#/dept", icon: "📋", label: "Dept Queue" });
    if (role === "dept_admin") links.push({ href: "#/dept/staff", icon: "👥", label: "Dept Staff" });
  } else if (role === "super_admin") {
    links.push({ href: "#/admin", icon: "🛡️", label: "Admin Console" });
  } else {
    links.push({ href: "#/report", icon: "➕", label: "Report Issue" });
  }

  const current = window.location.hash || "#/";
  const navHtml = links
    .map((l) => {
      const active = current === l.href || (l.href !== "#/" && current.startsWith(l.href));
      return `<a href="${l.href}" class="flex items-center gap-3 px-3.5 py-2.5 rounded-xl transition ${
        active
          ? "bg-brand-600 text-white shadow-md shadow-brand-600/25 font-semibold"
          : "text-slate-700 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/5"
      }"><span>${l.icon}</span><span>${l.label}</span></a>`;
    })
    .join("");

  document.getElementById("main-nav").innerHTML = navHtml;
  document.getElementById("mobile-nav").innerHTML = navHtml;

  const footerHtml = isLoggedIn()
    ? `
      <div class="space-y-3">
        <div class="px-2">
          <p class="text-xs font-bold truncate">${escapeHtml(user.name || user.email)}</p>
          <p class="text-[11px] uppercase tracking-wider text-brand-600 dark:text-brand-400 font-semibold">${escapeHtml(user.role.replace("_", " "))}</p>
        </div>
        <button id="sidebar-logout" type="button" class="w-full py-2 px-3 rounded-xl border border-stone-300 dark:border-slate-700 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/5">
          Sign Out
        </button>
      </div>
    `
    : `<a href="#/login" class="block text-center py-2.5 px-3 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold">Sign In with Email</a>`;

  document.getElementById("sidebar-footer").innerHTML = footerHtml;
  document.getElementById("mobile-sidebar-footer").innerHTML = footerHtml;

  document.querySelectorAll("#sidebar-logout").forEach((btn) => {
    btn.onclick = () => {
      clearSession();
      showToast("Signed out", "info");
      window.location.hash = "#/";
      route();
    };
  });

  const authControls = document.getElementById("auth-controls");
  if (isLoggedIn()) {
    authControls.innerHTML = `
      <span class="hidden sm:inline text-xs font-semibold text-slate-600 dark:text-slate-300">${escapeHtml(user.name || user.email)}</span>
      <button id="logout-btn" type="button" class="px-3.5 py-2 rounded-xl border border-stone-300 dark:border-slate-700 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/5">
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

function closeMobileDrawer() {
  document.getElementById("mobile-drawer").classList.add("hidden");
}

function route() {
  unmountPublic();
  renderNav();
  closeMobileDrawer();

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
    if (role !== "citizen") {
      showToast("Only citizens can submit new reports.", "info");
      window.location.hash = role === "super_admin" ? "#/admin" : "#/dept";
      return;
    }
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
  document.getElementById("mobile-drawer").classList.remove("hidden");
};
document.getElementById("mobile-close-btn").onclick = closeMobileDrawer;
document.getElementById("mobile-drawer-backdrop").onclick = closeMobileDrawer;

initTheme();
window.addEventListener("hashchange", route);
window.addEventListener("DOMContentLoaded", route);
route();
