import api from "../api.js";
import { createNavbar, initAdminPage } from "../components.js";
import { cloneTemplate } from "../templates.js";
import { confirmDialog, formatDate, toast } from "../ui.js";

const SEED_USERNAME = "admin";

function initAccounts(root) {
  let currentAdmin = null;
  let admins = [];
  let isSubmitting = false;
  let isTogglingPermission = null;
  let noticeTimer = null;

  function isSelf(admin) {
    return currentAdmin && admin.id === currentAdmin.id;
  }

  function showError(message) {
    const box = root.querySelector("#accountsError");
    if (!box) return;
    box.textContent = message;
    box.classList.toggle("hidden", !message);
  }

  function flash(message) {
    const box = root.querySelector("#accountsNotice");
    if (!box) return;
    box.textContent = message;
    box.classList.toggle("hidden", !message);
    if (noticeTimer) clearTimeout(noticeTimer);
    if (message) {
      noticeTimer = setTimeout(() => box.classList.add("hidden"), 4000);
    }
  }

  async function showDashboard() {
    root.replaceChildren(cloneTemplate("dashboardTemplate"));

    const navbar = await createNavbar({ onLogout: logout });
    root.querySelector("#navbarSlot").replaceWith(navbar.el);

    if (await loadAdmins()) renderAccounts();
  }

  async function loadAdmins() {
    showError("");
    try {
      const response = await api.getAdmins();
      admins = response.admins || [];
    } catch (error) {
      if (error.status === 401) {
        location.replace("/admin");
        return false;
      }
      showError((error.data && error.data.error) || "Failed to load admin accounts.");
    }
    return true;
  }

  function renderAccounts() {
    const body = root.querySelector("#accountsBody");
    if (!body) return;

    body.className = "";
    body.replaceChildren(cloneTemplate("accountsTemplate"));

    renderList();
    wireCreateForm();
  }

  function renderList() {
    const container = root.querySelector("#accountList");
    if (!container) return;

    if (admins.length === 0) {
      container.replaceChildren(cloneTemplate("emptyTemplate"));
      return;
    }

    const rows = document.createDocumentFragment();
    admins.forEach((admin) => rows.append(createAccountRow(admin)));
    container.replaceChildren(rows);
  }

  function createAccountRow(admin) {
    const row = cloneTemplate("accountRowTemplate");
    const self = isSelf(admin);
    const waiting = isTogglingPermission === admin.id;

    row.querySelector(".account-avatar").textContent = (admin.username || "?").charAt(0);
    row.querySelector(".account-name").textContent = admin.username;
    row.querySelector(".account-meta").textContent = `Created ${formatDate(admin.createdAt)}`;
    if (admin.username !== SEED_USERNAME) row.querySelector(".account-badge.seed").remove();
    if (!self) row.querySelector(".account-badge.you").remove();
    if (admin.isActive) row.querySelector(".account-badge.disabled").remove();

    const label = row.querySelector(".permission-label");
    label.classList.toggle("waiting", waiting);
    label.classList.toggle("disabled", self && !waiting);
    label.title = self
      ? "You cannot change your own admin-management permission"
      : "Allow this admin to access and manage the admins page";
    const checkbox = row.querySelector("[data-permission]");
    checkbox.checked = admin.canManageAdmins;
    checkbox.disabled = self || waiting;
    checkbox.addEventListener("change", () => toggleManage(admin, checkbox));

    const deleteButton = row.querySelector("[data-delete]");
    deleteButton.disabled = self;
    deleteButton.title = self ? "You cannot delete your own account" : "";
    deleteButton.addEventListener("click", () => removeAdmin(admin));
    row.querySelector("[data-password]").addEventListener("click", () => startPasswordChange(admin));

    return row;
  }

  async function toggleManage(admin, checkbox) {
    const canManage = checkbox.checked;
    isTogglingPermission = admin.id;
    showError("");

    try {
      await api.setAdminPermissions(admin.id, canManage);
      admin.canManageAdmins = canManage;
      flash(`Admin-management permission ${canManage ? "granted to" : "removed from"} "${admin.username}".`);
    } catch (error) {
      checkbox.checked = admin.canManageAdmins;
      showError((error.data && error.data.error) || "Failed to update permissions.");
    } finally {
      isTogglingPermission = null;
      renderList();
    }
  }

  function wireCreateForm() {
    const form = root.querySelector("#createAdminForm");
    if (!form) return;

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (isSubmitting) return;

      const username = root.querySelector("#newAdminUsername").value.trim();
      const password = root.querySelector("#newAdminPassword").value;
      isSubmitting = true;
      showError("");

      const button = root.querySelector("#createAdminButton");
      if (button) {
        button.disabled = true;
        button.textContent = "Creating...";
      }

      try {
        const response = await api.createAdmin(username, password);
        if (response.success) {
          toast.success(`Admin "${response.admin.username}" created`);
          form.reset();
          if (await loadAdmins()) renderList();
        }
      } catch (error) {
        showError((error.data && error.data.error) || "Failed to create admin account.");
      } finally {
        isSubmitting = false;
        const current = root.querySelector("#createAdminButton");
        if (current) {
          current.disabled = false;
          current.textContent = "Create Admin";
        }
      }
    });
  }

  async function startPasswordChange(admin) {
    showError("");
    const newPassword = prompt(`New password for "${admin.username}" (minimum 6 characters):`);
    if (newPassword === null) return;
    if (newPassword.length < 6) {
      showError("Password must be at least 6 characters.");
      return;
    }

    try {
      const response = await api.changeAdminPassword(admin.id, newPassword);
      if (response.success) flash(`Password updated for "${admin.username}".`);
    } catch (error) {
      showError((error.data && error.data.error) || "Failed to update password.");
    }
  }

  async function removeAdmin(admin) {
    showError("");
    const confirmed = await confirmDialog({
      title: "Delete Admin",
      message: `Delete admin account "${admin.username}"? Their sessions will be revoked immediately. This cannot be undone.`,
      confirmText: "Delete",
      cancelText: "Cancel",
    });
    if (!confirmed) return;

    try {
      const response = await api.deleteAdmin(admin.id);
      if (response.success) {
        toast.success(`Admin "${admin.username}" deleted`);
        if (await loadAdmins()) renderList();
      }
    } catch (error) {
      showError((error.data && error.data.error) || "Failed to delete admin account.");
    }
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
    currentAdmin = result.admin || null;
    if (!currentAdmin || !currentAdmin.canManageAdmins) {
      location.replace("/admin");
      return;
    }
    await showDashboard();
  });
}

initAdminPage(initAccounts);
