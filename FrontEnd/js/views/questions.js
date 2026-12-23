import api from "../api.js";
import { createNavbar, initAdminPage } from "../components.js";
import { cloneTemplate } from "../templates.js";
import { confirmDialog, toast } from "../ui.js";

const QUESTION_TYPES = ["text", "textarea", "number", "boolean", "timezone", "hours"];
const TYPE_LABELS = {
  text: "Short text",
  textarea: "Long text",
  number: "Number",
  boolean: "Yes / No",
  timezone: "Timezone selector",
  hours: "Hour availability",
};

const FLAG_ICONS = {
  required: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/></svg>',
  enabled: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.5"/></svg>',
  preview: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.8-7 10-7 10 7 10 7-3.8 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>',
};

const FLAG_TITLES = {
  required: "Required — applicants must answer this question",
  enabled: "Enabled — shown on the application form and asked by the Discord bot",
  preview: "Show in preview row — visible in application rows; unchecked questions only appear in the collapsible application information",
};

function createFlagToggle({ type, id = "", checked = false, disabled = false, onChange = null }) {
  const label = document.createElement("label");
  label.className = "question-flag";
  label.title = FLAG_TITLES[type];
  const input = document.createElement("input");
  input.type = "checkbox";
  if (id) input.id = id;
  input.checked = checked;
  input.disabled = disabled;
  if (onChange) input.addEventListener("change", onChange);
  input.setAttribute("aria-label", FLAG_TITLES[type]);
  const icon = document.createElement("span");
  icon.className = "question-flag-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.innerHTML = FLAG_ICONS[type];
  label.append(input, icon);
  return { label, input };
}

