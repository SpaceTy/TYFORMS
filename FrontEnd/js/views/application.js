import api from "../api.js";
import { initTimezonePickers } from "../timezone-picker.js";

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function requiredStar(required) {
  return required ? ' <span style="color:var(--red-500)">*</span>' : "";
}

function getTimezoneOptions(selected) {
  let zones = [];
  try {
    if (typeof Intl.supportedValuesOf === "function") {
      zones = Intl.supportedValuesOf("timeZone");
    }
  } catch (error) {
    zones = [];
  }
  if (!zones.includes("UTC")) zones.unshift("UTC");
  if (selected && !zones.includes(selected)) zones.unshift(selected);
  return zones
    .map((zone) => `<option value="${escapeHtml(zone)}" ${zone === selected ? "selected" : ""}>${escapeHtml(zone)}</option>`)
    .join("");
}

function detectTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch (error) {
    return "UTC";
  }
}

function renderHourOptions(name) {
  const hours = [];
  for (let hour = 0; hour < 24; hour++) {
    const value = `${String(hour).padStart(2, "0")}:00`;
    hours.push(`
      <label class="hour-option">
        <input class="mc-radio" type="checkbox" name="${escapeHtml(name)}" value="${value}">
        <span>${value}</span>
      </label>`);
  }
  return hours.join("");
}

function renderQuestion(question) {
  const star = requiredStar(question.required);
  const label = escapeHtml(question.label);
  const id = `q_${question.key}`;
  const required = question.required ? "required" : "";

  if (question.type === "boolean") {
    return `
      <div class="form-group" data-question-key="${escapeHtml(question.key)}">
        <span class="mc-label">${label}${star}</span>
        <div class="radio-list">
          <label class="radio-option"><input class="mc-radio" type="radio" name="q_${escapeHtml(question.key)}" value="yes" ${required}> yes</label>
          <label class="radio-option"><input class="mc-radio" type="radio" name="q_${escapeHtml(question.key)}" value="no" ${required}> no</label>
        </div>
      </div>`;
  }

  if (question.type === "timezone") {
    const detected = detectTimezone();
    return `
      <div class="form-group" data-question-key="${escapeHtml(question.key)}">
        <label class="mc-label" for="${escapeHtml(id)}">${label}${star}</label>
        <div class="timezone-picker" data-timezone-picker>
          <div class="timezone-map-wrap">
            <svg class="timezone-map" viewBox="0 0 500 250" role="img" aria-label="World map timezone selector"></svg>
            <div class="timezone-map-status"></div>
          </div>
          <select class="mc-input timezone-select" id="${escapeHtml(id)}" ${required}>
            ${getTimezoneOptions(detected)}
          </select>
        </div>
        <div class="form-hint">Click your region on the map or choose your timezone from the list. Your timezone was detected automatically — change it if it's incorrect.</div>
      </div>`;
  }

  if (question.type === "hours") {
    return `
      <div class="form-group" data-question-key="${escapeHtml(question.key)}">
        <span class="mc-label">${label}${star}</span>
        <div class="hours-grid">${renderHourOptions(`q_${question.key}`)}</div>
        <div class="form-hint">Select all hours (in your timezone) when you're most likely available for an interview.</div>
      </div>`;
  }

  if (question.type === "textarea") {
    return `
      <div class="form-group" data-question-key="${escapeHtml(question.key)}">
        <label class="mc-label" for="${escapeHtml(id)}">${label}${star}</label>
        <textarea class="mc-input" id="${escapeHtml(id)}" rows="3" ${required} autocomplete="off"></textarea>
      </div>`;
  }

  const type = question.type === "number" ? "number" : "text";
  const step = type === "number" ? 'step="any"' : "";
  const duplicateWarning = question.key === "minecraftUsername"
    ? `
      <div class="duplicate-warning hidden" data-duplicate-warning>
        <p class="duplicate-warning-text" data-duplicate-text></p>
        <label class="duplicate-confirm">
          <input class="mc-radio" type="checkbox" data-duplicate-confirm>
          <span>I understand — I have a serious, valid reason to apply again.</span>
        </label>
      </div>`
    : "";
  return `
    <div class="form-group" data-question-key="${escapeHtml(question.key)}">
      <label class="mc-label" for="${escapeHtml(id)}">${label}${star}</label>
      <input class="mc-input" id="${escapeHtml(id)}" type="${type}" ${step} ${required} autocomplete="off">
      ${duplicateWarning}
    </div>`;
}

