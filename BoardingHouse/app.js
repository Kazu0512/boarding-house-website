const icon = {
  plus: '<svg class="icon" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  download: '<svg class="icon" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>',
  search: '<svg class="icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>'
};
const pageContent = document.getElementById("pageContent");
const appShell = document.getElementById("appShell");
const loginScreen = document.getElementById("loginScreen");
const tenantShell = document.getElementById("tenantShell");
const tenantContent = document.getElementById("tenantContent");
let activePage = "Dashboard";
let activeTenantPage = "Dashboard";
let csrfToken = "";
let currentUser = null;
let tenantPortalData = null;
let tenants = [];
let rooms = [];
const themeStorageKey = "boarding-house-theme";
const systemThemeQuery = window.matchMedia("(prefers-color-scheme: dark)");
let activeTheme = "system";
let toastTimer;
let renderGeneration = 0;
let tenantMaintenancePoll;

function money(value) {
  return "₱" + Number(value || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function dateToday() {
  return formatDateTime(new Date());
}

function formatDateTime(value) {
  const timezone = currentUser?.timezone || "Asia/Manila";
  const format = currentUser?.date_time_format || "dd/MM/yyyy HH:mm";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value ?? "");
  const hourCycle = format.includes("hh") ? "h12" : "h23";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle
  }).formatToParts(new Date(value)).reduce((result, part) => {
    result[part.type] = part.value;
    return result;
  }, {});
  if (format === "MM/dd/yyyy hh:mm a") {
    return `${parts.month}/${parts.day}/${parts.year} ${parts.hour}:${parts.minute} ${parts.dayPeriod}`;
  }
  if (format === "yyyy-MM-dd HH:mm") {
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
  }
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}

function formatUserDate(value) {
  const text = String(value ?? "");
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const monthDate = text.match(/^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/);
  const isoDate = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (monthDate || isoDate) {
    const year = monthDate ? monthDate[3] : isoDate[1];
    const monthIndex = monthDate ? monthNames.indexOf(monthDate[1]) : -1;
    if (monthDate && monthIndex < 0) return text;
    const month = monthDate ? String(monthIndex + 1).padStart(2, "0") : isoDate[2];
    const day = monthDate ? monthDate[2].padStart(2, "0") : isoDate[3];
    const format = currentUser?.date_time_format || "dd/MM/yyyy HH:mm";
    if (format.startsWith("MM/dd")) return `${month}/${day}/${year}`;
    if (format.startsWith("yyyy-MM-dd")) return `${year}-${month}-${day}`;
    return `${day}/${month}/${year}`;
  }
  return formatDateTime(text);
}

function updateDateLabels() {
  document.getElementById("todayLabel").textContent = dateToday();
  document.getElementById("tenantTodayLabel").textContent = dateToday();
}

function applyTheme(theme) {
  activeTheme = theme;
  const resolvedTheme = theme === "system" ? (systemThemeQuery.matches ? "dark" : "light") : theme;
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.colorScheme = resolvedTheme;
  document.querySelectorAll("[data-theme-choice]").forEach(button => {
    const selected = button.dataset.themeChoice === theme;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  document.querySelector('meta[name="theme-color"]')?.setAttribute(
    "content",
    resolvedTheme === "dark" ? "#0c1421" : "#f4faff"
  );
}

function selectTheme(theme) {
  if (!["system", "light", "dark"].includes(theme)) {
    throw new Error("Unsupported color theme.");
  }
  localStorage.setItem(themeStorageKey, theme);
  applyTheme(theme);
}

applyTheme(localStorage.getItem(themeStorageKey) || "system");
systemThemeQuery.addEventListener("change", () => {
  if (activeTheme === "system") applyTheme("system");
});

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[character]));
}

function initials(name) {
  return String(name || "?").trim().split(/\s+/).slice(0, 2).map(part => part[0] || "").join("").toUpperCase();
}

async function apiRequest(action, options = {}) {
  const headers = { Accept: "application/json" };
  const request = { method: options.method || "GET", credentials: "same-origin", headers };
  if (options.signal) request.signal = options.signal;
  if (options.form !== undefined) {
    request.body = options.form;
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    request.body = JSON.stringify(options.body);
  }
  if (request.method !== "GET" && action !== "login" && csrfToken) {
    headers["X-CSRF-Token"] = csrfToken;
  }

  let response;
  try {
    response = await fetch(`api.php?action=${encodeURIComponent(action)}`, request);
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error("Sign-in timed out. Check that MySQL is running in XAMPP, then try again.");
    }
    throw new Error("Cannot reach the server. Open the site through XAMPP at http://localhost/BoardingHouse/.");
  }

  let result;
  try {
    result = await response.json();
  } catch (error) {
    throw new Error("The server returned an invalid response. Check that Apache and PHP are running.");
  }
  if (!response.ok) {
    if (response.status === 401 && action !== "login") {
      csrfToken = "";
      currentUser = null;
      signOutToLogin();
    }
    throw new Error(result.error || "The request could not be completed.");
  }
  return result;
}

function showNotice(message) {
  const notice = document.getElementById("notice");
  notice.textContent = message;
  notice.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => notice.classList.add("hidden"), 3500);
}

function setLoginError(message) {
  const error = document.getElementById("loginError");
  error.textContent = message;
  error.classList.toggle("hidden", !message);
}

function statusClass(status) {
  const normalized = String(status || "").toLowerCase();
  if (normalized === "paid" || normalized === "occupied" || normalized === "completed") return "paid";
  if (normalized === "overdue" || normalized === "high" || normalized === "maintenance") return "overdue";
  if (normalized === "available" || normalized === "new" || normalized === "due soon" || normalized === "pending") return "pending";
  if (normalized === "in_progress") return "maintenance";
  return "pending";
}

function statusLabel(status) {
  return String(status || "").replaceAll("_", " ").replace(/\b\w/g, character => character.toUpperCase());
}

function paymentMethodLabel(method) {
  const labels = { cash: "Cash", gcash: "GCash", bank: "Bank Transfer", paypal: "PayPal", maya: "Maya" };
  return labels[method] || statusLabel(method) || "—";
}

function statusPill(status) {
  return `<span class="status ${statusClass(status)}">${escapeHtml(statusLabel(status))}</span>`;
}

function tenantRows(list) {
  if (!list.length) return '<tr><td colspan="7"><div class="empty-state">No tenants have been added yet.</div></td></tr>';
  return list.map(tenant => {
    const color = "#e0f2fe";
    const hasPortalAccount = tenant.has_portal_account === true || Number(tenant.has_portal_account) === 1;
    const hasProfilePicture = tenant.has_profile_picture === true || Number(tenant.has_profile_picture) === 1;
    return `<tr>
      <td><div class="tenant-cell"><div class="avatar profile-avatar tenant-list-avatar" style="background:${color}"><span>${escapeHtml(initials(tenant.name))}</span>${hasProfilePicture ? `<img class="profile-avatar-image hidden" data-tenant-profile-image="${Number(tenant.id)}" alt="">` : ""}</div><div class="tenant-name"><strong>${escapeHtml(tenant.name)}</strong><span>${escapeHtml(tenant.email)}</span></div></div></td>
      <td>${escapeHtml(tenant.room)}</td>
      <td>${escapeHtml(formatUserDate(tenant.due))}</td>
      <td class="amount">${money(tenant.rent)}</td>
      <td>${statusPill(tenant.status)}</td>
      <td>${hasPortalAccount ? '<span class="status active">Portal ready</span>' : `<button class="secondary-button small" data-invite-tenant="${Number(tenant.id)}">Create invite link</button>`}</td>
      <td><button type="button" class="danger-button small" data-archive-tenant="${Number(tenant.id)}">Archive</button></td>
    </tr>`;
  }).join("");
}

function paymentRows(list) {
  if (!list.length) return '<tr><td colspan="5"><div class="empty-state">No rent payments are recorded yet.</div></td></tr>';
  return list.map(payment => `<tr>
    <td><div class="tenant-name"><strong>${escapeHtml(payment.tenant)}</strong></div></td>
    <td>${escapeHtml(`Room ${payment.room}`)}</td>
    <td>${escapeHtml(formatUserDate(payment.due))}</td>
    <td class="amount">${money(payment.rent)}</td>
    <td>${statusPill(payment.status)}</td>
  </tr>`).join("");
}

function paymentManagerRows(list) {
  if (!list.length) return '<tr><td colspan="9"><div class="empty-state">No rent payments are recorded yet.</div></td></tr>';
  return list.map(payment => `<tr>
    <td><div class="tenant-name"><strong>${escapeHtml(payment.tenant)}</strong></div></td>
    <td>${escapeHtml(`Room ${payment.room}`)}</td>
    <td>${escapeHtml(formatUserDate(payment.due))}</td>
    <td class="amount">${money(payment.rent)}</td>
    <td>${statusPill(payment.status)}</td>
    <td>${payment.submitted ? escapeHtml(paymentMethodLabel(payment.payment_method)) : '<span class="status pending">Not submitted</span>'}</td>
    <td>${escapeHtml(payment.reference_number || "—")}</td>
    <td>${escapeHtml(payment.payment_note || "—")}</td>
    <td>${payment.submitted ? `<small>${escapeHtml(formatUserDate(payment.submitted))}</small><br>${payment.attachment_name ? `<a class="subtle-link" href="api.php?action=payment_attachment&payment_id=${Number(payment.id)}" target="_blank" rel="noopener">View document</a><br>` : '<span>No document</span><br>'}${payment.status === "Paid" ? '<span class="status paid">Received</span>' : `<button type="button" class="primary-button small" data-mark-payment-paid="${Number(payment.id)}">Mark paid</button>`}` : '<span>—</span>'}</td>
  </tr>`).join("");
}

