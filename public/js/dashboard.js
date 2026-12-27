const loginScreen = document.getElementById('loginScreen');
const app = document.getElementById('app');

async function checkSession() {
  const res = await fetch('/api/session');
  const data = await res.json();
  if (data.authed) {
    loginScreen.style.display = 'none';
    app.style.display = 'flex';
    initDashboard();
  } else {
    loginScreen.style.display = 'flex';
    app.style.display = 'none';
  }
}

document.getElementById('loginBtn').addEventListener('click', async () => {
  const username = document.getElementById('loginUser').value;
  const password = document.getElementById('loginPass').value;
  const res = await fetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  });
  if (res.ok) {
    checkSession();
  } else {
    document.getElementById('loginError').textContent = 'Invalid username or password.';
  }
});

function initDashboard() {
  setupNav();
  loadOverview();
  loadWhatsapp();
  loadCommands();
  loadSettings();
  loadLogs();
  setInterval(loadOverview, 5000);
  setInterval(loadWhatsapp, 3000);
}

function setupNav() {
  document.querySelectorAll('.sidebar nav a[data-section]').forEach((a) => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      document.querySelectorAll('.sidebar nav a').forEach((x) => x.classList.remove('active'));
      a.classList.add('active');
      document.querySelectorAll('.section').forEach((s) => s.classList.remove('active'));
      document.getElementById('sec-' + a.dataset.section).classList.add('active');
    });
  });
  document.getElementById('logoutLink').addEventListener('click', async (e) => {
    e.preventDefault();
    await fetch('/api/logout-session', { method: 'POST' });
    checkSession();
  });
}

function fmtDuration(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}h ${m}m`;
}

async function loadOverview() {
  const res = await fetch('/api/overview');
  if (!res.ok) return;
  const d = await res.json();
  const grid = document.getElementById('overviewGrid');
  grid.innerHTML = `
    <div class="stat-card"><div class="label">Bot</div><div class="value">${d.botName}</div></div>
    <div class="stat-card"><div class="label">Numbers connected</div><div class="value">${d.connectedSessions}/${d.totalSessions}</div></div>
    <div class="stat-card"><div class="label">Version</div><div class="value">${d.version}</div></div>
    <div class="stat-card"><div class="label">Uptime</div><div class="value">${fmtDuration(d.uptimeMs)}</div></div>
    <div class="stat-card"><div class="label">Commands</div><div class="value">${d.commandCount}</div></div>
    <div class="stat-card"><div class="label">Enabled</div><div class="value">${d.enabledCommands}</div></div>
    <div class="stat-card"><div class="label">Disabled</div><div class="value">${d.disabledCommands}</div></div>
    <div class="stat-card"><div class="label">Commands run</div><div class="value">${d.commandsExecuted}</div></div>
    <div class="stat-card"><div class="label">Node.js</div><div class="value">${d.system.nodeVersion}</div></div>
    <div class="stat-card"><div class="label">Free memory</div><div class="value">${d.system.freeMemMB}MB</div></div>
    <div class="stat-card"><div class="label">CPUs</div><div class="value">${d.system.cpuCount}</div></div>
  `;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

let allSessions = [];

function renderWhatsappSessions() {
  const query = (document.getElementById('sessionSearch')?.value || '').trim().toLowerCase();
  const sessions = allSessions.filter((s) => {
    const number = s.user?.id ? s.user.id.split(':')[0] : (s.phoneNumber || '');
    return [number, s.label, s.id, s.state].some((v) => String(v || '').toLowerCase().includes(query));
  });
  const body = document.getElementById('sessionsBody');
  const summary = document.getElementById('sessionSummary');
  const connected = allSessions.filter((s) => s.state === 'CONNECTED').length;
  if (summary) summary.textContent = `${connected} connected · ${allSessions.length} total sessions`;
  if (!sessions.length) {
    body.innerHTML = `<tr><td colspan="5" style="color:#9fa89b;">${allSessions.length ? 'No sessions match your search.' : 'No numbers paired yet. Share the pairing page to add one.'}</td></tr>`;
    return;
  }
  body.innerHTML = sessions.map((s) => {
    const number = s.user?.id ? '+' + s.user.id.split(':')[0] : (s.phoneNumber ? '+' + s.phoneNumber : '(pairing...)');
    const status = String(s.state || 'UNKNOWN').toLowerCase().replace(/[^a-z_]/g, '');
    return `
      <tr>
        <td><strong>${escapeHtml(number)}</strong><div class="muted-cell">${escapeHtml(s.label || 'WhatsApp session')}</div><div class="muted-cell">ID: ${escapeHtml(s.id)}</div></td>
        <td><span class="status-pill status-${status}">${escapeHtml(s.state || 'UNKNOWN')}</span>${s.lastError ? `<div class="session-error">${escapeHtml(s.lastError)}</div>` : ''}</td>
        <td>${s.createdAt ? escapeHtml(new Date(s.createdAt).toLocaleString()) : '—'}</td>
        <td>
          <button data-id="${escapeHtml(s.id)}" class="session-logout" style="width:auto;padding:6px 12px;" ${s.state === 'DISCONNECTED' || s.state === 'LOGGED_OUT' ? 'disabled' : ''}>Log out</button>
          <button data-id="${escapeHtml(s.id)}" class="session-remove secondary" style="width:auto;padding:6px 12px;">Remove</button>
        </td>
      </tr>`;
  }).join('');

  body.querySelectorAll('.session-logout').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      const res = await fetch(`/api/sessions/${encodeURIComponent(btn.dataset.id)}/logout`, { method: 'POST' });
      if (!res.ok) alert('Could not log out this session.');
      await loadWhatsapp();
    });
  });
  body.querySelectorAll('.session-remove').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Remove this WhatsApp session? It will need to be paired again.')) return;
      btn.disabled = true;
      const res = await fetch(`/api/sessions/${encodeURIComponent(btn.dataset.id)}`, { method: 'DELETE' });
      if (!res.ok) alert('Could not remove this session.');
      await loadWhatsapp();
    });
  });
}

async function loadWhatsapp() {
  const res = await fetch('/api/sessions');
  if (!res.ok) return;
  allSessions = await res.json();
  renderWhatsappSessions();
}

document.getElementById('sessionSearch')?.addEventListener('input', renderWhatsappSessions);
document.getElementById('refreshSessionsBtn')?.addEventListener('click', loadWhatsapp);

const COMMAND_META_CACHE = new Map();

async function loadCommands() {
  const res = await fetch('/api/commands');
  const cmds = await res.json();
  const body = document.getElementById('commandsBody');
  body.innerHTML = cmds.map((c) => `
    <tr>
      <td>.${c.name}</td>
      <td>${c.category}</td>
      <td>${c.description}</td>
      <td>${c.enabled ? '🟢 Enabled' : '🔴 Disabled'}</td>
      <td><button data-cmd="${c.name}" data-enabled="${c.enabled}" class="toggle-cmd" style="width:auto; padding:6px 12px;">${c.enabled ? 'Disable' : 'Enable'}</button></td>
    </tr>
  `).join('');
  body.querySelectorAll('.toggle-cmd').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const name = btn.dataset.cmd;
      const currentlyEnabled = btn.dataset.enabled === 'true';
      await fetch(`/api/commands/${name}/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !currentlyEnabled })
      });
      loadCommands();
    });
  });
}

