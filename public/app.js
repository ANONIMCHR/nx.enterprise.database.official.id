import { CONFIG } from "/config.js";

const $ = (selector) => document.querySelector(selector);
const state = {
  staff: null,
  licenses: [],
  deviceAccounts: [],
  deviceSummary: null,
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
const formatLimitLabel = (count, limit) => Number(limit) === 0 ? `${count} / ∞ UNLIMITED` : `${count} / ${limit} DEVICES`;

function getClientDeviceId() {
  const key = "nx_device_id";
  try {
    let id = localStorage.getItem(key);
    if (!id || !/^[a-zA-Z0-9_-]{12,80}$/.test(id)) {
      id = (crypto?.randomUUID?.() || `${Date.now()}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`).replace(/[^a-zA-Z0-9_-]/g, "");
      localStorage.setItem(key, id);
    }
    return id;
  } catch {
    return "";
  }
}

async function detectClientDeviceName() {
  try {
    const ua = navigator.userAgent || "";
    let platform = "";
    let model = "";
    if (navigator.userAgentData) {
      platform = navigator.userAgentData.platform || "";
      if (typeof navigator.userAgentData.getHighEntropyValues === "function") {
        const hints = await navigator.userAgentData.getHighEntropyValues(["model", "platformVersion"]).catch(() => ({}));
        model = hints.model || "";
        if (platform === "Windows" && hints.platformVersion) {
          const major = parseInt(String(hints.platformVersion).split(".")[0], 10);
          if (major >= 13) platform = "Windows 11";
          else if (major > 0) platform = "Windows 10";
        }
      }
    }
    if (!platform) {
      if (/iPhone/i.test(ua)) platform = "iPhone";
      else if (/iPad/i.test(ua)) platform = "iPad";
      else if (/Android/i.test(ua)) {
        const match = ua.match(/Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/|[;)])/i);
        const uaModel = match?.[1]?.trim();
        platform = uaModel && !/^K$/i.test(uaModel) ? `Android (${uaModel.slice(0, 32)})` : "Android";
      } else if (/Windows/i.test(ua)) platform = "Windows";
      else if (/Mac OS X|Macintosh/i.test(ua)) platform = "macOS";
      else if (/CrOS/i.test(ua)) platform = "ChromeOS";
      else if (/Linux/i.test(ua)) platform = "Linux";
      else platform = "Browser";
    }
    let browser = "";
    if (/EdgA?\/|Edge\//i.test(ua)) browser = "Edge";
    else if (/OPR\/|Opera\//i.test(ua)) browser = "Opera";
    else if (/SamsungBrowser\//i.test(ua)) browser = "Samsung Internet";
    else if (/Firefox\/|FxiOS\//i.test(ua)) browser = "Firefox";
    else if (/Chrome\/|CriOS\//i.test(ua)) browser = "Chrome";
    else if (/Safari\//i.test(ua)) browser = "Safari";
    const devicePart = model && !platform.includes(model) ? `${platform} (${model})` : platform;
    return (browser ? `${devicePart} · ${browser}` : devicePart).slice(0, 80);
  } catch {
    return "";
  }
}

async function api(url, options = {}) {
  const response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(data.error || `Request gagal (${response.status})`);
    err.status = response.status;
    throw err;
  }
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
    ? "Pantau nama device, waktu login, ban/hapus device, dan atur limit device setiap akun."
    : "Pantau daftar device dan waktu login pada akun kamu.";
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
  $("#newProduct").innerHTML = products; $("#productFilter").insertAdjacentHTML("beforeend", CONFIG.PANEL_PRODUCTS.map(p => `<option>${escapeHTML(p)}</option>`).join(""));
}
function showLogin(reason = "") {
  state.staff = null;
  $("#dashboardView").classList.add("hidden");
  $("#loginView").classList.remove("hidden");
  if (reason) $("#loginError").textContent = reason;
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
  const rows = filteredLicenses(); $("#rowCount").textContent = `${rows.length} records`;
  $("#licenseTable").innerHTML = rows.length ? rows.map(item => {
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
  const accounts = state.deviceAccounts || [];
  const summary = state.deviceSummary || { totalAccounts: accounts.length, totalDevices: 0, activeDevices: 0, bannedDevices: 0 };
  if (isAdmin()) {
    $("#deviceStat1Label").textContent = "Total accounts";
    $("#deviceStatAccounts").textContent = summary.totalAccounts;
    $("#deviceStat1Sub").textContent = "Registered staff";
  } else {
    const selfAcc = accounts[0];
    $("#deviceStat1Label").textContent = "Device limit";
    $("#deviceStatAccounts").textContent = selfAcc ? (Number(selfAcc.device_limit) === 0 ? "∞" : selfAcc.device_limit) : "0";
    $("#deviceStat1Sub").textContent = "Max allowed devices";
  }
  $("#deviceStatTotal").textContent = summary.totalDevices;
  $("#deviceStatActive").textContent = summary.activeDevices;
  $("#deviceStatBanned").textContent = summary.bannedDevices;

  const q = ($("#deviceSearchInput")?.value || "").trim().toLowerCase();
  const roleFilter = $("#deviceRoleFilter")?.value || "ALL";
  const statusFilter = $("#deviceStatusFilter")?.value || "ALL";

  const filtered = accounts
    .filter(acc => !isAdmin() || roleFilter === "ALL" || acc.role === roleFilter)
    .map(acc => {
      const accountMatches = !q || acc.username.toLowerCase().includes(q);
      const devices = acc.devices.filter(d => {
        const statusOk = statusFilter === "ALL" || (statusFilter === "BANNED" ? d.is_banned : !d.is_banned);
        const queryOk = accountMatches || (d.device_name || "").toLowerCase().includes(q) || (d.ip_address || "").toLowerCase().includes(q);
        return statusOk && queryOk;
      });
      return { ...acc, visibleDevices: devices, accountMatches };
    })
    .filter(acc => {
      if (statusFilter !== "ALL") return acc.visibleDevices.length > 0;
      if (q) return acc.accountMatches || acc.visibleDevices.length > 0;
      return true;
    });

  const container = $("#deviceAccountsList");
  if (!filtered.length) {
    container.innerHTML = `<section class="panel-card"><div class="empty-cell">Tidak ada akun atau device yang cocok.</div></section>`;
    return;
  }

  const showActions = isAdmin();
  container.innerHTML = filtered.map(acc => {
    const isFull = Number(acc.device_limit) > 0 && acc.device_count >= Number(acc.device_limit);
    const limitControls = acc.can_manage_limit
      ? `<button class="mini-button accent-mini" data-device-add-limit="${acc.id}" ${Number(acc.device_limit) >= MAX_DEVICE_LIMIT ? 'disabled title="Sudah maksimal (5 device)"' : ""}>+1 Limit</button><button class="mini-button" data-device-set-limit="${acc.id}">Atur Limit</button>`
      : "";
    const rowsHTML = acc.visibleDevices.length
      ? acc.visibleDevices.map(d => {
          const statusBadge = d.is_banned
            ? `<span class="status-pill status-banned">BANNED</span>${d.banned_by ? `<span class="muted-inline">by ${escapeHTML(d.banned_by)}</span>` : ""}`
            : `<span class="status-pill status-active">ACTIVE</span>`;
          const actionsCell = showActions
            ? `<td>${acc.can_manage_devices
                ? `<div class="action-group"><button class="mini-button ${d.is_banned ? "accent-mini" : "danger-mini"}" data-device-ban="${d.id}" data-ban-action="${d.is_banned ? "unban" : "ban"}" ${d.is_current && !d.is_banned ? 'disabled title="Device sedang digunakan"' : ""}>${d.is_banned ? "Unban" : "Ban"}</button><button class="mini-button danger-mini" data-device-delete="${d.id}" ${d.is_current ? 'disabled title="Device sedang digunakan"' : ""}>Hapus</button></div>`
                : `<span class="muted-inline">Protected</span>`}</td>`
            : "";
          return `<tr>
            <td><div class="device-name-cell"><strong>${escapeHTML(d.device_name)}</strong>${d.is_current ? '<span class="role-pill current-pill">CURRENT</span>' : ""}</div></td>
            <td title="Pertama login: ${escapeHTML(formatDate(d.first_login_at))}">${escapeHTML(formatDate(d.last_login_at))}</td>
            <td class="key-code">${escapeHTML(d.ip_address || "—")}</td>
            <td><div class="device-status-cell">${statusBadge}</div></td>
            ${actionsCell}
          </tr>`;
        }).join("")
      : `<tr><td colspan="${showActions ? 5 : 4}" class="empty-cell">Belum ada device yang login pada akun ini.</td></tr>`;

    return `<section class="panel-card device-account-card">
      <div class="device-account-head">
        <div class="device-account-meta">
          <strong>${escapeHTML(acc.username)}</strong>
          <span class="role-pill role-${acc.role}">${escapeHTML(acc.role.replace("_", " ").toUpperCase())}</span>
          ${acc.is_self ? '<span class="role-pill current-pill">YOU</span>' : ""}
        </div>
        <div class="device-account-actions">
          <span class="limit-pill${isFull ? " limit-full" : ""}">${escapeHTML(formatLimitLabel(acc.device_count, acc.device_limit))}</span>
          ${limitControls}
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Nama Device</th><th>Waktu Login</th><th>IP</th><th>Status</th>${showActions ? "<th>Actions</th>" : ""}</tr></thead>
          <tbody>${rowsHTML}</tbody>
        </table>
      </div>
    </section>`;
  }).join("");
}
async function loadDevices() {
  try {
    const result = await api("/api/devices");
    state.deviceAccounts = result.accounts || [];
    state.deviceSummary = result.summary || null;
    renderDevices();
  } catch (e) {
    if (e.status === 401 || e.status === 403) { showLogin(e.message); toast(e.message, true); return; }
    toast(e.message, true);
  }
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
  } catch (e) {
    setConnection(false);
    if (e.status === 401 || e.status === 403 || e.message.includes("login") || e.message.includes("dibanned")) {
      showLogin(e.message);
      toast(e.message, true);
    }
  }
  finally { state.syncBusy = false; }
}
async function loadStaff() {
  try {
    const result = await api("/api/staff");
    $("#staffTable").innerHTML = result.data.map(s => `<tr><td>${escapeHTML(s.username)} ${s.role === "super_owner" ? '<span class="role-pill">PROTECTED</span>' : ""}</td><td><span class="role-pill role-${s.role}">${escapeHTML(s.role.replace("_", " ").toUpperCase())}</span></td><td><span class="limit-pill">${escapeHTML(formatLimitLabel(Number(s.device_count || 0), Number(s.device_limit ?? 2)))}</span></td><td>${s.role !== "super_owner" && s.id !== state.staff.id ? `<button class="mini-button" data-staff-delete="${s.id}">Delete</button>` : "—"}</td></tr>`).join("") || `<tr><td colspan="4" class="empty-cell">Belum ada staff.</td></tr>`;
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
function openLimitModal(account) {
  state.limitTarget = account;
  $("#deviceLimitTargetInfo").textContent = `Akun: ${account.username} · Saat ini ${formatLimitLabel(account.device_count, account.device_limit)} (maks ${MAX_DEVICE_LIMIT} device)`;
  syncLimitModalValue(Math.min(MAX_DEVICE_LIMIT, Math.max(1, Number(account.device_limit) || 2)));
  $("#deviceLimitModal").classList.remove("hidden");
}
function closeLimitModal() { $("#deviceLimitModal").classList.add("hidden"); state.limitTarget = null; }

$("#loginForm").addEventListener("submit", async event => {
  event.preventDefault(); $("#loginError").textContent = "";
  try {
    const deviceId = getClientDeviceId();
    const deviceName = await detectClientDeviceName();
    const result = await api("/api/auth", {
      method: "POST",
      body: JSON.stringify({
        action: "login",
        username: $("#loginUsername").value,
        password: $("#loginPassword").value,
        deviceId,
        deviceName
      })
    });
    if (result.deviceId) {
      try { localStorage.setItem("nx_device_id", result.deviceId); } catch {}
    }
    showDashboard(result.staff);
    toast("Login berhasil.");
  }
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
  const body = { username: $("#newUsername").value, product: $("#newProduct").value, prefix: $("#newPrefix").value, customKey: $("#customKey").value, duration: duration === "custom" ? "custom" : duration, days: duration === "custom" ? Number($("#customDays").value) : Number(duration) };
  if (duration === "lifetime") body.duration = "lifetime";
  try { const result = await api("/api/keys", { method: "POST", body: JSON.stringify(body) }); await syncDashboard(true); await navigator.clipboard?.writeText(result.key).catch(() => {}); toast(`License dibuat: ${result.key}`); $("#generateForm").reset(); $("#newPrefix").value = CONFIG.DEFAULT_KEY_PREFIX; $("#newDuration").value = "7"; $("#customDaysWrap").classList.add("hidden"); }
  catch(e) { toast(e.message, true); }
});
$("#searchInput").addEventListener("input", renderLicenses); $("#productFilter").addEventListener("change", renderLicenses); $("#statusFilter").addEventListener("change", renderLicenses);
$("#refreshButton").addEventListener("click", () => syncDashboard(true));
$("#refreshDevicesButton").addEventListener("click", () => loadDevices());
$("#deviceSearchInput").addEventListener("input", renderDevices);
$("#deviceRoleFilter").addEventListener("change", renderDevices);
$("#deviceStatusFilter").addEventListener("change", renderDevices);
$("#globalMuteButton").addEventListener("click", () => { const action = state.globalMuted ? "unmute" : "mute"; confirmAction(action === "mute" ? "Mute semua license?" : "Unmute semua license?", "Status semua license yang belum expired akan diperbarui.", async () => { try { await api("/api/global", { method: "POST", body: JSON.stringify({ action }) }); state.globalMuted = action === "mute"; await syncDashboard(true); toast("Status global diperbarui."); } catch(e) { toast(e.message, true); } }); });
$("#staffForm").addEventListener("submit", async event => {
  event.preventDefault();
  try {
    await api("/api/staff", {
      method: "POST",
      body: JSON.stringify({
        username: $("#staffUsername").value,
        password: $("#staffPassword").value,
        role: $("#staffRoleSelect").value,
        deviceLimit: Number($("#staffDeviceLimit").value)
      })
    });
    $("#staffForm").reset();
    $("#staffDeviceLimit").value = 2;
    await loadStaff();
    toast("Staff berhasil ditambahkan.");
  } catch(e) { toast(e.message, true); }
});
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
  const staffId = state.limitTarget.id;
  const limit = Math.max(1, Math.min(MAX_DEVICE_LIMIT, Number($("#deviceLimitInput").value) || 1));
  closeLimitModal();
  try {
    await api("/api/devices", {
      method: "PATCH",
      body: JSON.stringify({ action: "set_limit", staffId, limit })
    });
    await loadDevices();
    toast(`Limit device diatur ke ${limit} device.`);
  } catch (e) { toast(e.message, true); }
});

document.addEventListener("click", async event => {
  const copy = event.target.closest("[data-copy]"); if (copy) { try { await navigator.clipboard.writeText(copy.dataset.copy); toast("License key disalin."); } catch { toast("Clipboard tidak tersedia.", true); } }
  const toggle = event.target.closest("[data-toggle]"); if (toggle) { try { await api("/api/keys", { method: "PATCH", body: JSON.stringify({ id: Number(toggle.dataset.toggle), action: toggle.dataset.action }) }); await syncDashboard(true); toast("Status license diperbarui."); } catch(e) { toast(e.message, true); } }
  const edit = event.target.closest("[data-edit]"); if (edit) { const item = state.licenses.find(row => Number(row.id) === Number(edit.dataset.edit)); if (!item) return; const username = prompt("Nama user", item.username); if (username === null) return; const product = prompt(`Produk (${CONFIG.PANEL_PRODUCTS.join(", ")})`, item.product); if (product === null) return; try { await api("/api/keys", { method: "PATCH", body: JSON.stringify({ id: item.id, action: "edit", username, product: product.trim().toUpperCase() }) }); await syncDashboard(true); toast("License diperbarui."); } catch(e) { toast(e.message, true); } }
  const del = event.target.closest("[data-delete]"); if (del) confirmAction("Hapus license?", "License ini akan dihapus permanen.", async () => { try { await api(`/api/keys?id=${del.dataset.delete}`, { method: "DELETE" }); await syncDashboard(true); toast("License dihapus."); } catch(e) { toast(e.message, true); } });
  const extend = event.target.closest("[data-extend]"); if (extend) { state.extendId = Number(extend.dataset.extend); $("#extendDays").value = 7; $("#extendDays").disabled = false; $("#extendLifetime").checked = false; $("#extendModal").classList.remove("hidden"); }
  const staffDelete = event.target.closest("[data-staff-delete]"); if (staffDelete) confirmAction("Hapus staff?", "Akun staff ini beserta seluruh device-nya akan dihapus.", async () => { try { await api(`/api/staff?id=${staffDelete.dataset.staffDelete}`, { method: "DELETE" }); await loadStaff(); toast("Staff dihapus."); } catch(e) { toast(e.message, true); } });

  const addLimit = event.target.closest("[data-device-add-limit]");
  if (addLimit) {
    try {
      const res = await api("/api/devices", { method: "PATCH", body: JSON.stringify({ action: "add_limit", staffId: Number(addLimit.dataset.deviceAddLimit), delta: 1 }) });
      await loadDevices();
      toast(`Limit device ditambah menjadi ${res.device_limit}.`);
    } catch (e) { toast(e.message, true); }
  }
  const setLimit = event.target.closest("[data-device-set-limit]");
  if (setLimit) {
    const account = state.deviceAccounts.find(acc => Number(acc.id) === Number(setLimit.dataset.deviceSetLimit));
    if (account) openLimitModal(account);
  }
  const banBtn = event.target.closest("[data-device-ban]");
  if (banBtn) {
    const id = Number(banBtn.dataset.deviceBan);
    const action = banBtn.dataset.banAction;
    if (action === "ban") {
      confirmAction("Ban device ini?", "Device akan langsung dikeluarkan dan tidak bisa login kembali sampai di-unban.", async () => {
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
    confirmAction("Hapus device?", "Device akan dihapus dari akun ini dan sesi aktifnya langsung berakhir.", async () => {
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
try {
  const auth = await api("/api/auth");
  if (auth.authenticated) showDashboard(auth.staff);
  else if (auth.reason) $("#loginError").textContent = auth.reason;
} catch(e) { console.warn(e); }
setInterval(() => syncDashboard(), CONFIG.POLL_INTERVAL_MS);
