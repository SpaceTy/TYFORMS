export function createApplicationFilters(slot, onChange) {
  slot.innerHTML = `
    <form class="application-filters">
      <div class="application-filter-fields">
        <label>Submitted from (UTC)
          <input class="mc-input" type="date" name="submittedFrom">
        </label>
        <label>Submitted through (UTC)
          <input class="mc-input" type="date" name="submittedTo">
        </label>
        <label>Status
          <select class="mc-input" name="status">
            <option value="">All statuses</option>
            <option value="unreviewed">New / Unreviewed</option>
            <option value="pending">Pending</option>
            <option value="accepted">Accepted</option>
            <option value="rejected">Rejected</option>
          </select>
        </label>
        <label>Last modified by
          <select class="mc-input" name="lastModifiedBy">
            <option value="">Any admin</option>
          </select>
        </label>
      </div>
      <div class="application-filter-actions">
        <button type="submit" class="mc-button small">Apply filters</button>
        <button type="button" class="mc-button small secondary">Clear filters</button>
      </div>
    </form>`;

  const form = slot.querySelector("form");
  const from = form.elements.namedItem("submittedFrom");
  const through = form.elements.namedItem("submittedTo");
  const modifier = form.elements.namedItem("lastModifiedBy");
  let values = {};

  function apply() {
    values = Object.fromEntries(new FormData(form));
    onChange(Object.values(values).some(Boolean));
  }

  from.addEventListener("change", () => { through.min = from.value; });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    apply();
  });
  form.querySelector('button[type="button"]').addEventListener("click", () => {
    form.reset();
    through.min = "";
    apply();
  });

  return {
    get values() { return values; },
    get active() { return Object.values(values).some(Boolean); },
    rememberModifier(username) {
      if (!username || Array.from(modifier.options).some((option) => option.value === username)) return;
      const option = new Option(username, username);
      const next = Array.from(modifier.options).find((item) => item.value && item.value.localeCompare(username) > 0);
      modifier.add(option, next || null);
    },
    setModifiers(usernames) {
      const selected = modifier.value;
      const options = new Set(usernames);
      if (selected) options.add(selected);
      if (values.lastModifiedBy) options.add(values.lastModifiedBy);
      modifier.replaceChildren(
        new Option("Any admin", ""),
        ...Array.from(options, (username) => new Option(username, username))
      );
      modifier.value = selected;
    },
  };
}
