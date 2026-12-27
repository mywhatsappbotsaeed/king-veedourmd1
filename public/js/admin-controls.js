(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const api = async (url, options = {}) => {
    const res = await fetch(url, {
      ...options,
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Request failed.');
    return data;
  };

  let users = [];
  let groups = [];
  let commands = [];
  let selectedGroup = '';

  async function loadUsers() {
    users = await api('/api/admin/users');
    renderUsers();
  }
  function renderUsers() {
    const query = ($('adminUserSearch')?.value || '').toLowerCase().trim();
    const rows = users.filter(u => u.userId.toLowerCase().includes(query));
    $('adminUsersBody').innerHTML = rows.length ? rows.map(u => {
      const days = u.premiumUntil > Date.now() ? Math.ceil((u.premiumUntil - Date.now()) / 86400000) : 0;
      return '<tr><td><strong>' + esc(u.userId) + '</strong></td><td>' + Number(u.commandsUsed || 0) + '</td>' +
        '<td><select data-role="' + esc(u.userId) + '"><option value="member" ' + (u.role === 'member' ? 'selected' : '') + '>Member</option><option value="premium" ' + (u.role === 'premium' ? 'selected' : '') + '>Premium</option><option value="admin" ' + (u.role === 'admin' ? 'selected' : '') + '>Admin</option></select></td>' +
        '<td><input type="number" min="0" max="3650" value="' + days + '" data-premium="' + esc(u.userId) + '" style="width:90px" /></td>' +
        '<td><input type="number" min="0" max="10000" value="' + Number(u.dailyLimit || 0) + '" data-daily-limit="' + esc(u.userId) + '" style="width:90px" /></td>' +
        '<td><input type="checkbox" data-banned="' + esc(u.userId) + '" ' + (u.banned ? 'checked' : '') + ' aria-label="Ban user" /></td>' +
        '<td><button data-save-user="' + esc(u.userId) + '" style="width:auto">Save</button></td></tr>';
    }).join('') : '<tr><td colspan="7" class="muted-cell">No users recorded yet. Users appear after they use a bot command.</td></tr>';
    $('adminUsersBody').querySelectorAll('[data-save-user]').forEach(btn => btn.addEventListener('click', async () => {
      const id = btn.dataset.saveUser;
      const rowControls = [...$('adminUsersBody').querySelectorAll('[data-role]')].find(el => el.dataset.role === id);
      const role = rowControls.value;
      const premiumDays = Number([...$('adminUsersBody').querySelectorAll('[data-premium]')].find(el => el.dataset.premium === id).value);
      const banned = [...$('adminUsersBody').querySelectorAll('[data-banned]')].find(el => el.dataset.banned === id).checked;
      const dailyLimit = Number([...$('adminUsersBody').querySelectorAll('[data-daily-limit]')].find(el => el.dataset.dailyLimit === id).value);
      btn.disabled = true;
      try {
        await api('/api/admin/users/' + encodeURIComponent(id), { method: 'POST', body: JSON.stringify({ role, premiumDays, dailyLimit, banned }) });
        await loadUsers();
      } catch (err) { alert(err.message); }
      finally { btn.disabled = false; }
    }));
  }

  async function loadGroups() {
    groups = await api('/api/admin/groups');
    const select = $('adminGroupSelect');
    const previous = selectedGroup;
    select.innerHTML = groups.length
      ? groups.map(g => '<option value="' + esc(g.groupId) + '">' + esc(g.groupId) + '</option>').join('')
      : '<option value="">No configured groups</option>';
    selectedGroup = groups.some(g => g.groupId === previous) ? previous : (groups[0]?.groupId || '');
    select.value = selectedGroup;
    renderGroupEditor();
  }
  function renderGroupEditor() {
    const g = groups.find(x => x.groupId === selectedGroup);
    const host = $('adminGroupEditor');
    if (!g) { host.innerHTML = '<p class="muted-cell">No configured groups. Group settings appear after a group has saved rules or moderation settings.</p>'; return; }
    const check = (key, label) => '<label><input type="checkbox" data-group-flag="' + key + '" ' + (g[key] ? 'checked' : '') + ' /> ' + label + '</label>';
    host.innerHTML = '<h4>Moderation controls</h4><div class="settings-fields">' +
      check('antilink','Anti-link') + check('antispam','Anti-spam') + check('antitag','Anti-tag') +
      check('antibadword','Blocked words') + check('lockMedia','Lock member media') + check('welcomeEnabled','Welcome new members') + check('goodbyeEnabled','Goodbye messages') +
      '<label>Slow mode seconds<input type="number" id="groupSlowmode" min="0" max="300" value="' + Number(g.slowmode || 0) + '" /></label>' +
      '<label class="wide">Group rules<textarea id="groupRules" rows="3" maxlength="2500">' + esc(g.rules || '') + '</textarea></label>' +
      '<label class="wide">Welcome template<textarea id="groupWelcomeText" rows="2" maxlength="500">' + esc(g.welcomeText || 'Welcome {user}! 🎉') + '</textarea></label>' +
      '<label class="wide">Goodbye template<textarea id="groupGoodbyeText" rows="2" maxlength="500">' + esc(g.goodbyeText || '{user} has left the group.') + '</textarea></label>' +
      '<label class="wide">Blocked words / phrases (comma separated)<textarea id="groupBadwords" rows="2">' + esc((g.badwords || []).join(', ')) + '</textarea></label>' +
      '<label class="wide">Approved link domains (comma separated)<textarea id="groupApprovedLinks" rows="2">' + esc((g.approvedLinks || []).join(', ')) + '</textarea></label>' +
      '</div><p class="settings-note">Members who are group admins are exempt from filters that use admin checks. Group changes are stored locally.</p>';
  }
  async function saveGroup() {
    if (!selectedGroup) return;
    const patch = {};
    document.querySelectorAll('[data-group-flag]').forEach(el => patch[el.dataset.groupFlag] = el.checked);
    patch.slowmode = Number($('groupSlowmode').value);
    patch.rules = $('groupRules').value;
    patch.welcomeText = $('groupWelcomeText').value;
    patch.goodbyeText = $('groupGoodbyeText').value;
    patch.badwords = $('groupBadwords').value.split(',').map(x => x.trim()).filter(Boolean);
    patch.approvedLinks = $('groupApprovedLinks').value.split(',').map(x => x.trim()).filter(Boolean);
    try {
      await api('/api/admin/groups/' + encodeURIComponent(selectedGroup), { method: 'POST', body: JSON.stringify(patch) });
      $('adminGroupMsg').textContent = 'Group settings saved ✓';
      await loadGroups();
    } catch (err) { $('adminGroupMsg').textContent = err.message; }
  }

  async function loadPolicies() {
    commands = await api('/api/commands');
    const select = $('policyCommandSelect');
    const current = select.value;
    select.innerHTML = commands.map(c => '<option value="' + esc(c.name) + '">.' + esc(c.name) + ' — ' + esc(c.category) + '</option>').join('');
    if (commands.some(c => c.name === current)) select.value = current;
    renderPolicy();
  }
  function renderPolicy() {
    const command = commands.find(c => c.name === $('policyCommandSelect').value);
    const p = command?.policy || { allowedRoles: ['member','premium','admin'], cooldownSeconds: 0 };
    $('policyMember').checked = p.allowedRoles.includes('member');
    $('policyPremium').checked = p.allowedRoles.includes('premium');
    $('policyAdmin').checked = p.allowedRoles.includes('admin');
    $('policyCooldown').value = p.cooldownSeconds || 0;
  }
  async function savePolicy() {
    const name = $('policyCommandSelect').value;
    const allowedRoles = [];
    if ($('policyMember').checked) allowedRoles.push('member');
    if ($('policyPremium').checked) allowedRoles.push('premium');
    if ($('policyAdmin').checked) allowedRoles.push('admin');
    const cooldownSeconds = Number($('policyCooldown').value);
    try {
      const policy = await api('/api/commands/' + encodeURIComponent(name) + '/policy', {
        method: 'POST', body: JSON.stringify({ allowedRoles, cooldownSeconds })
      });
      const item = commands.find(c => c.name === name);
      item.policy = policy;
      $('policyMsg').textContent = 'Command policy saved ✓';
    } catch (err) { $('policyMsg').textContent = err.message; }
  }

  async function loadIntegrations() {
    const data = await api('/api/admin/integrations');
    $('aiModelInput').value = data.ai.model;
    const cards = [{ name: 'OpenAI', configured: data.ai.configured, detail: 'AI commands · ' + data.ai.model + ' · ' + data.ai.keySource }, ...data.integrations.map(x => ({ name: x.name, configured: x.configured, detail: x.setting }))];
    $('aiStatusCards').innerHTML = cards.map(x => '<div class="stat-card"><div class="label">' + esc(x.name) + '</div><div class="value">' + (x.configured ? 'Configured' : 'Not configured') + '</div><div class="muted-cell">' + esc(x.detail) + '</div></div>').join('');
  }
  async function saveAiModel() {
    const patch = { model: $('aiModelInput').value.trim() };
    if ($('aiKeyInput').value) patch.apiKey = $('aiKeyInput').value;
    try {
      await api('/api/admin/integrations', { method: 'POST', body: JSON.stringify(patch) });
      $('aiKeyInput').value = '';
      $('aiModelMsg').textContent = 'AI settings saved securely ✓';
      await loadIntegrations();
    } catch (err) { $('aiModelMsg').textContent = err.message; }
  }
  async function clearAiKey() {
    try {
      await api('/api/admin/integrations', { method: 'POST', body: JSON.stringify({ clearApiKey: true }) });
      $('aiModelMsg').textContent = 'Stored OpenAI key cleared ✓';
      await loadIntegrations();
    } catch (err) { $('aiModelMsg').textContent = err.message; }
  }

  const securityFields = [
    ['maxSessions','Maximum WhatsApp sessions',1,500],
    ['loginMaxAttempts','Login attempts per IP',1,30],
    ['loginWindowMinutes','Login rate-limit window (minutes)',1,1440],
    ['pairCreateLimit','New pairing sessions per IP',1,100],
    ['pairCreateWindowMinutes','Pair creation window (minutes)',1,1440],
    ['pairCodeLimit','Pairing-code requests per IP',1,30],
    ['pairCodeWindowMinutes','Pairing-code window (minutes)',1,1440]
  ];
  async function loadSecurity() {
    const data = await api('/api/admin/security');
    $('securityFields').innerHTML = securityFields.map(([key,label,min,max]) =>
      '<label>' + label + '<input type="number" id="security-' + key + '" min="' + min + '" max="' + max + '" value="' + Number(data[key]) + '" /></label>'
    ).join('');
    await loadAudit();
  }
  async function saveSecurity() {
    const patch = {};
    securityFields.forEach(([key]) => patch[key] = Number($('security-' + key).value));
    try {
      await api('/api/admin/security', { method: 'POST', body: JSON.stringify(patch) });
      $('securityMsg').textContent = 'Security settings saved ✓';
      await loadAudit();
    } catch (err) { $('securityMsg').textContent = err.message; }
  }
  async function loadAudit() {
    const logs = await api('/api/admin/audit?limit=150');
    $('auditBody').innerHTML = logs.length ? logs.map(l => '<tr><td>' + esc(new Date(l.time).toLocaleString()) + '</td><td>' + esc(l.type) + '</td><td>' + esc(l.message) + '</td></tr>').join('') : '<tr><td colspan="3" class="muted-cell">No audit events recorded.</td></tr>';
  }
  async function loadPlugins() {
    const plugins = await api('/api/admin/plugins');
    $('pluginsBody').innerHTML = plugins.map(p => '<tr><td><strong>' + esc(p.name) + '</strong></td><td>' + (p.installed ? '<span class="status-pill status-connected">Installed</span>' : 'Unavailable') + '</td><td>' + p.commandCount + '</td><td>' + p.enabledCount + '</td></tr>').join('');
  }

  window.loadAdminControls = async function() {
    try {
      await Promise.all([loadUsers(), loadGroups(), loadPolicies(), loadIntegrations(), loadSecurity(), loadPlugins()]);
    } catch (err) {
      console.error('Admin controls could not load:', err);
    }
  };
  $('adminUserSearch')?.addEventListener('input', renderUsers);
  $('refreshAdminUsers')?.addEventListener('click', loadUsers);
  $('adminGroupSelect')?.addEventListener('change', e => { selectedGroup = e.target.value; renderGroupEditor(); });
  $('addAdminGroup')?.addEventListener('click', async () => {
    const groupId = $('newAdminGroupId').value.trim();
    try {
      await api('/api/admin/groups', { method: 'POST', body: JSON.stringify({ groupId }) });
      $('newAdminGroupId').value = '';
      await loadGroups();
      $('adminGroupMsg').textContent = 'Group added ✓';
    } catch (err) { $('adminGroupMsg').textContent = err.message; }
  });
  $('saveAdminGroup')?.addEventListener('click', saveGroup);
  $('policyCommandSelect')?.addEventListener('change', renderPolicy);
  $('saveCommandPolicy')?.addEventListener('click', savePolicy);
  $('saveAiModel')?.addEventListener('click', saveAiModel);
  $('clearAiKey')?.addEventListener('click', clearAiKey);
  $('saveSecuritySettings')?.addEventListener('click', saveSecurity);
})();
