import { CONFIG } from "/config.js";

const $ = (selector) => document.querySelector(selector);
const state = {
  staff: null,
  staffList: [],
  licenses: [],
  deviceLicenses: [],
  deviceSummary: null,
  licensePage: 1,
  licensePageSize: 10,
  devicePage: 1,
  devicePageSize: 6,
  staffPage: 1,
  staffPageSize: 5,
  revision: -1,
  activeView: "overview",
  syncBusy: false,
  modalAction: null,
  extendId: null,
  limitTarget: null,
  globalMuted: false
};
const escapeHTML = (value = "") => String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const isAdmin = () => ["super_owner", "owner"].includes(state.staff?.role);
const formatDate = value => value ? new Date(value).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" }) : "—";
const MAX_DEVICE_LIMIT = 5;
const formatLimitLabel = (count, limit) => `${count} / ${limit} DEVICES`;

function renderPagination(container, currentPage, totalPages, type) {
  if (!container) return;
  const safeTotal = Math.max(1, Number(totalPages) || 1);
  const safeCurrent = Math.min(Math.max(1, Number(currentPage) || 1), safeTotal);
  const pages = [];
  if (safeTotal <= 7) {
    for (let i = 1; i <= safeTotal; i++) pages.push(i);
  } else {
    pages.push(1);
    const start = Math.max(2, safeCurrent - 1);
    const end = Math.min(safeTotal - 1, safeCurrent + 1);
    if (start > 2) pages.push("...");
    for (let i = start; i <= end; i++) pages.push(i);
    if (end < safeTotal - 1) pages.push("...");
    pages.push(safeTotal);
  }
  const buttons = [
    `<button type="button" class="page-tab page-nav" data-page-type="${type}" data-page="${safeCurrent - 1}" ${safeCurrent <= 1 ? "disabled" : ""} aria-label="Sebelumnya">‹</button>`,
    ...pages.map(p => p === "..."
      ? `<span class="page-ellipsis">…</span>`
      : `<button type="button" class="page-tab${p === safeCurrent ? " active" : ""}" data-page-type="${type}" data-page="${p}">Tab ${p}</button>`
    ),
    `<button type="button" class="page-tab page-nav" data-page-type="${type}" data-page="${safeCurrent + 1}" ${safeCurrent >= safeTotal ? "disabled" : ""} aria-label="Berikutnya">›</button>`
  ];
  container.innerHTML = buttons.join("");
}

function renderPaginationGroup(type, currentPage, totalPages) {
  document.querySelectorAll(`[data-pagination="${type}"]`).forEach(container => {
    renderPagination(container, currentPage, totalPages, type);
  });
}

