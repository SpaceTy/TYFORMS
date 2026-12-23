import api from "../api.js";
import { createApplicationFilters } from "../application-filters.js";
import { updateApplicationItem } from "../application-list.js";
import { createNavbar, initAdminPage } from "../components.js";
import { cloneTemplate } from "../templates.js";
import {
  confirmDialog,
  copyToClipboard,
  formatDate,
  notesEditor,
  toast,
} from "../ui.js";

const UNDO_TIMEOUT = 10000;

function initAdmin(root) {
  let authenticated = false;
  let localPassword = "";
  let isProcessing = null;
  let listLoading = false;
  let listRequest = 0;
  let mutationRevision = 0;
  let filters;
  let applications = [];
  let searchQuery = "";
  let searchFields = {};
  const SEARCHABLE_QUESTION_KEYS = ["discordUsername", "minecraftUsername", "favoriteAboutMinecraft", "understandingOfSMP"];
  let showSearch = false;
  let nextBeforeId = 0;
  let pageSize = 50;
  let total = 0;
  let loadedFilters = {};
  let loadedListKey = null;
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
  let questionLabels = {};
  let tableQuestions = [];
  let previewQuestions = [];
  const expandedDetails = new Set();

  function showLogin() {
    authenticated = false;
    lastAction = null;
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
    renderTableHeader();
    renderSearchFields();
  }

  function formatAnswerValue(value) {
    if (value === "" || value === undefined || value === null) return "";
    return value === "true" ? "Yes" : value === "false" ? "No" : String(value);
  }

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
      const value = formatAnswerValue(answerValue(app, question.key));
      if (value) seen.add(question.key);
      entries.push({
        key: question.key,
        label: question.label || questionLabels[question.key] || question.key,
        value: value || "—",
        empty: !value,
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
    renderSearchFields();

    input.addEventListener("input", () => {
      searchQuery = input.value;
      queueSearch();
    });

    panel.querySelector("#searchClose").addEventListener("click", closeSearch);
  }

  function renderSearchFields() {
    const container = root.querySelector("#searchFields");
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
      const label = document.createElement("label");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.dataset.field = field.key;
      checkbox.checked = !!searchFields[field.key];
      checkbox.addEventListener("change", () => {
        searchFields[field.key] = checkbox.checked;
        queueSearch();
      });
      const span = document.createElement("span");
      span.textContent = field.label;
      label.append(checkbox, " ", span);
      container.appendChild(label);
    }
  }

  function renderTableHeader() {
    const colgroup = root.querySelector("#tableColgroup");
    const head = root.querySelector("#tableHead");
    if (!colgroup || !head) return;
    colgroup.replaceChildren();
    head.replaceChildren();

    const addColumn = (width, label, centerClass = false, questionHeader = false) => {
      const col = document.createElement("col");
      if (width) col.style.width = width;
      colgroup.appendChild(col);
      const th = document.createElement("th");
      if (questionHeader) {
        th.className = "question-header";
        const wrap = document.createElement("div");
        wrap.className = "truncate tooltip-container";
        wrap.dataset.tooltip = label;
        wrap.textContent = label;
        th.appendChild(wrap);
      } else {
        if (centerClass) th.className = "center";
        th.textContent = label;
        th.title = label;
      }
      head.appendChild(th);
    };

    addColumn("5rem", "#");
    for (const question of previewQuestions) {
      addColumn("", question.label, false, true);
    }
    addColumn("9rem", "Date");
    addColumn("8rem", "Actions", true);

    const table = root.querySelector(".app-table.dynamic-questions");
    if (table) {
      const minWidthRem = 5 + 9 + 8 + previewQuestions.length * 4.5;
      table.style.minWidth = `${minWidthRem}rem`;
    }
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
    if (append && (listLoading || searchTimer || !nextBeforeId || applications.length >= total)) return;
    clearTimeout(searchTimer);
    searchTimer = null;
    const request = ++listRequest;
    listLoading = true;

    const tableScroll = root.querySelector("#tableScroll");
    const beforeId = append ? nextBeforeId : 0;
    const query = searchQuery;
    const fields = selectedFields();
    const requestedFilters = filters.values;
    const errorBox = root.querySelector("#adminError");
    const loadingMore = root.querySelector("#loadingMore");

    if (errorBox) errorBox.classList.add("hidden");
    loadingMore?.classList.toggle("hidden", !append);
    if (!append) {
      setRefreshLoading(true);
    }

    const refreshStarted = performance.now();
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
          applications = [];
          loadedFilters = requestedFilters;
          loadedListKey = JSON.stringify([query, fields, requestedFilters]);
        }
        total = response.total || 0;
        pageSize = response.pageSize || pageSize;
        nextBeforeId = incoming.length === pageSize ? incoming.at(-1).id : 0;
        applications.push(...incoming);
        renderRows(incoming, append);
        if (!append && tableScroll) tableScroll.scrollTop = 0;
      } else if (!append) {
        applications = [];
        total = 0;
        nextBeforeId = 0;
        renderRows([], false);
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

  function renderRows(incoming, append) {
    const tbody = root.querySelector("#tableBody");
    const rows = document.createDocumentFragment();
    incoming.forEach((app) => rows.append(createRow(app)));
    if (append) tbody.append(rows);
    else tbody.replaceChildren(rows);
    updateListSummary();
  }

  function updateListSummary() {
    const tableScroll = root.querySelector("#tableScroll");
    const emptyState = root.querySelector("#emptyState");
    const listEnd = root.querySelector("#listEnd");

    const filtered = searchQuery.trim() || Object.values(loadedFilters).some(Boolean);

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

    if (applications.length > 0 && applications.length >= total) {
      listEnd.textContent = `Showing all ${total} applications${filtered ? " (filtered)" : ""}`;
      listEnd.classList.remove("hidden");
    } else {
      listEnd.classList.add("hidden");
    }
  }

  function createRow(app) {
    const fragment = document.createDocumentFragment();
    const row = document.createElement("tr");
    row.dataset.applicationId = app.id;
    const reviewed = app.isReviewed;
    const status = app.acceptanceStatus;
    const finalReview = reviewed && (status === "accepted" || status === "rejected");
    const pendingReview = reviewed && status === "pending";
    const answerEntries = getAnswerEntries(app);
    const expanded = expandedDetails.has(app.id);

    row.classList.toggle("row-unreviewed", !reviewed);
    row.classList.toggle("row-clickable", answerEntries.length > 0);
    row.setAttribute("aria-expanded", answerEntries.length ? String(expanded) : "false");
    if (answerEntries.length) row.tabIndex = 0;

    const idCell = document.createElement("td");
    idCell.dataset.reviewCell = "";
    const idInner = document.createElement("div");
    idInner.className = "cell-id";
    const star = document.createElement("span");
    star.className = `review-star${reviewed ? " hidden" : ""}`;
    star.textContent = "⭐";
    idInner.appendChild(star);

    const idValue = document.createElement("span");
    idValue.style.marginLeft = "auto";
    idValue.textContent = app.id;
    idInner.appendChild(idValue);
    idCell.appendChild(idInner);

    const linkedWrap = document.createElement("span");
    linkedWrap.className = "tooltip-container linked-container";
    linkedWrap.dataset.tooltip = "";
    const linkedBadge = document.createElement("span");
    linkedBadge.className = "linked-badge hidden";
    linkedWrap.appendChild(linkedBadge);
    const linked = app.linkedApplications || [];
    if (linked.length) {
      linkedBadge.textContent = `⛓ ${linked.length + 1}`;
      linkedBadge.classList.remove("hidden");
      linkedWrap.dataset.tooltip = "Linked applications: " + linked
        .map((item) => `#${item.id} ${item.minecraftUsername || item.discordUsername} (${item.isReviewed ? item.acceptanceStatus : "unreviewed"})`)
        .join(" | ");
    }
    idCell.appendChild(linkedWrap);
    row.appendChild(idCell);

    for (const question of previewQuestions) {
      const display = formatAnswerValue(answerValue(app, question.key)) || "—";
      const cell = document.createElement("td");
      cell.dataset.reviewCell = "";
      cell.className = "question-cell";
      const wrap = document.createElement("div");
      wrap.className = "tooltip-container";
      wrap.dataset.tooltip = display === "—" ? "" : display;
      const text = document.createElement("div");
      text.className = `truncate${display === "—" ? "" : " copyable"}`;
      text.textContent = display;
      if (display !== "—") text.dataset.copy = display;
      wrap.appendChild(text);
      cell.appendChild(wrap);
      row.appendChild(cell);
    }

    const dateCell = document.createElement("td");
    dateCell.className = "date-cell";
    dateCell.dataset.reviewCell = "";
    const dateWrap = document.createElement("div");
    dateWrap.className = "tooltip-container";
    dateWrap.dataset.tooltip = formatDate(app.submissionDate, true);
    const dateText = document.createElement("div");
    dateText.className = "truncate";
    dateText.textContent = formatDate(app.submissionDate);
    dateWrap.appendChild(dateText);
    dateCell.appendChild(dateWrap);
    const reviewedDate = document.createElement("div");
    reviewedDate.className = `reviewed${reviewed ? "" : " hidden"}`;
    if (reviewed) reviewedDate.textContent = `Reviewed: ${formatDate(app.reviewedAt)}`;
    dateCell.appendChild(reviewedDate);
    const statusPill = document.createElement("span");
    statusPill.className = `status-pill ${reviewed && status ? status : "hidden"}`;
    statusPill.textContent = status === "accepted" ? "Accepted" : status === "rejected" ? "Rejected" : "Pending";
    dateCell.appendChild(statusPill);
    row.appendChild(dateCell);

    const actionsCell = document.createElement("td");
    actionsCell.className = "center";
    actionsCell.innerHTML = `
      <div class="actions-grid">
        <button type="button" class="action-btn accept" data-action="accept" title="Accept">✓</button>
        <button type="button" class="action-btn pending" data-action="pending" title="Pending">•</button>
        <button type="button" class="action-btn reject" data-action="reject" title="Reject">✕</button>
        <button type="button" class="action-btn remove" data-action="delete" title="Delete">🗑</button>
        <button type="button" class="action-btn neutral" data-action="unreview" title="Unreview">↶</button>
      </div>`;
    row.appendChild(actionsCell);

    row.querySelectorAll("[data-review-cell]").forEach((cell) => {
      cell.classList.toggle("cell-unreviewed", !reviewed);
    });

    const actions = actionsCell.querySelector(".actions-grid");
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

    fragment.append(row);

    if (answerEntries.length) {
      const detailRow = document.createElement("tr");
      detailRow.className = `answer-details-row${expanded ? "" : " hidden"}`;
      detailRow.dataset.detailFor = String(app.id);
      const detailCell = document.createElement("td");
      detailCell.colSpan = previewQuestions.length + 3;
      const layers = document.createElement("div");
      layers.className = "answer-layers";
      for (const entry of answerEntries) {
        const layer = document.createElement("div");
        layer.className = "answer-layer";
        const label = document.createElement("span");
        label.className = "answer-layer-label";
        label.textContent = entry.label;
        const value = document.createElement("span");
        value.className = `answer-layer-value${entry.empty ? " answer-layer-empty" : ""}`;
        value.textContent = entry.value;
        layer.append(label, value);
        layers.appendChild(layer);
      }
      detailCell.appendChild(layers);
      detailRow.appendChild(detailCell);
      fragment.appendChild(detailRow);
    }

    return fragment;
  }

  function toggleRowDetails(row) {
    const tbody = root.querySelector("#tableBody");
    const id = row.dataset.applicationId;
    if (!tbody || !id) return;
    const detailRow = tbody.querySelector(`[data-detail-for="${CSS.escape(id)}"]`);
    if (!detailRow) return;
    const willExpand = detailRow.classList.contains("hidden");
    detailRow.classList.toggle("hidden", !willExpand);
    if (willExpand) expandedDetails.add(Number(id));
    else expandedDetails.delete(Number(id));
    row.setAttribute("aria-expanded", String(willExpand));
  }

  function wireTable() {
    const tbody = root.querySelector("#tableBody");
    if (!tbody) return;

    tbody.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      if (event.target.closest("button, a, input, select, textarea, label, [data-copy]")) return;
      const row = event.target.closest("tr[data-application-id]");
      if (!row) return;
      event.preventDefault();
      toggleRowDetails(row);
    });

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
      if (button) {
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
        return;
      }

      if (event.target.closest("button, a, input, select, textarea, label")) return;
      const row = event.target.closest("tr[data-application-id]");
      if (!row) return;
      toggleRowDetails(row);
    });
  }

  async function mutateApplication(id, send, { remove = false, restoreKey = null } = {}) {
    if (isProcessing) return;
    const tbody = root.querySelector("#tableBody");
    if (!tbody) return;
    isProcessing = id;
    const buttons = tbody.querySelectorAll(`[data-id="${id}"]`);
    buttons.forEach((button) => { button.disabled = true; });
    try {
      const { data } = await send();
      if (!tbody.isConnected || !authenticated) return;
      if (!remove && data?.id !== id) throw new Error("Missing updated application");
      if (!remove) filters.rememberModifier(api.getUsername());
      mutationRevision++;
      const restore = restoreKey === loadedListKey && restoreKey !== null && (!nextBeforeId || id >= nextBeforeId);
      const delta = updateApplicationItem(tbody, applications, createRow, loadedFilters, id, remove ? null : data, restore);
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
