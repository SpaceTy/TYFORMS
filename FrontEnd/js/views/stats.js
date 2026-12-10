import api from "../api.js";
import { createNavbar, initAdminPage } from "../components.js";
import { cloneTemplate } from "../templates.js";

function initStats(root) {
  let authenticated = false;
  let localPassword = "";
  let navbarCleanup = null;
  let isLoading = false;
  let stats = null;

  function showLogin() {
    authenticated = false;
    if (navbarCleanup) {
      navbarCleanup();
      navbarCleanup = null;
    }

    root.replaceChildren(cloneTemplate("loginTemplate"));

    const form = root.querySelector("#statsLoginForm");
    const usernameInput = root.querySelector("#statsUsername");
    const passwordInput = root.querySelector("#statsPassword");
    const errorBox = root.querySelector("#statsAuthError");
    usernameInput.value = api.getUsername();

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const username = usernameInput.value.trim();

      try {
        const response = await api.login(username, passwordInput.value);
        if (response.success) {
          localPassword = "";
          await showDashboard();
        } else {
          errorBox.textContent = "Invalid username or password";
          errorBox.classList.remove("hidden");
        }
      } catch (error) {
        errorBox.textContent =
          error.status === 401 ? "Invalid username or password" : "Authentication error. Please try again.";
        errorBox.classList.remove("hidden");
      }
    });

    passwordInput.focus();
  }

  async function showDashboard() {
    authenticated = true;

    root.replaceChildren(cloneTemplate("dashboardTemplate"));

    const navbar = await createNavbar({ onLogout: logout });
    navbarCleanup = navbar.cleanup;
    root.querySelector("#navbarSlot").replaceWith(navbar.el);

    const refreshButton = cloneTemplate("refreshTemplate").firstElementChild;
    refreshButton.addEventListener("click", () => loadStats({ animate: true }));
    navbar.actions.appendChild(refreshButton);

    await loadStats();
  }

  async function loadStats({ animate = false } = {}) {
    if (!authenticated) return;
    if (isLoading) return;
    isLoading = true;
    const refreshStarted = performance.now();

    const button = root.querySelector('[data-role="refresh"]');
    if (button) {
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      const icon = button.querySelector(".refresh-icon");
      if (icon) icon.classList.add("spin");
    }
    const errorBox = root.querySelector("#statsError");
    if (errorBox) errorBox.classList.add("hidden");

    try {
      const response = await api.getApplicationStats(localPassword);
      if (response && response.success) {
        stats = response.data;
        renderStats();
      } else {
        showError("Failed to load statistics.");
      }
    } catch (error) {
      if (error.status === 401) {
        showLogin();
        return;
      }
      showError("Failed to load statistics.");
    } finally {
      if (animate) {
        await new Promise((resolve) => setTimeout(resolve, Math.max(0, 700 - (performance.now() - refreshStarted))));
      }
      isLoading = false;
      const current = root.querySelector('[data-role="refresh"]');
      if (current) {
        current.disabled = false;
        current.setAttribute("aria-busy", "false");
        const icon = current.querySelector(".refresh-icon");
        if (icon) icon.classList.remove("spin");
      }
    }
  }

  function showError(message) {
    const errorBox = root.querySelector("#statsError");
    if (!errorBox) return;
    errorBox.textContent = message;
    errorBox.classList.remove("hidden");
  }

  function percentage(value) {
    if (!stats || !stats.totalApplications) return 0;
    return Math.round((value / stats.totalApplications) * 100);
  }

  function recentPercentage(value) {
    const items = stats && stats.recentSubmissions ? stats.recentSubmissions : [];
    const max = items.length ? Math.max(...items.map((item) => item.count)) : 0;
    if (!max) return 0;
    return Math.round((value / max) * 100);
  }

  function formatShortDate(dateString) {
    const date = new Date(`${dateString}T00:00:00Z`);
    return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }

  function renderStats() {
    const body = root.querySelector("#statsBody");
    if (!body || !stats) return;

    const content = cloneTemplate("statsTemplate");
    const values = { ...stats, averageAge: Number(stats.averageAge || 0).toFixed(1) };
    content.querySelectorAll("[data-stat]").forEach((value) => {
      value.textContent = values[value.dataset.stat];
    });
    content.querySelectorAll("[data-bar]").forEach((bar) => {
      bar.style.width = `${percentage(stats[bar.dataset.bar])}%`;
    });

    const recent = content.querySelector("#recentSubmissions");
    for (const item of stats.recentSubmissions || []) {
      const row = cloneTemplate("recentRowTemplate");
      row.querySelector(".date").textContent = formatShortDate(item.date);
      row.querySelector(".count").textContent = item.count;
      row.querySelector(".bar-fill").style.width = `${recentPercentage(item.count)}%`;
      recent.append(row);
    }
    body.replaceChildren(content);
  }

  async function logout() {
    await api.logout();
    localPassword = "";
    stats = null;
    showLogin();
    location.replace("/admin");
  }

  showLogin();

  api.validateToken().then((result) => {
    if (result && result.valid) showDashboard();
  });
}

initAdminPage(initStats);