function dashboardMarkup(data) {
  const totalRooms = Number(data.total_rooms);
  const occupancyRate = Number(data.occupancy_rate);
  const recent = data.recent_payments || [];
  const activities = recent.slice(0, 3).map(payment => `
    <div class="activity-item">
      <span class="activity-icon">${icon.download}</span>
      <div class="activity-text"><strong>${escapeHtml(payment.tenant)}</strong> — rent ${escapeHtml(payment.status.toLowerCase())} for Room ${escapeHtml(payment.room)}.<time>Due ${escapeHtml(formatUserDate(payment.due))}</time></div>
    </div>`).join("") || '<div class="empty-state">Payment activity will appear here as rent is recorded.</div>';

  return `
    <div class="page-heading">
      <div><h1>Welcome, ${escapeHtml(currentUser.name)} <span style="font-size:20px">☀️</span></h1><p>Here’s what’s happening at your house today.</p></div>
      <div class="heading-actions"><button class="secondary-button" id="reportButton">${icon.download} Export report</button></div>
    </div>
    <section class="stats-grid" aria-label="House summary">
      <article class="stat-card"><div class="stat-top"><span>Monthly revenue</span><span class="stat-icon">₱</span></div><div class="stat-value"><strong>${money(data.monthly_revenue)}</strong><span>PHP</span></div><div class="stat-foot">From active tenants</div></article>
      <article class="stat-card"><div class="stat-top"><span>Occupancy rate</span><span class="stat-icon gold">${icon.plus}</span></div><div class="stat-value"><strong>${occupancyRate}%</strong><span>${data.occupied_rooms} / ${totalRooms} rooms</span></div><div class="stat-foot">${data.available_rooms} rooms available</div></article>
      <article class="stat-card"><div class="stat-top"><span>Active tenants</span><span class="stat-icon">${icon.search}</span></div><div class="stat-value"><strong>${data.tenant_count}</strong><span>people</span></div><div class="stat-foot">Currently registered</div></article>
      <article class="stat-card"><div class="stat-top"><span>Payments due</span><span class="stat-icon red">${icon.download}</span></div><div class="stat-value"><strong>${data.payments_due_count}</strong><span>within 7 days</span></div><div class="stat-foot">${money(data.outstanding_amount)} outstanding</div></article>
    </section>
    <div class="dashboard-grid">
      <div>
        <section class="panel">
          <div class="panel-head"><div><h2>Recent rent payments</h2><p>Payments and upcoming rent due dates from your records.</p></div><button class="subtle-link" data-goto="Payments">View all →</button></div>
          <div class="table-wrap"><table><thead><tr><th>Tenant</th><th>Room</th><th>Due date</th><th>Rent</th><th>Status</th></tr></thead><tbody>${paymentRows(recent)}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><div><h2>Payment activity</h2><p>Recent payment records.</p></div></div>
          <div class="activity-list">${activities}</div>
        </section>
      </div>
      <div>
        <section class="panel">
          <div class="panel-head"><div><h2>Room occupancy</h2><p>Availability in your boarding house.</p></div><button class="subtle-link" data-goto="Rooms">Manage rooms</button></div>
          <div class="occupancy-content">
            <div class="occupancy-summary"><div class="donut" style="background:conic-gradient(#0ea5e9 0 ${occupancyRate}%, #e8eee8 ${occupancyRate}% 100%)"><div class="donut-center"><strong>${occupancyRate}%</strong><span>OCCUPIED</span></div></div><div class="occupancy-numbers"><div class="occupancy-line"><span><i class="legend-dot"></i>Occupied</span><strong>${data.occupied_rooms} rooms</strong></div><div class="occupancy-line"><span><i class="legend-dot vacant"></i>Available</span><strong>${data.available_rooms} rooms</strong></div></div></div>
            ${totalRooms ? "" : '<div class="room-breakdown"><div class="room-breakdown-title">No rooms added yet</div><button class="subtle-link" data-goto="Rooms">View rooms →</button></div>'}
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><div><h2>Maintenance requests</h2><p>Open requests from your records.</p></div><button class="subtle-link" data-goto="Maintenance">View all →</button></div>
          <div class="maintenance-list"><div class="empty-state">Open Maintenance to view requests.</div></div>
        </section>
      </div>
    </div>`;
}

function renderTenants() {
  return `<div class="page-heading"><div><h1>Tenants</h1><p>Manage resident details, room assignments, and lease information.</p></div><div class="heading-actions"><button class="primary-button small" id="addTenantButton">${icon.plus} Add tenant</button></div></div>
    <section class="panel"><div class="panel-head"><div><h2>All tenants <span style="color:#929a94;font-weight:400">(${tenants.length})</span></h2><p>Resident directory for TCC Boarding House.</p></div><div class="search-box">${icon.search}<input id="tenantSearch" type="search" placeholder="Search tenants..." aria-label="Search tenants"></div></div>
    <div class="table-wrap"><table><thead><tr><th>Tenant</th><th>Room</th><th>Next due</th><th>Monthly rent</th><th>Status</th><th>Portal access</th><th>Actions</th></tr></thead><tbody id="tenantRows">${tenantRows(tenants)}</tbody></table></div></section>`;
}

function loadTenantProfilePictures(container = pageContent) {
  container.querySelectorAll("[data-tenant-profile-image]").forEach(image => {
    const tenantId = Number(image.dataset.tenantProfileImage);
    if (!Number.isSafeInteger(tenantId) || tenantId < 1) return;
    image.addEventListener("load", () => image.classList.remove("hidden"), { once: true });
    image.src = `api.php?action=tenant_profile_picture&tenant_id=${tenantId}`;
  });
}

