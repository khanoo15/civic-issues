import { apiFetch } from "../api.js";
import { setSession } from "../auth.js";
import { showToast, escapeHtml } from "../ui.js";

export function renderLoginPage(container) {
  let step = "email";
  let email = "";
  let demoOtpHint = "";
  let resendCooldown = 0;
  let cooldownTimer = null;

  function clearTimer() {
    if (cooldownTimer) clearInterval(cooldownTimer);
    cooldownTimer = null;
  }

  function startCooldown() {
    clearTimer();
    resendCooldown = 30;
    cooldownTimer = setInterval(() => {
      resendCooldown -= 1;
      const btn = container.querySelector("#resend-btn");
      if (btn) {
        btn.disabled = resendCooldown > 0;
        btn.textContent = resendCooldown > 0 ? `Resend code (${resendCooldown}s)` : "Resend code";
      }
      if (resendCooldown <= 0) clearTimer();
    }, 1000);
  }

  function draw() {
    if (step === "email") {
      container.innerHTML = `
        <div class="max-w-md mx-auto mt-8 dash-card p-6 sm:p-8">
          <h1 class="text-2xl font-extrabold">Sign in with Email</h1>
          <p class="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Enter your email to receive a 6-digit verification code.
          </p>
          <form id="email-form" class="mt-6 space-y-4">
            <div>
              <label for="login-email" class="block text-sm font-semibold mb-1.5">Email address</label>
              <input id="login-email" type="email" required placeholder="you@example.com" value="${escapeHtml(email)}"
                class="w-full px-4 py-3 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:ring-2 focus:ring-brand-500 outline-none" />
            </div>
            <p id="login-error" class="hidden text-sm text-rose-500 font-medium"></p>
            <button type="submit" id="send-otp-btn"
              class="w-full py-3 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-semibold shadow-lg shadow-brand-600/20 transition">
              Send 6-Digit Code
            </button>
          </form>
        </div>
      `;

      container.querySelector("#email-form").onsubmit = async (e) => {
        e.preventDefault();
        email = container.querySelector("#login-email").value.trim().toLowerCase();
        const errEl = container.querySelector("#login-error");
        const btn = container.querySelector("#send-otp-btn");
        errEl.classList.add("hidden");
        btn.disabled = true;
        btn.textContent = "Sending...";
        try {
          const res = await apiFetch("/auth/request-otp", {
            method: "POST",
            body: JSON.stringify({ email }),
          });
          demoOtpHint = res.demo_otp || "";
          step = "otp";
          showToast("Verification code sent to your email!", "success");
          draw();
          startCooldown();
        } catch (err) {
          errEl.textContent = err.message;
          errEl.classList.remove("hidden");
          btn.disabled = false;
          btn.textContent = "Send 6-Digit Code";
        }
      };
      return;
    }

    container.innerHTML = `
      <div class="max-w-md mx-auto mt-8 dash-card p-6 sm:p-8">
        <button id="back-email" type="button" class="text-xs font-semibold text-brand-500 hover:underline mb-3">← Change email</button>
        <h1 class="text-2xl font-extrabold">Enter 6-Digit Code</h1>
        <p class="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Sent to <span class="font-semibold text-slate-900 dark:text-slate-100">${escapeHtml(email)}</span>
        </p>
        ${
          demoOtpHint
            ? `<div class="mt-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-600 dark:text-amber-300">
                 Backup OTP: <strong class="font-mono text-sm">${escapeHtml(demoOtpHint)}</strong>
               </div>`
            : ""
        }
        <form id="otp-form" class="mt-6 space-y-5">
          <div>
            <label class="block text-sm font-semibold mb-2">Verification code</label>
            <div class="flex justify-between gap-2" id="otp-boxes">
              ${Array.from({ length: 6 })
                .map(
                  (_, i) => `
                <input type="text" inputmode="numeric" maxlength="1" aria-label="Digit ${i + 1}"
                  class="otp-input rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:ring-2 focus:ring-brand-500 outline-none" />`
                )
                .join("")}
            </div>
          </div>
          <div>
            <label for="citizen-name" class="block text-sm font-semibold mb-1.5">Your name (optional, for new reporters)</label>
            <input id="citizen-name" type="text" placeholder="Jane Doe"
              class="w-full px-4 py-2.5 rounded-xl border border-stone-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:ring-2 focus:ring-brand-500 outline-none" />
          </div>
          <p id="otp-error" class="hidden text-sm text-rose-500 font-medium"></p>
          <button type="submit" id="verify-btn"
            class="w-full py-3 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-semibold shadow-lg shadow-brand-600/20 transition">
            Verify &amp; Sign In
          </button>
          <div class="text-center">
            <button type="button" id="resend-btn" disabled class="text-xs font-semibold text-brand-500 disabled:text-slate-500">
              Resend code (30s)
            </button>
          </div>
        </form>
      </div>
    `;

    const inputs = [...container.querySelectorAll("#otp-boxes input")];
    inputs[0].focus();
    inputs.forEach((inp, idx) => {
      inp.addEventListener("input", () => {
        inp.value = inp.value.replace(/\D/g, "").slice(0, 1);
        if (inp.value && idx < 5) inputs[idx + 1].focus();
      });
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Backspace" && !inp.value && idx > 0) inputs[idx - 1].focus();
      });
      inp.addEventListener("paste", (e) => {
        e.preventDefault();
        const pasted = (e.clipboardData.getData("text") || "").replace(/\D/g, "").slice(0, 6);
        pasted.split("").forEach((ch, i) => {
          if (inputs[i]) inputs[i].value = ch;
        });
        if (pasted.length) inputs[Math.min(5, pasted.length - 1)].focus();
      });
    });

    container.querySelector("#back-email").onclick = () => {
      clearTimer();
      step = "email";
      draw();
    };

    container.querySelector("#resend-btn").onclick = async () => {
      try {
        const res = await apiFetch("/auth/request-otp", {
          method: "POST",
          body: JSON.stringify({ email }),
        });
        demoOtpHint = res.demo_otp || "";
        showToast("New verification code sent!", "success");
        draw();
        startCooldown();
      } catch (err) {
        showToast(err.message, "error");
      }
    };

    container.querySelector("#otp-form").onsubmit = async (e) => {
      e.preventDefault();
      const code = inputs.map((i) => i.value).join("");
      const name = container.querySelector("#citizen-name").value.trim();
      const errEl = container.querySelector("#otp-error");
      if (code.length !== 6) {
        errEl.textContent = "Please enter all 6 digits.";
        errEl.classList.remove("hidden");
        return;
      }
      errEl.classList.add("hidden");
      const btn = container.querySelector("#verify-btn");
      btn.disabled = true;
      btn.textContent = "Verifying...";
      try {
        const res = await apiFetch("/auth/verify-otp", {
          method: "POST",
          body: JSON.stringify({ email, code, name: name || undefined }),
        });
        clearTimer();
        setSession(res.token, res.user);
        showToast(`Welcome, ${res.user.name || res.user.email}!`, "success");
        const role = res.user.role;
        const pendingCoreport = sessionStorage.getItem("cp_pending_coreport");
        if (pendingCoreport && role === "citizen") {
          window.location.hash = "#/";
        } else {
          sessionStorage.removeItem("cp_pending_coreport");
          if (role === "super_admin") window.location.hash = "#/admin";
          else if (role === "staff" || role === "dept_admin") window.location.hash = "#/dept";
          else window.location.hash = "#/my-tickets";
        }
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove("hidden");
        btn.disabled = false;
        btn.textContent = "Verify & Sign In";
      }
    };
  }

  draw();
}
