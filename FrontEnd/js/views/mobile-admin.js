import api from "../api.js";
import { createApplicationFilters } from "../application-filters.js";
import { createProfileMenu, initAdminPage } from "../components.js";
import { cloneTemplate } from "../templates.js";
import {
  confirmDialog,
  copyToClipboard,
  formatDate,
  getAgeClass,
  notesEditor,
  notesViewer,
  toast,
} from "../ui.js";

const UNDO_TIMEOUT = 10000;

function initMobileAdmin(root) {
  let authenticated = false;
  let localPassword = "";
  let canManageAdmins = false;
  let applications = [];
  let listLoading = false;
  let listRequest = 0;
  let filters;
  let searchQuery = "";
  const searchFields = {
    discordUsername: true,
    minecraftUsername: true,
    favoriteAboutMinecraft: false,
    understandingOfSMP: false,
    id: false,
  };
  let showSearch = false;
  let showMenu = false;
  let currentPage = 1;
  let pageSize = 50;
  let total = 0;
  let totalPages = 1;
  let lastAction = null;
  let profileCleanup = null;
  let searchTimer = null;
  let copiedTimer = null;
  let newPollTimer = null;
  let lastServerTime = null;
  let firstPoll = true;
  const expanded = new Set();

  function showLogin() {
    authenticated = false;
    showSearch = false;
    listRequest++;
    listLoading = false;
    clearTimeout(searchTimer);
    searchTimer = null;
    if (profileCleanup) {
      profileCleanup();
      profileCleanup = null;
    }

    root.replaceChildren(cloneTemplate("loginTemplate"));

    const form = root.querySelector("#mobileLoginForm");
    const usernameInput = root.querySelector("#mobileUsername");
    const passwordInput = root.querySelector("#mobilePassword");
    const errorBox = root.querySelector("#mobileAuthError");
    usernameInput.value = api.getUsername();

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const username = usernameInput.value.trim();

      try {
        const response = await api.login(username, passwordInput.value);
        if (response.success) {
          canManageAdmins = !!(response.admin && response.admin.canManageAdmins);
          localPassword = "";
          searchQuery = "";
          applications = [];
          currentPage = 1;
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
    root.querySelector("#mobileCount").textContent = total;
    if (!canManageAdmins) root.querySelector('[data-menu="accounts"]').remove();

    const profile = createProfileMenu(handleLogoutRequest);
    profileCleanup = profile.cleanup;
    root.querySelector("#mobileProfileSlot").appendChild(profile.el);

    wireHeader();
    wireSearch();
    const searchToggle = root.querySelector("#searchToggle");
    filters = createApplicationFilters(root.querySelector("#applicationFilters"), (active) => {
      searchToggle.classList.toggle("filters-active", active);
      searchToggle.setAttribute("aria-label", active ? "Search and filters (filters active)" : "Search and filters");
      loadData();
    });
    wireList();
    wireBackdrop();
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
          await loadData();
        }
      }
    } catch (error) {
      if (error.status === 401) showLogin();
    }
  }

  function wireHeader() {
    const menuToggle = root.querySelector("#menuToggle");
    const menu = root.querySelector("#mobileMenu");
    const searchToggle = root.querySelector("#searchToggle");

    menuToggle.addEventListener("click", () => {
      showMenu = !showMenu;
      menu.classList.toggle("hidden", !showMenu);
      let backdrop = root.querySelector(".mobile-menu-backdrop");
      if (showMenu) {
        if (!backdrop) {
          backdrop = document.createElement("div");
          backdrop.className = "mobile-menu-backdrop";
          backdrop.addEventListener("click", closeMenu);
          root.querySelector(".mobile-header").appendChild(backdrop);
        }
      } else if (backdrop) {
        backdrop.remove();
      }
    });

    menu.querySelectorAll("[data-menu]").forEach((button) => {
      button.addEventListener("click", async () => {
        const action = button.dataset.menu;
        closeMenu();
        if (action === "refresh") await loadData();
        else if (action === "export") await exportCsv();
        else if (action === "stats") location.assign("/admin/stats");
        else if (action === "accounts") location.assign("/admin/accounts");
      });
    });

    searchToggle.addEventListener("click", () => {
      showSearch = !showSearch;
      toggleSearch();
    });

    root.querySelector("#errorClose").addEventListener("click", () => {
      root.querySelector("#mobileError").classList.add("hidden");
    });
  }

  function wireBackdrop() {
    const view = root.querySelector(".mobile-view");
    if (!view) return;
    view.addEventListener("click", (event) => {
      if (showMenu && !event.target.closest(".mobile-menu-wrap")) closeMenu();
    });
  }

  function closeMenu() {
    showMenu = false;
    const menu = root.querySelector("#mobileMenu");
    if (menu) menu.classList.add("hidden");
    const backdrop = root.querySelector(".mobile-menu-backdrop");
    if (backdrop) backdrop.remove();
  }

  function wireSearch() {
    const input = root.querySelector("#mobileSearchInput");
    const clear = root.querySelector("#searchClear");

    input.addEventListener("input", () => {
      searchQuery = input.value;
      clear.classList.toggle("hidden", !searchQuery);
      queueSearch();
    });

    clear.addEventListener("click", () => {
      input.value = "";
      searchQuery = "";
      clear.classList.add("hidden");
      queueSearch();
    });

    root.querySelectorAll("[data-chip]").forEach((chip) => {
      const checkbox = chip.querySelector("input[type=checkbox]");
      checkbox.checked = searchFields[chip.dataset.chip];
      chip.classList.toggle("active", checkbox.checked);
      chip.addEventListener("click", (event) => {
        if (event.target === checkbox) return;
        event.preventDefault();
        checkbox.checked = !checkbox.checked;
        searchFields[chip.dataset.chip] = checkbox.checked;
        chip.classList.toggle("active", checkbox.checked);
        queueSearch();
      });
      checkbox.addEventListener("change", () => {
        searchFields[chip.dataset.chip] = checkbox.checked;
        chip.classList.toggle("active", checkbox.checked);
        queueSearch();
      });
    });
  }

  function toggleSearch() {
    const panel = root.querySelector("#mobileSearch");
    const input = root.querySelector("#mobileSearchInput");
    const clear = root.querySelector("#searchClear");
    panel.classList.toggle("hidden", !showSearch);
    root.querySelector("#searchToggle").setAttribute("aria-expanded", String(showSearch));
    if (showSearch) {
      input.value = searchQuery;
      clear.classList.toggle("hidden", !searchQuery);
      requestAnimationFrame(() => input.focus());
    } else {
      searchQuery = "";
      input.value = "";
      clear.classList.add("hidden");
      queueSearch();
    }
  }

  function queueSearch() {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadData(), 300);
  }

  function selectedFields() {
    return Object.keys(searchFields).filter((key) => searchFields[key]);
  }

  function showError(message) {
    const box = root.querySelector("#mobileError");
    if (!box) return;
    box.querySelector("span").textContent = message;
    box.classList.remove("hidden");
  }

  async function loadData({ append = false } = {}) {
    if (!authenticated) return;
    if (append && (listLoading || searchTimer || currentPage >= totalPages)) return;
    clearTimeout(searchTimer);
    searchTimer = null;
    const request = ++listRequest;
    listLoading = true;

    const list = root.querySelector("#mobileList");
    const savedScroll = list ? list.scrollTop : 0;
    const errorBox = root.querySelector("#mobileError");
    if (errorBox) errorBox.classList.add("hidden");

    if (append) {
      if (list && !list.querySelector(".list-loading")) {
        const loader = document.createElement("div");
        loader.className = "list-loading";
        loader.textContent = "Loading more...";
        list.appendChild(loader);
      }
    } else {
      currentPage = 1;
      totalPages = 1;
      if (list) list.replaceChildren(cloneTemplate("loadingTemplate"));
    }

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
        renderList(savedScroll, append);
        const count = root.querySelector("#mobileCount");
        if (count) count.textContent = String(total);
      } else if (!append) {
        applications = [];
        renderList(0, false);
      }
    } catch (error) {
      if (!authenticated || request !== listRequest) return;
      if (error.status === 401) {
        showLogin();
        return;
      }
      showError("Failed to fetch applications.");
      if (!append) {
        applications = [];
        renderList(0, false);
      }
    } finally {
      if (authenticated && request === listRequest) {
        listLoading = false;
        list?.querySelector(".list-loading")?.remove();
      }
    }
  }

  function renderList(savedScroll = 0, append = false) {
    const list = root.querySelector("#mobileList");
    if (!list) return;

    if (applications.length === 0) {
      list.replaceChildren(cloneTemplate("emptyTemplate"));
      return;
    }

    const cards = document.createDocumentFragment();
    applications.forEach((app) => cards.append(createCard(app)));
    if (applications.length >= total) {
      const listEnd = cloneTemplate("listEndTemplate").firstElementChild;
      listEnd.textContent = searchQuery.trim() || filters.active ? "All matching applications loaded" : "All applications loaded";
      cards.append(listEnd);
    }
    list.replaceChildren(cards);

    requestAnimationFrame(() => {
      list.scrollTop = append ? savedScroll : 0;
    });
  }

  function createCard(app) {
    const card = cloneTemplate("applicationCardTemplate").firstElementChild;
    const status = app.acceptanceStatus;
    const borderClass = !app.isReviewed ? "unreviewed" : status === "accepted" ? "accepted" : status === "rejected" ? "rejected" : "pending";
    const finalReview = app.isReviewed && (status === "accepted" || status === "rejected");
    const pendingReview = app.isReviewed && status === "pending";

    card.classList.add(borderClass);
    card.querySelector(".card-id").textContent = `#${app.id}`;
    card.querySelector(".card-date").textContent = formatDate(app.submissionDate);
    const badge = card.querySelector(".badge");
    badge.className = `badge ${app.isReviewed ? status || "" : "new"}`;
    badge.textContent = app.isReviewed ? status || "" : "New";

    card.querySelector(".player-avatar").textContent = (app.minecraftUsername || "?").charAt(0).toUpperCase();
    card.querySelector(".player-name").textContent = app.minecraftUsername || "";
    card.querySelector("[data-copy]").dataset.copy = app.minecraftUsername || "";
    card.querySelector('[data-value="discord"]').textContent = app.discordUsername || "";
    const age = card.querySelector('[data-value="age"]');
    age.className = getAgeClass(app.age);
    age.textContent = `${app.age} y/o`;

    card.querySelectorAll("[data-answer]").forEach((answer) => {
      const field = answer.dataset.answer;
      const key = `${app.id}-${field}`;
      answer.textContent = app[field] || "";
      answer.dataset.expand = key;
      answer.classList.toggle("expanded", expanded.has(key));
    });

    const action = (name) => card.querySelector(`[data-action="${name}"]`);
    const deleteButton = action("delete");
    if (finalReview) {
      action("accept").remove();
      action("reject").remove();
      deleteButton.disabled = isDeleting === app.id;
      if (deleteButton.disabled) deleteButton.textContent = "...";
    } else {
      action("unreview").remove();
    }
    if (finalReview || pendingReview) action("pending").remove();
    if (!pendingReview || !app.reviewNotes) action("notes").remove();
    deleteButton.classList.toggle("span-2", pendingReview);
    card.querySelectorAll("[data-action]").forEach((button) => {
      button.dataset.id = app.id;
    });
    return card;
  }

  let isProcessing = null;
  let isDeleting = null;

  function wireList() {
    const list = root.querySelector("#mobileList");

    list.addEventListener("click", async (event) => {
      const expand = event.target.closest("[data-expand]");
      if (expand) {
        const key = expand.dataset.expand;
        if (expanded.has(key)) expanded.delete(key);
        else expanded.add(key);
        expand.classList.toggle("expanded", expanded.has(key));
        return;
      }

      const copyTarget = event.target.closest("[data-copy]");
      if (copyTarget) {
        copyToClipboard(copyTarget.dataset.copy, () => {
          copyTarget.classList.add("copied");
          if (copiedTimer) clearTimeout(copiedTimer);
          copiedTimer = setTimeout(() => copyTarget.classList.remove("copied"), 2000);
        });
        return;
      }

      const button = event.target.closest("[data-action]");
      if (!button) return;

      const id = Number(button.dataset.id);
      const action = button.dataset.action;
      const app = applications.find((item) => item.id === id);
      if (!app) return;

      if (action === "notes") {
        await notesViewer(app);
        return;
      }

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

    list.addEventListener("scroll", () => {
      if (list.scrollTop + list.clientHeight >= list.scrollHeight - 300) {
        loadData({ append: true });
      }
    });
  }

  async function quickReview(app, status) {
    if (isProcessing) return;
    isProcessing = app.id;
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

  async function exportCsv() {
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

  function onKeydown(event) {
    const isCommand = event.metaKey || event.ctrlKey;
    if (isCommand && (event.key === "z" || event.key === "Z")) {
      if (!authenticated || !lastAction) return;
      event.preventDefault();
      if (Date.now() - lastAction.timestamp < UNDO_TIMEOUT) handleUndo();
    }
  }

  window.addEventListener("keydown", onKeydown);

  showLogin();

  api.validateToken().then((result) => {
    if (result && result.valid) {
      canManageAdmins = !!(result.admin && result.admin.canManageAdmins);
      showDashboard();
    }
  });
}

initAdminPage(initMobileAdmin);
