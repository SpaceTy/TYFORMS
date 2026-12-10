import api, { getToken } from "../api.js";
import { createNavbar, initAdminPage } from "../components.js";
import { cloneTemplate } from "../templates.js";
import { formatDate } from "../ui.js";

const pageSize = 50;
const actionLabels = {
  create: "Submitted",
  update: "Edited",
  review: "Reviewed",
  unreview: "Marked unreviewed",
  delete: "Deleted",
};

function formatValue(field, value) {
  if (value == null || value === "") return "—";
  if (field === "application") {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }
  return value;
}

function renderEntry(entry) {
  const item = cloneTemplate("historyEntryTemplate");
  const action = actionLabels[entry.action] ?? entry.action;
  item.querySelector('[data-field="action"]').textContent = `Application #${entry.applicationId} · ${action}`;
  item.querySelector('[data-field="actor"]').textContent = entry.adminId == null ? "System" : entry.adminUsername;

  const time = item.querySelector("time");
  time.dateTime = entry.createdAt;
  time.textContent = formatDate(entry.createdAt, true);

  const details = item.querySelector("details");
  if (!entry.changes.length) {
    details.remove();
    return item;
  }

  const fields = details.querySelector("dl");
  for (const change of entry.changes) {
    const row = cloneTemplate("historyChangeTemplate");
    const label = change.field.replace(/([a-z])([A-Z])/g, "$1 $2");
    row.querySelector("dt").textContent = label.charAt(0).toUpperCase() + label.slice(1);
    row.querySelector('[data-value="old"]').textContent = formatValue(change.field, change.old);
    row.querySelector('[data-value="new"]').textContent = formatValue(change.field, change.new);
    fields.append(row);
  }
  return item;
}

async function initHistory(root) {
  function showLogin() {
    const login = cloneTemplate("loginTemplate");
    const form = login.querySelector("form");
    const username = login.querySelector("#historyUsername");
    const password = login.querySelector("#historyPassword");
    const errorBox = login.querySelector("#historyAuthError");
    const button = form.querySelector("button");
    username.value = api.getUsername();

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (button.disabled) return;
      button.disabled = true;
      errorBox.classList.add("hidden");
      try {
        const response = await api.login(username.value.trim(), password.value);
        if (response?.success) {
          await showDashboard();
          return;
        }
        errorBox.textContent = "Invalid username or password.";
      } catch (error) {
        errorBox.textContent = error.status === 401
          ? "Invalid username or password."
          : "Authentication error. Please try again.";
      } finally {
        button.disabled = false;
      }
      errorBox.classList.remove("hidden");
    });

    root.replaceChildren(login);
    password.focus();
  }

  async function showDashboard() {
    const dashboard = cloneTemplate("dashboardTemplate");
    const scroll = dashboard.querySelector(".admin-content--scroll");
    const search = dashboard.querySelector("#historySearch");
    const filterForm = dashboard.querySelector("#historyFilters");
    const from = filterForm.elements.namedItem("from");
    const through = filterForm.elements.namedItem("through");
    const actorSelect = filterForm.elements.namedItem("actor");
    const timeline = dashboard.querySelector("#historyTimeline");
    const status = dashboard.querySelector("#historyStatus");
    const errorBox = dashboard.querySelector("#historyError");
    const retry = dashboard.querySelector("#historyRetry");
    const sentinel = dashboard.querySelector("#historySentinel");
    let filters = {};
    let results;
    let searchTimer;

    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && results?.beforeId) loadChanges();
    }, { root: scroll, rootMargin: "0px 0px 300px 0px" });

    function stopLoading() {
      results = null;
      clearTimeout(searchTimer);
      observer.disconnect();
    }

    const navbar = await createNavbar({
      onLogout: async () => {
        stopLoading();
        await api.logout();
        location.replace("/admin");
      },
    });
    dashboard.querySelector("#navbarSlot").replaceWith(navbar.el);

    async function loadChanges() {
      const request = results;
      if (!request || request.loading) return;
      request.loading = true;
      observer.unobserve(sentinel);
      status.textContent = request.beforeId ? "Loading older changes…" : "Loading application history…";
      errorBox.classList.add("hidden");
      retry.classList.add("hidden");

      try {
        const response = await api.getRecentChanges(pageSize, request.beforeId, request.query, request.filters);
        if (request !== results) return;
        if (!response?.success) throw new Error("Missing history response");

        if (response.admins) {
          const selected = actorSelect.value;
          actorSelect.replaceChildren(
            new Option("Anyone", ""),
            new Option("System (non-admin)", "system"),
            ...response.admins.map((username) => new Option(username, `admin:${username}`))
          );
          actorSelect.value = selected;
        }
        timeline.append(...response.changes.map(renderEntry));
        request.beforeId = response.nextBeforeId;
        const count = timeline.children.length;
        if (!count) {
          const filtered = request.query || Object.values(request.filters).some(Boolean);
          status.textContent = filtered ? "No changes match your search or filters." : "No application changes have been recorded yet.";
        } else {
          status.textContent = request.beforeId ? "" : `Showing all ${count} ${count === 1 ? "change" : "changes"}.`;
        }
        if (request.beforeId) observer.observe(sentinel);
      } catch (error) {
        if (request !== results) return;
        if (error.status === 401 || !getToken()) {
          stopLoading();
          navbar.cleanup();
          showLogin();
          return;
        }
        status.textContent = "";
        errorBox.textContent = "Could not load application history. Please try again.";
        errorBox.classList.remove("hidden");
        retry.classList.remove("hidden");
      } finally {
        request.loading = false;
      }
    }

    function resetHistory(debounce = false) {
      stopLoading();
      results = { beforeId: 0, loading: false, query: search.value.trim(), filters };
      timeline.replaceChildren();
      scroll.scrollTop = 0;
      errorBox.classList.add("hidden");
      retry.classList.add("hidden");
      status.textContent = "Loading application history…";
      if (debounce) searchTimer = setTimeout(loadChanges, 300);
      else loadChanges();
    }

    search.addEventListener("input", () => resetHistory(true));
    from.addEventListener("change", () => { through.min = from.value; });
    filterForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const values = new FormData(filterForm);
      const actor = values.get("actor");
      filters = {
        from: values.get("from"),
        through: values.get("through"),
        action: values.get("action"),
        systemOnly: actor === "system",
        adminUsername: actor.startsWith("admin:") ? actor.slice("admin:".length) : "",
      };
      resetHistory();
    });
    dashboard.querySelector("#historyClearFilters").addEventListener("click", () => {
      filterForm.reset();
      through.min = "";
      filters = {};
      resetHistory();
    });
    retry.addEventListener("click", loadChanges);
    root.replaceChildren(dashboard);
    resetHistory();
  }

  const session = await api.validateToken();
  if (session?.valid) await showDashboard();
  else showLogin();
}

initAdminPage(initHistory);