function renderRooms() {
  const rows = rooms.length ? rooms.map(room => `<tr>
    <td>${escapeHtml(`Room ${room.room_number}`)}</td><td>${escapeHtml(room.room_type)}</td><td>${room.capacity} ${Number(room.capacity) === 1 ? "person" : "people"}</td>
    <td>${escapeHtml(room.residents)}</td><td class="amount">${money(room.monthly_rent)}</td><td>${statusPill(statusLabel(room.status))}</td>
  </tr>`).join("") : '<tr><td colspan="6"><div class="empty-state">No rooms are configured in the database.</div></td></tr>';
  return `<div class="page-heading"><div><h1>Rooms</h1><p>View room availability and keep your house layout up to date.</p></div><div class="heading-actions"><button class="primary-button small" id="addRoomButton">${icon.plus} Add room</button></div></div>
    <section class="panel"><div class="panel-head"><div><h2>All rooms (${rooms.length})</h2><p>Room inventory from your property records.</p></div></div>
    <div class="table-wrap"><table><thead><tr><th>Room</th><th>Type</th><th>Capacity</th><th>Residents</th><th>Monthly rent</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function renderPayments(payments, settings) {
  const paymentSettings = settings || {};
  return `<div class="page-heading"><div><h1>Payments</h1><p>Configure payment methods and track rent confirmations.</p></div></div>
    <section class="panel"><div class="panel-head"><div><h2>Accepted payment methods</h2><p>These details appear in the tenant portal.</p></div></div>
      <form class="tenant-form" id="paymentSettingsForm">
        <div class="tenant-payment-grid">
          <div class="field"><label for="gcashName">GCash account name</label><input id="gcashName" value="${escapeHtml(paymentSettings.gcash_name || "")}" placeholder="Account name"></div>
          <div class="field"><label for="gcashNumber">GCash number</label><input id="gcashNumber" value="${escapeHtml(paymentSettings.gcash_number || "")}" placeholder="09XX XXX XXXX"></div>
          <div class="field"><label for="paypalName">PayPal account name</label><input id="paypalName" maxlength="120" value="${escapeHtml(paymentSettings.paypal_name || "")}" placeholder="Account name"></div>
          <div class="field"><label for="paypalEmail">PayPal email</label><input id="paypalEmail" type="email" maxlength="190" value="${escapeHtml(paymentSettings.paypal_email || "")}" placeholder="account@example.com"></div>
          <div class="field"><label for="mayaName">Maya account name</label><input id="mayaName" maxlength="120" value="${escapeHtml(paymentSettings.maya_name || "")}" placeholder="Account name"></div>
          <div class="field"><label for="mayaNumber">Maya number</label><input id="mayaNumber" type="tel" maxlength="80" value="${escapeHtml(paymentSettings.maya_number || "")}" placeholder="09XX XXX XXXX"></div>
          <div class="field"><label for="bankName">Bank name</label><input id="bankName" value="${escapeHtml(paymentSettings.bank_name || "")}" placeholder="Bank"></div>
          <div class="field"><label for="bankAccountName">Bank account name</label><input id="bankAccountName" value="${escapeHtml(paymentSettings.bank_account_name || "")}" placeholder="Account name"></div>
          <div class="field"><label for="bankAccountNumber">Bank account number</label><input id="bankAccountNumber" value="${escapeHtml(paymentSettings.bank_account_number || "")}" placeholder="Account number"></div>
          <div class="field"><label for="cashInstructions">Cash payment instructions</label><input id="cashInstructions" value="${escapeHtml(paymentSettings.cash_instructions || "")}" placeholder="Where and when tenants should pay"></div>
        </div>
        <button class="primary-button small" type="submit">Save payment methods</button>
      </form>
    </section>
    <section class="panel"><div class="panel-head"><div><h2>Rent payments (${payments.length})</h2><p>Payment records stored in MySQL.</p></div></div>
    <div class="table-wrap"><table><thead><tr><th>Tenant</th><th>Room</th><th>Due date</th><th>Amount</th><th>Status</th><th>Submitted method</th><th>Reference</th><th>Tenant note</th><th>Submission / action</th></tr></thead><tbody id="paymentRows">${paymentManagerRows(payments)}</tbody></table></div></section>`;
}

function renderMaintenance(requests) {
  const rows = requests.length ? requests.map(request => `<tr>
    <td><strong>${escapeHtml(request.title)}</strong></td><td>${escapeHtml(request.location)}</td><td>${escapeHtml(request.reported_by)}</td><td>${escapeHtml(formatUserDate(request.reported))}</td>
    <td>${statusPill(request.priority)}</td><td>${statusPill(request.status)}</td>
    <td><button type="button" class="primary-button small" data-complete-maintenance="${Number(request.id)}">Mark done</button></td>
  </tr>`).join("") : '<tr><td colspan="7"><div class="empty-state">No open maintenance requests.</div></td></tr>';
  return `<div class="page-heading"><div><h1>Maintenance</h1><p>Review repair requests and property upkeep.</p></div></div>
    <section class="panel"><div class="panel-head"><div><h2>Open requests (${requests.length})</h2><p>Completed requests are removed from this list.</p></div></div>
    <div class="table-wrap"><table><thead><tr><th>Request</th><th>Location</th><th>Reported by</th><th>Reported</th><th>Priority</th><th>Status</th><th>Action</th></tr></thead><tbody id="maintenanceRows">${rows}</tbody></table></div></section>`;
}

function renderSettings(settings, preferences = {}) {
  return `${accountSettingsMarkup(preferences)}
    <section class="panel settings-security-section"><div class="panel-head"><div><h2>Password &amp; security</h2><p>Keep your account secure with a strong password.</p></div></div>
      <form class="security-form" id="changePasswordForm">
        <h3>Change password</h3><p>Choose a password with at least 12 characters.</p>
        <div class="field"><label for="passwordCurrentPassword">Current password</label><input id="passwordCurrentPassword" type="password" autocomplete="current-password" required></div>
        <div class="field"><label for="newAccountPassword">New password</label><input id="newAccountPassword" type="password" autocomplete="new-password" minlength="12" maxlength="200" required></div>
        <div class="field"><label for="confirmAccountPassword">Confirm new password</label><input id="confirmAccountPassword" type="password" autocomplete="new-password" minlength="12" maxlength="200" required></div>
        <button class="primary-button small" type="submit">Change password</button>
      </form></section>
    <section class="panel"><div class="panel-head"><div><h2>House profile</h2><p>Property information stored in MySQL.</p></div></div>
    <div style="padding:20px;display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:22px">
      <div><span class="room-breakdown-title">Property name</span><p style="font-size:13px;margin:6px 0">${escapeHtml(settings.property_name)}</p></div>
      <div><span class="room-breakdown-title">Address</span><p style="font-size:13px;margin:6px 0">${escapeHtml(settings.address || "Not set")}</p></div>
      <div><span class="room-breakdown-title">Total rooms</span><p style="font-size:13px;margin:6px 0">${rooms.length} rooms</p></div>
      <div><span class="room-breakdown-title">Manager</span><p style="font-size:13px;margin:6px 0">${escapeHtml(currentUser.name)}</p></div>
    </div></section>`;
}

function accountSettingsMarkup(preferences = {}) {
  const [firstName = "", ...surnameParts] = String(currentUser.name || "").trim().split(/\s+/);
  const surname = surnameParts.join(" ");
  const photoInputId = currentUser.account_type === "tenant" ? "tenantProfilePictureInput" : "managerProfilePictureInput";
  const timezones = [
    ["Asia/Manila", "UTC/GMT +8 — Manila"],
    ["UTC", "UTC/GMT +0 — Coordinated Universal Time"],
    ["Asia/Singapore", "UTC/GMT +8 — Singapore"],
    ["Asia/Tokyo", "UTC/GMT +9 — Tokyo"],
    ["Australia/Sydney", "UTC/GMT +10 — Sydney"],
    ["Europe/London", "UTC/GMT +0 — London"],
    ["Europe/Paris", "UTC/GMT +1 — Paris"],
    ["America/New_York", "UTC/GMT -5 — New York"],
    ["America/Los_Angeles", "UTC/GMT -8 — Los Angeles"]
  ];
  const timezone = preferences.timezone || currentUser.timezone || "Asia/Manila";
  const dateTimeFormat = preferences.date_time_format || currentUser.date_time_format || "dd/MM/yyyy HH:mm";
  return `<div class="page-heading settings-page-heading"><div><h1>Settings</h1><p>Manage your account settings and preferences.</p></div></div>
    <div class="settings-tabs"><span class="settings-tab active">Account</span></div>
    <section class="settings-section">
      <div class="settings-section-intro"><h2>Profile</h2><p>Get your account details.</p></div>
      <div class="settings-section-content">
        <form id="accountProfileForm" data-original-email="${escapeHtml(currentUser.email)}">
          <div class="settings-profile-layout">
            <div class="settings-profile-fields">
              <div class="settings-name-grid">
                <div class="field"><label for="profileFirstName">Name</label><input id="profileFirstName" maxlength="60" autocomplete="given-name" required value="${escapeHtml(firstName)}"></div>
                <div class="field"><label for="profileSurname">Surname</label><input id="profileSurname" maxlength="60" autocomplete="family-name" value="${escapeHtml(surname)}"></div>
              </div>
              <div class="field"><label for="profileEmail">Email</label><input id="profileEmail" type="email" maxlength="190" autocomplete="email" required value="${escapeHtml(currentUser.email)}"></div>
              <div class="field hidden" id="profileEmailPasswordField"><label for="profileCurrentPassword">Current password to confirm email change</label><input id="profileCurrentPassword" type="password" autocomplete="current-password"></div>
              <button class="primary-button small" type="submit">Save profile</button>
            </div>
            <div class="settings-photo-column">
              <span class="avatar profile-avatar settings-avatar" data-profile-avatar>
                <span>${escapeHtml(initials(currentUser.name))}</span>
                <img class="profile-avatar-image hidden" data-profile-image alt="">
              </span>
              <label class="settings-photo-button" for="${photoInputId}">Edit photo</label>
              <input class="hidden" id="${photoInputId}" type="file" accept="image/jpeg,image/png,image/webp">
              <button class="profile-picture-remove settings-remove-photo hidden" type="button" data-remove-profile-picture aria-label="Remove profile picture">Remove</button>
            </div>
          </div>
        </form>
      </div>
    </section>
    <section class="settings-section">
      <div class="settings-section-intro"><h2>Timezone &amp; preferences</h2><p>Set your city, timezone, and date format.</p></div>
      <div class="settings-section-content">
        <form id="accountPreferencesForm" class="settings-preferences-form">
          <div class="settings-preferences-grid">
            <div class="field"><label for="preferredCity">City</label><input id="preferredCity" maxlength="120" autocomplete="address-level2" value="${escapeHtml(preferences.preferred_city || currentUser.preferred_city || "")}" placeholder="Your city"></div>
            <div class="field"><label for="preferredTimezone">Timezone</label><select id="preferredTimezone">${timezones.map(([value, label]) => `<option value="${value}"${timezone === value ? " selected" : ""}>${label}</option>`).join("")}</select></div>
            <div class="field"><label for="preferredDateTimeFormat">Date &amp; Time format</label><select id="preferredDateTimeFormat">
              <option value="dd/MM/yyyy HH:mm"${dateTimeFormat === "dd/MM/yyyy HH:mm" ? " selected" : ""}>dd/MM/yyyy 00:00</option>
              <option value="MM/dd/yyyy hh:mm a"${dateTimeFormat === "MM/dd/yyyy hh:mm a" ? " selected" : ""}>MM/dd/yyyy 12:00 AM</option>
              <option value="yyyy-MM-dd HH:mm"${dateTimeFormat === "yyyy-MM-dd HH:mm" ? " selected" : ""}>yyyy-MM-dd 00:00</option>
            </select></div>
          </div>
          <button class="primary-button small" type="submit">Save preferences</button>
        </form>
      </div>
    </section>`;
}

function tenantPaymentRows(payments) {
  if (!payments.length) return '<tr><td colspan="5"><div class="empty-state">No rent records are available yet.</div></td></tr>';
  return payments.map(payment => `<tr>
    <td>${escapeHtml(formatUserDate(payment.due_date))}</td><td class="amount">${money(payment.amount)}</td><td>${statusPill(payment.status)}</td>
    <td>${escapeHtml(paymentMethodLabel(payment.payment_method))}</td><td>${escapeHtml(payment.reference_number || "—")}</td>
  </tr>`).join("");
}

function tenantPaymentSubmissionMarkup(data) {
  const settings = data.payment_settings || {};
  const unpaid = (data.payments || []).find(payment => String(payment.status).toLowerCase() !== "paid");
  if (!unpaid) return '<div class="tenant-payment-methods"><div class="empty-state">You have no outstanding rent payment.</div></div>';
  if (unpaid.submitted) {
    return `<div class="tenant-payment-methods">
      <div class="empty-state">
        <strong>Payment details submitted</strong>
        <p>Your ${escapeHtml(paymentMethodLabel(unpaid.payment_method))} payment reference ${escapeHtml(unpaid.reference_number || "was not provided")} is waiting for manager confirmation.</p>
        ${unpaid.attachment_name ? `<p><a class="subtle-link" href="api.php?action=payment_attachment&payment_id=${Number(unpaid.id)}" target="_blank" rel="noopener">View attached document</a></p>` : ""}
      </div>
    </div>`;
  }
  return `<div class="tenant-payment-methods">
    <div class="tenant-payment-details">
      <div><strong>GCash</strong><span>${escapeHtml(settings.gcash_name || "Account name not set")} · ${escapeHtml(settings.gcash_number || "Number not set")}</span></div>
      <div><strong>PayPal</strong><span>${escapeHtml(settings.paypal_name || "Account name not set")} · ${escapeHtml(settings.paypal_email || "Email not set")}</span></div>
      <div><strong>Maya</strong><span>${escapeHtml(settings.maya_name || "Account name not set")} · ${escapeHtml(settings.maya_number || "Number not set")}</span></div>
      <div><strong>Bank Transfer</strong><span>${escapeHtml(settings.bank_name || "Bank not set")} · ${escapeHtml(settings.bank_account_name || "Account name not set")} · ${escapeHtml(settings.bank_account_number || "Account number not set")}</span></div>
      <div><strong>Cash</strong><span>${escapeHtml(settings.cash_instructions || "Ask the house manager for payment instructions.")}</span></div>
    </div>
    <form class="tenant-form" id="tenantPaymentForm" data-payment-id="${Number(unpaid.id)}">
      <div class="tenant-payment-grid">
        <div class="field"><label for="tenantPaymentMethod">Payment method</label><select id="tenantPaymentMethod" required><option value="">Select a method</option><option value="cash">Cash</option><option value="gcash">GCash</option><option value="paypal">PayPal</option><option value="maya">Maya</option><option value="bank">Bank Transfer</option></select></div>
        <div class="field"><label for="tenantPaymentReference">Reference number</label><input id="tenantPaymentReference" maxlength="120" placeholder="Transaction or bank reference"></div>
        <div class="field"><label for="tenantPaymentNote">Payment details</label><input id="tenantPaymentNote" maxlength="500" placeholder="Optional note or payment date"></div>
        <div class="field"><label for="tenantPaymentDocument">Attach receipt or document</label><input id="tenantPaymentDocument" type="file" accept=".pdf,.jpg,.jpeg,.png" aria-describedby="tenantPaymentDocumentHint"><small id="tenantPaymentDocumentHint">PDF, JPG, or PNG up to 5 MB.</small></div>
      </div>
      <button class="primary-button small" type="submit">Submit payment details</button>
    </form>
  </div>`;
}

function tenantRequestsMarkup(requests) {
  const openRequests = (requests || []).filter(request =>
    !["completed", "closed"].includes(String(request.status || "").toLowerCase())
  );
  if (!openRequests.length) return '<div class="empty-state">You have no open maintenance requests.</div>';
  return openRequests.map(request => `<article class="tenant-request">
    <div class="tenant-request-head"><strong>${escapeHtml(request.title)}</strong>${statusPill(request.status)}</div>
    <p>${escapeHtml(request.location)} · ${escapeHtml(request.description || "")}</p>
    <small>Reported ${escapeHtml(formatUserDate(request.reported))} · ${escapeHtml(statusLabel(request.priority))} priority</small>
  </article>`).join("");
}

function tenantDetailsMarkup(tenant) {
  return `<section class="panel">
    <div class="panel-head"><div><h2>Stay details</h2><p>Your current room and tenancy information.</p></div></div>
    <div class="tenant-details">
      <div class="tenant-detail"><span>Room</span><strong>${escapeHtml(tenant.room_number)}</strong></div>
      <div class="tenant-detail"><span>Room type</span><strong>${escapeHtml(tenant.room_type)}</strong></div>
      <div class="tenant-detail"><span>Capacity</span><strong>${tenant.capacity ? `${escapeHtml(tenant.capacity)} people` : "Not assigned"}</strong></div>
      <div class="tenant-detail"><span>Move-in date</span><strong>${escapeHtml(formatUserDate(tenant.lease_start))}</strong></div>
      <div class="tenant-detail"><span>Account email</span><strong>${escapeHtml(tenant.email)}</strong></div>
      <div class="tenant-detail"><span>Monthly rent</span><strong>${money(tenant.monthly_rent)}</strong></div>
    </div>
  </section>`;
}

function tenantMaintenanceFormMarkup() {
  return `<section class="panel">
    <div class="panel-head"><div><h2>Report a maintenance issue</h2><p>Tell the house manager what needs attention.</p></div></div>
    <form class="tenant-form" id="tenantMaintenanceForm">
      <div class="field"><label for="issueTitle">Issue</label><input id="issueTitle" maxlength="160" required placeholder="e.g. Leaking bathroom tap"></div>
      <div class="field"><label for="issueLocation">Location</label><input id="issueLocation" maxlength="120" required placeholder="Room or shared area"></div>
      <div class="field"><label for="issuePriority">Priority</label><select id="issuePriority"><option value="low">Low</option><option value="medium" selected>Medium</option><option value="high">High</option></select></div>
      <div class="field"><label for="issueDescription">Details</label><textarea id="issueDescription" maxlength="5000" required placeholder="Describe the issue and when it started"></textarea></div>
      <button class="primary-button small" type="submit">Submit request</button>
    </form>
  </section>`;
}

function tenantPasswordFormMarkup() {
  return `<section class="panel">
    <div class="panel-head"><div><h2>Password &amp; security</h2><p>Change your Tenant Portal password.</p></div></div>
    <form class="tenant-security" id="tenantPasswordForm">
      <div class="field"><label for="tenantCurrentPassword">Current password</label><input id="tenantCurrentPassword" type="password" autocomplete="current-password" required></div>
      <div class="field"><label for="tenantNewPassword">New password</label><input id="tenantNewPassword" type="password" autocomplete="new-password" minlength="12" maxlength="200" required></div>
      <div class="field"><label for="tenantConfirmPassword">Confirm new password</label><input id="tenantConfirmPassword" type="password" autocomplete="new-password" minlength="12" maxlength="200" required></div>
      <button class="primary-button small" type="submit">Change password</button>
    </form>
  </section>`;
}

function tenantPageMarkup(page, data) {
  const tenant = data.tenant;
  const nextPayment = data.next_payment;
  const payments = data.payments || [];
  if (page === "Rent & payment history") {
    return `<div class="page-heading"><div><h1>Rent &amp; payment history</h1><p>Review your payment records and upcoming rent.</p></div></div>
      <section class="panel"><div class="panel-head"><div><h2>Pay rent</h2><p>Choose a manager-approved payment method and submit your details.</p></div></div>
      ${tenantPaymentSubmissionMarkup(data)}
      </section>
      <section class="panel"><div class="panel-head"><div><h2>Payment records</h2><p>Your records from the house manager.</p></div></div>
      <div class="table-wrap"><table><thead><tr><th>Due date</th><th>Amount</th><th>Status</th><th>Method</th><th>Reference</th></tr></thead><tbody>${tenantPaymentRows(payments)}</tbody></table></div></section>`;
  }
  if (page === "Report a maintenance issue") {
    return `<div class="page-heading"><div><h1>Report a maintenance issue</h1><p>Tell the house manager what needs attention.</p></div></div>${tenantMaintenanceFormMarkup()}`;
  }
  if (page === "Your maintenance requests") {
    return `<div class="page-heading"><div><h1>Your maintenance requests</h1><p>Check updates on the issues you have reported.</p></div></div>
      <section class="panel"><div class="panel-head"><div><h2>Request history</h2><p>Updates from the house manager.</p></div></div>
      <div class="tenant-request-list">${tenantRequestsMarkup(data.requests || [])}</div></section>`;
  }
  if (page === "Settings") {
    return `${accountSettingsMarkup(data.preferences)}${tenantPasswordFormMarkup()}`;
  }
  return `<div class="page-heading"><div><h1>Dashboard</h1><p>Welcome, ${escapeHtml(tenant.name)}. Here’s an overview of your stay.</p></div></div>
    <section class="stats-grid" aria-label="Your tenancy summary">
      <article class="stat-card"><div class="stat-top"><span>Monthly rent</span><span class="stat-icon">₱</span></div><div class="stat-value"><strong>${money(tenant.monthly_rent)}</strong></div><div class="stat-foot">Your current monthly rate</div></article>
      <article class="stat-card"><div class="stat-top"><span>Your room</span><span class="stat-icon">${icon.plus}</span></div><div class="stat-value"><strong>${escapeHtml(tenant.room_number)}</strong></div><div class="stat-foot">${escapeHtml(tenant.room_type)}</div></article>
      <article class="stat-card"><div class="stat-top"><span>Next rent due</span><span class="stat-icon gold">${icon.download}</span></div><div class="stat-value"><strong>${nextPayment ? escapeHtml(formatUserDate(nextPayment.due_date)) : "—"}</strong></div><div class="stat-foot">${nextPayment ? money(nextPayment.amount) : "No upcoming payment recorded"}</div></article>
    </section>${tenantDetailsMarkup(tenant)}`;
}

async function renderTenantPortal() {
  tenantContent.innerHTML = '<div class="panel"><div class="empty-state">Loading your portal…</div></div>';
  try {
    tenantPortalData = await apiRequest("tenant_portal");
    Object.assign(currentUser, tenantPortalData.preferences || {});
    updateDateLabels();
    renderTenantPage(activeTenantPage);
  } catch (error) {
    tenantContent.innerHTML = `<div class="panel"><div class="empty-state"><p>${escapeHtml(error.message)}</p><button class="secondary-button" id="retryTenantPortal">Try again</button></div></div>`;
    document.getElementById("retryTenantPortal").addEventListener("click", renderTenantPortal);
  }
}

function startTenantMaintenancePolling() {
  clearInterval(tenantMaintenancePoll);
  tenantMaintenancePoll = setInterval(async () => {
    if (!currentUser || currentUser.account_type !== "tenant") return;
    try {
      const data = await apiRequest("tenant_portal");
      tenantPortalData = data;
      renderTenantNotifications(data);
      if (activeTenantPage === "Your maintenance requests") {
        renderTenantPage(activeTenantPage);
      }
    } catch (error) {
      console.warn("Could not refresh tenant portal:", error);
    }
  }, 15000);
}

function stopTenantMaintenancePolling() {
  clearInterval(tenantMaintenancePoll);
  tenantMaintenancePoll = null;
}

function renderTenantPage(page) {
  activeTenantPage = page;
  document.getElementById("tenantBreadcrumbPage").textContent = page;
  document.querySelectorAll(".tenant-nav-item").forEach(button => {
    const active = button.dataset.tenantPage === page;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  if (!tenantPortalData) return;
  renderTenantNotifications(tenantPortalData);
  tenantContent.innerHTML = tenantPageMarkup(page, tenantPortalData);
  updateProfileAvatars();
  bindTenantPortalPage();
}

function bindAccountSettings() {
  const photoInput = document.getElementById(currentUser.account_type === "tenant" ? "tenantProfilePictureInput" : "managerProfilePictureInput");
  if (photoInput) photoInput.addEventListener("change", async () => {
    await uploadProfilePicture(photoInput.files[0]);
    photoInput.value = "";
  });

  const profileForm = document.getElementById("accountProfileForm");
  if (profileForm) {
    const emailInput = document.getElementById("profileEmail");
    const passwordField = document.getElementById("profileEmailPasswordField");
    const passwordInput = document.getElementById("profileCurrentPassword");
    const updateEmailConfirmation = () => {
      const emailChanged = emailInput.value.trim().toLowerCase() !== profileForm.dataset.originalEmail.toLowerCase();
      passwordField.classList.toggle("hidden", !emailChanged);
      passwordInput.required = emailChanged;
      if (!emailChanged) passwordInput.value = "";
    };
    emailInput.addEventListener("input", updateEmailConfirmation);
    profileForm.addEventListener("submit", async event => {
      event.preventDefault();
      const button = profileForm.querySelector('button[type="submit"]');
      const name = [
        document.getElementById("profileFirstName").value.trim(),
        document.getElementById("profileSurname").value.trim()
      ].filter(Boolean).join(" ");
      button.disabled = true;
      try {
        const result = await apiRequest("update_profile", {
          method: "POST",
          body: {
            name,
            email: emailInput.value.trim(),
            current_password: passwordInput.value
          }
        });
        currentUser.name = result.name;
        currentUser.email = result.email;
        if (currentUser.account_type === "tenant" && tenantPortalData) {
          tenantPortalData.tenant.name = result.name;
          tenantPortalData.tenant.email = result.email;
          document.getElementById("tenantHeaderName").textContent = result.name;
        }
        updateProfile();
        if (currentUser.account_type === "tenant") renderTenantPage("Settings");
        else await renderPage("Settings");
        showNotice("Your profile details have been saved.");
      } catch (error) {
        showNotice(error.message);
      } finally {
        button.disabled = false;
      }
    });
  }

  const preferencesForm = document.getElementById("accountPreferencesForm");
  if (preferencesForm) preferencesForm.addEventListener("submit", async event => {
    event.preventDefault();
    const button = preferencesForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const result = await apiRequest("update_preferences", {
        method: "POST",
        body: {
          preferred_city: document.getElementById("preferredCity").value.trim(),
          timezone: document.getElementById("preferredTimezone").value,
          date_time_format: document.getElementById("preferredDateTimeFormat").value
        }
      });
      Object.assign(currentUser, result);
      if (currentUser.account_type === "tenant" && tenantPortalData) {
        tenantPortalData.preferences = result;
      }
      updateDateLabels();
      if (currentUser.account_type === "tenant") renderTenantPage("Settings");
      else await renderPage("Settings");
      showNotice("Your preferences have been saved.");
    } catch (error) {
      showNotice(error.message);
    } finally {
      button.disabled = false;
    }
  });
}

function closeTenantMenu() {
  document.getElementById("tenantSidebar").classList.remove("open");
  document.getElementById("tenantMenuBackdrop").classList.add("hidden");
  document.getElementById("tenantMenuButton").setAttribute("aria-expanded", "false");
  document.getElementById("tenantMenuButton").setAttribute("aria-label", "Open resident menu");
}

function closeTenantProfileMenu() {
  document.getElementById("tenantProfileMenu").classList.add("hidden");
  document.getElementById("tenantProfileMenuButton").setAttribute("aria-expanded", "false");
}

function toggleTenantProfileMenu(event) {
  const menu = document.getElementById("tenantProfileMenu");
  const willOpen = menu.classList.contains("hidden");
  if (willOpen) closeTenantNotifications();
  menu.classList.toggle("hidden", !willOpen);
  event.currentTarget.setAttribute("aria-expanded", String(willOpen));
}

function tenantNotifications(data) {
  const notifications = [];
  (data.payments || []).forEach(payment => {
    const status = String(payment.status || "").toLowerCase();
    if (status === "overdue" || status === "due soon") {
      notifications.push({
        page: "Rent & payment history",
        title: status === "overdue" ? "Rent payment overdue" : "Rent payment due soon",
        detail: `${money(payment.amount)} · Due ${formatUserDate(payment.due_date)}`,
        kind: status === "overdue" ? "Overdue" : "Due soon",
        urgent: status === "overdue"
      });
    }
  });
  (data.requests || []).forEach(request => {
    const status = String(request.status || "").toLowerCase();
    if (status !== "completed" && status !== "closed") {
      notifications.push({
        page: "Your maintenance requests",
        title: request.title,
        detail: `Reported ${formatUserDate(request.reported)} · ${statusLabel(request.status)}`,
        kind: "Maintenance",
        urgent: false
      });
    }
  });
  (data.completed_requests || []).forEach(request => {
    notifications.push({
      page: "Your maintenance requests",
      title: `${request.title} — Done`,
      detail: `The house manager marked this request completed.`,
      kind: "Completed",
      urgent: false
    });
  });
  return notifications;
}

function renderTenantNotifications(data) {
  const notifications = tenantNotifications(data);
  const count = notifications.length;
  document.getElementById("tenantNotificationDot").classList.toggle("hidden", count === 0);
  document.getElementById("tenantNotificationButton").setAttribute(
    "aria-label",
    count ? `Notifications (${count} requiring attention)` : "Notifications"
  );
  document.getElementById("tenantNotificationSummary").textContent = count
    ? `${count} item${count === 1 ? "" : "s"} needing attention`
    : "You’re all caught up.";
  const list = document.getElementById("tenantNotificationList");
  list.innerHTML = count
    ? notifications.map(notification => `<button class="tenant-notification-item" type="button" data-notification-page="${escapeHtml(notification.page)}">
        <span class="tenant-notification-copy"><strong>${escapeHtml(notification.title)}</strong><span>${escapeHtml(notification.detail)}</span></span>
        <span class="tenant-notification-kind${notification.urgent ? " overdue" : ""}">${escapeHtml(notification.kind)}</span>
      </button>`).join("")
    : '<p class="tenant-notification-empty">No rent or maintenance updates need your attention.</p>';
  list.querySelectorAll("[data-notification-page]").forEach(button => button.addEventListener("click", () => {
    closeTenantNotifications();
    closeTenantMenu();
    renderTenantPage(button.dataset.notificationPage);
  }));
}

function closeTenantNotifications() {
  document.getElementById("tenantNotificationMenu").classList.add("hidden");
  document.getElementById("tenantNotificationButton").setAttribute("aria-expanded", "false");
}

function toggleTenantNotifications(event) {
  const menu = document.getElementById("tenantNotificationMenu");
  const willOpen = menu.classList.contains("hidden");
  if (willOpen) closeTenantProfileMenu();
  menu.classList.toggle("hidden", !willOpen);
  event.currentTarget.setAttribute("aria-expanded", String(willOpen));
}

function toggleTenantMenu() {
  const sidebar = document.getElementById("tenantSidebar");
  const willOpen = !sidebar.classList.contains("open");
  if (willOpen) closeTenantNotifications();
  sidebar.classList.toggle("open", willOpen);
  document.getElementById("tenantMenuBackdrop").classList.toggle("hidden", !willOpen);
  document.getElementById("tenantMenuButton").setAttribute("aria-expanded", String(willOpen));
  document.getElementById("tenantMenuButton").setAttribute("aria-label", willOpen ? "Close resident menu" : "Open resident menu");
}

function bindTenantPortalPage() {
  bindAccountSettings();
  const tenantPaymentForm = document.getElementById("tenantPaymentForm");
  if (tenantPaymentForm) tenantPaymentForm.addEventListener("submit", async event => {
    event.preventDefault();
    const button = tenantPaymentForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const form = new FormData();
      form.set("payment_id", String(Number(tenantPaymentForm.dataset.paymentId)));
      form.set("payment_method", document.getElementById("tenantPaymentMethod").value);
      form.set("reference_number", document.getElementById("tenantPaymentReference").value.trim());
      form.set("payment_note", document.getElementById("tenantPaymentNote").value.trim());
      const documentFile = document.getElementById("tenantPaymentDocument").files[0];
      if (documentFile) form.set("payment_document", documentFile);
      await apiRequest("tenant_submit_payment", {
        method: "POST",
        form
      });
      await renderTenantPortal();
      showNotice("Payment details submitted for manager confirmation.");
    } catch (error) {
      showNotice(error.message);
    } finally {
      button.disabled = false;
    }
  });

  const maintenanceForm = document.getElementById("tenantMaintenanceForm");
  if (maintenanceForm) maintenanceForm.addEventListener("submit", async event => {
    event.preventDefault();
    const button = maintenanceForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await apiRequest("tenant_maintenance", {
        method: "POST",
        body: {
          title: document.getElementById("issueTitle").value.trim(),
          location: document.getElementById("issueLocation").value.trim(),
          priority: document.getElementById("issuePriority").value,
          description: document.getElementById("issueDescription").value.trim()
        }
      });
      activeTenantPage = "Your maintenance requests";
      await renderTenantPortal();
      showNotice("Your maintenance request has been sent to the house manager.");
    } catch (error) {
      showNotice(error.message);
    } finally {
      button.disabled = false;
    }
  });

  const passwordForm = document.getElementById("tenantPasswordForm");
  if (passwordForm) passwordForm.addEventListener("submit", async event => {
    event.preventDefault();
    const newPassword = document.getElementById("tenantNewPassword").value;
    if (newPassword !== document.getElementById("tenantConfirmPassword").value) {
      showNotice("The new password and confirmation do not match.");
      return;
    }
    const button = passwordForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const result = await apiRequest("tenant_change_password", {
        method: "POST",
        body: {
          current_password: document.getElementById("tenantCurrentPassword").value,
          new_password: newPassword
        }
      });
      csrfToken = result.csrf_token;
      passwordForm.reset();
      showNotice("Your password has been changed.");
    } catch (error) {
      showNotice(error.message);
    } finally {
      button.disabled = false;
    }
  });
}

function updateProfile() {
  if (!currentUser) return;
  document.getElementById("profileName").textContent = currentUser.name;
  document.getElementById("profileRole").textContent = currentUser.role;
  updateProfileAvatars();
}

function updateProfileAvatars() {
  if (!currentUser) return;
  document.querySelectorAll("[data-profile-avatar]").forEach(avatar => {
    const initialsElement = avatar.querySelector("span");
    const image = avatar.querySelector("[data-profile-image]");
    if (initialsElement) initialsElement.textContent = initials(currentUser.name);
    if (currentUser.has_profile_picture) {
      image.alt = `${currentUser.name} profile picture`;
      image.onerror = () => {
        image.classList.add("hidden");
        if (initialsElement) initialsElement.classList.remove("hidden");
      };
      image.src = `api.php?action=profile_picture&v=${Date.now()}`;
      image.classList.remove("hidden");
      if (initialsElement) initialsElement.classList.add("hidden");
    } else {
      image.removeAttribute("src");
      image.classList.add("hidden");
      if (initialsElement) initialsElement.classList.remove("hidden");
    }
  });
  document.querySelectorAll("[data-remove-profile-picture]").forEach(button => {
    button.classList.toggle("hidden", !currentUser.has_profile_picture);
  });
}

async function uploadProfilePicture(file) {
  if (!file) return;
  const form = new FormData();
  form.set("profile_picture", file);
  try {
    const result = await apiRequest("update_profile_picture", { method: "POST", form });
    currentUser.has_profile_picture = result.has_profile_picture;
    updateProfileAvatars();
    showNotice("Profile picture updated.");
  } catch (error) {
    showNotice(error.message);
  }
}

async function removeProfilePicture(button) {
  button.disabled = true;
  try {
    const result = await apiRequest("remove_profile_picture", { method: "POST", body: {} });
    currentUser.has_profile_picture = result.has_profile_picture;
    updateProfileAvatars();
    showNotice("Profile picture removed.");
  } catch (error) {
    showNotice(error.message);
  } finally {
    button.disabled = false;
  }
}

function updateNavigationCounts(counts) {
  Object.entries(counts).forEach(([name, count]) => {
    const badge = document.querySelector(`[data-nav-count="${name}"]`);
    if (badge) badge.textContent = String(Number(count) || 0);
  });
}

function closeProfileMenu() {
  document.getElementById("profileMenu").classList.add("hidden");
  document.getElementById("profileMenuButton").setAttribute("aria-expanded", "false");
}

function managerNotifications(dashboard, payments, maintenanceRequests) {
  const notifications = [];
  (payments || []).forEach(payment => {
    if (!payment.submitted || String(payment.status).toLowerCase() === "paid") return;
    notifications.push({
      page: "Payments",
      title: "Payment awaiting confirmation",
      detail: `${payment.tenant} · Room ${payment.room} · ${paymentMethodLabel(payment.payment_method)} submitted ${formatUserDate(payment.submitted)}`,
      kind: "Review",
      urgent: true
    });
  });
  const paymentsDue = Number(dashboard.payments_due_count) || 0;
  if (paymentsDue > 0) {
    notifications.push({
      page: "Payments",
      title: `${paymentsDue} rent payment${paymentsDue === 1 ? "" : "s"} due within 7 days`,
      detail: `${money(dashboard.outstanding_amount)} outstanding`,
      kind: "Due soon",
      urgent: false
    });
  }
  (maintenanceRequests || []).slice(0, 5).forEach(request => {
    notifications.push({
      page: "Maintenance",
      title: request.title,
      detail: `${request.location} · Reported by ${request.reported_by}`,
      kind: statusLabel(request.priority || request.status),
      urgent: String(request.priority).toLowerCase() === "high"
    });
  });
  return notifications.slice(0, 8);
}

async function renderManagerNotifications() {
  const summary = document.getElementById("managerNotificationSummary");
  const list = document.getElementById("managerNotificationList");
  summary.textContent = "Loading updates…";
  list.innerHTML = '<p class="tenant-notification-empty">Loading notifications…</p>';
  try {
    const [dashboard, paymentData, maintenanceData] = await Promise.all([
      apiRequest("dashboard"),
      apiRequest("payments"),
      apiRequest("maintenance")
    ]);
    const notifications = managerNotifications(dashboard, paymentData.payments, maintenanceData.requests);
    const count = notifications.length;
    summary.textContent = count
      ? `${count} item${count === 1 ? "" : "s"} need your attention`
      : "Everything is up to date.";
    document.getElementById("managerNotificationDot").classList.toggle("hidden", count === 0);
    document.getElementById("notificationButton").setAttribute(
      "aria-label",
      count ? `Notifications (${count} items)` : "Notifications"
    );
    list.innerHTML = count
      ? notifications.map(notification => `<button class="manager-notification-item tenant-notification-item" type="button" data-manager-notification-page="${escapeHtml(notification.page)}">
          <span class="tenant-notification-copy"><strong>${escapeHtml(notification.title)}</strong><span>${escapeHtml(notification.detail)}</span></span>
          <span class="tenant-notification-kind${notification.urgent ? " overdue" : ""}">${escapeHtml(notification.kind)}</span>
        </button>`).join("")
      : '<p class="tenant-notification-empty">No payment or maintenance updates need your attention.</p>';
    list.querySelectorAll("[data-manager-notification-page]").forEach(button => button.addEventListener("click", () => {
      closeManagerNotifications();
      renderPage(button.dataset.managerNotificationPage);
    }));
  } catch (error) {
    summary.textContent = "Could not load notifications.";
    list.innerHTML = `<p class="tenant-notification-empty" role="alert">${escapeHtml(error.message)}</p><button class="secondary-button small" id="retryManagerNotifications" type="button">Try again</button>`;
    document.getElementById("retryManagerNotifications").addEventListener("click", renderManagerNotifications);
  }
}

function closeManagerNotifications() {
  document.getElementById("managerNotificationMenu").classList.add("hidden");
  document.getElementById("notificationButton").setAttribute("aria-expanded", "false");
}

async function toggleManagerNotifications(event) {
  const menu = document.getElementById("managerNotificationMenu");
  const willOpen = menu.classList.contains("hidden");
  menu.classList.toggle("hidden", !willOpen);
  event.currentTarget.setAttribute("aria-expanded", String(willOpen));
  if (willOpen) {
    closeProfileMenu();
    await renderManagerNotifications();
  }
}

async function renderPage(page) {
  activePage = page;
  const generation = ++renderGeneration;
  document.getElementById("breadcrumbPage").textContent = page;
  document.querySelectorAll("[data-profile-page]").forEach(button => {
    if (page === button.dataset.profilePage) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  document.querySelectorAll(".nav-item[data-page]").forEach(button => button.classList.toggle("active", button.dataset.page === page));
  pageContent.innerHTML = '<div class="empty-state">Loading your records…</div>';

  try {
    let markup;
    if (page === "Dashboard") {
      const data = await apiRequest("dashboard");
      updateNavigationCounts({
        rooms: data.total_rooms,
        tenants: data.tenant_count,
        maintenance: data.maintenance_count
      });
      markup = dashboardMarkup(data);
    } else if (page === "Tenants") {
      const data = await apiRequest("tenants");
      tenants = data.tenants;
      updateNavigationCounts({ tenants: tenants.length });
      markup = renderTenants();
    } else if (page === "Rooms") {
      const data = await apiRequest("rooms");
      rooms = data.rooms;
      updateNavigationCounts({ rooms: rooms.length });
      markup = renderRooms();
    } else if (page === "Payments") {
      const data = await apiRequest("payments");
      markup = renderPayments(data.payments, data.payment_settings);
    } else if (page === "Maintenance") {
      const data = await apiRequest("maintenance");
      updateNavigationCounts({ maintenance: data.requests.filter(request => request.status !== "completed").length });
      markup = renderMaintenance(data.requests);
    } else {
      const data = await apiRequest("settings");
      const roomData = await apiRequest("rooms");
      rooms = roomData.rooms;
      Object.assign(currentUser, data.preferences || {});
      updateDateLabels();
      markup = renderSettings(data.settings, data.preferences);
    }
    if (generation !== renderGeneration) return;
    pageContent.innerHTML = markup;
    updateProfileAvatars();
    if (page === "Tenants") loadTenantProfilePictures();
    bindPageActions();
  } catch (error) {
    if (generation !== renderGeneration) return;
    pageContent.innerHTML = `<div class="panel"><div class="empty-state"><p>${escapeHtml(error.message)}</p><button class="secondary-button" id="retryPage">Try again</button></div></div>`;
    document.getElementById("retryPage").addEventListener("click", () => renderPage(page));
  }
}

function showDashboard(user) {
  if (user) currentUser = user;
  if (currentUser) {
    if (!currentUser.timezone) currentUser.timezone = "Asia/Manila";
    if (!currentUser.date_time_format) currentUser.date_time_format = "dd/MM/yyyy HH:mm";
    if (!currentUser.preferred_city) currentUser.preferred_city = "";
    updateDateLabels();
  }
  if (currentUser && currentUser.account_type === "tenant") {
    loginScreen.classList.add("hidden");
    appShell.classList.add("hidden");
    tenantShell.classList.remove("hidden");
    document.getElementById("tenantHeaderName").textContent = currentUser.name;
    updateProfileAvatars();
    tenantPortalData = null;
    activeTenantPage = "Dashboard";
    renderTenantPage(activeTenantPage);
    renderTenantPortal();
    startTenantMaintenancePolling();
    return;
  }
  tenantShell.classList.add("hidden");
  updateProfile();
  loginScreen.classList.add("hidden");
  appShell.classList.remove("hidden");
  renderPage("Dashboard");
}

function signOutToLogin() {
  currentUser = null;
  tenantPortalData = null;
  stopTenantMaintenancePolling();
  closeTenantMenu();
  closeTenantProfileMenu();
  closeTenantNotifications();
  closeManagerNotifications();
  closeProfileMenu();
  appShell.classList.add("hidden");
  tenantShell.classList.add("hidden");
  loginScreen.classList.remove("hidden");
  document.getElementById("password").value = "";
  document.getElementById("sidebar").classList.remove("open");
}

async function signOut() {
  try {
    await apiRequest("logout", { method: "POST", body: {} });
    csrfToken = "";
    signOutToLogin();
    setLoginError("");
  } catch (error) {
    showNotice(error.message);
  }
}

async function openTenantModal() {
  try {
    const data = await apiRequest("rooms");
    const select = document.getElementById("tenantRoom");
    const availableRooms = data.rooms.filter(room => room.status === "available");
    select.innerHTML = '<option value="">No room assigned</option>' + availableRooms.map(room =>
      `<option value="${Number(room.id)}">Room ${escapeHtml(room.room_number)} · ${escapeHtml(room.room_type)}</option>`
    ).join("");
    document.getElementById("modalBackdrop").classList.remove("hidden");
    document.getElementById("tenantName").focus();
  } catch (error) {
    showNotice(error.message);
  }
}

function closeTenantModal() {
  document.getElementById("modalBackdrop").classList.add("hidden");
  document.getElementById("tenantForm").reset();
}

function openRoomModal() {
  document.getElementById("roomModalBackdrop").classList.remove("hidden");
  document.getElementById("roomNumber").focus();
}

function closeRoomModal() {
  document.getElementById("roomModalBackdrop").classList.add("hidden");
  document.getElementById("roomForm").reset();
}

function closeInviteModal() {
  document.getElementById("inviteModalBackdrop").classList.add("hidden");
  document.getElementById("inviteLinkInput").value = "";
}

async function createTenantInvitation(tenantId) {
  try {
    const result = await apiRequest("tenant_invitation", {
      method: "POST",
      body: { tenant_id: tenantId }
    });
    const inviteUrl = new URL("accept-invite.php", window.location.href);
    inviteUrl.searchParams.set("token", result.token);
    document.getElementById("inviteLinkInput").value = inviteUrl.href;
    document.getElementById("inviteExpires").textContent =
      `Expires ${formatDateTime(result.expires_at)}.`;
    document.getElementById("inviteModalBackdrop").classList.remove("hidden");
  } catch (error) {
    showNotice(error.message);
  }
}

async function archiveTenant(tenantId) {
  const tenant = tenants.find(item => Number(item.id) === tenantId);
  if (!tenant) {
    showNotice("Tenant details are out of date. Refresh the tenant list and try again.");
    return;
  }
  const confirmed = window.confirm(
    `Archive ${tenant.name}?\n\nThey will be removed from active tenants and lose portal access. Payment history and maintenance records will be kept.`
  );
  if (!confirmed) return;

  try {
    await apiRequest("archive_tenant", {
      method: "POST",
      body: { tenant_id: tenantId }
    });
    await renderPage("Tenants");
    showNotice(`${tenant.name} was archived. Their records have been kept.`);
  } catch (error) {
    showNotice(error.message);
  }
}

function bindPageActions() {
  bindAccountSettings();
  const addButton = document.getElementById("addTenantButton");
  if (addButton) addButton.addEventListener("click", openTenantModal);
  const addRoomButton = document.getElementById("addRoomButton");
  if (addRoomButton) addRoomButton.addEventListener("click", openRoomModal);
  document.querySelectorAll("[data-goto]").forEach(button => button.addEventListener("click", () => renderPage(button.dataset.goto)));

  const paymentSettingsForm = document.getElementById("paymentSettingsForm");
  if (paymentSettingsForm) paymentSettingsForm.addEventListener("submit", async event => {
    event.preventDefault();
    const button = paymentSettingsForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await apiRequest("update_payment_settings", {
        method: "POST",
        body: {
          gcash_name: document.getElementById("gcashName").value.trim(),
          gcash_number: document.getElementById("gcashNumber").value.trim(),
          paypal_name: document.getElementById("paypalName").value.trim(),
          paypal_email: document.getElementById("paypalEmail").value.trim(),
          maya_name: document.getElementById("mayaName").value.trim(),
          maya_number: document.getElementById("mayaNumber").value.trim(),
          bank_name: document.getElementById("bankName").value.trim(),
          bank_account_name: document.getElementById("bankAccountName").value.trim(),
          bank_account_number: document.getElementById("bankAccountNumber").value.trim(),
          cash_instructions: document.getElementById("cashInstructions").value.trim()
        }
      });
      showNotice("Payment methods have been saved.");
    } catch (error) {
      showNotice(error.message);
    } finally {
      button.disabled = false;
    }
  });

  const paymentRowsElement = document.getElementById("paymentRows");
  if (paymentRowsElement) paymentRowsElement.addEventListener("click", async event => {
    const button = event.target.closest("[data-mark-payment-paid]");
    if (!button) return;
    button.disabled = true;
    try {
      await apiRequest("mark_payment_paid", {
        method: "POST",
        body: { payment_id: Number(button.dataset.markPaymentPaid) }
      });
      await renderPage("Payments");
      showNotice("Payment marked as paid.");
    } catch (error) {
      button.disabled = false;
      showNotice(error.message);
    }
  });

  const maintenanceTable = document.getElementById("maintenanceRows");
  if (maintenanceTable) maintenanceTable.addEventListener("click", async event => {
    const completeButton = event.target.closest("[data-complete-maintenance]");
    if (!completeButton) return;
    const requestId = Number(completeButton.dataset.completeMaintenance);
    if (!requestId) return;
    completeButton.disabled = true;
    try {
      await apiRequest("complete_maintenance", {
        method: "POST",
        body: { request_id: requestId }
      });
      await renderPage("Maintenance");
      showNotice("Maintenance request marked done.");
    } catch (error) {
      completeButton.disabled = false;
      showNotice(error.message);
    }
  });

  const search = document.getElementById("tenantSearch");
  if (search) search.addEventListener("input", () => {
    const query = search.value.trim().toLowerCase();
    const filteredTenants = tenants.filter(tenant =>
      [tenant.name, tenant.email, tenant.room, tenant.status].some(value => String(value).toLowerCase().includes(query))
    );
    const tenantTableBody = document.getElementById("tenantRows");
    tenantTableBody.innerHTML = tenantRows(filteredTenants);
    loadTenantProfilePictures(tenantTableBody);
  });
  const tenantTableBody = document.getElementById("tenantRows");
  if (tenantTableBody) tenantTableBody.addEventListener("click", event => {
    const inviteButton = event.target.closest("[data-invite-tenant]");
    if (inviteButton) createTenantInvitation(Number(inviteButton.dataset.inviteTenant));
    const archiveButton = event.target.closest("[data-archive-tenant]");
    if (archiveButton) archiveTenant(Number(archiveButton.dataset.archiveTenant));
  });

  const report = document.getElementById("reportButton");
  if (report) report.addEventListener("click", exportReport);

  const emailForm = document.getElementById("updateEmailForm");
  if (emailForm) emailForm.addEventListener("submit", async event => {
    event.preventDefault();
    const button = emailForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const result = await apiRequest("update_email", {
        method: "POST",
        body: {
          new_email: document.getElementById("newAccountEmail").value.trim(),
          current_password: document.getElementById("emailCurrentPassword").value
        }
      });
      currentUser.email = result.email;
      emailForm.reset();
      await renderPage("Settings");
      showNotice("Your sign-in email has been updated.");
    } catch (error) {
      showNotice(error.message);
    } finally {
      button.disabled = false;
    }
  });

  const passwordForm = document.getElementById("changePasswordForm");
  if (passwordForm) passwordForm.addEventListener("submit", async event => {
    event.preventDefault();
    const newPassword = document.getElementById("newAccountPassword").value;
    if (newPassword !== document.getElementById("confirmAccountPassword").value) {
      showNotice("The new password and confirmation do not match.");
      return;
    }
    const button = passwordForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const result = await apiRequest("change_password", {
        method: "POST",
        body: {
          current_password: document.getElementById("passwordCurrentPassword").value,
          new_password: newPassword
        }
      });
      csrfToken = result.csrf_token;
      passwordForm.reset();
      showNotice("Your password has been changed.");
    } catch (error) {
      showNotice(error.message);
    } finally {
      button.disabled = false;
    }
  });
}

async function exportReport() {
  try {
    const data = await apiRequest("tenants");
    const rows = [["Tenant", "Email", "Room", "Due date", "Monthly rent", "Status"], ...data.tenants.map(tenant =>
      [tenant.name, tenant.email, tenant.room, tenant.due, tenant.rent, tenant.status]
    )];
    const csv = rows.map(row => row.map(value => `"${String(value).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    link.download = "haven-house-tenant-report.csv";
    link.click();
    URL.revokeObjectURL(link.href);
    showNotice("Tenant report downloaded.");
  } catch (error) {
    showNotice(error.message);
  }
}

