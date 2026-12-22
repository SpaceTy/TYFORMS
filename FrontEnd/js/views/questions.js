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
    const row = document.createElement("div");
    row.className = "account-row glass";
    row.style.flexWrap = "wrap";
    row.style.gap = "0.75rem";
    row.style.alignItems = "center";
    row.dataset.questionId = question.id;

    const order = document.createElement("div");
    order.style.display = "flex";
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

    const meta = document.createElement("div");
    meta.style.display = "flex";
    meta.style.gap = "0.75rem";
    meta.style.alignItems = "center";
    meta.style.flexWrap = "wrap";

    const typeSelect = document.createElement("select");
    typeSelect.className = "mc-input";
    typeSelect.style.width = "auto";
    typeSelect.style.padding = "0.35rem 0.5rem";
    (question.builtin ? [question.type] : QUESTION_TYPES).forEach((type) => {
      const option = document.createElement("option");
      option.value = type;
      option.textContent = TYPE_LABELS[type] || type;
      typeSelect.appendChild(option);
    });
    typeSelect.value = question.type;
    typeSelect.disabled = question.builtin;
    meta.appendChild(typeSelect);

    if (question.builtin) {
      const badge = document.createElement("span");
      badge.className = "account-badge seed";
      badge.textContent = "Built-in";
      meta.appendChild(badge);
    }

    const requiredLabel = document.createElement("label");
    requiredLabel.className = "permission-label";
    const requiredInput = document.createElement("input");
    requiredInput.type = "checkbox";
    requiredInput.className = "mc-radio";
    requiredInput.checked = question.required;
    if (question.key === "minecraftUsername") requiredInput.disabled = true;
    requiredLabel.append(requiredInput, document.createTextNode(" Required"));
    meta.appendChild(requiredLabel);

    const enabledLabel = document.createElement("label");
    enabledLabel.className = "permission-label";
    const enabledInput = document.createElement("input");
    enabledInput.type = "checkbox";
    enabledInput.className = "mc-radio";
    enabledInput.checked = question.enabled;
    if (question.key === "minecraftUsername") {
      enabledInput.disabled = true;
      enabledLabel.title = "The Minecraft username question is always required";
    }
    enabledLabel.append(enabledInput, document.createTextNode(" Enabled"));
    meta.appendChild(enabledLabel);

    main.append(labelInput, meta);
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
        });
        flash("Question updated.");
        if (await loadQuestions()) renderList();
      } catch (error) {
        showError((error.data && error.data.error) || "Failed to update question.");
        save.disabled = false;
      }
    });
    actions.appendChild(save);

    if (!question.builtin) {
      const del = document.createElement("button");
      del.type = "button";
      del.className = "mc-button small danger";
      del.textContent = "Delete";
      del.addEventListener("click", () => remove(question));
      actions.appendChild(del);
    }

    row.appendChild(actions);
    return row;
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
      if (!label) {
        showError("Question label is required.");
        return;
      }
      showError("");
      button.disabled = true;
      button.textContent = "Adding...";
      try {
        await api.createQuestion({ label, type, required, enabled: true });
        toast.success("Question added");
        form.reset();
        root.querySelector("#newQuestionRequired").checked = true;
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
