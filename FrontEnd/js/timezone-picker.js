// Interactive world-map timezone picker. Map polygons and timezone metadata
// are based on the MIT-licensed timezone-picker dataset by Keval Bhatt
// (FrontEnd/js/timezone-data.json).
const DATA_URL = "/js/timezone-data.json";
let dataPromise = null;

function loadTimezoneData() {
  if (!dataPromise) {
    dataPromise = fetch(DATA_URL)
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("Failed to load map"))))
      .catch(() => null);
  }
  return dataPromise;
}

function timezoneOffset(zone) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      timeZoneName: "shortOffset",
    }).formatToParts(new Date());
    const part = parts.find((item) => item.type === "timeZoneName");
    return part ? part.value.replace("GMT", "UTC") : "";
  } catch (error) {
    return "";
  }
}

function describeZone(zone) {
  const offset = timezoneOffset(zone);
  let localTime = "";
  try {
    localTime = new Intl.DateTimeFormat([], {
      timeZone: zone,
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date());
  } catch (error) {
    localTime = "";
  }
  const parts = [zone.replaceAll("_", " ")];
  if (offset) parts.push(offset);
  if (localTime) parts.push(`${localTime} local time`);
  return parts.join(" · ");
}

function populateSelect(select, data, selected) {
  const zoneSet = new Set((data || []).map((entry) => entry.timezone).filter(Boolean));
  zoneSet.add("UTC");
  if (selected) zoneSet.add(selected);

  const regions = new Map();
  for (const zone of zoneSet) {
    const region = zone.includes("/") ? zone.split("/")[0] : "Other";
    if (!regions.has(region)) regions.set(region, []);
    regions.get(region).push(zone);
  }

  const fragment = document.createDocumentFragment();
  const regionOrder = ["Common", "Africa", "America", "Antarctica", "Arctic", "Asia", "Atlantic", "Australia", "Europe", "Indian", "Pacific", "Other"];
  const regionNames = Array.from(regions.keys()).sort((a, b) => {
    const ai = regionOrder.indexOf(a);
    const bi = regionOrder.indexOf(b);
    if (ai !== -1 || bi !== -1) return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    return a.localeCompare(b);
  });

  for (const region of regionNames) {
    const group = document.createElement("optgroup");
    group.label = region;
    const zones = regions.get(region).sort((a, b) => a.localeCompare(b));
    for (const zone of zones) {
      const option = document.createElement("option");
      option.value = zone;
      const offset = timezoneOffset(zone);
      option.textContent = offset ? `${zone.replaceAll("_", " ")} (${offset})` : zone;
      group.appendChild(option);
    }
    fragment.appendChild(group);
  }

  select.replaceChildren(fragment);
  if (selected) select.value = selected;
}

function createPolygons(svg, data, select, status) {
  const ns = "http://www.w3.org/2000/svg";
  const polygons = [];

  for (const entry of data) {
    if (!entry.points || !entry.timezone) continue;
    const polygon = document.createElementNS(ns, "polygon");
    polygon.setAttribute("points", entry.points);
    polygon.classList.add("timezone-region");
    polygon.dataset.timezone = entry.timezone;
    const title = document.createElementNS(ns, "title");
    title.textContent = describeZone(entry.timezone);
    polygon.appendChild(title);
    polygon.addEventListener("click", () => {
      select.value = entry.timezone;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    polygon.addEventListener("mouseenter", () => {
      status.textContent = describeZone(entry.timezone);
    });
    polygon.addEventListener("mouseleave", () => {
      status.textContent = describeZone(select.value);
    });
    svg.appendChild(polygon);
    polygons.push(polygon);
  }

  return polygons;
}

async function initPicker(picker) {
  const select = picker.querySelector(".timezone-select");
  const svg = picker.querySelector(".timezone-map");
  const status = picker.querySelector(".timezone-map-status");
  if (!select || !svg || !status) return;

  const initial = select.value || "UTC";
  status.textContent = describeZone(initial);

  select.addEventListener("change", () => {
    const zone = select.value || "UTC";
    status.textContent = describeZone(zone);
    svg.querySelectorAll(".timezone-region").forEach((el) => {
      el.classList.toggle("selected", el.dataset.timezone === zone);
    });
  });

  const data = await loadTimezoneData();
  if (!data || !Array.isArray(data)) return;

  populateSelect(select, data, initial);
  select.value = initial;
  const polygons = createPolygons(svg, data, select, status);
  const selectedZone = select.value || initial;
  for (const polygon of polygons) {
    polygon.classList.toggle("selected", polygon.dataset.timezone === selectedZone);
  }
  status.textContent = describeZone(selectedZone);
}

export function initTimezonePickers(root) {
  root.querySelectorAll("[data-timezone-picker]").forEach((picker) => {
    initPicker(picker);
  });
}