async function api(url, options = {}) {
  const response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request gagal (${response.status})`);
  return data;
}
function toast(message, error = false) {
  const node = document.createElement("div"); node.className = `toast${error ? " error" : ""}`; node.textContent = message;
  $("#toastContainer").append(node); setTimeout(() => node.remove(), 3200);
}
function setConnection(online) {
  $("#connectionDot").classList.toggle("online", online); $("#connectionDot").classList.toggle("offline", !online);
  $("#connectionText").textContent = online ? "Database connected" : "Connection lost";
}
function renderStaffIdentity() {
  const name = state.staff?.username || "Staff"; $("#staffName").textContent = name;
  $("#staffRoleLabel").textContent = state.staff?.role?.replace("_", " ").toUpperCase() || "";
  $("#userAvatar").textContent = name.slice(0, 2).toUpperCase();
}
function configureRoleUI() {
  document.querySelectorAll("[data-admin-only], .admin-only").forEach(el => el.classList.toggle("hidden", !isAdmin()));
  const roles = state.staff.role === "super_owner" ? ["owner", "reseller"] : ["reseller"];
  $("#staffRoleSelect").innerHTML = roles.map(r => `<option value="${r}">${r.toUpperCase()}</option>`).join("");
  $("#devicePageSubtitle").textContent = isAdmin()
    ? "Pantau nama device, waktu login, ban/hapus device, dan atur limit device (1–5) setiap license key."
    : "Pantau daftar device dan waktu login setiap user license key.";
}
function configureLogo(imageId, fallbackId) {
  const image = document.getElementById(imageId);
  const fallback = document.getElementById(fallbackId);
  if (!image || !CONFIG.LOGO_URL) return;
  image.onload = () => {
    image.classList.remove("hidden");
    fallback?.classList.add("hidden");
  };
  image.onerror = () => {
    image.classList.add("hidden");
    fallback?.classList.remove("hidden");
  };
  image.src = CONFIG.LOGO_URL;
}
function initConfig() {
  document.title = CONFIG.SITE_TITLE; $("#loginTitle").textContent = CONFIG.SITE_TITLE; $("#navBrandName").textContent = CONFIG.DASHBOARD_NAME;
  configureLogo("loginLogo", "loginLogoFallback");
  configureLogo("navLogo", "navLogoFallback");
  const products = CONFIG.PANEL_PRODUCTS.map(p => `<option value="${escapeHTML(p)}">${escapeHTML(p)}</option>`).join("");
  const productOpts = CONFIG.PANEL_PRODUCTS.map(p => `<option>${escapeHTML(p)}</option>`).join("");
  $("#newProduct").innerHTML = products;
  $("#productFilter").insertAdjacentHTML("beforeend", productOpts);
  $("#deviceProductFilter").insertAdjacentHTML("beforeend", productOpts);
}
function showDashboard(staff) {
  state.staff = staff; $("#loginView").classList.add("hidden"); $("#dashboardView").classList.remove("hidden");
  renderStaffIdentity(); configureRoleUI(); navigate("overview"); syncDashboard(true);
}
function navigate(view) {
  if (["staff", "logs"].includes(view) && !isAdmin()) { toast("Akses ditolak.", true); view = "overview"; }
  state.activeView = view;
  document.querySelectorAll(".page-view").forEach(el => el.classList.add("hidden"));
  $(`#${view}Page`).classList.remove("hidden");
  document.querySelectorAll(".nav-link").forEach(el => el.classList.toggle("active", el.dataset.view === view));
  const labels = { overview: "Overview", licenses: "License manager", devices: "Device manager", staff: "Kelola staff", logs: "Audit logs" };
  $("#pageTitle").textContent = labels[view]; $("#breadcrumb").textContent = labels[view].toUpperCase();
  $("#sidebar").classList.remove("open");
  if (view === "devices") loadDevices();
  if (view === "staff") loadStaff();
  if (view === "logs") loadLogs();
  if (view === "licenses") renderLicenses();
}
function licenseStatus(item) {
  if (item.status === "MUTED") return "MUTED";
  if (!Number(item.is_lifetime) && (!item.expired_at || new Date(item.expired_at).getTime() <= Date.now())) return "EXPIRED";
  return "ACTIVE";
}
function remaining(item) {
  if (Number(item.is_lifetime)) return "∞ LIFETIME";
  const ms = new Date(item.expired_at || 0).getTime() - Date.now(); if (ms <= 0) return "EXPIRED";
  const days = Math.floor(ms / 86400000), hours = Math.floor(ms % 86400000 / 3600000), minutes = Math.floor(ms % 3600000 / 60000);
  return days >= 1 ? `${days} hari ${hours} jam` : `${hours} jam ${minutes} menit`;
}
function filteredLicenses() {
  const q = $("#searchInput")?.value?.toLowerCase() || "", product = $("#productFilter")?.value || "ALL", status = $("#statusFilter")?.value || "ALL";
  return state.licenses.filter(item => (!q || `${item.username} ${item.license_key}`.toLowerCase().includes(q)) && (product === "ALL" || item.product === product) && (status === "ALL" || licenseStatus(item) === status));
}
function statusHTML(status) { return `<span class="status-pill status-${status.toLowerCase()}">${status}</span>`; }
function renderLicenses() {
  const rows = filteredLicenses();
  const pageSize = Math.max(1, Number(state.licensePageSize) || 10);
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  state.licensePage = Math.min(Math.max(1, state.licensePage), totalPages);
  const start = (state.licensePage - 1) * pageSize;
  const pageRows = rows.slice(start, start + pageSize);
  $("#rowCount").textContent = rows.length
    ? `Menampilkan ${start + 1}–${start + pageRows.length} dari ${rows.length} records (Tab ${state.licensePage}/${totalPages})`
    : "0 records (Tab 1/1)";
  renderPaginationGroup("licenses", state.licensePage, totalPages);
  $("#licenseTable").innerHTML = pageRows.length ? pageRows.map(item => {
    const status = licenseStatus(item);
    const toggle = status === "MUTED" ? "unmute" : "mute";
    const locked = toggle === "unmute" && item.muted_by && state.staff.role === "reseller";
    return `<tr><td><strong>${escapeHTML(item.username)}</strong></td><td class="key-code">${escapeHTML(item.license_key)} <button class="mini-button" data-copy="${escapeHTML(item.license_key)}" title="Copy">Copy</button></td><td>${escapeHTML(item.product)}</td><td>${statusHTML(status)}</td><td>${escapeHTML(remaining(item))}</td><td>${escapeHTML(formatDate(item.created_at))}</td><td><div class="action-group"><button class="mini-button" data-edit="${item.id}">Edit</button><button class="mini-button" data-toggle="${item.id}" data-action="${toggle}" ${locked ? 'disabled title="Dikunci oleh Owner"' : ""}>${toggle === "mute" ? "Mute" : "Unmute"}</button>${isAdmin() ? `<button class="mini-button" data-extend="${item.id}">+Time</button>` : ""}<button class="mini-button" data-delete="${item.id}">Delete</button></div></td></tr>`;
  }).join("") : `<tr><td colspan="7" class="empty-cell">Tidak ada license yang cocok.</td></tr>`;
}
function renderOverview() {
  const items = state.licenses; const statuses = items.map(licenseStatus);
  $("#statTotal").textContent = items.length; $("#statActive").textContent = statuses.filter(s => s === "ACTIVE").length;
  $("#statMuted").textContent = statuses.filter(s => s === "MUTED").length; $("#statExpired").textContent = statuses.filter(s => s === "EXPIRED").length;
  $("#productBreakdown").innerHTML = CONFIG.PANEL_PRODUCTS.map(product => { const count = items.filter(i => i.product === product).length; const pct = items.length ? count / items.length * 100 : 0; return `<div class="breakdown-item"><div class="breakdown-meta"><span>${escapeHTML(product)}</span><strong>${count}</strong></div><div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div></div>`; }).join("");
  const latest = [...items].sort((a,b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 6);
  $("#overviewTable").innerHTML = latest.length ? latest.map(i => `<tr><td>${escapeHTML(i.username)}</td><td class="key-code">${escapeHTML(i.license_key)}</td><td>${escapeHTML(i.product)}</td><td>${statusHTML(licenseStatus(i))}</td><td>${escapeHTML(remaining(i))}</td></tr>`).join("") : `<tr><td colspan="5" class="empty-cell">Belum ada license. Gunakan generator untuk membuat license pertama.</td></tr>`;
  $("#globalMuteButton").textContent = state.globalMuted ? "Unmute all" : "Mute all";
}
function renderDevices() {
  const licenses = state.deviceLicenses || [];
  const summary = state.deviceSummary || { totalLicenses: licenses.length, totalDevices: 0, activeDevices: 0, bannedDevices: 0 };
  $("#deviceStatLicenses").textContent = summary.totalLicenses;
  $("#deviceStatTotal").textContent = summary.totalDevices;
  $("#deviceStatActive").textContent = summary.activeDevices;
  $("#deviceStatBanned").textContent = summary.bannedDevices;

  const q = ($("#deviceSearchInput")?.value || "").trim().toLowerCase();
  const productFilter = $("#deviceProductFilter")?.value || "ALL";
  const statusFilter = $("#deviceStatusFilter")?.value || "ALL";

  const filtered = licenses
    .filter(lic => productFilter === "ALL" || lic.product === productFilter)
    .map(lic => {
      const licMatches = !q || `${lic.username} ${lic.license_key} ${lic.product}`.toLowerCase().includes(q);
      const devices = lic.devices.filter(d => {
        const statusOk =
          statusFilter === "ALL" ||
          statusFilter === "HAS_DEVICES" ||
          (statusFilter === "BANNED" ? d.is_banned : !d.is_banned);
        const queryOk = licMatches || `${d.device_name} ${d.device_id} ${d.ip_address || ""}`.toLowerCase().includes(q);
        return statusOk && queryOk;
      });
      return { ...lic, visibleDevices: devices, licMatches };
    })
    .filter(lic => {
      if (statusFilter === "HAS_DEVICES" || statusFilter === "ACTIVE" || statusFilter === "BANNED") {
        return lic.visibleDevices.length > 0;
      }
      if (q) return lic.licMatches || lic.visibleDevices.length > 0;
      return true;
    });

  const container = $("#deviceAccountsList");
  if (!filtered.length) {
    state.devicePage = 1;
    $("#deviceRowCount").textContent = "0 licenses (Tab 1/1)";
    if ($("#deviceRowCountTop")) $("#deviceRowCountTop").textContent = "0 licenses (Tab 1/1)";
    renderPaginationGroup("devices", 1, 1);
    container.innerHTML = `<section class="panel-card"><div class="empty-cell">Tidak ada user license atau device yang cocok.</div></section>`;
    return;
  }

  const pageSize = Math.max(1, Number(state.devicePageSize) || 6);
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  state.devicePage = Math.min(Math.max(1, state.devicePage), totalPages);
  const start = (state.devicePage - 1) * pageSize;
  const pageItems = filtered.slice(start, start + pageSize);
  const countLabel = `Menampilkan ${start + 1}–${start + pageItems.length} dari ${filtered.length} licenses (Tab ${state.devicePage}/${totalPages})`;
  $("#deviceRowCount").textContent = countLabel;
  if ($("#deviceRowCountTop")) $("#deviceRowCountTop").textContent = countLabel;
  renderPaginationGroup("devices", state.devicePage, totalPages);

  const canManage = isAdmin();
  container.innerHTML = pageItems.map(lic => {
    const isFull = lic.device_count >= Number(lic.device_limit);
    const limitControls = canManage
      ? `<button class="mini-button accent-mini" data-device-add-limit="${lic.id}" ${Number(lic.device_limit) >= MAX_DEVICE_LIMIT ? 'disabled title="Sudah maksimal (5 device)"' : ""}>+1 Limit</button><button class="mini-button" data-device-set-limit="${lic.id}">Atur Limit</button>`
      : "";
    const rowsHTML = lic.visibleDevices.length
      ? lic.visibleDevices.map(d => {
          const statusBadge = d.is_banned
            ? `<span class="status-pill status-banned">BANNED</span>${d.banned_by ? `<span class="muted-inline">by ${escapeHTML(d.banned_by)}</span>` : ""}`
            : `<span class="status-pill status-active">ACTIVE</span>`;
          const actionsCell = canManage
            ? `<td><div class="action-group"><button class="mini-button ${d.is_banned ? "accent-mini" : "danger-mini"}" data-device-ban="${d.id}" data-ban-action="${d.is_banned ? "unban" : "ban"}">${d.is_banned ? "Unban" : "Ban"}</button><button class="mini-button danger-mini" data-device-delete="${d.id}">Hapus</button></div></td>`
            : "";
          return `<tr>
            <td><strong>${escapeHTML(d.device_name)}</strong></td>
            <td class="key-code">${escapeHTML(d.device_id)}</td>
            <td title="Pertama login: ${escapeHTML(formatDate(d.first_login_at))}">${escapeHTML(formatDate(d.last_login_at))}</td>
            <td><div class="device-status-cell">${statusBadge}</div></td>
            ${actionsCell}
          </tr>`;
        }).join("")
      : `<tr><td colspan="${canManage ? 5 : 4}" class="empty-cell">Belum ada device yang login pada license key ini.</td></tr>`;

    return `<section class="panel-card device-account-card">
      <div class="device-account-head">
        <div class="device-account-meta">
          <strong>${escapeHTML(lic.username)}</strong>
          <span class="key-code">${escapeHTML(lic.license_key)}</span>
          <button class="mini-button" data-copy="${escapeHTML(lic.license_key)}" title="Copy key">Copy</button>
          <span class="role-pill">${escapeHTML(lic.product)}</span>
          ${statusHTML(lic.status)}
        </div>
        <div class="device-account-actions">
          <span class="limit-pill${isFull ? " limit-full" : ""}">${escapeHTML(formatLimitLabel(lic.device_count, lic.device_limit))}</span>
          ${limitControls}
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Nama Device</th><th>Device ID / HWID</th><th>Waktu Login</th><th>Status</th>${canManage ? "<th>Actions</th>" : ""}</tr></thead>
          <tbody>${rowsHTML}</tbody>
        </table>
      </div>
    </section>`;
  }).join("");
}
async function loadDevices() {
  try {
    const result = await api("/api/devices");
    state.deviceLicenses = result.licenses || [];
    state.deviceSummary = result.summary || null;
    renderDevices();
  } catch (e) { toast(e.message, true); }
}
async function loadLicenseList() { const result = await api("/api/keys"); state.licenses = result.data || []; renderOverview(); renderLicenses(); }
async function syncDashboard(force = false) {
  if (state.syncBusy || document.hidden || !state.staff) return; state.syncBusy = true;
  try {
    const status = await api("/api/status"); setConnection(true);
    if (force || status.revision !== state.revision) {
      state.revision = status.revision;
      await loadLicenseList();
      if (state.activeView === "devices") await loadDevices();
      if (state.activeView === "staff") await loadStaff();
      if (state.activeView === "logs") await loadLogs();
    }
  } catch (e) { setConnection(false); if (e.message.includes("login")) { state.staff = null; $("#dashboardView").classList.add("hidden"); $("#loginView").classList.remove("hidden"); } }
  finally { state.syncBusy = false; }
}
function filteredStaff() {
  const q = ($("#staffSearchInput")?.value || "").trim().toLowerCase();
  const role = $("#staffRoleFilter")?.value || "ALL";
  return (state.staffList || []).filter(s =>
    (!q || String(s.username || "").toLowerCase().includes(q)) &&
    (role === "ALL" || s.role === role)
  );
}
function renderStaff() {
  const allCount = (state.staffList || []).length;
  if ($("#staffTotalBadge")) $("#staffTotalBadge").textContent = `${allCount} STAFF`;
  const rows = filteredStaff();
  const pageSize = Math.max(1, Number(state.staffPageSize) || 5);
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  state.staffPage = Math.min(Math.max(1, state.staffPage), totalPages);
  const start = (state.staffPage - 1) * pageSize;
  const pageRows = rows.slice(start, start + pageSize);
  if ($("#staffRowCount")) {
    $("#staffRowCount").textContent = rows.length
      ? `Menampilkan ${start + 1}–${start + pageRows.length} dari ${rows.length} staff (Tab ${state.staffPage}/${totalPages})`
      : "0 staff (Tab 1/1)";
  }
  renderPaginationGroup("staff", state.staffPage, totalPages);
  $("#staffTable").innerHTML = pageRows.length
    ? pageRows.map(s => `<tr><td>${escapeHTML(s.username)} ${s.role === "super_owner" ? '<span class="role-pill">PROTECTED</span>' : ""}</td><td><span class="role-pill role-${s.role}">${s.role.toUpperCase()}</span></td><td>${escapeHTML(formatDate(s.created_at))}</td><td>${s.role !== "super_owner" && s.id !== state.staff.id ? `<button class="mini-button" data-staff-delete="${s.id}">Delete</button>` : "—"}</td></tr>`).join("")
    : `<tr><td colspan="4" class="empty-cell">${allCount ? "Tidak ada staff yang cocok." : "Belum ada staff."}</td></tr>`;
}
async function loadStaff() {
  try {
    const result = await api("/api/staff");
    state.staffList = result.data || [];
    renderStaff();
  } catch(e) { toast(e.message, true); }
}
async function loadLogs() {
  try { const result = await api("/api/logs"); $("#logsTable").innerHTML = result.data.map(log => `<tr><td>${escapeHTML(formatDate(log.created_at))}</td><td>${escapeHTML(log.actor_username)}</td><td>${escapeHTML(log.actor_role)}</td><td><span class="role-pill">${escapeHTML(log.action)}</span></td><td colspan="2">${escapeHTML(log.detail || "—")}</td></tr>`).join("") || `<tr><td colspan="6" class="empty-cell">Belum ada aktivitas.</td></tr>`; } catch(e) { toast(e.message, true); }
}
function confirmAction(title, message, action) { $("#modalTitle").textContent = title; $("#modalMessage").textContent = message; state.modalAction = action; $("#confirmModal").classList.remove("hidden"); }
function closeModal() { $("#confirmModal").classList.add("hidden"); state.modalAction = null; }
async function runModalAction() { const action = state.modalAction; closeModal(); if (action) await action(); }
function syncLimitModalValue(val) {
  const clamped = Math.max(1, Math.min(MAX_DEVICE_LIMIT, Number(val) || 1));
  $("#deviceLimitInput").value = clamped;
  document.querySelectorAll(".limit-preset-btn").forEach(btn => {
    btn.classList.toggle("active", Number(btn.dataset.limitPreset) === clamped);
  });
}
function openLimitModal(lic) {
  state.limitTarget = lic;
  $("#deviceLimitTargetInfo").textContent = `User: ${lic.username} (${lic.license_key}) · Saat ini ${formatLimitLabel(lic.device_count, lic.device_limit)} (maks ${MAX_DEVICE_LIMIT} device)`;
  syncLimitModalValue(Math.min(MAX_DEVICE_LIMIT, Math.max(1, Number(lic.device_limit) || 1)));
  $("#deviceLimitModal").classList.remove("hidden");
}
function closeLimitModal() { $("#deviceLimitModal").classList.add("hidden"); state.limitTarget = null; }

$("#loginForm").addEventListener("submit", async event => {
  event.preventDefault(); $("#loginError").textContent = "";
  try { const result = await api("/api/auth", { method: "POST", body: JSON.stringify({ action: "login", username: $("#loginUsername").value, password: $("#loginPassword").value }) }); showDashboard(result.staff); toast("Login berhasil."); }
  catch(e) { $("#loginError").textContent = e.message; }
});
$("#togglePassword").addEventListener("click", () => { const input = $("#loginPassword"); input.type = input.type === "password" ? "text" : "password"; $("#togglePassword").textContent = input.type === "password" ? "SHOW" : "HIDE"; });
$("#logoutButton").addEventListener("click", async () => { try { await api("/api/auth", { method: "POST", body: JSON.stringify({ action: "logout" }) }); } finally { location.reload(); } });
document.querySelectorAll(".nav-link").forEach(button => button.addEventListener("click", () => navigate(button.dataset.view)));
document.querySelectorAll("[data-go]").forEach(button => button.addEventListener("click", () => navigate(button.dataset.go)));
$("#mobileMenu").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
$("#newDuration").addEventListener("change", () => $("#customDaysWrap").classList.toggle("hidden", $("#newDuration").value !== "custom"));
$("#generateForm").addEventListener("submit", async event => {
  event.preventDefault(); const duration = $("#newDuration").value;
  const body = {
    username: $("#newUsername").value,
    product: $("#newProduct").value,
    prefix: $("#newPrefix").value,
    customKey: $("#customKey").value,
    duration: duration === "custom" ? "custom" : duration,
    days: duration === "custom" ? Number($("#customDays").value) : Number(duration),
    deviceLimit: Number($("#newDeviceLimit").value)
  };
  if (duration === "lifetime") body.duration = "lifetime";
  try {
    const result = await api("/api/keys", { method: "POST", body: JSON.stringify(body) });
    await syncDashboard(true);
    await navigator.clipboard?.writeText(result.key).catch(() => {});
    toast(`License dibuat: ${result.key}`);
    $("#generateForm").reset();
    $("#newPrefix").value = CONFIG.DEFAULT_KEY_PREFIX;
    $("#newDuration").value = "7";
    $("#newDeviceLimit").value = "1";
    $("#customDaysWrap").classList.add("hidden");
  }
  catch(e) { toast(e.message, true); }
});
$("#searchInput").addEventListener("input", () => { state.licensePage = 1; renderLicenses(); });
$("#productFilter").addEventListener("change", () => { state.licensePage = 1; renderLicenses(); });
$("#statusFilter").addEventListener("change", () => { state.licensePage = 1; renderLicenses(); });
$("#licensePageSize")?.addEventListener("change", e => { state.licensePageSize = Number(e.target.value) || 10; state.licensePage = 1; renderLicenses(); });
$("#refreshButton").addEventListener("click", () => syncDashboard(true));
$("#refreshDevicesButton").addEventListener("click", () => loadDevices());
$("#deviceSearchInput").addEventListener("input", () => { state.devicePage = 1; renderDevices(); });
$("#deviceProductFilter").addEventListener("change", () => { state.devicePage = 1; renderDevices(); });
$("#deviceStatusFilter").addEventListener("change", () => { state.devicePage = 1; renderDevices(); });
$("#devicePageSize")?.addEventListener("change", e => { state.devicePageSize = Number(e.target.value) || 6; state.devicePage = 1; renderDevices(); });
$("#staffSearchInput")?.addEventListener("input", () => { state.staffPage = 1; renderStaff(); });
$("#staffRoleFilter")?.addEventListener("change", () => { state.staffPage = 1; renderStaff(); });
$("#staffPageSize")?.addEventListener("change", e => { state.staffPageSize = Number(e.target.value) || 5; state.staffPage = 1; renderStaff(); });
$("#globalMuteButton").addEventListener("click", () => { const action = state.globalMuted ? "unmute" : "mute"; confirmAction(action === "mute" ? "Mute semua license?" : "Unmute semua license?", "Status semua license yang belum expired akan diperbarui.", async () => { try { await api("/api/global", { method: "POST", body: JSON.stringify({ action }) }); state.globalMuted = action === "mute"; await syncDashboard(true); toast("Status global diperbarui."); } catch(e) { toast(e.message, true); } }); });
$("#staffForm").addEventListener("submit", async event => { event.preventDefault(); try { await api("/api/staff", { method: "POST", body: JSON.stringify({ username: $("#staffUsername").value, password: $("#staffPassword").value, role: $("#staffRoleSelect").value }) }); $("#staffForm").reset(); await loadStaff(); toast("Staff berhasil ditambahkan."); } catch(e) { toast(e.message, true); } });
$("#modalCancel").addEventListener("click", closeModal); $("#modalConfirm").addEventListener("click", runModalAction);
$("#extendCancel").addEventListener("click", () => { $("#extendModal").classList.add("hidden"); state.extendId = null; });
$("#extendLifetime").addEventListener("change", () => { $("#extendDays").disabled = $("#extendLifetime").checked; });
$("#extendForm").addEventListener("submit", async event => { event.preventDefault(); const id = state.extendId; const lifetime = $("#extendLifetime").checked; const days = Number($("#extendDays").value); $("#extendModal").classList.add("hidden"); state.extendId = null; try { await api("/api/keys", { method: "PATCH", body: JSON.stringify({ id, action: "extend", lifetime, days }) }); await syncDashboard(true); toast("Masa aktif diperbarui."); } catch(e) { toast(e.message, true); } });
$("#confirmModal").addEventListener("click", e => { if (e.target.id === "confirmModal") closeModal(); });
$("#deviceLimitCancel").addEventListener("click", closeLimitModal);
$("#deviceLimitModal").addEventListener("click", e => { if (e.target.id === "deviceLimitModal") closeLimitModal(); });
$("#deviceLimitInput").addEventListener("input", () => syncLimitModalValue($("#deviceLimitInput").value));
$("#limitDecBtn").addEventListener("click", () => syncLimitModalValue((Number($("#deviceLimitInput").value) || 1) - 1));
$("#limitIncBtn").addEventListener("click", () => syncLimitModalValue((Number($("#deviceLimitInput").value) || 1) + 1));
document.querySelectorAll(".limit-preset-btn").forEach(btn => {
  btn.addEventListener("click", () => syncLimitModalValue(btn.dataset.limitPreset));
});
$("#deviceLimitForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!state.limitTarget) return;
  const licenseId = state.limitTarget.id;
  const limit = Math.max(1, Math.min(MAX_DEVICE_LIMIT, Number($("#deviceLimitInput").value) || 1));
  closeLimitModal();
  try {
    await api("/api/devices", {
      method: "PATCH",
      body: JSON.stringify({ action: "set_limit", licenseId, limit })
    });
    await loadDevices();
    toast(`Limit device diatur ke ${limit} device.`);
  } catch (e) { toast(e.message, true); }
});

