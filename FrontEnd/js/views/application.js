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

const WEEK_DAYS = [
  { key: "mon", label: "Monday", short: "Mon" },
  { key: "tue", label: "Tuesday", short: "Tue" },
  { key: "wed", label: "Wednesday", short: "Wed" },
  { key: "thu", label: "Thursday", short: "Thu" },
  { key: "fri", label: "Friday", short: "Fri" },
  { key: "sat", label: "Saturday", short: "Sat" },
  { key: "sun", label: "Sunday", short: "Sun" },
];

function formatHour12(hour) {
  const suffix = hour < 12 ? "AM" : "PM";
  const display = hour % 12 === 0 ? 12 : hour % 12;
  return `${display}:00 ${suffix}`;
}

function formatHourRanges(hours) {
  const ranges = [];
  let start = null;
  let previous = null;
  for (const hour of hours) {
    if (start === null) {
      start = hour;
      previous = hour;
    } else if (hour === previous + 1) {
      previous = hour;
    } else {
      ranges.push([start, previous]);
      start = hour;
      previous = hour;
    }
  }
  if (start !== null) ranges.push([start, previous]);
  const label = (hour) => `${String(hour).padStart(2, "0")}:00`;
  return ranges.map(([from, to]) => (from === to ? label(from) : `${label(from)}–${label(to)}`)).join(", ");
}

function clockMarkup(period) {
  const center = 60;
  const radius = 56;
  const point = (angle, r) => {
    const rad = (angle * Math.PI) / 180;
    return [center + Math.cos(rad) * r, center + Math.sin(rad) * r];
  };
  let segments = "";
  let numbers = "";
  for (let index = 0; index < 12; index++) {
    const hour = period === "am" ? index : index + 12;
    const centerAngle = -90 + index * 30;
    const startAngle = centerAngle - 15;
    const endAngle = centerAngle + 15;
    const [x1, y1] = point(startAngle, radius);
    const [x2, y2] = point(endAngle, radius);
    const rangeTitle = `${formatHour12(hour)} to ${formatHour12((hour + 1) % 24)}`;
    segments += `<path class="clock-segment" data-hour="${hour}" role="button" tabindex="0" aria-pressed="false" aria-label="${rangeTitle}" d="M ${center} ${center} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${radius} ${radius} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z"><title>${rangeTitle}</title></path>`;
    const [lx, ly] = point(centerAngle, 41);
    numbers += `<text class="clock-number" x="${lx.toFixed(2)}" y="${ly.toFixed(2)}" text-anchor="middle" dominant-baseline="central">${index === 0 ? 12 : index}</text>`;
  }
  return `
    <div class="clock">
      <svg class="clock-svg" viewBox="0 0 120 120" role="group" aria-label="${period.toUpperCase()} hours">
        <circle class="clock-face" cx="${center}" cy="${center}" r="${radius}"></circle>
        ${segments}
        <circle class="clock-center" cx="${center}" cy="${center}" r="15"></circle>
        <text class="clock-period" x="${center}" y="${center}" text-anchor="middle" dominant-baseline="central">${period.toUpperCase()}</text>
        ${numbers}
      </svg>
    </div>`;
}

function hoursPickerMarkup() {
  const dayTabs = WEEK_DAYS
    .map((day) => `<button type="button" class="day-tab" data-day-tab="${day.key}" aria-pressed="false" title="${day.label}">${day.short}</button>`)
    .join("");
  const copyTargets = WEEK_DAYS
    .map((day) => `<button type="button" class="copy-target" data-copy-target="${day.key}" aria-pressed="false">${day.short}</button>`)
    .join("");
  return `
    <div class="week-days-line" role="group" aria-label="Days of the week">
      ${dayTabs}
    </div>
    <div class="week-day-head">
      <span class="week-day-summary" data-day-summary></span>
      <div class="week-day-actions">
        <button type="button" class="week-btn" data-day-clear>Clear</button>
        <button type="button" class="week-btn" data-copy-toggle aria-expanded="false" title="Copy this day's hours to other days">Copy</button>
      </div>
    </div>
    <div class="week-clocks">
      ${clockMarkup("pm")}
      ${clockMarkup("am")}
    </div>
    <div class="week-copy-panel hidden" data-copy-panel>
      <span class="week-copy-label">Copy <span data-copy-source></span> to:</span>
      <div class="week-copy-targets">${copyTargets}</div>
      <div class="week-copy-actions">
        <button type="button" class="week-btn" data-copy-apply>Copy</button>
        <button type="button" class="week-btn" data-copy-cancel>Cancel</button>
      </div>
    </div>`;
}

