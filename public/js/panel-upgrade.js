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
    else if (section === 'settings') document.querySelector('.sidebar-category-link')?.click();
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
    { title: 'Bot identity & appearance', items: [
      ['👑 Bot Identity','Bot name, owner details and command prefix','identity'],
      ['💬 Reply Branding & Links','Reply footer, branded messages and useful links','identity'],
      ['🖼️ Menu Picture','Upload and manage the WhatsApp .menu image','picture'],
      ['⚙️ General Behaviour','Default bot behaviour and operating mode','command'],
      ['⌨️ Command Behaviour','Prefix, public/private mode and command controls','command']
    ]},
    { title: 'WhatsApp & messaging automation', items: [
      ['📱 Owner WhatsApp Connection','Owner account connection and status','whatsapp'],
      ['👁️ Auto Read & Reactions','Read receipts, status viewing and reactions','automation'],
      ['🤖 Auto Replies','Automatic replies and response templates','automation'],
      ['📨 Message Templates','Reusable message and reply templates','templates'],
      ['📝 Command & Message Logging','Command records and message activity','logs'],
      ['⏰ Scheduled Messages','Scheduled message category — configuration later','future'],
      ['🔔 Notification Center','Admin notifications and alerts','logs']
    ]},
    { title: 'Groups & community protection', items: [
      ['👋 Group Greetings & Rules','Welcome, goodbye and group rule messages','templates'],
      ['👥 Group Management','Group tools and administration','groups'],
      ['🔗 Link Protection','Group link protection settings','moderation'],
      ['🌊 Anti-Flood Protection','Anti-flood category — configuration later','future'],
      ['🚫 Blocked Words Filter','Blocked words category — configuration later','future'],
      ['📣 Mention Spam Protection','Mention spam category — configuration later','future'],
      ['🛡️ Group Safety','Available group safety controls','moderation']
    ]},
    { title: 'Users, access & sessions', items: [
      ['👤 User Management','Paired users and user records','users'],
      ['🔐 Admin Access','Admin accounts and access management','users'],
      ['🔑 Command Permissions','Control who can use bot commands','policies'],
      ['🌐 Public Session Limits','Public pairing and session limits','security'],
      ['🔄 Connection Recovery','Connection recovery category — configuration later','future']
    ]},
    { title: 'Servers, storage & maintenance', items: [
      ['🖥️ Server Management','Server health and service overview','servers'],
      ['📊 Analytics & Reports','Usage statistics and reports','overview'],
      ['📜 Logs','System and bot activity logs','logs'],
      ['🧹 Storage & Cleanup','Persistent files and storage cleanup','storage'],
      ['💾 System & Backups','Backup and restore tools','backup'],
      ['🧰 Troubleshooting','Diagnostics and system checks','troubleshooting']
    ]},
    { title: 'Integrations & advanced tools', items: [
      ['🧠 AI Provider Configuration','AI provider category — configuration later','integrations'],
      ['🔗 Webhook Integrations','Webhook category — configuration later','integrations'],
      ['🧩 Modules & Plugins','Optional bot modules and plugins','plugins'],
      ['✈️ Telegram Bot Settings','Telegram integration category — configuration later','future'],
      ['⚙️ Configuration Backups','Configuration backup and restore','backup']
    ]}
  ];
  function installSettingsCategories() {
    const nav = document.querySelector('.sidebar nav');
    if (!nav || nav.dataset.categoryPagesReady === 'true') return;
    nav.dataset.categoryPagesReady = 'true';

    // Keep the existing core menu, but make each new category a real sidebar
    // destination with its own independent page. All Settings remains available
    // as a legacy configuration page but is not the container for this directory.
    const settingsLink = nav.querySelector('a[data-section="settings"]');
    if (settingsLink) settingsLink.remove();
    const logout = nav.querySelector('#logoutLink');
    const makeSlug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const escapeAttr = (text) => esc(text).replace(/"/g, '&quot;');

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
        const link = document.createElement('a');
        link.href = '#' + sectionId;
        link.dataset.section = slug;
        link.className = 'sidebar-category-link';
        link.innerHTML = '<span class="sidebar-category-icon">' + escapeAttr(item[0].split(' ')[0]) + '</span><span>' + escapeAttr(item[0].replace(/^\S+\s*/, '')) + '</span>';
        link.addEventListener('click', (event) => {
          event.preventDefault();
          if (typeof window.showSection === 'function') window.showSection(slug);
          else {
            document.querySelectorAll('.section').forEach(section => section.classList.remove('active'));
            document.getElementById(sectionId)?.classList.add('active');
          }
        });
        list.appendChild(link);

        if (!document.getElementById(sectionId)) {
          const page = document.createElement('section');
          page.id = sectionId;
          page.className = 'section category-standalone-page';
          page.innerHTML =
            '<div class="section-heading"><div><p class="eyebrow">' + escapeAttr(group.title) + '</p><h2>' + escapeAttr(item[0]) + '</h2></div><span class="section-tag">CATEGORY PAGE</span></div>' +
            '<p class="section-lead">' + escapeAttr(item[1]) + '</p>' +
            '<div class="category-page-card"><div class="category-page-icon">' + escapeAttr(item[0].split(' ')[0]) + '</div><div><h3>' + escapeAttr(item[0].replace(/^\S+\s*/, '')) + '</h3><p>This category now has its own page in the admin sidebar. Its individual controls and save actions will be configured in the next stage.</p><span>PAGE CREATED · CONFIGURATION NEXT</span></div></div>';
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
  renderDashboard();
  window.addEventListener('load', () => { hookSettings(); renderDashboard(); });
  setInterval(renderDashboard, 15000);
  const settingsRoot = document.getElementById('settingsForm');
  if (settingsRoot) new MutationObserver(installSettingsCategories).observe(settingsRoot, { childList: true, subtree: true });
})();
