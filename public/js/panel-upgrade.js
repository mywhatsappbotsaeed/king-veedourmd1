(() => {
  'use strict';
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const num = (v) => Number.isFinite(Number(v)) ? Number(v).toLocaleString() : '—';
  const duration = (ms) => {
    const n = Math.max(0, Number(ms) || 0);
    const d = Math.floor(n / 86400000), h = Math.floor((n % 86400000) / 3600000), m = Math.floor((n % 3600000) / 60000);
    return d ? d + 'd ' + h + 'h' : h + 'h ' + m + 'm';
  };
  async function json(url) {
    const r = await fetch(url, { credentials: 'same-origin' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  function go(section) {
    const link = document.querySelector('.sidebar nav a[data-section="' + section + '"]');
    if (link) link.click();
    else if (section === 'settings' && typeof window.showSection === 'function') window.showSection('settings');
    else if (typeof window.showSection === 'function') window.showSection(section);
    else document.getElementById('sec-' + section)?.scrollIntoView({ behavior: 'smooth' });
  }
  async function renderDashboard() {
    const hostSection = document.getElementById('sec-overview');
    if (!hostSection || !document.getElementById('app') || document.getElementById('app').style.display === 'none') return;
    let host = document.getElementById('panelDashboardUpgrade');
    if (!host) {
      host = document.createElement('div');
      host.id = 'panelDashboardUpgrade';
      const heading = hostSection.querySelector('.section-heading');
      heading?.insertAdjacentElement('afterend', host);
      const oldGrid = document.getElementById('overviewGrid');
      if (oldGrid) oldGrid.hidden = true;
      hostSection.querySelector('.welcome-panel')?.setAttribute('hidden', '');
    }
    try {
      const [d, storage, logs] = await Promise.all([
        json('/api/overview'), json('/api/storage'), json('/api/logs?limit=8')
      ]);
      const workers = Array.isArray(d.workers) ? d.workers : [{ name: 'This server', online: true }];
      const connected = Number(d.connectedSessions || 0);
      const total = Number(d.totalSessions || 0);
      const ramTotal = Number(d.system?.totalMemMB || 0);
      const ramFree = Number(d.system?.freeMemMB || 0);
      const ramUsed = Math.max(0, ramTotal - ramFree);
      const ramPct = ramTotal ? Math.min(100, Math.round(ramUsed / ramTotal * 100)) : 0;
      const cards = [
        ['👥','Total Users Paired',num(total),'Across the connected bot servers'],
        ['📱','Currently Connected',num(connected), total ? Math.round(connected / total * 100) + '% of paired sessions online' : 'No paired sessions yet'],
        ['⚡','Commands Executed',num(d.commandsExecuted),'Recorded cumulative command count'],
        ['🧩','Available Commands',num(d.commandCount),num(d.enabledCommands) + ' enabled · ' + num(d.disabledCommands) + ' disabled'],
        ['⏱️','Process Uptime',duration(d.uptimeMs),'Current dashboard server process'],
        ['🟢','Server Nodes',workers.filter(w => w.online).length + ' / ' + workers.length,'Online nodes reported by the master']
      ];
      const workerRows = workers.map(w => '<div class="upgrade-row"><span>' + esc(w.name || w.id || 'Server') + '</span><strong class="' + (w.online ? 'upgrade-good' : 'upgrade-bad') + '">' + (w.online ? '● Online' : '● Offline') + '</strong></div>').join('');
      const recent = Array.isArray(logs) && logs.length ? logs.slice(0, 6).map(l =>
        '<div class="upgrade-activity"><span class="upgrade-activity-dot ' + (String(l.type || '').toLowerCase().includes('error') ? 'bad' : '') + '"></span><div><strong>' + esc(l.message || l.type || 'Activity') + '</strong><small>' + esc(l.type || 'event') + ' · ' + esc(l.time ? new Date(l.time).toLocaleString() : 'time unavailable') + '</small></div></div>'
      ).join('') : '<p class="upgrade-muted">No recent activity has been recorded.</p>';
      const usedMB = Number(storage.totalMB || 0);
      const categories = Array.isArray(storage.categories) ? storage.categories : [];
      const topFolders = categories.slice(0, 4).map(x => '<div class="upgrade-row"><span>' + esc(x.label || x.name) + '</span><strong>' + num((Number(x.bytes || 0) / 1048576).toFixed(2)) + ' MB</strong></div>').join('');
      host.innerHTML =
        '<div class="upgrade-stat-grid">' + cards.map(c => '<article class="upgrade-stat"><div class="upgrade-stat-icon">' + c[0] + '</div><div><span>' + c[1] + '</span><strong>' + c[2] + '</strong><small>' + c[3] + '</small></div></article>').join('') + '</div>' +
        '<div class="upgrade-dashboard-grid">' +
          '<section class="upgrade-panel upgrade-storage"><div class="upgrade-panel-head"><h3>▤ Persistent Storage Monitor</h3><span class="upgrade-tag">LIVE FILE SCAN</span></div><div class="upgrade-storage-main"><strong>' + usedMB.toFixed(2) + ' MB</strong><span>Persistent files currently measured</span></div><div class="upgrade-progress"><i style="width:' + (usedMB > 0 ? Math.max(2, Math.min(100, usedMB / 500 * 100)) : 0) + '%"></i></div><p class="upgrade-muted">This is the app’s measured file usage. Railway volume capacity and free space are not provided by this endpoint.</p><div class="upgrade-breakdown">' + (topFolders || '<p class="upgrade-muted">No stored files reported.</p>') + '</div><a href="#" data-panel-go="storage">Open storage cleanup →</a></section>' +
          '<section class="upgrade-panel"><div class="upgrade-panel-head"><h3>◈ System Status</h3><span class="upgrade-tag">PROCESS INFO</span></div><div class="upgrade-row"><span>Bot process</span><strong class="upgrade-good">Running</strong></div><div class="upgrade-row"><span>Node.js</span><strong>' + esc(d.system?.nodeVersion || '—') + '</strong></div><div class="upgrade-row"><span>Platform</span><strong>' + esc(d.system?.platform || '—') + '</strong></div><div class="upgrade-row"><span>CPU cores</span><strong>' + num(d.system?.cpuCount) + '</strong></div><div class="upgrade-row"><span>RAM used</span><strong>' + ramPct + '%</strong></div><div class="upgrade-progress"><i style="width:' + ramPct + '%"></i></div><div class="upgrade-muted">' + num(ramUsed) + ' MB used of ' + num(ramTotal) + ' MB reported system memory</div></section>' +
          '<section class="upgrade-panel"><div class="upgrade-panel-head"><h3>▥ Server Status</h3><a href="#" data-panel-go="servers">Manage →</a></div>' + workerRows + '</section>' +
          '<section class="upgrade-panel"><div class="upgrade-panel-head"><h3>↗ Recent Activity</h3><a href="#" data-panel-go="logs">View all →</a></div>' + recent + '</section>' +
          '<section class="upgrade-panel"><div class="upgrade-panel-head"><h3>⚡ Quick Actions</h3></div><div class="upgrade-quick-grid"><button data-panel-go="whatsapp">📱 WhatsApp Sessions</button><button data-panel-go="commands">⚡ Manage Commands</button><button data-panel-go="settings">🎛️ Bot Settings</button><button data-panel-go="users">👥 User Management</button><button data-panel-go="groups">🛡️ Group Management</button><button data-panel-go="troubleshooting">🩺 Run Diagnostics</button></div></section>' +
          '<section class="upgrade-panel"><div class="upgrade-panel-head"><h3>🔗 Public Pairing Link</h3><span class="upgrade-tag">PAIR PAGE</span></div><div class="upgrade-link-row"><input id="upgradePairUrl" readonly value="' + esc(location.origin + '/pair.html') + '"><button id="upgradeCopyPair">Copy</button></div><p class="upgrade-muted">Share this page to let a user pair a WhatsApp account. Admin access is not required for the public pairing page.</p><a href="/pair.html" target="_blank" rel="noopener">Open pairing page →</a><div class="upgrade-divider"></div><div class="upgrade-panel-head"><h3>👑 Bot Information</h3></div><div class="upgrade-row"><span>Bot name</span><strong>' + esc(d.botName || 'King Veedour MD') + '</strong></div><div class="upgrade-row"><span>Version</span><strong>' + esc(d.version || '—') + '</strong></div><div class="upgrade-row"><span>Command prefix</span><strong>' + esc(d.prefix || '.') + '</strong></div></section>' +
        '</div>';
      host.querySelectorAll('[data-panel-go]').forEach(el => el.addEventListener('click', e => { e.preventDefault(); go(el.dataset.panelGo); }));
      document.getElementById('upgradeCopyPair')?.addEventListener('click', async () => {
        const input = document.getElementById('upgradePairUrl');
        try { await navigator.clipboard.writeText(input.value); document.getElementById('upgradeCopyPair').textContent = 'Copied ✓'; }
        catch (_) { input.select(); document.execCommand('copy'); document.getElementById('upgradeCopyPair').textContent = 'Copied ✓'; }
      });
    } catch (err) {
      host.innerHTML = '<div class="upgrade-panel"><strong>Dashboard data is temporarily unavailable.</strong><p class="upgrade-muted">' + esc(err.message) + '</p><button id="upgradeRetry">↻ Retry dashboard</button></div>';
      document.getElementById('upgradeRetry')?.addEventListener('click', renderDashboard);
    }
  }

  const categoryGroups = [
    { title: 'Core bot & dashboard', items: [
      ['👑 Bot Identity','Bot name, owner details and command prefix','identity'],
      ['🎨 Menu & Branding','Menu picture, footer, profile and reply branding','branding'],
      ['⚙️ General Behaviour','Global operating mode and maintenance controls','general'],
      ['⌨️ Command Management','Prefixes, aliases, limits and command behaviour','command-behaviour'],
      ['🔐 Admin Permissions','Owner, co-owner, admin and moderator access','admin-access']
    ]},
    { title: 'WhatsApp & messaging', items: [
      ['📱 WhatsApp Connections','Pairing, linked devices and session health','owner-whatsapp'],
      ['💬 Auto Messaging','Automatic replies, templates and away messages','auto-replies'],
      ['👁️ Read & Reactions','Read receipts, status viewing and message reactions','auto-read'],
      ['📣 Broadcast Management','Broadcast audiences, queues, delays and history','broadcast'],
      ['📅 Scheduler & Automation','Scheduled messages, recurring tasks and reminders','scheduled']
    ]},
    { title: 'Groups & protection', items: [
      ['👥 Group Management','Group settings, rules, member and admin controls','group-management'],
      ['🛡️ Security & Protection','Anti-spam, anti-flood, anti-bot and raid controls','group-safety'],
      ['🔗 Link Protection','Allowed links, blocked links and invite protection','link-protection'],
      ['🚫 Blocked Words','Bad-word filters, phrases and moderation actions','blocked-words'],
      ['📢 Mention & Tag Protection','Mention spam, tag-all limits and mass-tag controls','mention-spam']
    ]},
    { title: 'Users, plans & commands', items: [
      ['👤 User Management','User profiles, bans, warnings and activity','user-management'],
      ['💎 Premium & VIP','Plans, expiry, trials, limits and premium privileges','premium'],
      ['🔑 Command Permissions','Role permissions, cooldowns and command access','command-permissions'],
      ['📞 Call Management','Auto-reject, allowed callers and call notifications','calls'],
      ['🌐 Language Settings','Default language, translations and custom language files','languages']
    ]},
    { title: 'Media, downloads & entertainment', items: [
      ['⬇️ Downloader Settings','Download providers, formats, limits and quality','downloader'],
      ['🖼️ Media Tools','Sticker, image, video, audio and document tools','media-tools'],
      ['🎮 Fun & Entertainment','Games, quizzes, memes, XP and leaderboards','entertainment'],
      ['🛍️ Business & Commerce','Catalogue, orders, booking and customer support','commerce'],
      ['✨ Reactions & Presence','Auto-react, auto-read, typing and online presence','presence']
    ]},
    { title: 'Infrastructure & integrations', items: [
      ['🧠 AI & Integrations','AI providers, models, memory and API connections','ai-provider'],
      ['🧩 Plugins & Modules','Installed modules, plugin controls and permissions','modules'],
      ['📡 Channel Management','Follow verification, channel links and announcements','channels'],
      ['🖥️ Server Management','Server health, CPU, RAM, uptime and service controls','server-management'],
      ['💾 Storage, Backups & Logs','Storage, backups, audit logs and cleanup','storage']
    ]}
  ];
  async function categoryRequest(url, options = {}) {
    const response = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || ('Request failed (' + response.status + ').'));
    return data;
  }
  const categoryField = (key, label, value, type = 'text', wide = false, help = '') => {
    const cls = wide ? ' class="wide"' : '';
    if (type === 'boolean') return '<label' + cls + '>' + esc(label) + '<select data-cat-key="' + esc(key) + '" data-cat-type="boolean"><option value="false" ' + (!value ? 'selected' : '') + '>Off</option><option value="true" ' + (value ? 'selected' : '') + '>On</option></select></label>';
    if (type === 'mode') return '<label' + cls + '>' + esc(label) + '<select data-cat-key="' + esc(key) + '"><option value="private" ' + ((value || 'private') === 'private' ? 'selected' : '') + '>Private (owner only)</option><option value="public" ' + (value === 'public' ? 'selected' : '') + '>Public (all users)</option></select></label>';
    if (type === 'textarea') return '<label' + cls + '>' + esc(label) + '<textarea rows="3" maxlength="2500" data-cat-key="' + esc(key) + '">' + esc(value || '') + '</textarea>' + (help ? '<small>' + esc(help) + '</small>' : '') + '</label>';
    return '<label' + cls + '>' + esc(label) + '<input data-cat-key="' + esc(key) + '" data-cat-type="' + esc(type) + '" type="' + (['number','password','email'].includes(type) ? type : 'text') + '" value="' + esc(value ?? '') + '"></label>';
  };
  function categoryNotice(host, message, bad = false) {
    const node = host.querySelector('[data-cat-message]');
    if (node) { node.textContent = message; node.className = bad ? 'error-text' : 'success-text'; }
  }
  async function renderSessionCategory(host, fields) {
    const sessions = await categoryRequest('/api/sessions');
    if (!sessions.length) {
      host.innerHTML = '<div class="settings-subgroup"><p>No WhatsApp sessions are paired yet. Pair a number first, then return here to configure its settings.</p></div>';
      return;
    }
    const selected = host.dataset.sessionId && sessions.some(s => s.id === host.dataset.sessionId) ? host.dataset.sessionId : sessions[0].id;
    host.dataset.sessionId = selected;
    const settings = await categoryRequest('/api/sessions/' + encodeURIComponent(selected) + '/settings');
    host.innerHTML = '<div class="settings-subgroup"><div class="settings-fields"><label class="wide">WhatsApp connection<select data-cat-session-select>' +
      sessions.map(s => '<option value="' + esc(s.id) + '" ' + (s.id === selected ? 'selected' : '') + '>' + esc(s.phoneNumber || s.label || s.id) + ' · ' + esc(s.state || 'UNKNOWN') + '</option>').join('') +
      '</select></label></div><div class="settings-fields">' + fields.map(f => categoryField(f[0], f[1], settings[f[0]] ?? f[2], f[3] || 'text', !!f[4], f[5] || '')).join('') +
      '</div><div class="settings-actions"><button type="button" data-cat-save-session>💾 Save settings</button><span data-cat-message role="status"></span></div></div>';
    host.querySelector('[data-cat-session-select]')?.addEventListener('change', e => { host.dataset.sessionId = e.target.value; renderSessionCategory(host, fields).catch(err => categoryNotice(host, err.message, true)); });
    host.querySelector('[data-cat-save-session]')?.addEventListener('click', async () => {
      const patch = {};
      host.querySelectorAll('[data-cat-key]').forEach(el => { patch[el.dataset.catKey] = el.dataset.catType === 'boolean' ? el.value === 'true' : el.dataset.catType === 'number' ? Number(el.value) : el.value; });
      try {
        await categoryRequest('/api/sessions/' + encodeURIComponent(host.dataset.sessionId) + '/settings', { method: 'POST', body: JSON.stringify(patch) });
        categoryNotice(host, 'Connection settings saved ✓');
      } catch (err) { categoryNotice(host, err.message, true); }
    });
  }
  async function renderGroupCategory(host, fields) {
    const groups = await categoryRequest('/api/admin/groups');
    if (!groups.length) {
      host.innerHTML = '<div class="settings-subgroup"><h4>Add a group to configure</h4><div class="settings-fields"><label class="wide">WhatsApp group JID<input data-cat-new-group placeholder="1203630xxxxxxxx@g.us" autocomplete="off"></label></div><div class="settings-actions"><button type="button" data-cat-create-group>＋ Add group</button><span data-cat-message role="status"></span></div></div>';
      host.querySelector('[data-cat-create-group]')?.addEventListener('click', async () => {
        const groupId = host.querySelector('[data-cat-new-group]').value.trim();
        try {
          await categoryRequest('/api/admin/groups', { method: 'POST', body: JSON.stringify({ groupId }) });
          await renderGroupCategory(host, fields);
        } catch (err) { categoryNotice(host, err.message, true); }
      });
      return;
    }
    const selected = host.dataset.groupId && groups.some(g => g.groupId === host.dataset.groupId) ? host.dataset.groupId : groups[0].groupId;
    host.dataset.groupId = selected;
    const group = groups.find(g => g.groupId === selected);
    host.innerHTML = '<div class="settings-subgroup"><div class="settings-fields"><label class="wide">WhatsApp group<select data-cat-group-select>' +
      groups.map(g => '<option value="' + esc(g.groupId) + '" ' + (g.groupId === selected ? 'selected' : '') + '>' + esc(g.groupId) + '</option>').join('') +
      '</select></label></div><div class="settings-fields">' + fields.map(f => categoryField(f[0], f[1], group[f[0]] ?? f[2], f[3] || 'boolean', !!f[4], f[5] || '')).join('') +
      '</div><div class="settings-actions"><button type="button" data-cat-save-group>💾 Save group settings</button><span data-cat-message role="status"></span></div></div>';
    host.querySelector('[data-cat-group-select]')?.addEventListener('change', e => { host.dataset.groupId = e.target.value; renderGroupCategory(host, fields).catch(err => categoryNotice(host, err.message, true)); });
    host.querySelector('[data-cat-save-group]')?.addEventListener('click', async () => {
      const patch = {};
      host.querySelectorAll('[data-cat-key]').forEach(el => {
        if (el.dataset.catType === 'boolean') patch[el.dataset.catKey] = el.value === 'true';
        else if (el.dataset.catType === 'number') patch[el.dataset.catKey] = Number(el.value);
        else if (el.dataset.catKey === 'badwords' || el.dataset.catKey === 'approvedLinks') patch[el.dataset.catKey] = el.value.split(',').map(x => x.trim()).filter(Boolean);
        else patch[el.dataset.catKey] = el.value;
      });
      try {
        await categoryRequest('/api/admin/groups/' + encodeURIComponent(host.dataset.groupId), { method: 'POST', body: JSON.stringify(patch) });
        categoryNotice(host, 'Group settings saved ✓');
      } catch (err) { categoryNotice(host, err.message, true); }
    });
  }
  async function renderSecurityCategory(host, keys) {
    const data = await categoryRequest('/api/admin/security');
    host.innerHTML = '<div class="settings-subgroup"><div class="settings-fields">' + keys.map(k => categoryField(k[0], k[1], data[k[0]], 'number')).join('') +
      '</div><div class="settings-actions"><button type="button" data-cat-save-security>💾 Save security settings</button><span data-cat-message role="status"></span></div></div>';
    host.querySelector('[data-cat-save-security]')?.addEventListener('click', async () => {
      const patch = {};
      host.querySelectorAll('[data-cat-key]').forEach(el => patch[el.dataset.catKey] = Number(el.value));
      try { await categoryRequest('/api/admin/security', { method: 'POST', body: JSON.stringify(patch) }); categoryNotice(host, 'Security settings saved ✓'); }
      catch (err) { categoryNotice(host, err.message, true); }
    });
  }
  async function renderGlobalCategory(host, keys) {
    const data = await categoryRequest('/api/settings');
    host.innerHTML = '<div class="settings-subgroup"><div class="settings-fields">' + keys.map(k => categoryField(k[0], k[1], data[k[0]] ?? k[2], k[3] || 'text', !!k[4], k[5] || '')).join('') +
      '</div><div class="settings-actions"><button type="button" data-cat-save-global>💾 Save global settings</button><span data-cat-message role="status"></span></div></div>';
    host.querySelector('[data-cat-save-global]')?.addEventListener('click', async () => {
      const patch = {};
      host.querySelectorAll('[data-cat-key]').forEach(el => patch[el.dataset.catKey] = el.value);
      try { await categoryRequest('/api/settings', { method: 'POST', body: JSON.stringify(patch) }); categoryNotice(host, 'Global settings saved ✓'); }
      catch (err) { categoryNotice(host, err.message, true); }
    });
  }
  function renderNativeCategory(host, section, description) {
    host.innerHTML = '<div class="category-page-card"><div class="category-page-icon">↗</div><div><h3>Existing control centre</h3><p>' + esc(description) + '</p><button type="button" data-open-native="' + esc(section) + '">Open ' + esc(section.replace(/^\w/, c => c.toUpperCase())) + ' controls</button></div></div>';
    host.querySelector('[data-open-native]')?.addEventListener('click', () => go(section));
  }
  async function renderScheduledCategory(host) {
    const [sessions, jobs] = await Promise.all([
      categoryRequest('/api/sessions'),
      categoryRequest('/api/admin/scheduled')
    ]);
    const localMin = new Date(Date.now() + 60000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    const sessionOptions = sessions.map(session => '<option value="' + esc(session.id) + '">' +
      esc(session.phoneNumber || session.label || session.id) + ' · ' + esc(session.state || 'UNKNOWN') + '</option>').join('');
    const rows = jobs.length ? jobs.sort((a, b) => a.runAt - b.runAt).map(job =>
      '<div class="category-page-card"><div class="category-page-icon">⏰</div><div><h3>' + esc(new Date(job.runAt).toLocaleString()) +
      '</h3><p>' + esc(job.text) + '<br>To: ' + esc(job.chatJid) + ' · ' + esc(job.serverId || job.sessionId) +
      '</p><button type="button" class="secondary" data-cat-cancel-job="' + esc(job.id) + '">Cancel scheduled message</button></div></div>'
    ).join('') : '<p class="muted-cell">No pending scheduled messages.</p>';
    host.innerHTML = '<div class="settings-subgroup"><h4>Schedule a WhatsApp message</h4>' +
      (sessions.length ? '<div class="settings-fields"><label class="wide">WhatsApp connection<select id="catScheduledSession">' + sessionOptions + '</select></label>' +
      '<label class="wide">Recipient JID<input id="catScheduledChat" placeholder="2348012345678@s.whatsapp.net or group-id@g.us"></label>' +
      '<label class="wide">Message<textarea id="catScheduledText" rows="3" maxlength="3000" placeholder="Type the message to send…"></textarea></label>' +
      '<label class="wide">Send at (within the next 24 hours)<input id="catScheduledAt" type="datetime-local" min="' + localMin + '"></label></div>' +
      '<div class="settings-actions"><button type="button" id="catCreateScheduled">＋ Schedule message</button><span data-cat-message role="status"></span></div>' :
      '<p>No WhatsApp sessions are paired. Pair a number before scheduling messages.</p>') +
      '</div><div class="settings-subgroup"><h4>Pending scheduled messages</h4><div class="category-scheduled-list">' + rows + '</div></div>';
    host.querySelector('#catCreateScheduled')?.addEventListener('click', async () => {
      const sessionId = host.querySelector('#catScheduledSession').value;
      const chatJid = host.querySelector('#catScheduledChat').value.trim();
      const text = host.querySelector('#catScheduledText').value.trim();
      const runAt = new Date(host.querySelector('#catScheduledAt').value).getTime();
      try {
        await categoryRequest('/api/admin/scheduled', { method: 'POST', body: JSON.stringify({ sessionId, chatJid, text, runAt }) });
        await renderScheduledCategory(host);
        categoryNotice(host, 'Scheduled message saved ✓');
      } catch (err) { categoryNotice(host, err.message, true); }
    });
    host.querySelectorAll('[data-cat-cancel-job]').forEach(button => button.addEventListener('click', async () => {
      if (!confirm('Cancel this scheduled message?')) return;
      button.disabled = true;
      try { await categoryRequest('/api/admin/scheduled/' + encodeURIComponent(button.dataset.catCancelJob), { method: 'DELETE' }); await renderScheduledCategory(host); }
      catch (err) { button.disabled = false; categoryNotice(host, err.message, true); }
    }));
  }
  const catalogueFieldSets = {
    broadcast: [['enabled','Enable broadcasts','boolean',false],['groups','Send to groups','boolean',false],['privateUsers','Send to private users','boolean',false],['premiumOnly','Premium audience only','boolean',false],['delaySeconds','Delay between messages','number',5],['dailyLimit','Daily message limit','number',100],['maxRetries','Retry attempts','number',2],['quietHours','Respect quiet hours','boolean',true],['messageTemplate','Default broadcast template','textarea','']],
    premium: [['enabled','Enable premium plans','boolean',false],['trialDays','Free trial days','number',3],['dailyCommandLimit','Premium daily command limit','number',500],['maxSessions','Premium session limit','number',5],['notifyBeforeExpiry','Notify before expiry','boolean',true],['expiryNoticeHours','Expiry reminder hours','number',24],['autoRemoveExpired','Automatically remove expired premium','boolean',true],['planDescription','Plan description','textarea','']],
    calls: [['enabled','Enable call protection','boolean',false],['autoReject','Automatically reject calls','boolean',false],['rejectUnknown','Reject unknown callers','boolean',false],['notifyOwner','Notify owner about calls','boolean',true],['allowContacts','Allow saved contacts','boolean',true],['blockedNumbers','Blocked numbers (comma separated)','textarea','']],
    languages: [['defaultLanguage','Default language','text','en'],['autoDetect','Automatically detect user language','boolean',false],['allowUserChoice','Allow users to choose language','boolean',true],['fallbackLanguage','Fallback language','text','en'],['customTranslations','Custom translations / overrides','textarea','']],
    downloader: [['enabled','Enable downloader commands','boolean',true],['videoQuality','Default video quality','select','720p'],['audioQuality','Default audio quality','select','high'],['maxFileSizeMB','Maximum file size (MB)','number',100],['timeoutSeconds','Download timeout (seconds)','number',120],['allowPrivateChats','Allow private-chat downloads','boolean',true],['allowGroups','Allow group downloads','boolean',true],['premiumOnly','Premium-only downloads','boolean',false],['providerFallback','Use provider fallback','boolean',true]],
    'media-tools': [['enabled','Enable media tools','boolean',true],['stickerPackName','Sticker pack name','text','King Veedour'],['stickerAuthor','Sticker author','text',''],['maxMediaSizeMB','Maximum media size (MB)','number',25],['imageQuality','Image output quality','select','high'],['videoConversion','Allow video conversion','boolean',true],['audioConversion','Allow audio conversion','boolean',true],['backgroundRemoval','Enable background removal','boolean',false],['ocr','Enable image text recognition','boolean',false]],
    entertainment: [['enabled','Enable fun commands','boolean',true],['gamesEnabled','Enable games','boolean',true],['quizEnabled','Enable quizzes','boolean',true],['leaderboardEnabled','Enable leaderboards','boolean',true],['xpEnabled','Enable group XP','boolean',false],['dailyGameLimit','Daily game limit','number',20],['customWelcome','Entertainment welcome text','textarea','']],
    commerce: [['enabled','Enable business tools','boolean',false],['catalogueEnabled','Product catalogue','boolean',false],['ordersEnabled','Order management','boolean',false],['bookingEnabled','Booking management','boolean',false],['currency','Display currency','text','NGN'],['businessHours','Business opening hours','textarea',''],['supportMessage','Customer support message','textarea','']],
    presence: [['autoReact','Auto-react to messages','boolean',false],['autoRead','Auto-read messages','boolean',false],['autoTyping','Show typing indicator','boolean',false],['alwaysOnline','Always-online presence','boolean',false],['autoReactStatus','Auto-react to statuses','boolean',false],['reactionEmoji','Reaction emoji','text','⚡'],['randomReactions','Use random reaction emojis','boolean',false]],
    channels: [['enabled','Enable channel follow verification','boolean',true],['channelLink','Required channel link','text','https://whatsapp.com/channel/0029VbCzBnN9Bb5ygz3qc12H'],['verifyOnPair','Verify channel follow after pairing','boolean',true],['retryMinutes','Verification retry interval (minutes)','number',5],['blockUntilFollowed','Block bot commands until followed','boolean',true],['reminderText','Follow reminder message','textarea','Please follow our WhatsApp channel to use this bot.'],['announcementEnabled','Enable channel announcements','boolean',false]],
    storage: [['warnAtPercent','Storage warning threshold (%)','number',80],['autoCleanup','Enable safe automatic cleanup','boolean',false],['cleanupDays','Temporary file retention (days)','number',1],['backupEnabled','Enable scheduled backups','boolean',false],['backupFrequency','Backup frequency','select','daily'],['backupRetention','Number of backups to retain','number',7],['notifyOnBackup','Notify owner after backup','boolean',true]],
    'ai-provider': [['enabled','Enable AI commands','boolean',false],['model','AI model name','text','gpt-4o-mini'],['memoryEnabled','Enable conversation memory','boolean',false],['groupAI','Allow AI in groups','boolean',false],['privateAI','Allow AI in private chats','boolean',true],['maxResponseTokens','Maximum response tokens','number',1000],['dailyRequestLimit','Daily AI request limit','number',100],['fallbackMessage','AI unavailable message','textarea','AI is temporarily unavailable.']],
    modules: [['autoLoad','Automatically load installed modules','boolean',true],['allowThirdParty','Allow third-party modules','boolean',false],['requireApproval','Require owner approval for modules','boolean',true],['moduleUpdates','Check for module updates','boolean',true],['disabledModules','Disabled module names (comma separated)','textarea','']],
    'admin-access': [['ownerOnly','Owner-only dashboard access','boolean',true],['allowCoOwners','Allow co-owners','boolean',false],['coOwnerNumbers','Co-owner WhatsApp numbers (comma separated)','textarea',''],['adminApproval','Require owner approval for admin changes','boolean',true],['auditAdminActions','Record admin actions','boolean',true]],
    'owner-whatsapp': [['pairingEnabled','Allow new WhatsApp pairing','boolean',true],['maxLinkedDevices','Maximum linked devices per account','number',5],['notifyOnConnect','Notify owner when a device connects','boolean',true],['notifyOnDisconnect','Notify owner when a device disconnects','boolean',true],['sessionLabel','Default session label','text',''],['reconnectAttempts','Automatic reconnect attempts','number',5]],
    'command-behaviour': [['enabled','Enable command processing','boolean',true],['prefix','Default command prefix','text','.'],['allowAliases','Allow command aliases','boolean',true],['caseInsensitive','Ignore command letter case','boolean',true],['deleteCommandMessage','Delete command message','boolean',false],['replyWithQuote','Quote command replies','boolean',true],['cooldownSeconds','Default command cooldown (seconds)','number',0],['unknownCommandText','Unknown command response','textarea','']],
    'group-management': [['enabled','Enable group management controls','boolean',true],['welcomeEnabled','Welcome new members','boolean',false],['goodbyeEnabled','Goodbye messages','boolean',false],['welcomeText','Welcome message','textarea',''],['goodbyeText','Goodbye message','textarea',''],['adminOnlyActions','Restrict moderation actions to admins','boolean',true],['logGroupChanges','Log group setting changes','boolean',true]],
    'group-safety': [['antiBot','Anti-bot protection','boolean',false],['antiSpam','Anti-spam protection','boolean',false],['antiFlood','Anti-flood protection','boolean',false],['antiDelete','Anti-delete protection','boolean',false],['antiViewOnce','Anti-view-once protection','boolean',false],['maxMessagesPerMinute','Messages per minute threshold','number',12],['warningLimit','Warnings before action','number',3],['moderationAction','Default moderation action','select','warn']],
    'user-management': [['allowUserRegistration','Allow user profiles','boolean',true],['defaultRole','Default user role','select','member'],['dailyCommandLimit','Default daily command limit','number',100],['warnLimit','Warnings before temporary restriction','number',3],['banNotice','Ban notice text','textarea',''],['autoExpireWarnings','Automatically expire warnings','boolean',true],['userNotes','Admin user notes','textarea','']],
    'command-permissions': [['defaultMode','Default command access mode','select','private'],['membersCanUse','Allow members to use commands','boolean',true],['premiumCanUse','Allow premium users to use premium commands','boolean',true],['adminsCanUse','Allow group admins to use admin commands','boolean',true],['ownerBypass','Owner bypasses all restrictions','boolean',true],['defaultCooldown','Default command cooldown (seconds)','number',0],['restrictedCommands','Restricted command names (comma separated)','textarea','']],
    'server-management': [['healthChecks','Enable scheduled health checks','boolean',true],['healthCheckInterval','Health check interval (minutes)','number',5],['notifyOffline','Notify owner when a server goes offline','boolean',true],['autoRestart','Allow automatic restart on crash','boolean',false],['restartAttempts','Maximum restart attempts','number',2],['maintenanceMessage','Maintenance notice','textarea','']],
    'broadcast': [['enabled','Enable broadcasts','boolean',false],['groups','Send to groups','boolean',false],['privateUsers','Send to private users','boolean',false],['premiumOnly','Premium audience only','boolean',false],['delaySeconds','Delay between messages','number',5],['dailyLimit','Daily message limit','number',100],['maxRetries','Retry attempts','number',2],['quietHours','Respect quiet hours','boolean',true],['messageTemplate','Default broadcast template','textarea','']],
    'scheduled': [['enabled','Enable scheduled messages','boolean',true],['maxScheduledJobs','Maximum pending scheduled messages','number',100],['minLeadMinutes','Minimum scheduling lead time (minutes)','number',1],['maxLeadDays','Maximum scheduling window (days)','number',30],['retryFailed','Retry failed scheduled messages','boolean',true],['defaultTimezone','Default timezone','text','Africa/Lagos']],
    'calls': [['enabled','Enable call protection','boolean',false],['autoReject','Automatically reject calls','boolean',false],['rejectUnknown','Reject unknown callers','boolean',false],['notifyOwner','Notify owner about calls','boolean',true],['allowContacts','Allow saved contacts','boolean',true],['blockedNumbers','Blocked numbers (comma separated)','textarea','']],
    'languages': [['defaultLanguage','Default language','text','en'],['autoDetect','Automatically detect user language','boolean',false],['allowUserChoice','Allow users to choose language','boolean',true],['fallbackLanguage','Fallback language','text','en'],['customTranslations','Custom translations / overrides','textarea','']],
    'downloader': [['enabled','Enable downloader commands','boolean',true],['videoQuality','Default video quality','select','720p'],['audioQuality','Default audio quality','select','high'],['maxFileSizeMB','Maximum file size (MB)','number',100],['timeoutSeconds','Download timeout (seconds)','number',120],['allowPrivateChats','Allow private-chat downloads','boolean',true],['allowGroups','Allow group downloads','boolean',true],['premiumOnly','Premium-only downloads','boolean',false],['providerFallback','Use provider fallback','boolean',true]],
    'media-tools': [['enabled','Enable media tools','boolean',true],['stickerPackName','Sticker pack name','text','King Veedour'],['stickerAuthor','Sticker author','text',''],['maxMediaSizeMB','Maximum media size (MB)','number',25],['imageQuality','Image output quality','select','high'],['videoConversion','Allow video conversion','boolean',true],['audioConversion','Allow audio conversion','boolean',true],['backgroundRemoval','Enable background removal','boolean',false],['ocr','Enable image text recognition','boolean',false]],
    'entertainment': [['enabled','Enable fun commands','boolean',true],['gamesEnabled','Enable games','boolean',true],['quizEnabled','Enable quizzes','boolean',true],['leaderboardEnabled','Enable leaderboards','boolean',true],['xpEnabled','Enable group XP','boolean',false],['dailyGameLimit','Daily game limit','number',20],['customWelcome','Entertainment welcome text','textarea','']],
    'commerce': [['enabled','Enable business tools','boolean',false],['catalogueEnabled','Product catalogue','boolean',false],['ordersEnabled','Order management','boolean',false],['bookingEnabled','Booking management','boolean',false],['currency','Display currency','text','NGN'],['businessHours','Business opening hours','textarea',''],['supportMessage','Customer support message','textarea','']],
    'presence': [['autoReact','Auto-react to messages','boolean',false],['autoRead','Auto-read messages','boolean',false],['autoTyping','Show typing indicator','boolean',false],['alwaysOnline','Always-online presence','boolean',false],['autoReactStatus','Auto-react to statuses','boolean',false],['reactionEmoji','Reaction emoji','text','⚡'],['randomReactions','Use random reaction emojis','boolean',false]],
    'channels': [['enabled','Enable channel follow verification','boolean',true],['channelLink','Required channel link','text','https://whatsapp.com/channel/0029VbCzBnN9Bb5ygz3qc12H'],['verifyOnPair','Verify channel follow after pairing','boolean',true],['retryMinutes','Verification retry interval (minutes)','number',5],['blockUntilFollowed','Block bot commands until followed','boolean',true],['reminderText','Follow reminder message','textarea','Please follow our WhatsApp channel to use this bot.'],['announcementEnabled','Enable channel announcements','boolean',false]],
    'storage': [['warnAtPercent','Storage warning threshold (%)','number',80],['autoCleanup','Enable safe automatic cleanup','boolean',false],['cleanupDays','Temporary file retention (days)','number',1],['backupEnabled','Enable scheduled backups','boolean',false],['backupFrequency','Backup frequency','select','daily'],['backupRetention','Number of backups to retain','number',7],['notifyOnBackup','Notify owner after backup','boolean',true]],
    channels_unused: []
  };
  async function renderCatalogueCategory(host, id) {
    const saved = await categoryRequest('/api/admin/panel-catalogue');
    const current = saved[id] || {};
    const fields = catalogueFieldSets[id] || [
      ['enabled','Enable this category','boolean',false],
      ['adminOnly','Restrict to bot admins','boolean',false],
      ['premiumOnly','Premium users only','boolean',false],
      ['privateChats','Allow private chats','boolean',true],
      ['groupChats','Allow group chats','boolean',true],
      ['dailyLimit','Daily usage limit','number',100],
      ['cooldownSeconds','Per-user cooldown (seconds)','number',0],
      ['timeoutSeconds','Operation timeout (seconds)','number',30],
      ['responseTemplate','Default response template','textarea',''],
      ['customRules','Additional rules / notes','textarea','']
    ];
    const html = fields.map(([key,label,type,fallback]) => {
      const value = current[key] ?? fallback;
      if (type === 'boolean') return categoryField(key,label,!!value,'boolean');
      if (type === 'number') return categoryField(key,label,Number(value),'number');
      if (type === 'textarea') return categoryField(key,label,value,'textarea',true);
      if (type === 'select') {
        const choices = key === 'videoQuality' ? ['360p','480p','720p','1080p'] : key === 'audioQuality' ? ['low','medium','high'] : key === 'backupFrequency' ? ['hourly','daily','weekly'] : key === 'moderationAction' ? ['warn','delete','kick','ban'] : key === 'defaultRole' ? ['member','premium','admin'] : key === 'defaultMode' ? ['private','public'] : [];
        return '<label>' + esc(label) + '<select data-cat-key="' + esc(key) + '">' + choices.map(choice => '<option value="' + choice + '" ' + (value === choice ? 'selected' : '') + '>' + choice + '</option>').join('') + '</select></label>';
      }
      return categoryField(key,label,value,'text');
    }).join('');
    host.innerHTML = '<div class="settings-subgroup"><p class="settings-note">These are saved admin-panel controls. Existing bot features take effect only where the bot runtime already supports them; unsupported integrations require a separate implementation before their switches can activate behaviour.</p><div class="settings-fields">' + html + '</div><div class="settings-actions"><button type="button" data-cat-save-catalogue>💾 Save category settings</button><span data-cat-message role="status"></span></div></div>';
    host.querySelector('[data-cat-save-catalogue]')?.addEventListener('click', async () => {
      const patch = {};
      host.querySelectorAll('[data-cat-key]').forEach(el => {
        patch[el.dataset.catKey] = el.dataset.catType === 'boolean' ? el.value === 'true' : el.dataset.catType === 'number' ? Number(el.value) : el.value;
      });
      try {
        await categoryRequest('/api/admin/panel-catalogue', { method:'POST', body:JSON.stringify({ categoryId:id, settings:patch }) });
        categoryNotice(host,'Category settings saved ✓');
      } catch (err) { categoryNotice(host,err.message,true); }
    });
  }
  async function renderCategoryPage(id, host) {
    host.innerHTML = '<p class="muted-cell">Loading saved settings…</p>';
    try {
      if (id === 'identity') return await renderGlobalCategory(host, [
        ['botName','Bot display name','King Veedour MD'],['ownerName','Owner name',''],['ownerNumber','Owner WhatsApp number',''],['prefix','Default command prefix','.']
      ]);
      if (id === 'branding') return await renderGlobalCategory(host, [
        ['menuFooter','Menu footer text','🤖 {botName} 👑 • {prefix}menu','text',true,'Supports {botName} and {prefix}.']
      ]);
      if (id === 'general') return await renderSessionCategory(host, [
        ['mode','Command access mode','private','mode'],['maintenance','Maintenance mode',false,'boolean']
      ]);
      if (id === 'command-behaviour') return await renderSessionCategory(host, [
        ['prefix','Command prefix','.','text'],['mode','Command access mode','private','mode']
      ]);
      if (id === 'auto-read') return await renderSessionCategory(host, [
        ['autoRead','Automatically read incoming messages',false,'boolean'],['autoReact','Automatically react to messages',false,'boolean'],
        ['autoViewStatus','Automatically view WhatsApp statuses',false,'boolean'],['autoReactStatus','Automatically react to statuses',false,'boolean'],
        ['autoReactEmoji','Reaction emoji','⚡','text']
      ]);
      if (id === 'auto-reactions') return await renderSessionCategory(host, [
        ['autoReact','Automatically react to messages',false,'boolean'],['autoReactStatus','Automatically react to statuses',false,'boolean'],['autoReactEmoji','Reaction emoji','⚡','text']
      ]);
      if (id === 'auto-replies') return await renderSessionCategory(host, [
        ['autoReply','Automatic private-chat reply',false,'boolean'],['autoReplyText','Private-chat auto-reply text','','textarea',true]
      ]);
      if (id === 'message-templates') return await renderSessionCategory(host, [
        ['welcomeText','Welcome message','','textarea',true],['goodbyeText','Goodbye message','','textarea',true]
      ]);
      if (id === 'group-greetings') return await renderGroupCategory(host, [
        ['welcomeEnabled','Welcome new group members',false,'boolean'],['goodbyeEnabled','Send goodbye messages',false,'boolean'],
        ['welcomeText','Welcome message','','textarea',true],['goodbyeText','Goodbye message','','textarea',true]
      ]);
      if (id === 'link-protection') return await renderGroupCategory(host, [
        ['antilink','Anti-link protection',false,'boolean'],['approvedLinks','Approved link domains (comma separated)',[],'textarea',true]
      ]);
      if (id === 'anti-flood') return await renderGroupCategory(host, [
        ['antispam','Anti-spam protection',false,'boolean'],['slowmode','Slow mode seconds',0,'number']
      ]);
      if (id === 'blocked-words') return await renderGroupCategory(host, [
        ['antibadword','Blocked words filter',false,'boolean'],['badwords','Blocked words / phrases (comma separated)',[],'textarea',true]
      ]);
      if (id === 'mention-spam') return await renderGroupCategory(host, [
        ['antitag','Anti-tag / mention spam',false,'boolean']
      ]);
      if (id === 'group-safety') return await renderGroupCategory(host, [
        ['lockMedia','Lock member media',false,'boolean'],['rules','Group rules','','textarea',true]
      ]);
      if (id === 'public-limits') return await renderSecurityCategory(host, [
        ['maxSessions','Maximum WhatsApp sessions'],['pairCreateLimit','New pairing sessions per IP'],['pairCreateWindowMinutes','Pair creation window (minutes)']
      ]);
      if (id === 'ai-provider') {
        const data = await categoryRequest('/api/admin/integrations');
        host.innerHTML = '<div class="settings-subgroup"><div class="settings-fields">' +
          categoryField('model','OpenAI model',data.ai.model || 'gpt-4o-mini') +
          categoryField('apiKey','Replace OpenAI API key','','password',true,'Secret values are never displayed after saving.') +
          '</div><div class="settings-actions"><button type="button" data-cat-save-ai>💾 Save AI settings</button><span data-cat-message role="status"></span></div></div>';
        host.querySelector('[data-cat-save-ai]')?.addEventListener('click', async () => {
          const patch = { model: host.querySelector('[data-cat-key="model"]').value };
          const key = host.querySelector('[data-cat-key="apiKey"]').value;
          if (key) patch.apiKey = key;
          try { await categoryRequest('/api/admin/integrations', { method: 'POST', body: JSON.stringify(patch) }); categoryNotice(host, 'AI settings saved securely ✓'); }
          catch (err) { categoryNotice(host, err.message, true); }
        });
        return;
      }
      if (id === 'menu-picture') return await renderCatalogueCategory(host, id);
      if (id === 'owner-whatsapp') return await renderCatalogueCategory(host, id);
      if (id === 'group-management') return await renderCatalogueCategory(host, id);
      if (id === 'logging' || id === 'notifications') return await renderCatalogueCategory(host, id);
      if (id === 'user-management' || id === 'admin-access') return await renderCatalogueCategory(host, id);
      if (id === 'command-permissions') return await renderCatalogueCategory(host, id);
      if (id === 'connection-recovery') return await renderCatalogueCategory(host, id);
      if (id === 'server-management') return await renderCatalogueCategory(host, id);
      if (id === 'analytics') return await renderCatalogueCategory(host, id);
      if (id === 'storage') return await renderCatalogueCategory(host, id);
      if (id === 'system-backups' || id === 'configuration-backups') return await renderCatalogueCategory(host, id);
      if (id === 'troubleshooting') return await renderCatalogueCategory(host, id);
      if (id === 'scheduled') return await renderScheduledCategory(host);
      return await renderCatalogueCategory(host, id);
    } catch (err) {
      host.innerHTML = '<div class="settings-subgroup"><p class="error-text">Could not load this category: ' + esc(err.message) + '</p><button type="button" data-cat-retry>↻ Retry</button></div>';
      host.querySelector('[data-cat-retry]')?.addEventListener('click', () => renderCategoryPage(id, host));
    }
  }
  function installSettingsCategories() {
    const nav = document.querySelector('.sidebar nav');
    if (!nav || nav.dataset.categoryPagesReady === 'true') return;
    nav.dataset.categoryPagesReady = 'true';
    const settingsLink = nav.querySelector('a[data-section="settings"]');
    if (settingsLink) settingsLink.remove();
    const logout = nav.querySelector('#logoutLink');
    const makeSlug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const nativeIds = {
      'Bot Identity':'identity','Menu & Branding':'branding','General Behaviour':'general','Command Management':'command-behaviour','Admin Permissions':'admin-access',
      'WhatsApp Connections':'owner-whatsapp','Auto Messaging':'auto-replies','Read & Reactions':'auto-read','Broadcast Management':'broadcast','Scheduler & Automation':'scheduled',
      'Group Management':'group-management','Security & Protection':'group-safety','Link Protection':'link-protection','Blocked Words':'blocked-words','Mention & Tag Protection':'mention-spam',
      'User Management':'user-management','Premium & VIP':'premium','Command Permissions':'command-permissions','Call Management':'calls','Language Settings':'languages',
      'Downloader Settings':'downloader','Media Tools':'media-tools','Fun & Entertainment':'entertainment','Business & Commerce':'commerce','Reactions & Presence':'presence',
      'AI & Integrations':'ai-provider','Plugins & Modules':'modules','Channel Management':'channels','Server Management':'server-management','Storage, Backups & Logs':'storage'
    };
    categoryGroups.forEach((group, gi) => {
      const wrapper = document.createElement('details');
      wrapper.className = 'sidebar-category-group';
      wrapper.open = true;
      const summary = document.createElement('summary');
      summary.textContent = group.title;
      wrapper.appendChild(summary);
      const list = document.createElement('div');
      list.className = 'sidebar-category-links';
      group.items.forEach((item, i) => {
        const slug = 'category-' + gi + '-' + i + '-' + makeSlug(item[0]);
        const sectionId = 'sec-' + slug;
        const icon = item[0].split(' ')[0];
        const title = item[0].replace(/^\S+\s*/, '');
        const categoryId = nativeIds[title] || nativeIds[item[0].replace(/^\S+\s*/, '')] || 'unknown';
        const link = document.createElement('a');
        link.href = '#' + sectionId;
        link.dataset.section = slug;
        link.className = 'sidebar-category-link';
        link.innerHTML = '<span class="sidebar-category-icon">' + esc(icon) + '</span><span>' + esc(title) + '</span>';
        link.addEventListener('click', event => {
          event.preventDefault();
          if (typeof window.showSection === 'function') window.showSection(slug);
          else {
            document.querySelectorAll('.section').forEach(section => section.classList.remove('active'));
            document.getElementById(sectionId)?.classList.add('active');
          }
          const pageHost = document.getElementById(sectionId)?.querySelector('[data-category-content]');
          if (pageHost && pageHost.dataset.loaded !== 'true') {
            pageHost.dataset.loaded = 'true';
            renderCategoryPage(categoryId, pageHost).catch(err => { pageHost.dataset.loaded = 'false'; pageHost.textContent = err.message; });
          }
        });
        list.appendChild(link);
        if (!document.getElementById(sectionId)) {
          const page = document.createElement('section');
          page.id = sectionId;
          page.className = 'section category-standalone-page';
          page.innerHTML = '<div class="section-heading"><div><p class="eyebrow">' + esc(group.title) + '</p><h2>' + esc(item[0]) + '</h2></div><span class="section-tag">SETTINGS</span></div>' +
            '<p class="section-lead">' + esc(item[1]) + '</p><div class="category-page-content" data-category-content data-category-id="' + esc(categoryId) + '"><p class="muted-cell">Select this category to load its settings.</p></div>';
          document.querySelector('main.main')?.appendChild(page);
        }
      });
      wrapper.appendChild(list);
      if (logout) nav.insertBefore(wrapper, logout);
      else nav.appendChild(wrapper);
    });
  }
  function hookSettings() {
    if (typeof window.loadSettings !== 'function' || window.loadSettings.__upgradeWrapped) return;
    const original = window.loadSettings;
    const wrapped = async function() {
      const result = await original.apply(this, arguments);
      installSettingsCategories();
      return result;
    };
    wrapped.__upgradeWrapped = true;
    window.loadSettings = wrapped;
    original().then(installSettingsCategories).catch(() => {});
  }
  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-panel-go]');
    if (btn) { e.preventDefault(); go(btn.dataset.panelGo); }
  });
  hookSettings();
  installSettingsCategories();
  renderDashboard();
  window.addEventListener('load', () => { hookSettings(); renderDashboard(); });
  setInterval(renderDashboard, 15000);
  const settingsRoot = document.getElementById('settingsForm');
  if (settingsRoot) new MutationObserver(installSettingsCategories).observe(settingsRoot, { childList: true, subtree: true });
})();