document.addEventListener("click", async event => {
  const pageBtn = event.target.closest("[data-page-type][data-page]");
  if (pageBtn && !pageBtn.disabled) {
    const nextPage = Number(pageBtn.dataset.page);
    if (Number.isInteger(nextPage) && nextPage >= 1) {
      if (pageBtn.dataset.pageType === "licenses") {
        state.licensePage = nextPage;
        renderLicenses();
        $("#licensesPage")?.scrollIntoView({ behavior: "smooth", block: "start" });
      } else if (pageBtn.dataset.pageType === "devices") {
        state.devicePage = nextPage;
        renderDevices();
        $("#devicesPage")?.scrollIntoView({ behavior: "smooth", block: "start" });
      } else if (pageBtn.dataset.pageType === "staff") {
        state.staffPage = nextPage;
        renderStaff();
        $("#staffPage")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
    return;
  }
  const copy = event.target.closest("[data-copy]"); if (copy) { try { await navigator.clipboard.writeText(copy.dataset.copy); toast("License key disalin."); } catch { toast("Clipboard tidak tersedia.", true); } }
  const toggle = event.target.closest("[data-toggle]"); if (toggle) { try { await api("/api/keys", { method: "PATCH", body: JSON.stringify({ id: Number(toggle.dataset.toggle), action: toggle.dataset.action }) }); await syncDashboard(true); toast("Status license diperbarui."); } catch(e) { toast(e.message, true); } }
  const edit = event.target.closest("[data-edit]"); if (edit) { const item = state.licenses.find(row => Number(row.id) === Number(edit.dataset.edit)); if (!item) return; const username = prompt("Nama user", item.username); if (username === null) return; const product = prompt(`Produk (${CONFIG.PANEL_PRODUCTS.join(", ")})`, item.product); if (product === null) return; try { await api("/api/keys", { method: "PATCH", body: JSON.stringify({ id: item.id, action: "edit", username, product: product.trim().toUpperCase() }) }); await syncDashboard(true); toast("License diperbarui."); } catch(e) { toast(e.message, true); } }
  const del = event.target.closest("[data-delete]"); if (del) confirmAction("Hapus license?", "License ini beserta daftar device-nya akan dihapus permanen.", async () => { try { await api(`/api/keys?id=${del.dataset.delete}`, { method: "DELETE" }); await syncDashboard(true); toast("License dihapus."); } catch(e) { toast(e.message, true); } });
  const extend = event.target.closest("[data-extend]"); if (extend) { state.extendId = Number(extend.dataset.extend); $("#extendDays").value = 7; $("#extendDays").disabled = false; $("#extendLifetime").checked = false; $("#extendModal").classList.remove("hidden"); }
  const staffDelete = event.target.closest("[data-staff-delete]"); if (staffDelete) confirmAction("Hapus staff?", "Akun staff ini tidak dapat login lagi.", async () => { try { await api(`/api/staff?id=${staffDelete.dataset.staffDelete}`, { method: "DELETE" }); await loadStaff(); toast("Staff dihapus."); } catch(e) { toast(e.message, true); } });

  const addLimit = event.target.closest("[data-device-add-limit]");
  if (addLimit) {
    try {
      const res = await api("/api/devices", { method: "PATCH", body: JSON.stringify({ action: "add_limit", licenseId: Number(addLimit.dataset.deviceAddLimit), delta: 1 }) });
      await loadDevices();
      toast(`Limit device ditambah menjadi ${res.device_limit}.`);
    } catch (e) { toast(e.message, true); }
  }
  const setLimit = event.target.closest("[data-device-set-limit]");
  if (setLimit) {
    const lic = state.deviceLicenses.find(row => Number(row.id) === Number(setLimit.dataset.deviceSetLimit));
    if (lic) openLimitModal(lic);
  }
  const banBtn = event.target.closest("[data-device-ban]");
  if (banBtn) {
    const id = Number(banBtn.dataset.deviceBan);
    const action = banBtn.dataset.banAction;
    if (action === "ban") {
      confirmAction("Ban device ini?", "Device tidak akan bisa memakai license key ini sampai di-unban.", async () => {
        try {
          await api("/api/devices", { method: "PATCH", body: JSON.stringify({ action: "ban", id }) });
          await loadDevices();
          toast("Device berhasil dibanned.");
        } catch (e) { toast(e.message, true); }
      });
    } else {
      try {
        await api("/api/devices", { method: "PATCH", body: JSON.stringify({ action: "unban", id }) });
        await loadDevices();
        toast("Device berhasil di-unban.");
      } catch (e) { toast(e.message, true); }
    }
  }
  const delDevice = event.target.closest("[data-device-delete]");
  if (delDevice) {
    const id = Number(delDevice.dataset.deviceDelete);
    confirmAction("Hapus device?", "Device ini akan dihapus dari license key dan slot device akan kosong kembali.", async () => {
      try {
        await api(`/api/devices?id=${id}`, { method: "DELETE" });
        await loadDevices();
        toast("Device berhasil dihapus.");
      } catch (e) { toast(e.message, true); }
    });
  }
});

document.addEventListener("visibilitychange", () => { if (!document.hidden) syncDashboard(true); });
initConfig();
try { const auth = await api("/api/auth"); if (auth.authenticated) showDashboard(auth.staff); } catch(e) { console.warn(e); }
setInterval(() => syncDashboard(), CONFIG.POLL_INTERVAL_MS);
