import api from "../api.js";
import { createApplicationFilters } from "../application-filters.js";
import { createNavbar, initAdminPage } from "../components.js";
import { cloneTemplate } from "../templates.js";
import {
  confirmDialog,
  copyToClipboard,
  formatDate,
  getAgeClass,
  notesEditor,
  toast,
} from "../ui.js";

const UNDO_TIMEOUT = 10000;

function initAdmin(root) {
  let authenticated = false;
  let localPassword = "";
  let isProcessing = null;
  let isDeleting = null;
  let listLoading = false;
  let listRequest = 0;
  let filters;
  let applications = [];
  let searchQuery = "";
  const searchFields = {
    discordUsername: true,
    minecraftUsername: true,
    favoriteAboutMinecraft: false,
    understandingOfSMP: false,
    id: false,
  };
  let showSearch = false;
  let currentPage = 1;
  let pageSize = 50;
  let total = 0;
  let totalPages = 1;
  let lastAction = null;
  let navbarCleanup = null;
  let tooltipEl = null;
  let tooltipContainer = null;
  let scrollEl = null;
  let searchTimer = null;
  let copiedTimer = null;
  let newPollTimer = null;
  let lastServerTime = null;
  let firstPoll = true;

  function showLogin() {
    authenticated = false;
    showSearch = false;
    listRequest++;
    listLoading = false;
    clearTimeout(searchTimer);
    searchTimer = null;
    if (navbarCleanup) {
      navbarCleanup();
      navbarCleanup = null;
    }
    detachTooltip();
    detachScroll();

    root.replaceChildren(cloneTemplate("loginTemplate"));

    const form = root.querySelector("#loginForm");
    const usernameInput = root.querySelector("#adminUsername");
    const passwordInput = root.querySelector("#adminPassword");
    const errorBox = root.querySelector("#authError");
    const loginBox = root.querySelector("#loginBox");
    usernameInput.value = api.getUsername();

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const username = usernameInput.value.trim();
      const password = passwordInput.value;

      try {
        const response = await api.login(username, password);
        if (response.success) {
          localPassword = "";
          searchQuery = "";
          applications = [];
          currentPage = 1;
          await showDashboard();
        } else {
          errorBox.textContent = "Invalid username or password";
          errorBox.classList.remove("hidden");
          loginBox.classList.remove("login-shake");
          void loginBox.offsetWidth;
          loginBox.classList.add("login-shake");
        }
      } catch (error) {
        errorBox.textContent =
          error.status === 401 ? "Invalid username or password" : "Authentication error. Please try again.";
        errorBox.classList.remove("hidden");
        loginBox.classList.remove("login-shake");
        void loginBox.offsetWidth;
        loginBox.classList.add("login-shake");
      }
    });

    passwordInput.focus();
  }

  async function showDashboard() {
    authenticated = true;

    root.replaceChildren(cloneTemplate("dashboardTemplate"));

    const navbar = await createNavbar({ onLogout: handleLogoutRequest });
    navbarCleanup = navbar.cleanup;
    root.querySelector("#navbarSlot").replaceWith(navbar.el);

    navbar.actions.append(cloneTemplate("actionsTemplate"));
    navbar.actions.querySelector('[data-role="refresh"]').addEventListener("click", () => loadData({ animate: true }));
    const filterButton = navbar.actions.querySelector("#applicationSearchToggle");
    filterButton.addEventListener("click", () => showSearch ? closeSearch() : openSearch());
    navbar.actions.querySelector("#exportButton").addEventListener("click", handleExport);

    attachTooltip();
    attachScroll();
    wireSearchPanel();
    filters = createApplicationFilters(root.querySelector("#applicationFilters"), (active) => {
      filterButton.textContent = active ? "Search & filters (active)" : "Search & filters";
      loadData();
    });
    wireTable();

    await loadData();
    startNewApplicationPolling();
  }

  function startNewApplicationPolling() {
    if (newPollTimer) clearInterval(newPollTimer);
    firstPoll = true;
    newPollTimer = setInterval(checkForNewApplications, 5000);
  }

  async function checkForNewApplications() {
    if (!authenticated) return;
    try {
      const result = await api.hasNewApplications(lastServerTime);
      if (result && typeof result.now === "string") lastServerTime = result.now;
      if (firstPoll) {
        firstPoll = false;
        return;
      }
      if (result && result.new) {
        toast.success("New application received");
        if (!searchQuery.trim()) {
          await loadData({ animate: false });
        }
      }
    } catch (error) {
      if (error.status === 401) showLogin();
    }
  }

  function wireSearchPanel() {
    const panel = root.querySelector("#searchPanel");
    const input = root.querySelector("#searchInput");
    if (!panel || !input) return;

    input.value = searchQuery;
    panel.querySelectorAll("[data-field]").forEach((checkbox) => {
      checkbox.checked = !!searchFields[checkbox.dataset.field];
      checkbox.addEventListener("change", () => {
        searchFields[checkbox.dataset.field] = checkbox.checked;
        queueSearch();
      });
    });

    input.addEventListener("input", () => {
      searchQuery = input.value;
      queueSearch();
    });

    panel.querySelector("#searchClose").addEventListener("click", closeSearch);
  }

  function queueSearch() {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadData(), 300);
  }

  function openSearch() {
    if (!authenticated) return;
    showSearch = true;
    const panel = root.querySelector("#searchPanel");
    if (!panel) return;
    panel.classList.add("open");
    root.querySelector("#applicationSearchToggle")?.setAttribute("aria-expanded", "true");
    const input = panel.querySelector("#searchInput");
    if (input) {
      input.focus();
      input.select();
    }
  }

  function closeSearch() {
    showSearch = false;
    const panel = root.querySelector("#searchPanel");
    if (panel) panel.classList.remove("open");
    root.querySelector("#applicationSearchToggle")?.setAttribute("aria-expanded", "false");
  }

  function onKeydown(event) {
    const isCommand = event.metaKey || event.ctrlKey;
    if (isCommand && (event.key === "f" || event.key === "F")) {
      if (!authenticated) return;
      event.preventDefault();
      openSearch();
      return;
    }
    if (event.key === "Escape" && showSearch) {
      event.preventDefault();
      closeSearch();
      return;
    }
    if (isCommand && (event.key === "z" || event.key === "Z")) {
      if (!authenticated || !lastAction) return;
      event.preventDefault();
      if (Date.now() - lastAction.timestamp < UNDO_TIMEOUT) handleUndo();
    }
  }

  window.addEventListener("keydown", onKeydown);

  function selectedFields() {
    return Object.keys(searchFields).filter((key) => searchFields[key]);
  }

  function setRefreshLoading(loading) {
    const button = root.querySelector('[data-role="refresh"]');
    if (!button) return;
    button.disabled = loading;
    button.setAttribute("aria-busy", String(loading));
    const icon = button.querySelector(".refresh-icon");
    if (icon) icon.classList.toggle("spin", loading);
  }

  async function loadData({ append = false, animate = false } = {}) {
    if (!authenticated) return;
    if (append && (listLoading || searchTimer || currentPage >= totalPages)) return;
    clearTimeout(searchTimer);
    searchTimer = null;
    const request = ++listRequest;
    listLoading = true;

    const tableScroll = root.querySelector("#tableScroll");
    const savedScroll = tableScroll ? tableScroll.scrollTop : 0;
    const errorBox = root.querySelector("#adminError");
    const loadingMore = root.querySelector("#loadingMore");

    if (errorBox) errorBox.classList.add("hidden");
    loadingMore?.classList.toggle("hidden", !append);
    if (!append) {
      setRefreshLoading(true);
      currentPage = 1;
      totalPages = 1;
    }

    const refreshStarted = performance.now();
    try {
      const page = append ? currentPage + 1 : 1;
      const response = await api.getApplications(localPassword, searchQuery, selectedFields(), page, pageSize, filters.values);
      if (!authenticated || request !== listRequest) return;

      if (response && response.success) {
        if (response.modifiers) filters.setModifiers(response.modifiers);
        const incoming = response.data || [];
        applications = append ? applications.concat(incoming) : incoming;
        total = response.total || 0;
        totalPages = response.totalPages || 1;
        currentPage = response.page || page;
        pageSize = response.pageSize || pageSize;
        renderTable(savedScroll, append);
      } else if (!append) {
        applications = [];
        total = 0;
        totalPages = 1;
        renderTable(0, false);
        showError("Failed to load applications. Please try again.");
      }
    } catch (error) {
      if (!authenticated || request !== listRequest) return;
      if (error.status === 401) {
        showLogin();
        return;
      }
      if (!append) showError("Failed to load applications. Please try again.");
    } finally {
      if (animate && request === listRequest) {
        await new Promise((resolve) => setTimeout(resolve, Math.max(0, 700 - (performance.now() - refreshStarted))));
      }
      if (authenticated && request === listRequest) {
        listLoading = false;
        setRefreshLoading(false);
        loadingMore?.classList.add("hidden");
      }
    }
  }

  function showError(message) {
    const errorBox = root.querySelector("#adminError");
    if (!errorBox) return;
    errorBox.textContent = message;
    errorBox.classList.remove("hidden");
  }

  function renderTable(savedScroll = 0, append = false) {
    const tbody = root.querySelector("#tableBody");
    const tableScroll = root.querySelector("#tableScroll");
    const emptyState = root.querySelector("#emptyState");
    const listEnd = root.querySelector("#listEnd");
    if (!tbody || !tableScroll || !emptyState) return;

    const rows = document.createDocumentFragment();
    applications.forEach((app) => rows.append(createRow(app)));
    tbody.replaceChildren(rows);
    const filtered = searchQuery.trim() || filters.active;

    if (applications.length === 0) {
      emptyState.querySelector("#emptyTitle").textContent = filtered ? "No matching applications" : "No applications yet";
      emptyState.querySelector("#emptyHint").textContent = filtered
        ? "Try adjusting your search or filters"
        : "Applications will appear here once submitted";
      tableScroll.classList.add("hidden");
      emptyState.classList.remove("hidden");
    } else {
      emptyState.classList.add("hidden");
      tableScroll.classList.remove("hidden");
    }

    if (listEnd) {
      if (applications.length > 0 && applications.length >= total) {
        listEnd.textContent = `Showing all ${total} applications${filtered ? " (filtered)" : ""}`;
        listEnd.classList.remove("hidden");
      } else {
        listEnd.classList.add("hidden");
      }
    }

    requestAnimationFrame(() => {
      if (tableScroll) tableScroll.scrollTop = append ? savedScroll : 0;
    });
  }

  function createRow(app) {
    const row = cloneTemplate("applicationRowTemplate").firstElementChild;
    const field = (name) => row.querySelector(`[data-value="${name}"]`);
    const reviewed = app.isReviewed;
    const status = app.acceptanceStatus;
    const finalReview = reviewed && (status === "accepted" || status === "rejected");
    const pendingReview = reviewed && status === "pending";

    row.classList.toggle("row-unreviewed", !reviewed);
    row.querySelectorAll("[data-review-cell]").forEach((cell) => {
      cell.classList.toggle("cell-unreviewed", !reviewed);
    });
    row.querySelector(".review-star").classList.toggle("hidden", reviewed);
    field("id").textContent = app.id;

    const answers = {
      discord: app.discordUsername,
      minecraft: app.minecraftUsername,
      favorite: app.favoriteAboutMinecraft,
      understanding: app.understandingOfSMP,
    };
    for (const [name, value] of Object.entries(answers)) {
      const cell = field(name);
      cell.textContent = value || "";
      cell.parentElement.dataset.tooltip = value || "";
    }
    field("minecraft").dataset.copy = app.minecraftUsername || "";
    field("age").textContent = app.age;
    field("age").className = `center ${getAgeClass(app.age)}`;
    field("joined").textContent = app.joinedDiscord ? "Yes" : "No";
    field("joined").style.background = app.joinedDiscord ? "var(--green-600)" : "var(--red-600)";
    field("date").textContent = formatDate(app.submissionDate);
    field("date").parentElement.dataset.tooltip = formatDate(app.submissionDate, true);

    const reviewedDate = row.querySelector(".reviewed");
    reviewedDate.classList.toggle("hidden", !reviewed);
    if (reviewed) reviewedDate.textContent = `Reviewed: ${formatDate(app.reviewedAt)}`;
    const statusPill = field("status");
    statusPill.className = `status-pill ${reviewed && status ? status : "hidden"}`;
    statusPill.textContent = status === "accepted" ? "Accepted" : status === "rejected" ? "Rejected" : "Pending";

    const actions = row.querySelector(".actions-grid");
    actions.classList.toggle("single-col", finalReview);
    actions.querySelector('[data-action="delete"]').classList.toggle("span-2", pendingReview);
    actions.querySelectorAll("[data-action]").forEach((button) => {
      button.dataset.id = app.id;
    });
    if (finalReview) {
      actions.querySelector('[data-action="accept"]').remove();
      actions.querySelector('[data-action="reject"]').remove();
    } else {
      actions.querySelector('[data-action="unreview"]').remove();
    }
    if (finalReview || pendingReview) actions.querySelector('[data-action="pending"]').remove();

    return row;
  }

  function wireTable() {
    const tbody = root.querySelector("#tableBody");
    if (!tbody) return;

    tbody.addEventListener("click", async (event) => {
      const copyTarget = event.target.closest("[data-copy]");
      if (copyTarget) {
        const target = copyTarget;
        copyToClipboard(target.dataset.copy, () => {
          target.classList.add("copied");
          if (copiedTimer) clearTimeout(copiedTimer);
          copiedTimer = setTimeout(() => target.classList.remove("copied"), 2000);
        });
        return;
      }

      const button = event.target.closest("[data-action]");
      if (!button) return;

      const id = Number(button.dataset.id);
      const action = button.dataset.action;
      const app = applications.find((item) => item.id === id);
      if (!app) return;

      const status = action === "accept" ? "accepted" : action === "reject" ? "rejected" : action === "pending" ? "pending" : null;

      if (status && event.shiftKey) {
        await openNotes(app, status);
        return;
      }

      if (status) {
        await quickReview(app, status);
      } else if (action === "delete") {
        await requestDelete(app.id);
      } else if (action === "unreview") {
        await requestUnreview(app.id);
      }
    });
  }

  function markBusy(id) {
    root.querySelectorAll(`[data-id="${id}"]`).forEach((button) => {
      button.disabled = true;
    });
  }

  async function quickReview(app, status) {
    if (isProcessing) return;
    isProcessing = app.id;
    markBusy(app.id);

    const previousStatus = app.isReviewed ? app.acceptanceStatus : "unreviewed";
    const previousNotes = app.reviewNotes || "";

    try {
      const response = await api.reviewApplication(app.id, localPassword, "", status);
      if (response.success) {
        lastAction = { appId: app.id, previousStatus, previousNotes, timestamp: Date.now() };
        toast.success(`Application marked as ${status}`, () => handleUndo());
        await loadData();
      }
    } catch (error) {
      toast.error(`Failed to mark as ${status}`);
    } finally {
      isProcessing = null;
    }
  }

  async function openNotes(app, status) {
    const result = await notesEditor({ application: app, status });
    if (!result) return;

    if (isProcessing) return;
    isProcessing = app.id;

    const previousStatus = app.isReviewed ? app.acceptanceStatus : "unreviewed";
    const previousNotes = app.reviewNotes || "";

    try {
      const response = await api.reviewApplication(app.id, localPassword, result.notes, result.status);
      if (response.success) {
        lastAction = { appId: app.id, previousStatus, previousNotes, timestamp: Date.now() };
        toast.success(`Application marked as ${result.status}`, () => handleUndo());
        await loadData();
      }
    } catch (error) {
      toast.error("Failed to save review");
    } finally {
      isProcessing = null;
    }
  }

  async function handleUndo() {
    if (!lastAction) return;
    const { appId, previousStatus, previousNotes } = lastAction;
    isProcessing = appId;

    try {
      if (previousStatus === "unreviewed") {
        await api.unreviewApplication(appId, localPassword);
        toast.success("Action undone - application unreviewed");
      } else {
        await api.reviewApplication(appId, localPassword, previousNotes, previousStatus);
        toast.success(`Action undone - reverted to ${previousStatus}`);
      }
      lastAction = null;
      await loadData();
    } catch (error) {
      toast.error("Failed to undo action");
    } finally {
      isProcessing = null;
    }
  }

  async function requestUnreview(id) {
    const confirmed = await confirmDialog({
      title: "Remove Review Status",
      message: "Are you sure you want to remove the reviewed status?",
      confirmText: "Remove",
      cancelText: "Keep",
    });
    if (!confirmed) return;

    isProcessing = id;
    try {
      await api.unreviewApplication(id, localPassword);
      toast.success("Application unreviewed");
      await loadData();
    } catch (error) {
      toast.error("Failed to unreview application");
    } finally {
      isProcessing = null;
    }
  }

  async function requestDelete(id) {
    const confirmed = await confirmDialog({
      title: "Delete Application",
      message: "Are you sure you want to delete this application? This action cannot be undone.",
      confirmText: "Delete",
      cancelText: "Cancel",
    });
    if (!confirmed) return;

    isDeleting = id;
    try {
      await api.deleteApplication(id, localPassword);
      toast.success("Application deleted");
      await loadData();
    } catch (error) {
      toast.error("Failed to delete application");
    } finally {
      isDeleting = null;
    }
  }

  async function handleExport() {
    const confirmed = await confirmDialog({
      title: "Export Data",
      message: "This will export all application data to a CSV file. Continue?",
      confirmText: "Export",
      cancelText: "Cancel",
    });
    if (!confirmed) return;

    try {
      await api.exportApplications(localPassword);
      toast.success("CSV export started");
    } catch (error) {
      toast.error("Failed to export applications");
    }
  }

  async function handleLogoutRequest() {
    const confirmed = await confirmDialog({
      title: "Logout",
      message: "Are you sure you want to logout?",
      confirmText: "Logout",
      cancelText: "Stay",
    });
    if (!confirmed) return;

    await api.logout();
    localPassword = "";
    applications = [];
    lastAction = null;
    showLogin();
  }

  function attachScroll() {
    scrollEl = root.querySelector("#tableScroll");
    if (!scrollEl) return;
    scrollEl.addEventListener("scroll", onScroll);
  }

  function detachScroll() {
    if (scrollEl) {
      scrollEl.removeEventListener("scroll", onScroll);
      scrollEl = null;
    }
  }

  function onScroll() {
    if (!scrollEl) return;
    const remaining = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight;
    if (remaining < 300) loadData({ append: true });
  }

  function attachTooltip() {
    tooltipEl = document.getElementById("global-tooltip");
    if (tooltipEl) tooltipEl.remove();

    tooltipEl = document.createElement("div");
    tooltipEl.id = "global-tooltip";
    tooltipEl.className = "tooltip";
    (document.getElementById("tooltip-root") || document.body).appendChild(tooltipEl);

    const scroll = root.querySelector("#tableScroll");
    if (!scroll) return;
    scroll.addEventListener("mouseover", onTooltipOver);
    scroll.addEventListener("mouseout", onTooltipOut);
    scroll.addEventListener("mousemove", onTooltipMove);
    scroll.addEventListener("scroll", hideTooltip);
  }

  function detachTooltip() {
    const scroll = root.querySelector("#tableScroll");
    if (scroll) {
      scroll.removeEventListener("mouseover", onTooltipOver);
      scroll.removeEventListener("mouseout", onTooltipOut);
      scroll.removeEventListener("mousemove", onTooltipMove);
      scroll.removeEventListener("scroll", hideTooltip);
    }
    if (tooltipEl) {
      tooltipEl.remove();
      tooltipEl = null;
    }
    tooltipContainer = null;
  }

  function onTooltipOver(event) {
    const container = event.target.closest(".tooltip-container");
    if (!container) {
      hideTooltip();
      tooltipContainer = null;
      return;
    }
    if (container === tooltipContainer) return;
    tooltipContainer = container;
    showTooltip(container);
  }

  function onTooltipOut(event) {
    const next = event.relatedTarget ? event.relatedTarget.closest(".tooltip-container") : null;
    if (next !== tooltipContainer) {
      hideTooltip();
      tooltipContainer = null;
    }
  }

  function onTooltipMove() {
    if (!tooltipContainer) return;
    positionTooltip(tooltipContainer);
  }

  function showTooltip(container) {
    if (!tooltipEl) return;
    const text = container.getAttribute("data-tooltip");
    if (!text || !text.trim()) return;
    tooltipEl.textContent = text;
    positionTooltip(container);
    tooltipEl.classList.add("visible");
  }

  function positionTooltip(container) {
    if (!tooltipEl) return;
    const rect = container.getBoundingClientRect();
    const tooltipHeight = tooltipEl.offsetHeight;
    const tooltipWidth = tooltipEl.offsetWidth;

    let top = rect.top - tooltipHeight - 8;
    if (top < 8) top = rect.bottom + 8;

    let left = rect.left + rect.width / 2 - tooltipWidth / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - tooltipWidth - 8));

    tooltipEl.style.top = `${top}px`;
    tooltipEl.style.left = `${left}px`;
  }

  function hideTooltip() {
    if (tooltipEl) tooltipEl.classList.remove("visible");
  }

  showLogin();

  api.validateToken().then((result) => {
    if (result && result.valid) showDashboard();
  });
}

if (window.innerWidth <= 768) {
  location.replace("/admin/mobile");
} else {
  initAdminPage(initAdmin);
}
