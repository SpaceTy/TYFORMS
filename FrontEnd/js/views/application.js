import api from "../api.js";

function bindApplicationForm(root) {
  const form = root.querySelector("#application-form");
  const slider = root.querySelector("#ageSlider");
  const numberInput = root.querySelector("#ageNumber");
  const tooltip = root.querySelector("#ageTooltip");
  const errorBox = root.querySelector("#formError");
  const submitButton = root.querySelector("#submitButton");

  let tooltipTimer = null;
  let submitting = false;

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

  slider.addEventListener("input", () => syncAge("slider"));
  slider.addEventListener("mousedown", showTooltip);
  slider.addEventListener("touchstart", showTooltip, { passive: true });
  numberInput.addEventListener("input", () => syncAge("number"));
  numberInput.addEventListener("focus", showTooltip);

  const onResize = () => updateTooltip(tooltip.classList.contains("visible"));
  window.addEventListener("resize", onResize);
  requestAnimationFrame(() => updateTooltip(false));
  showTooltip();

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting) return;

    if (!form.reportValidity()) return;

    const joined = form.querySelector('input[name="joinedDiscord"]:checked');
    if (!joined) {
      errorBox.textContent = "Please answer whether you have joined the discord server.";
      errorBox.classList.remove("hidden");
      return;
    }

    const payload = {
      discordUsername: form.querySelector("#discordUsername").value.trim(),
      minecraftUsername: form.querySelector("#minecraftUsername").value.trim(),
      age: Number(slider.value),
      favoriteAboutMinecraft: form.querySelector("#favoriteAboutMinecraft").value.trim(),
      understandingOfSMP: form.querySelector("#understandingOfSMP").value.trim(),
      joinedDiscord: joined.value === "yes",
    };

    submitting = true;
    errorBox.classList.add("hidden");
    submitButton.disabled = true;
    submitButton.textContent = "Submitting...";

    try {
      await api.submitApplication(payload);
      form.reset();
      updateTooltip(false);
      location.assign("/thank-you");
    } catch (error) {
      if (error.status === 409) {
        errorBox.textContent =
          (error.data && error.data.error) || "A player with this Minecraft username already applied.";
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
