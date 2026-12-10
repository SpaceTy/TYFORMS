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
  item.querySelector('[data-field="actor"]').textContent = entry.adminUsername || "System";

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
    const timeline = dashboard.querySelector("#historyTimeline");
    const status = dashboard.querySelector("#historyStatus");
    const errorBox = dashboard.querySelector("#historyError");
    const more = dashboard.querySelector("#historyMore");
    let beforeId = 0;

    const navbar = await createNavbar({
      onLogout: async () => {
        await api.logout();
        location.replace("/admin");
      },
    });
    dashboard.querySelector("#navbarSlot").replaceWith(navbar.el);

    async function loadChanges() {
      if (more.disabled) return;
      more.disabled = true;
      status.textContent = beforeId ? "Loading older changes…" : "Loading application history…";
      errorBox.classList.add("hidden");

      try {
        const response = await api.getRecentChanges(pageSize, beforeId);
        if (!response?.success) throw new Error("Missing history response");

        timeline.append(...response.changes.map(renderEntry));
        beforeId = response.nextBeforeId;
        more.textContent = "Load older changes";
        more.classList.toggle("hidden", !beforeId);
        status.textContent = timeline.children.length ? "" : "No application changes have been recorded yet.";
      } catch (error) {
        if (error.status === 401 || !getToken()) {
          navbar.cleanup();
          showLogin();
          return;
        }
        status.textContent = "";
        errorBox.textContent = "Could not load application history. Please try again.";
        errorBox.classList.remove("hidden");
        more.textContent = "Retry";
        more.classList.remove("hidden");
      } finally {
        more.disabled = false;
      }
    }

    more.addEventListener("click", loadChanges);
    root.replaceChildren(dashboard);
    await loadChanges();
  }

  const session = await api.validateToken();
  if (session?.valid) await showDashboard();
  else showLogin();
}

initAdminPage(initHistory);