function initHourPickers(root) {
  root.querySelectorAll("[data-hours-picker]").forEach((picker) => {
    picker.innerHTML = hoursPickerMarkup();
    const schedule = Object.fromEntries(WEEK_DAYS.map((day) => [day.key, new Set()]));
    picker.hoursSchedule = schedule;
    let activeDay = WEEK_DAYS[0].key;
    let dragState = null;
    let suppressClick = false;

    const summary = picker.querySelector("[data-day-summary]");
    const copySource = picker.querySelector("[data-copy-source]");
    const copyPanel = picker.querySelector("[data-copy-panel]");
    const copyToggle = picker.querySelector("[data-copy-toggle]");

    function selectedHours(dayKey) {
      return Array.from(schedule[dayKey] || []).sort((a, b) => a - b);
    }

    function setCopyPanelOpen(open) {
      if (!copyPanel || !copyToggle) return;
      copyPanel.classList.toggle("hidden", !open);
      copyToggle.setAttribute("aria-expanded", String(open));
      if (!open) {
        picker.querySelectorAll("[data-copy-target]").forEach((button) => {
          button.setAttribute("aria-pressed", "false");
        });
      }
    }

    function updatePicker() {
      const activeHours = schedule[activeDay];
      picker.querySelectorAll(".clock-segment").forEach((segment) => {
        const hour = Number(segment.dataset.hour);
        segment.setAttribute("aria-pressed", String(activeHours.has(hour)));
      });
      picker.querySelectorAll("[data-day-tab]").forEach((button) => {
        const key = button.dataset.dayTab;
        button.setAttribute("aria-pressed", String(key === activeDay));
        button.classList.toggle("has-hours", schedule[key].size > 0);
      });
      const day = WEEK_DAYS.find((item) => item.key === activeDay);
      const hours = selectedHours(activeDay);
      if (summary) {
        const value = hours.length === 0
          ? "Unavailable"
          : hours.length === 24
            ? "All day"
            : formatHourRanges(hours);
        summary.textContent = `${day.label}: ${value}`;
      }
      if (copySource) copySource.textContent = day.short;
      picker.querySelectorAll("[data-copy-target]").forEach((button) => {
        button.classList.toggle("hidden", button.dataset.copyTarget === activeDay);
      });
    }

    function setHour(hour, value) {
      const activeHours = schedule[activeDay];
      if (activeHours.has(hour) === value) return;
      if (value) activeHours.add(hour);
      else activeHours.delete(hour);
      updatePicker();
    }

    function toggleSegment(segment) {
      const hour = Number(segment.dataset.hour);
      setHour(hour, !schedule[activeDay].has(hour));
    }

    function paintSegment(segment, value) {
      setHour(Number(segment.dataset.hour), value);
    }

    function endDrag(event) {
      if (!dragState || (event && event.pointerId !== dragState.pointerId)) return;
      if (event && picker.hasPointerCapture?.(event.pointerId)) {
        picker.releasePointerCapture(event.pointerId);
      }
      dragState = null;
      setTimeout(() => { suppressClick = false; }, 0);
    }

    picker.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const segment = event.target.closest(".clock-segment");
      if (!segment) return;
      event.preventDefault();
      suppressClick = true;
      const value = !schedule[activeDay].has(Number(segment.dataset.hour));
      dragState = { pointerId: event.pointerId, value };
      paintSegment(segment, value);
      try {
        picker.setPointerCapture(event.pointerId);
      } catch (error) {
        // Pointer capture is best-effort; dragging still works inside the picker.
      }
    });

    picker.addEventListener("pointermove", (event) => {
      if (!dragState || event.pointerId !== dragState.pointerId) return;
      const hovered = document.elementFromPoint(event.clientX, event.clientY);
      const segment = hovered?.closest?.(".clock-segment");
      if (segment && picker.contains(segment)) paintSegment(segment, dragState.value);
    });

    picker.addEventListener("pointerup", endDrag);
    picker.addEventListener("pointercancel", endDrag);

    picker.addEventListener("click", (event) => {
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      const segment = event.target.closest(".clock-segment");
      if (segment) {
        toggleSegment(segment);
        return;
      }

      const dayTab = event.target.closest("[data-day-tab]");
      if (dayTab) {
        if (dayTab.dataset.dayTab !== activeDay) {
          activeDay = dayTab.dataset.dayTab;
          setCopyPanelOpen(false);
          updatePicker();
        }
        return;
      }

      if (event.target.closest("[data-day-clear]")) {
        schedule[activeDay].clear();
        updatePicker();
        return;
      }

      if (event.target.closest("[data-copy-toggle]")) {
        const wasHidden = copyPanel?.classList.contains("hidden");
        setCopyPanelOpen(false);
        if (wasHidden) setCopyPanelOpen(true);
        return;
      }

      const targetButton = event.target.closest("[data-copy-target]");
      if (targetButton) {
        const active = targetButton.getAttribute("aria-pressed") === "true";
        targetButton.setAttribute("aria-pressed", String(!active));
        return;
      }

      if (event.target.closest("[data-copy-apply]")) {
        const sourceHours = new Set(schedule[activeDay]);
        const targetKeys = Array.from(picker.querySelectorAll('[data-copy-target][aria-pressed="true"]'))
          .map((button) => button.dataset.copyTarget);
        for (const targetKey of targetKeys) {
          if (targetKey === activeDay) continue;
          schedule[targetKey] = new Set(sourceHours);
        }
        setCopyPanelOpen(false);
        updatePicker();
        return;
      }

      if (event.target.closest("[data-copy-cancel]")) {
        setCopyPanelOpen(false);
      }
    });

    picker.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const segment = event.target.closest(".clock-segment");
      if (!segment) return;
      event.preventDefault();
      toggleSegment(segment);
    });

    updatePicker();
  });
}

function serializeHoursPicker(group) {
  const picker = group.querySelector("[data-hours-picker]");
  const schedule = picker?.hoursSchedule;
  if (!schedule) return "";
  return WEEK_DAYS.map((day) => {
    const hours = Array.from(schedule[day.key] || []).sort((a, b) => a - b);
    if (hours.length === 0) return "";
    return `${day.short} ${formatHourRanges(hours)}`;
  }).filter(Boolean).join("; ");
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
        <div class="week-picker" data-hours-picker data-name="q_${escapeHtml(question.key)}"></div>
        <div class="form-hint">Pick a day, then click or drag across hour segments on the PM and AM clocks for when you're most likely available for an interview. Use “Copy” to reuse one day's hours on other days.</div>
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
      payload.answers[question.key] = serializeHoursPicker(group);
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
  initHourPickers(root);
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
        if (group && !group.querySelector('.clock-segment[aria-pressed="true"]')) {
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