function bindDuplicateUsernameCheck(root) {
  const form = root.querySelector("#application-form");
  const group = form?.querySelector('[data-question-key="minecraftUsername"]');
  const input = group?.querySelector("input");
  const warning = group?.querySelector("[data-duplicate-warning]");
  const text = group?.querySelector("[data-duplicate-text]");
  const confirmBox = group?.querySelector("[data-duplicate-confirm]");
  if (!form || !group || !input || !warning || !text || !confirmBox) return null;

  let timer = null;
  let requestId = 0;
  let lastChecked = "";
  let duplicate = { exists: false, count: 0, username: "" };

  function hideWarning() {
    warning.classList.add("hidden");
    confirmBox.checked = false;
    duplicate = { exists: false, count: 0, username: "" };
  }

  function showWarning(username, count) {
    const times = count > 1 ? ` (${count} applications already exist)` : "";
    text.textContent =
      `⚠️ An application with the Minecraft username "${username}" already exists${times}. ` +
      `If you have already applied, do NOT submit another application unless you have a serious, valid reason to do so. ` +
      `Re-applying without a good reason — for example, just hoping for a different result — will be rejected because of this. ` +
      `Only continue if you genuinely need to apply again; otherwise your new application will be rejected.`;
    warning.classList.remove("hidden");
    duplicate = { exists: true, count, username };
  }

  async function checkUsername({ force = false } = {}) {
    const username = input.value.trim();
    if (!username) {
      requestId++;
      lastChecked = "";
      hideWarning();
      return duplicate;
    }
    if (!force && username === lastChecked) return duplicate;
    const currentRequest = ++requestId;
    try {
      const result = await api.checkMinecraftUsername(username);
      if (currentRequest !== requestId || input.value.trim() !== username) return duplicate;
      lastChecked = username;
      if (result && result.exists) {
        const previous = duplicate;
        if (!previous.exists || previous.username !== username) confirmBox.checked = false;
        showWarning(username, result.count || 1);
      } else {
        hideWarning();
      }
    } catch (error) {
      // Ignore check failures; the application can still be submitted.
    }
    return duplicate;
  }

  input.addEventListener("input", () => {
    if (lastChecked && input.value.trim() !== lastChecked) hideWarning();
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => checkUsername(), 450);
  });
  input.addEventListener("blur", () => {
    if (timer) clearTimeout(timer);
    checkUsername();
  });
  confirmBox.addEventListener("change", () => {
    if (duplicate.exists) duplicate.username = input.value.trim();
  });

  form.ensureDuplicateAcknowledged = async () => {
    if (timer) clearTimeout(timer);
    const state = await checkUsername({ force: true });
    if (state.exists && !confirmBox.checked) {
      warning.classList.remove("hidden");
      warning.scrollIntoView({ behavior: "smooth", block: "center" });
      confirmBox.focus();
      return {
        ok: false,
        message:
          `You have already applied with the Minecraft username "${input.value.trim()}". ` +
          `Please read the warning below and confirm that you have a serious, valid reason to apply again. ` +
          `Otherwise, do not submit another application — it will be rejected.`,
      };
    }
    return { ok: true };
  };

  return hideWarning;
}

function collectPayload(form, questions) {
  const payload = {
    discordUsername: "",
    minecraftUsername: "",
    age: 0,
    favoriteAboutMinecraft: "",
    understandingOfSMP: "",
    joinedDiscord: false,
    answers: {},
  };

  for (const question of questions) {
    const group = form.querySelector(`[data-question-key="${CSS.escape(question.key)}"]`);
    if (!group) continue;

    if (question.type === "boolean") {
      const checked = group.querySelector("input[type=radio]:checked");
      if (checked) payload.answers[question.key] = checked.value === "yes" ? "true" : "false";
      continue;
    }

    if (question.type === "timezone") {
      const select = group.querySelector("select");
      payload.answers[question.key] = select ? select.value.trim() : "";
      continue;
    }

    if (question.type === "hours") {
      const selected = Array.from(group.querySelectorAll("input[type=checkbox]:checked"))
        .map((input) => input.value)
        .sort();
      payload.answers[question.key] = selected.join(", ");
      continue;
    }

    const input = group.querySelector("input, textarea");
    payload.answers[question.key] = input ? input.value.trim() : "";
  }

  return payload;
}

async function bindApplicationForm(root) {
  const form = root.querySelector("#application-form");
  const questionsContainer = root.querySelector("#applicationQuestions");
  const errorBox = root.querySelector("#formError");
  const submitButton = root.querySelector("#submitButton");

  let questions = [];
  let submitting = false;

  errorBox.classList.add("hidden");
  submitButton.disabled = true;
  submitButton.textContent = "Loading...";

  try {
    const response = await api.getApplicationQuestions();
    questions = response.questions || [];
  } catch (error) {
    questionsContainer.innerHTML = '<div class="form-error">Failed to load the application form. Please refresh the page.</div>';
    submitButton.textContent = "Submit Application";
    return;
  }

  if (questions.length === 0) {
    questionsContainer.innerHTML = '<div class="text-center muted">Applications are currently closed.</div>';
    submitButton.textContent = "Submit Application";
    return;
  }

  questionsContainer.innerHTML = questions.map(renderQuestion).join("");
  initTimezonePickers(root);
  bindDuplicateUsernameCheck(root);
  submitButton.disabled = false;
  submitButton.textContent = "Submit Application";

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting) return;

    if (!form.reportValidity()) return;

    for (const question of questions) {
      if (question.type === "hours" && question.required) {
        const group = form.querySelector(`[data-question-key="${CSS.escape(question.key)}"]`);
        if (group && !group.querySelector("input[type=checkbox]:checked")) {
          errorBox.textContent = `Please select at least one hour for: ${question.label}`;
          errorBox.classList.remove("hidden");
          return;
        }
      }
    }

    if (form.ensureDuplicateAcknowledged) {
      const check = await form.ensureDuplicateAcknowledged();
      if (!check.ok) {
        errorBox.textContent = check.message;
        errorBox.classList.remove("hidden");
        return;
      }
    }

    const payload = collectPayload(form, questions);

    submitting = true;
    errorBox.classList.add("hidden");
    submitButton.disabled = true;
    submitButton.textContent = "Submitting...";

    try {
      await api.submitApplication(payload);
      form.reset();
      location.assign("/thank-you");
    } catch (error) {
      if (error.status === 409) {
        errorBox.textContent =
          (error.data && error.data.error) || "A player with this Minecraft username already applied.";
      } else if (error.status === 400 && error.message) {
        errorBox.textContent = error.message;
      } else {
        errorBox.textContent = "There was an error submitting your application. Please try again.";
      }
      errorBox.classList.remove("hidden");
    } finally {
      submitting = false;
      submitButton.disabled = false;
      submitButton.textContent = "Submit Application";
    }
  });
}

document.getElementById("footerYear").textContent = new Date().getFullYear();
bindApplicationForm(document.getElementById("viewRoot"));
