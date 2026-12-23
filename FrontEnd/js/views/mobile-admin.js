import api from "../api.js";
import { createApplicationFilters } from "../application-filters.js";
import { updateApplicationItem } from "../application-list.js";
import { createProfileMenu, initAdminPage } from "../components.js";
import { cloneTemplate } from "../templates.js";
import {
  confirmDialog,
  copyToClipboard,
  formatDate,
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
  let mutationRevision = 0;
  let filters;
  let searchQuery = "";
  let searchFields = {};
  const SEARCHABLE_QUESTION_KEYS = ["discordUsername", "minecraftUsername", "favoriteAboutMinecraft", "understandingOfSMP"];
  let showSearch = false;
  let showMenu = false;
  let nextBeforeId = 0;
  let pageSize = 50;
  let total = 0;
  let loadedFilters = {};
  let loadedListKey = null;
  let lastAction = null;
  let profileCleanup = null;
  let searchTimer = null;
  let copiedTimer = null;
  let copiedTarget = null;
  let newPollTimer = null;
  let lastServerTime = null;
  let firstPoll = true;
  const expanded = new Set();
  let questionLabels = {};
  let tableQuestions = [];
  let previewQuestions = [];
  let isProcessing = null;

  function showLogin() {
    authenticated = false;
    lastAction = null;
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
    await loadQuestionLabels();
    await loadData();
    startNewApplicationPolling();
  }

  async function loadQuestionLabels() {
    try {
      const response = await api.getQuestions();
      const questions = response.questions || [];
      tableQuestions = questions;
      previewQuestions = questions.filter((q) => q.showInPreview !== false);
      questionLabels = Object.fromEntries(questions.map((q) => [q.key, q.label]));
    } catch (error) {
      tableQuestions = [];
      previewQuestions = [];
      questionLabels = {};
    }
    renderChips();
  }

  function formatAnswerValue(value) {
    if (value === "" || value === undefined || value === null) return "";
    return value === "true" ? "Yes" : value === "false" ? "No" : String(value);
  }

  function answerTone(value) {
    if (value === true || value === "true") return "yes";
    if (value === false || value === "false") return "no";
    return "";
  }

  const DISCORD_ICON = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.376-.444.865-.608 1.25a18.27 18.27 0 0 0-5.487 0c-.164-.394-.406-.875-.618-1.25a.077.077 0 0 0-.078-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.028C.533 9.046-.319 13.58.099 18.058a.082.082 0 0 0 .031.056c2.053 1.508 4.042 2.423 5.993 3.03a.078.078 0 0 0 .084-.028c.462-.63.873-1.295 1.226-1.994a.076.076 0 0 0-.041-.106c-.653-.247-1.275-.55-1.873-.892a.077.077 0 0 1-.007-.128c.126-.094.251-.192.371-.291a.074.074 0 0 1 .078-.011c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.099.246.198.373.292a.077.077 0 0 1-.007.127 12.3 12.3 0 0 1-1.873.892.077.077 0 0 0-.04.106c.36.698.772 1.363 1.225 1.993a.076.076 0 0 0 .084.029c1.961-.607 3.95-1.522 6.002-3.03a.077.077 0 0 0 .032-.055c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.029zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.175 1.096 2.156 2.42 0 1.333-.946 2.418-2.156 2.418z"/></svg>`;

  function answerValue(app, key) {
    const answers = app.answers || {};
    if (Object.prototype.hasOwnProperty.call(answers, key)) return answers[key];
    switch (key) {
      case "discordUsername": return app.discordUsername;
      case "minecraftUsername": return app.minecraftUsername;
      case "age": return app.age ? String(app.age) : "";
      case "favoriteAboutMinecraft": return app.favoriteAboutMinecraft;
      case "understandingOfSMP": return app.understandingOfSMP;
      case "joinedDiscord": return String(!!app.joinedDiscord);
      default: return "";
    }
  }

  function getAnswerEntries(app) {
    const answers = app.answers || {};
    const seen = new Set();
    const entries = [];
    for (const question of tableQuestions) {
      const rawValue = answerValue(app, question.key);
      const value = formatAnswerValue(rawValue);
      if (value) seen.add(question.key);
      entries.push({
        key: question.key,
        label: question.label || questionLabels[question.key] || question.key,
        value: value || "—",
        empty: !value,
        tone: value ? answerTone(rawValue) : "",
      });
    }
    for (const [key, rawValue] of Object.entries(answers)) {
      if (seen.has(key)) continue;
      const value = formatAnswerValue(rawValue);
      if (!value) continue;
      entries.push({
        key,
        label: questionLabels[key] || key,
        value,
        empty: false,
        tone: answerTone(rawValue),
      });
    }
    return entries;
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
        else if (action === "history") location.assign("/admin/history");
        else if (action === "questions") location.assign("/admin/questions");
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

    renderChips();
  }

  function renderChips() {
    const container = root.querySelector(".search-chips");
    if (!container) return;
    container.replaceChildren();

    const fields = [];
    for (const key of SEARCHABLE_QUESTION_KEYS) {
      const question = tableQuestions.find((q) => q.key === key);
      if (question) fields.push({ key, label: question.label });
    }
    fields.push({ key: "id", label: "ID" });
    const defaults = { discordUsername: true, minecraftUsername: true, favoriteAboutMinecraft: false, understandingOfSMP: false, id: false };

    for (const field of fields) {
      if (!(field.key in searchFields)) searchFields[field.key] = !!defaults[field.key];
      const chip = document.createElement("label");
      chip.className = "chip";
      chip.dataset.chip = field.key;
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.dataset.field = field.key;
      checkbox.checked = !!searchFields[field.key];
      chip.classList.toggle("active", checkbox.checked);
      chip.append(checkbox, " ", field.label);
      chip.addEventListener("click", (event) => {
        if (event.target === checkbox) return;
        event.preventDefault();
        checkbox.checked = !checkbox.checked;
        searchFields[field.key] = checkbox.checked;
        chip.classList.toggle("active", checkbox.checked);
        queueSearch();
      });
      checkbox.addEventListener("change", () => {
        searchFields[field.key] = checkbox.checked;
        chip.classList.toggle("active", checkbox.checked);
        queueSearch();
      });
      container.appendChild(chip);
    }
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
    if (append && (listLoading || searchTimer || !nextBeforeId || applications.length >= total)) return;
    clearTimeout(searchTimer);
    searchTimer = null;
    const request = ++listRequest;
    listLoading = true;

    const list = root.querySelector("#mobileList");
    const beforeId = append ? nextBeforeId : 0;
    const query = searchQuery;
    const fields = selectedFields();
    const requestedFilters = filters.values;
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
      applications = [];
      if (list) list.replaceChildren(cloneTemplate("loadingTemplate"));
    }

    try {
      // Discard any list snapshot that could predate a completed mutation.
      let response, revision;
      do {
        revision = mutationRevision;
        response = await api.getApplications(localPassword, query, fields, 1, pageSize, requestedFilters, beforeId);
        if (!authenticated || request !== listRequest) return;
      } while (revision !== mutationRevision);

      if (response && response.success) {
        if (response.modifiers) filters.setModifiers(response.modifiers);
        const incoming = response.data || [];
        if (!append) {
          loadedFilters = requestedFilters;
          loadedListKey = JSON.stringify([query, fields, requestedFilters]);
        }
        total = response.total || 0;
        pageSize = response.pageSize || pageSize;
        nextBeforeId = incoming.length === pageSize ? incoming.at(-1).id : 0;
        applications.push(...incoming);
        renderCards(incoming, append);
      } else if (!append) {
        total = 0;
        nextBeforeId = 0;
        renderCards([], false);
      }
    } catch (error) {
      if (!authenticated || request !== listRequest) return;
      if (error.status === 401) {
        showLogin();
        return;
      }
      showError("Failed to fetch applications.");
      if (!append) {
        total = 0;
        nextBeforeId = 0;
        renderCards([], false);
      }
    } finally {
      if (authenticated && request === listRequest) {
        listLoading = false;
        list?.querySelector(".list-loading")?.remove();
      }
    }
  }

  function renderCards(incoming, append) {
    const list = root.querySelector("#mobileList");
    const cards = document.createDocumentFragment();
    incoming.forEach((app) => cards.append(createCard(app)));
    if (append) list.insertBefore(cards, list.querySelector(".list-loading"));
    else list.replaceChildren(cards);
    updateListSummary();
  }

  function updateListSummary() {
    const list = root.querySelector("#mobileList");
    root.querySelector("#mobileCount").textContent = total;
    const empty = list.querySelector(".mobile-empty");
    if (applications.length === 0) {
      if (!empty && !list.querySelector(".mobile-loading")) list.append(cloneTemplate("emptyTemplate"));
    } else {
      empty?.remove();
    }

    let listEnd = list.querySelector(".list-end");
    if (applications.length > 0 && applications.length >= total) {
      if (!listEnd) {
        listEnd = cloneTemplate("listEndTemplate").firstElementChild;
        list.append(listEnd);
      }
      listEnd.textContent = searchQuery.trim() || filters.active ? "All matching applications loaded" : "All applications loaded";
    } else {
      listEnd?.remove();
    }
  }

  function createCard(app) {
    const card = cloneTemplate("applicationCardTemplate").firstElementChild;
    card.dataset.applicationId = app.id;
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
    const discordBadge = card.querySelector(".discord-badge");
    if (app.fromDiscord) {
      discordBadge.classList.remove("hidden");
      discordBadge.title = "Submitted through Discord";
      discordBadge.setAttribute("role", "img");
      discordBadge.setAttribute("aria-label", "Submitted through Discord");
      discordBadge.innerHTML = DISCORD_ICON;
    } else {
      discordBadge.classList.add("hidden");
      discordBadge.innerHTML = "";
      discordBadge.removeAttribute("role");
      discordBadge.removeAttribute("aria-label");
      discordBadge.removeAttribute("title");
    }

    const linked = app.linkedApplications || [];
    const linkedBox = card.querySelector(".card-linked");
    if (linked.length) {
      linkedBox.classList.remove("hidden");
      linkedBox.textContent = "Linked applications: " + linked
        .map((item) => `#${item.id} ${item.minecraftUsername || item.discordUsername} (${item.isReviewed ? item.acceptanceStatus : "unreviewed"})`)
        .join(", ");
    } else {
      linkedBox.classList.add("hidden");
      linkedBox.textContent = "";
    }

    const player = card.querySelector(".card-player");
    const minecraftQuestion = previewQuestions.find((q) => q.key === "minecraftUsername");
    const minecraftHiddenInPreview = tableQuestions.some((q) => q.key === "minecraftUsername" && q.showInPreview === false);
    if (minecraftHiddenInPreview || (!minecraftQuestion && !app.minecraftUsername)) {
      player.classList.add("hidden");
    } else {
      const mcName = answerValue(app, "minecraftUsername") || app.minecraftUsername || "";
      card.querySelector(".player-avatar").textContent = (mcName || "?").charAt(0).toUpperCase();
      card.querySelector(".player-name").textContent = mcName;
      card.querySelector("[data-copy]").dataset.copy = mcName;
      const meta = card.querySelector(".player-meta");
      meta.replaceChildren();
      const discordQuestion = previewQuestions.find((q) => q.key === "discordUsername");
      const ageQuestion = previewQuestions.find((q) => q.key === "age");
      const parts = [];
      if (discordQuestion) parts.push(formatAnswerValue(answerValue(app, "discordUsername")) || "—");
      if (ageQuestion) parts.push(`${formatAnswerValue(answerValue(app, "age")) || "—"}`);
      meta.textContent = parts.join(" • ");
      meta.classList.toggle("hidden", parts.length === 0);
    }

    const qa = card.querySelector(".card-qa");
    qa.replaceChildren();
    for (const entry of getAnswerEntries(app)) {
      const wrap = document.createElement("div");
      const label = document.createElement("span");
      label.className = "card-qa-label";
      label.textContent = entry.label;
      const text = document.createElement("p");
      text.className = `card-qa-text${entry.empty ? " answer-layer-empty" : ""}${entry.tone ? ` answer-${entry.tone}` : ""}`;
      text.textContent = entry.value;
      const key = `${app.id}-${entry.key}`;
      text.dataset.expand = key;
      text.classList.toggle("expanded", expanded.has(key));
      wrap.append(label, text);
      qa.appendChild(wrap);
    }

    const action = (name) => card.querySelector(`[data-action="${name}"]`);
    const deleteButton = action("delete");
    if (finalReview) {
      action("accept").remove();
      action("reject").remove();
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
          if (copiedTimer) clearTimeout(copiedTimer);
          if (copiedTarget) copiedTarget.classList.remove("copied");
          copiedTarget = copyTarget;
          copyTarget.classList.add("copied");
          copiedTimer = setTimeout(() => {
            copyTarget.classList.remove("copied");
            if (copiedTarget === copyTarget) copiedTarget = null;
          }, 2000);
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

  async function mutateApplication(id, send, { remove = false, restoreKey = null } = {}) {
    if (isProcessing) return;
    const list = root.querySelector("#mobileList");
    if (!list) return;
    isProcessing = id;
    const buttons = list.querySelectorAll(`[data-id="${id}"]`);
    buttons.forEach((button) => { button.disabled = true; });
    try {
      const { data } = await send();
      if (!list.isConnected || !authenticated) return;
      if (!remove && data?.id !== id) throw new Error("Missing updated application");
      if (!remove) filters.rememberModifier(api.getUsername());
      mutationRevision++;
      const restore = restoreKey === loadedListKey && restoreKey !== null && (!nextBeforeId || id >= nextBeforeId);
      const delta = updateApplicationItem(list, applications, createCard, loadedFilters, id, remove ? null : data, restore);
      total += delta;
      updateListSummary();
      if (delta < 0 && !applications.length) loadData({ append: true });
      return { removedFrom: delta < 0 ? loadedListKey : null };
    } finally {
      isProcessing = null;
      buttons.forEach((button) => { button.disabled = false; });
    }
  }

  async function quickReview(app, status) {
    await saveReview(app, status, "", `Failed to mark as ${status}`);
  }

  async function openNotes(app, status) {
    const result = await notesEditor({ application: app, status });
    if (result) await saveReview(app, result.status, result.notes, "Failed to save review");
  }

  async function saveReview(app, status, notes, errorMessage) {
    const previousStatus = app.isReviewed ? app.acceptanceStatus : "unreviewed";
    const previousNotes = app.reviewNotes || "";

    try {
      const result = await mutateApplication(app.id, () => api.reviewApplication(app.id, localPassword, notes, status));
      if (!result) return;
      lastAction = { appId: app.id, previousStatus, previousNotes, timestamp: Date.now(), ...result };
      toast.success(`Application marked as ${status}`, () => handleUndo());
    } catch (error) {
      toast.error(errorMessage);
    }
  }

  async function handleUndo() {
    if (!lastAction) return;
    const { appId, previousStatus, previousNotes, removedFrom } = lastAction;
    const unreview = previousStatus === "unreviewed";

    try {
      const result = await mutateApplication(appId, () => unreview
        ? api.unreviewApplication(appId, localPassword)
        : api.reviewApplication(appId, localPassword, previousNotes, previousStatus), { restoreKey: removedFrom });
      if (!result) return;
      lastAction = null;
      toast.success(unreview ? "Action undone - application unreviewed" : `Action undone - reverted to ${previousStatus}`);
    } catch (error) {
      toast.error("Failed to undo action");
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

    try {
      if (await mutateApplication(id, () => api.unreviewApplication(id, localPassword))) {
        toast.success("Application unreviewed");
      }
    } catch (error) {
      toast.error("Failed to unreview application");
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

    try {
      if (await mutateApplication(id, () => api.deleteApplication(id, localPassword), { remove: true })) {
        if (lastAction?.appId === id) lastAction = null;
        toast.success("Application deleted");
      }
    } catch (error) {
      toast.error("Failed to delete application");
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