const AUTO_FEATURES = [
  ['autoReply', 'Auto Reply (DMs)'],
  ['autoReact', 'Auto React'],
  ['autoRead', 'Auto Read'],
  ['autoTyping', 'Auto Typing'],
  ['welcomeEnabled', 'Welcome Messages'],
  ['goodbyeEnabled', 'Goodbye Messages'],
  ['antilink', 'Anti-Link']
];

let currentSettings = {};

async function loadSettings() {
  const res = await fetch('/api/settings');
  currentSettings = await res.json();
  renderAutoFeatures();
  renderSettingsForm();
  renderMenuPicturePreview();
}

function renderMenuPicturePreview() {
  const img = document.getElementById('menuPicPreview');
  const hasPicture = currentSettings.botPicturePath || currentSettings.botPictureUrl;
  if (hasPicture) {
    // Cache-bust so a re-upload with the same filename shows immediately.
    img.src = currentSettings.botPicturePath
      ? `/uploads/menu-picture.png?v=${Date.now()}`
      : currentSettings.botPictureUrl;
    img.onerror = () => {
      // Try the other common extensions if .png isn't the one that was saved.
      const exts = ['jpg', 'webp'];
      let i = 0;
      const tryNext = () => {
        if (i >= exts.length) { img.style.display = 'none'; return; }
        img.src = `/uploads/menu-picture.${exts[i++]}?v=${Date.now()}`;
      };
      img.onerror = tryNext;
      tryNext();
    };
    img.style.display = 'block';
  } else {
    img.style.display = 'none';
  }
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

document.getElementById('menuPicUploadBtn').addEventListener('click', async () => {
  const fileInput = document.getElementById('menuPicFile');
  const msg = document.getElementById('menuPicMsg');
  msg.textContent = '';
  const file = fileInput.files[0];
  if (!file) {
    msg.textContent = 'Choose an image file first.';
    return;
  }
  if (file.size > 8 * 1024 * 1024) {
    msg.textContent = 'Image is too large (max 8MB).';
    return;
  }
  const dataUrl = await fileToDataUrl(file);
  const res = await fetch('/api/settings/menu-picture', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl })
  });
  const data = await res.json();
  if (res.ok) {
    msg.className = 'success-text';
    msg.textContent = 'Uploaded.';
    fileInput.value = '';
    loadSettings();
  } else {
    msg.className = 'error-text';
    msg.textContent = data.error || 'Upload failed.';
  }
});