updateDateLabels();

document.getElementById("loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  const originalButtonMarkup = button.innerHTML;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  button.disabled = true;
  button.textContent = "Signing in…";
  setLoginError("");
  try {
    const result = await apiRequest("login", {
      method: "POST",
      signal: controller.signal,
      body: {
        email: document.getElementById("email").value.trim(),
        password: document.getElementById("password").value
      }
    });
    csrfToken = result.csrf_token;
    showDashboard(result.user);
  } catch (error) {
    setLoginError(error.message);
  } finally {
    clearTimeout(timeout);
    button.innerHTML = originalButtonMarkup;
    button.disabled = false;
  }
});

document.getElementById("togglePassword").addEventListener("click", event => {
  const password = document.getElementById("password");
  const visible = password.type === "password";
  password.type = visible ? "text" : "password";
  event.currentTarget.setAttribute("aria-label", visible ? "Hide password" : "Show password");
});
document.getElementById("forgotPassword").addEventListener("click", () => showNotice("Ask your system administrator to reset your manager password."));
document.getElementById("logoutButton").addEventListener("click", signOut);
document.getElementById("tenantLogoutButton").addEventListener("click", signOut);
document.addEventListener("click", event => {
  const button = event.target.closest("[data-remove-profile-picture]");
  if (button) removeProfilePicture(button);
});
document.querySelectorAll("[data-theme-choice]").forEach(button => {
  button.addEventListener("click", () => selectTheme(button.dataset.themeChoice));
});
document.getElementById("tenantMenuButton").addEventListener("click", toggleTenantMenu);
document.getElementById("tenantMenuBackdrop").addEventListener("click", closeTenantMenu);
document.getElementById("tenantProfileMenuButton").addEventListener("click", toggleTenantProfileMenu);
document.getElementById("tenantNotificationButton").addEventListener("click", toggleTenantNotifications);
document.getElementById("tenantNotificationClose").addEventListener("click", closeTenantNotifications);
document.querySelectorAll(".tenant-nav-item").forEach(button => {
  button.addEventListener("click", () => {
    renderTenantPage(button.dataset.tenantPage);
    closeTenantMenu();
  });
});
document.querySelectorAll("[data-tenant-profile-page]").forEach(button => {
  button.addEventListener("click", () => {
    closeTenantProfileMenu();
    renderTenantPage(button.dataset.tenantProfilePage);
  });
});
document.getElementById("notificationButton").addEventListener("click", toggleManagerNotifications);
document.getElementById("managerNotificationClose").addEventListener("click", closeManagerNotifications);
document.getElementById("menuButton").addEventListener("click", () => {
  closeManagerNotifications();
  document.getElementById("sidebar").classList.toggle("open");
});
document.getElementById("profileMenuButton").addEventListener("click", event => {
  const menu = document.getElementById("profileMenu");
  const willOpen = menu.classList.contains("hidden");
  if (willOpen) closeManagerNotifications();
  menu.classList.toggle("hidden", !willOpen);
  event.currentTarget.setAttribute("aria-expanded", String(willOpen));
});
document.querySelectorAll("[data-profile-page]").forEach(button => button.addEventListener("click", () => {
  closeProfileMenu();
  document.getElementById("sidebar").classList.remove("open");
  renderPage(button.dataset.profilePage);
}));
document.addEventListener("click", event => {
  if (!document.getElementById("profileArea").contains(event.target)) closeProfileMenu();
  if (!document.getElementById("managerNotificationArea").contains(event.target)) closeManagerNotifications();
  if (!document.getElementById("tenantProfileArea").contains(event.target)) closeTenantProfileMenu();
  if (!document.getElementById("tenantNotificationArea").contains(event.target)) closeTenantNotifications();
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    closeTenantMenu();
    closeTenantNotifications();
    closeTenantProfileMenu();
    closeManagerNotifications();
    closeProfileMenu();
    if (!document.getElementById("modalBackdrop").classList.contains("hidden")) closeTenantModal();
    if (!document.getElementById("roomModalBackdrop").classList.contains("hidden")) closeRoomModal();
    if (!document.getElementById("inviteModalBackdrop").classList.contains("hidden")) closeInviteModal();
  }
});
document.querySelectorAll(".nav-item[data-page]").forEach(button => button.addEventListener("click", () => {
  renderPage(button.dataset.page);
  document.getElementById("sidebar").classList.remove("open");
}));
document.getElementById("closeModal").addEventListener("click", closeTenantModal);
document.getElementById("cancelModal").addEventListener("click", closeTenantModal);
document.getElementById("modalBackdrop").addEventListener("click", event => {
  if (event.target.id === "modalBackdrop") closeTenantModal();
});
document.getElementById("closeRoomModal").addEventListener("click", closeRoomModal);
document.getElementById("cancelRoomModal").addEventListener("click", closeRoomModal);
document.getElementById("roomModalBackdrop").addEventListener("click", event => {
  if (event.target.id === "roomModalBackdrop") closeRoomModal();
});
document.getElementById("closeInviteModal").addEventListener("click", closeInviteModal);
document.getElementById("closeInviteLink").addEventListener("click", closeInviteModal);
document.getElementById("inviteModalBackdrop").addEventListener("click", event => {
  if (event.target.id === "inviteModalBackdrop") closeInviteModal();
});
document.getElementById("copyInviteLink").addEventListener("click", async () => {
  const inviteInput = document.getElementById("inviteLinkInput");
  try {
    await navigator.clipboard.writeText(inviteInput.value);
    showNotice("Invitation link copied. Share it directly with the tenant.");
  } catch (error) {
    inviteInput.focus();
    inviteInput.select();
    showNotice("The link is selected. Copy it and share it directly with the tenant.");
  }
});
document.getElementById("tenantForm").addEventListener("submit", async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const result = await apiRequest("tenants", {
      method: "POST",
      body: {
        name: document.getElementById("tenantName").value.trim(),
        email: document.getElementById("tenantEmail").value.trim(),
        room_id: document.getElementById("tenantRoom").value || null,
        monthly_rent: document.getElementById("tenantRent").value
      }
    });
    closeTenantModal();
    await renderPage(activePage);
    showNotice(`${result.tenant.name} added to your tenant list.`);
  } catch (error) {
    showNotice(error.message);
  } finally {
    button.disabled = false;
  }
});
document.getElementById("roomForm").addEventListener("submit", async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const result = await apiRequest("rooms", {
      method: "POST",
      body: {
        room_number: document.getElementById("roomNumber").value.trim(),
        room_type: document.getElementById("roomType").value,
        capacity: document.getElementById("roomCapacity").value,
        monthly_rent: document.getElementById("roomRent").value
      }
    });
    closeRoomModal();
    await renderPage("Rooms");
    showNotice(`Room ${result.room.room_number} added.`);
  } catch (error) {
    showNotice(error.message);
  } finally {
    button.disabled = false;
  }
});

apiRequest("session").then(result => {
  if (!result.authenticated) return;
  csrfToken = result.csrf_token;
  showDashboard(result.user);
}).catch(error => {
  setLoginError(error.message);
});
