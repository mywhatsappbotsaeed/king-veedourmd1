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

  const categoryItems = [
    { label: '👑 Bot Identity', target: 'identity', detail: 'Bot name, owner details and prefix' },
    { label: '⚙️ General Behaviour', target: 'command', detail: 'Per-number command mode and maintenance' },
    { label: '💬 Reply Branding & Links', target: 'identity', detail: 'Menu footer and bot identity branding' },
    { label: '🖼️ Menu Picture', target: 'picture', detail: 'Upload or remove the .menu image' },
    { label: '⌨️ Command Behaviour', target: 'command', detail: 'Prefix, private/public mode and maintenance' },
    { label: '👁️ Auto Read & Reactions', target: 'automation', detail: 'Read receipts, reactions and status actions' },
    { label: '🤖 Auto Replies', target: 'automation', detail: 'Private-chat auto-reply and response text' },
    { label: '👋 Group Greetings & Rules', target: 'templates', detail: 'Welcome and goodbye message templates' },
    { label: '🔗 Link Protection', target: 'moderation', detail: 'Anti-link protection for the selected number' },
    { label: '👥 Public Session Limits', target: 'security', detail: 'Maximum sessions and pairing rate limits' },
    { label: '📜 Command & Message Logging', target: 'logs', detail: 'Recorded bot activity and audit events' },
    { label: '🧹 Storage & Cleanup', target: 'storage', detail: 'Persistent files and safe cleanup options' }
  ];
  function installSettingsCategories() {
    const root = document.getElementById('settingsForm');
    if (!root || root.dataset.categoryIndex === 'ready') return;
    const groups = [...root.querySelectorAll('.settings-group')];
    if (!groups.length) return;
    root.dataset.categoryIndex = 'ready';
    const identity = groups.find(g => /Bot identity/i.test(g.querySelector('summary')?.textContent || ''));
    const session = groups.find(g => /Session settings/i.test(g.querySelector('summary')?.textContent || ''));
    const findSub = (pattern) => session && [...session.querySelectorAll('.settings-subgroup')].find(g => pattern.test(g.querySelector('h4')?.textContent || ''));
    const targets = {
      identity, command: findSub(/Command controls/i), automation: findSub(/Message automation/i),
      moderation: findSub(/Group safety/i), templates: findSub(/Group message templates/i),
      picture: document.querySelector('.picture-card'), security: document.getElementById('sec-security'),
      logs: document.getElementById('sec-logs'), storage: document.getElementById('sec-storage')
    };
    const nav = document.createElement('div');
    nav.className = 'upgrade-category-grid';
    nav.innerHTML = categoryItems.map((item, i) => '<button type="button" class="upgrade-category" data-category-target="' + item.target + '"><strong>' + item.label + '</strong><small>' + item.detail + '</small></button>').join('');
    root.insertBefore(nav, root.firstChild);
    nav.querySelectorAll('[data-category-target]').forEach(btn => btn.addEventListener('click', () => {
      const target = targets[btn.dataset.categoryTarget];
      if (target) {
        if (target.id && target.id.startsWith('sec-')) {
          go(target.id.slice(4));
          return;
        }
        if (target.tagName === 'DETAILS') target.open = true;
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else go(btn.dataset.categoryTarget);
    }));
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
  renderDashboard();
  window.addEventListener('load', () => { hookSettings(); renderDashboard(); });
  setInterval(renderDashboard, 15000);
  const settingsRoot = document.getElementById('settingsForm');
  if (settingsRoot) new MutationObserver(installSettingsCategories).observe(settingsRoot, { childList: true, subtree: true });
})();