function initQuestions(root) {
  let questions = [];
  let noticeTimer = null;

  function showError(message) {
    const box = root.querySelector("#questionsError");
    if (!box) return;
    box.textContent = message;
    box.classList.toggle("hidden", !message);
  }

  function flash(message) {
    const box = root.querySelector("#questionsNotice");
    if (!box) return;
    box.textContent = message;
    box.classList.toggle("hidden", !message);
    if (noticeTimer) clearTimeout(noticeTimer);
    if (message) noticeTimer = setTimeout(() => box.classList.add("hidden"), 4000);
  }

  async function showDashboard() {
    root.replaceChildren(cloneTemplate("dashboardTemplate"));

    const navbar = await createNavbar({ onLogout: logout });
    root.querySelector("#navbarSlot").replaceWith(navbar.el);

    if (await loadQuestions()) renderQuestions();
  }

  async function loadQuestions() {
    showError("");
    try {
      const response = await api.getQuestions();
      questions = response.questions || [];
      return true;
    } catch (error) {
      if (error.status === 401) {
        location.replace("/admin");
        return false;
      }
      showError((error.data && error.data.error) || "Failed to load questions.");
      return false;
    }
  }

  function renderQuestions() {
    const body = root.querySelector("#questionsBody");
    if (!body) return;
    body.className = "";
    body.replaceChildren(cloneTemplate("questionsTemplate"));
    renderList();
    wireCreateForm();
  }

  function renderList() {
    const container = root.querySelector("#questionList");
    if (!container) return;
    container.replaceChildren();
    if (questions.length === 0) {
      const empty = document.createElement("p");
      empty.className = "text-center muted";
      empty.style.padding = "1rem 0";
      empty.textContent = "No questions configured.";
      container.appendChild(empty);
      return;
    }
    questions.forEach((question, index) => container.appendChild(createRow(question, index)));
  }

  function createRow(question, index) {
    const hardcoded = question.key === "minecraftUsername" || question.key === "discordUsername";
    const row = document.createElement("div");
    row.className = "account-row glass";
    row.style.flexWrap = "wrap";
    row.style.gap = "0.75rem";
    row.style.alignItems = "center";
    row.dataset.questionId = question.id;

    const order = document.createElement("div");
    order.style.display = "flex";
    order.style.flexDirection = "column";
    order.style.gap = "0.25rem";
    const up = document.createElement("button");
    up.type = "button";
    up.className = "mc-button small secondary";
    up.textContent = "↑";
    up.title = "Move up";
    up.disabled = index === 0;
    up.addEventListener("click", () => move(question, -1));
    const down = document.createElement("button");
    down.type = "button";
    down.className = "mc-button small secondary";
    down.textContent = "↓";
    down.title = "Move down";
    down.disabled = index === questions.length - 1;
    down.addEventListener("click", () => move(question, 1));
    order.append(up, down);
    row.appendChild(order);

    const main = document.createElement("div");
    main.style.flex = "1 1 18rem";
    main.style.minWidth = "0";
    main.style.display = "flex";
    main.style.flexDirection = "column";
    main.style.gap = "0.4rem";

    const labelInput = document.createElement("input");
    labelInput.className = "mc-input";
    labelInput.type = "text";
    labelInput.value = question.label;
    labelInput.setAttribute("aria-label", "Question label");
    labelInput.disabled = hardcoded;

    const meta = document.createElement("div");
    meta.style.display = "flex";
    meta.style.gap = "0.75rem";
    meta.style.alignItems = "center";
    meta.style.flexWrap = "wrap";

    const typeSelect = document.createElement("select");
    typeSelect.className = "mc-input";
    typeSelect.style.width = "auto";
    typeSelect.style.padding = "0.35rem 0.5rem";
    QUESTION_TYPES.forEach((type) => {
      const option = document.createElement("option");
      option.value = type;
      option.textContent = TYPE_LABELS[type] || type;
      typeSelect.appendChild(option);
    });
    typeSelect.value = question.type;
    typeSelect.disabled = hardcoded;
    meta.appendChild(typeSelect);

    if (hardcoded) {
      const badge = document.createElement("span");
      badge.className = "account-badge seed";
      badge.textContent = question.key === "discordUsername" ? "Hardcoded · auto-filled on Discord" : "Hardcoded";
      meta.appendChild(badge);
    }

    main.append(labelInput, meta);

    const flags = document.createElement("div");
    flags.className = "question-flags";
    const requiredToggle = createFlagToggle({
      type: "required",
      checked: question.required,
      disabled: hardcoded,
      onChange: (event) => saveFlag(question, "required", event.target, hardcoded),
    });
    const enabledToggle = createFlagToggle({
      type: "enabled",
      checked: question.enabled,
      disabled: hardcoded,
      onChange: (event) => saveFlag(question, "enabled", event.target, hardcoded),
    });
    const previewToggle = createFlagToggle({
      type: "preview",
      checked: question.showInPreview !== false,
      disabled: hardcoded,
      onChange: (event) => saveFlag(question, "showInPreview", event.target, hardcoded),
    });
    const requiredInput = requiredToggle.input;
    const enabledInput = enabledToggle.input;
    const previewInput = previewToggle.input;
    flags.append(requiredToggle.label, enabledToggle.label, previewToggle.label);
    row.appendChild(flags);
    row.appendChild(main);

    const actions = document.createElement("div");
    actions.style.display = "flex";
    actions.style.gap = "0.5rem";
    actions.style.alignItems = "center";

    const save = document.createElement("button");
    save.type = "button";
    save.className = "mc-button small";
    save.textContent = "Save";
    save.addEventListener("click", async () => {
      save.disabled = true;
      showError("");
      try {
        await api.updateQuestion(question.id, {
          label: labelInput.value.trim(),
          type: typeSelect.value,
          required: requiredInput.checked,
          enabled: enabledInput.checked,
          showInPreview: previewInput.checked,
        });
        flash("Question updated.");
        if (await loadQuestions()) renderList();
      } catch (error) {
        showError((error.data && error.data.error) || "Failed to update question.");
        save.disabled = false;
      }
    });
    if (!hardcoded) actions.appendChild(save);

    const del = document.createElement("button");
    del.type = "button";
    del.className = "mc-button small danger";
    del.textContent = "Delete";
    del.addEventListener("click", () => remove(question));
    if (!hardcoded) actions.appendChild(del);

    row.appendChild(actions);
    return row;
  }

  async function saveFlag(question, field, input, permanentlyDisabled) {
    const previous = !input.checked;
    showError("");
    input.disabled = true;
    try {
      const response = await api.updateQuestion(question.id, { [field]: input.checked });
      if (response && response.question) Object.assign(question, response.question);
      else question[field] = input.checked;
    } catch (error) {
      input.checked = previous;
      question[field] = previous;
      showError((error.data && error.data.error) || "Failed to update question.");
    } finally {
      input.disabled = permanentlyDisabled;
    }
  }

  async function move(question, direction) {
    showError("");
    try {
      await api.moveQuestion(question.id, direction);
      if (await loadQuestions()) renderList();
    } catch (error) {
      showError((error.data && error.data.error) || "Failed to move question.");
    }
  }

  async function remove(question) {
    showError("");
    const confirmed = await confirmDialog({
      title: "Delete Question",
      message: `Delete the question "${question.label}"? All answers to it will also be removed. This cannot be undone.`,
      confirmText: "Delete",
      cancelText: "Cancel",
    });
    if (!confirmed) return;
    try {
      await api.deleteQuestion(question.id);
      toast.success("Question deleted");
      if (await loadQuestions()) renderList();
    } catch (error) {
      showError((error.data && error.data.error) || "Failed to delete question.");
    }
  }

  function wireCreateForm() {
    const form = root.querySelector("#createQuestionForm");
    if (!form) return;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = root.querySelector("#createQuestionButton");
      const label = root.querySelector("#newQuestionLabel").value.trim();
      const type = root.querySelector("#newQuestionType").value;
      const required = root.querySelector("#newQuestionRequired").checked;
      const enabled = root.querySelector("#newQuestionEnabled").checked;
      const showInPreview = root.querySelector("#newQuestionShowInPreview").checked;
      if (!label) {
        showError("Question label is required.");
        return;
      }
      showError("");
      button.disabled = true;
      button.textContent = "Adding...";
      try {
        await api.createQuestion({ label, type, required, enabled, showInPreview });
        toast.success("Question added");
        form.reset();
        root.querySelector("#newQuestionRequired").checked = true;
        root.querySelector("#newQuestionEnabled").checked = true;
        root.querySelector("#newQuestionShowInPreview").checked = true;
        if (await loadQuestions()) renderList();
      } catch (error) {
        showError((error.data && error.data.error) || "Failed to add question.");
      } finally {
        button.disabled = false;
        button.textContent = "Add Question";
      }
    });
  }

  async function logout() {
    await api.logout();
    location.replace("/admin");
  }

  api.validateToken().then(async (result) => {
    if (!result || !result.valid) {
      location.replace("/admin");
      return;
    }
    await showDashboard();
  });
}

initAdminPage(initQuestions);