document.getElementById('menuPicRemoveBtn').addEventListener('click', async () => {
  await fetch('/api/settings/menu-picture', { method: 'DELETE' });
  document.getElementById('menuPicMsg').textContent = '';
  loadSettings();
});

function renderAutoFeatures() {
  const box = document.getElementById('autoFeaturesBox');
  box.innerHTML = AUTO_FEATURES.map(([key, label]) => `
    <div class="toggle-row">
      <span>${label}</span>
      <label><input type="checkbox" data-key="${key}" class="auto-toggle" ${currentSettings[key] ? 'checked' : ''} /> ${currentSettings[key] ? 'ON' : 'OFF'}</label>
    </div>
  `).join('');
  box.querySelectorAll('.auto-toggle').forEach((cb) => {
    cb.addEventListener('change', async () => {
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [cb.dataset.key]: cb.checked })
      });
      loadSettings();
    });
  });
}

const EDITABLE_FIELDS = [
  ['botName', 'Bot name', 'text'],
  ['ownerName', 'Owner name', 'text'],
  ['ownerNumber', 'Owner number', 'text'],
  ['prefix', 'Prefix', 'text'],
  ['autoReplyText', 'Auto-reply message', 'textarea'],
  ['welcomeText', 'Welcome message ({user} = mention)', 'textarea'],
  ['goodbyeText', 'Goodbye message ({user} = mention)', 'textarea'],
  ['autoReactEmoji', 'Auto-react emoji', 'text'],
  ['maxSessions', 'Maximum paired WhatsApp numbers (1–500)', 'number']
];

function renderSettingsForm() {
  const form = document.getElementById('settingsForm');
  form.innerHTML = EDITABLE_FIELDS.map(([key, label, type]) => `
    <label style="display:block; font-size:0.85rem; color:#9fa89b; margin-top:10px;">${label}</label>
    ${type === 'textarea'
      ? `<textarea data-key="${key}" rows="2" style="width:100%; background:#0f120f; color:#fff; border:1px solid #333; border-radius:8px; padding:10px;">${escapeHtml(currentSettings[key] || '')}</textarea>`
      : `<input data-key="${key}" type="${type === 'number' ? 'number' : 'text'}" ${type === 'number' ? 'min="1" max="500" step="1"' : ''} value="${escapeHtml(currentSettings[key] ?? '')}" />`}
  `).join('');
}

document.getElementById('saveSettingsBtn').addEventListener('click', async () => {
  const patch = {};
  document.querySelectorAll('#settingsForm [data-key]').forEach((el) => {
    patch[el.dataset.key] = el.type === 'number' ? Number(el.value) : el.value;
  });
  const res = await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch)
  });
  if (res.ok) {
    document.getElementById('settingsMsg').textContent = 'Saved.';
    setTimeout(() => (document.getElementById('settingsMsg').textContent = ''), 2000);
    loadSettings();
  }
});

async function loadLogs() {
  const res = await fetch('/api/logs?limit=300');
  const logs = await res.json();
  document.getElementById('logsBody').innerHTML = logs.map((l) => `
    <tr><td>${new Date(l.time).toLocaleString()}</td><td>${l.type}</td><td>${l.message}</td></tr>
  `).join('');
}

document.getElementById('downloadBackupBtn').addEventListener('click', () => {
  window.location.href = '/api/backup';
});

document.getElementById('restoreBtn').addEventListener('click', async () => {
  const file = document.getElementById('restoreFile').files[0];
  if (!file) return;
  const text = await file.text();
  const res = await fetch('/api/restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: text
  });
  document.getElementById('restoreMsg').textContent = res.ok ? 'Restored successfully.' : 'Restore failed.';
});

checkSession();
