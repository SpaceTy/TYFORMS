import api from "../api.js";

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

  if (question.key === "age") {
    return `
      <div class="form-group" data-question-key="age">
        <span class="mc-label">${label}${star}</span>
        <div class="age-row">
          <div class="age-slider-wrap">
            <div class="age-range-labels"><span>13</span><span>99</span></div>
            <div class="age-slider-holder">
              <input class="age-slider" id="ageSlider" type="range" min="13" max="99" step="1" value="16">
              <div class="age-tooltip" id="ageTooltip">16</div>
            </div>
          </div>
          <div class="age-number-wrap">
            <input class="mc-input age-number" id="ageNumber" type="number" min="13" max="99" value="16">
          </div>
        </div>
        <div class="form-hint">Drag the slider or type your age (13-99)</div>
      </div>`;
  }

  if (question.type === "boolean") {
    const required = question.required ? "required" : "";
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
    const id = `q_${question.key}`;
    const required = question.required ? "required" : "";
    const detected = detectTimezone();
    return `
      <div class="form-group" data-question-key="${escapeHtml(question.key)}">
        <label class="mc-label" for="${escapeHtml(id)}">${label}${star}</label>
        <select class="mc-input" id="${escapeHtml(id)}" ${required}>
          ${getTimezoneOptions(detected)}
        </select>
        <div class="form-hint">Your timezone was detected automatically. Change it if it's incorrect.</div>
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

  const id = `q_${question.key}`;
  const required = question.required ? "required" : "";
  if (question.type === "textarea") {
    return `
      <div class="form-group" data-question-key="${escapeHtml(question.key)}">
        <label class="mc-label" for="${escapeHtml(id)}">${label}${star}</label>
        <textarea class="mc-input" id="${escapeHtml(id)}" rows="3" ${required} autocomplete="off"></textarea>
      </div>`;
  }

  const type = question.type === "number" ? "number" : "text";
  const step = type === "number" ? 'step="any"' : "";
  return `
    <div class="form-group" data-question-key="${escapeHtml(question.key)}">
      <label class="mc-label" for="${escapeHtml(id)}">${label}${star}</label>
      <input class="mc-input" id="${escapeHtml(id)}" type="${type}" ${step} ${required} autocomplete="off">
    </div>`;
}

function bindAgeWidgets(root) {
  const form = root.querySelector("#application-form");
  const slider = root.querySelector("#ageSlider");
  const numberInput = root.querySelector("#ageNumber");
  const tooltip = root.querySelector("#ageTooltip");
  if (!slider || !numberInput || !tooltip) return () => {};

  let tooltipTimer = null;

  function updateTooltip(show) {
    const value = Number(slider.value);
    tooltip.textContent = String(value);
    const percent = (value - 13) / 86;
    const position = percent * Math.max(0, slider.offsetWidth - 20) + 10;
    tooltip.style.left = `${position}px`;
    tooltip.classList.toggle("visible", show);
  }

  function showTooltip() {
    if (tooltipTimer) clearTimeout(tooltipTimer);
    updateTooltip(true);
    tooltipTimer = setTimeout(() => {
      tooltip.classList.remove("visible");
    }, 3000);
  }

  function syncAge(source) {
    if (source === "slider") {
      numberInput.value = slider.value;
    } else {
      let value = Number(numberInput.value);
      if (Number.isNaN(value)) value = 13;
      value = Math.min(99, Math.max(13, value));
      numberInput.value = String(value);
      slider.value = String(value);
    }
    showTooltip();
  }

  const onSliderInput = () => syncAge("slider");
  const onSliderDown = () => showTooltip();
  const onNumberInput = () => syncAge("number");
  const onNumberFocus = () => showTooltip();
  slider.addEventListener("input", onSliderInput);
  slider.addEventListener("mousedown", onSliderDown);
  slider.addEventListener("touchstart", onSliderDown, { passive: true });
  numberInput.addEventListener("input", onNumberInput);
  numberInput.addEventListener("focus", onNumberFocus);

  const onResize = () => updateTooltip(tooltip.classList.contains("visible"));
  window.addEventListener("resize", onResize);
  requestAnimationFrame(() => updateTooltip(false));
  showTooltip();

  return () => {
    slider.removeEventListener("input", onSliderInput);
    slider.removeEventListener("mousedown", onSliderDown);
    slider.removeEventListener("touchstart", onSliderDown);
    numberInput.removeEventListener("input", onNumberInput);
    numberInput.removeEventListener("focus", onNumberFocus);
    window.removeEventListener("resize", onResize);
  };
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

    if (question.key === "age") {
      payload.age = Number(group.querySelector("#ageSlider").value);
      continue;
    }

    if (question.type === "boolean" || question.key === "joinedDiscord") {
      const checked = group.querySelector("input[type=radio]:checked");
      const value = checked ? checked.value === "yes" : false;
      if (question.key === "joinedDiscord") payload.joinedDiscord = value;
      else if (checked) payload.answers[question.key] = value ? "true" : "false";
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
    const value = input ? input.value.trim() : "";
    switch (question.key) {
      case "discordUsername":
        payload.discordUsername = value;
        break;
      case "minecraftUsername":
        payload.minecraftUsername = value;
        break;
      case "favoriteAboutMinecraft":
        payload.favoriteAboutMinecraft = value;
        break;
      case "understandingOfSMP":
        payload.understandingOfSMP = value;
        break;
      default:
        payload.answers[question.key] = value;
    }
  }

  return payload;
}

async function bindApplicationForm(root) {
  const form = root.querySelector("#application-form");
  const questionsContainer = root.querySelector("#applicationQuestions");
  const errorBox = root.querySelector("#formError");
  const submitButton = root.querySelector("#submitButton");

  let questions = [];
  let cleanupAge = () => {};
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
  cleanupAge = bindAgeWidgets(root);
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

    const payload = collectPayload(form, questions);

    submitting = true;
    errorBox.classList.add("hidden");
    submitButton.disabled = true;
    submitButton.textContent = "Submitting...";

    try {
      await api.submitApplication(payload);
      form.reset();
      cleanupAge();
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
