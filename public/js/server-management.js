(function () {
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let servers = [];

  async function api(url, options = {}) {
    const response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Request failed (' + response.status + ').');
    return data;
  }

  function duration(ms) {
    const seconds = Math.max(0, Math.floor(Number(ms || 0) / 1000));
    return Math.floor(seconds / 3600) + 'h ' + Math.floor((seconds % 3600) / 60) + 'm';
  }

  function render(data) {
    servers = Array.isArray(data.servers) ? data.servers : [];
    const total = servers.reduce((sum, server) => sum + Number(server.totalSessions || 0), 0);
    const connected = servers.reduce((sum, server) => sum + Number(server.connectedSessions || 0), 0);
    $('serverSummary').innerHTML = [
      ['🖥️ Servers', servers.length],
      ['📱 Paired users', total],
      ['🟢 Connected', connected],
      ['🔴 Offline servers', servers.filter(server => !server.online).length]
    ].map(([label, value]) => '<div class="stat-card"><div class="label">' + esc(label) + '</div><div class="value">' + esc(value) + '</div></div>').join('');

    $('serverCards').innerHTML = servers.map(server => {
      const online = !!server.online;
      const serviceConfigured = data.controlsConfigured;
      return '<article class="server-card">' +
        '<h3>' + esc(server.name || server.id) + '</h3>' +
        '<div class="' + (online ? 'server-online' : 'server-offline') + '"><strong>● ' + (online ? 'ONLINE' : 'OFFLINE') + '</strong></div>' +
        '<p class="server-meta">Role: ' + esc(server.role || 'server') +
        '<br>Uptime: ' + (online ? esc(duration(server.uptimeMs)) : '—') +
        '<br>WhatsApp users: ' + Number(server.totalSessions || 0) + ' / ' + Number(server.maxSessions || 0) +
        '<br>Connected: ' + Number(server.connectedSessions || 0) +
        '<br>Persistent storage: ' + (server.storage ? esc(server.storage.usedMB) + ' MB / ' + esc(server.storage.totalMB) + ' MB (' + esc(server.storage.percentUsed) + '% used)' : '—') +
        '<br>Registered bot profiles: ' + Number(server.registeredUsers || 0) + '</p>' +
        '<div class="server-actions">' +
        '<button type="button" class="server-restart" data-server="' + esc(server.id) + '" ' + (!serviceConfigured ? 'disabled title="Railway control is not configured"' : '') + '>↻ Restart</button>' +
        '<button type="button" class="server-stop secondary" data-server="' + esc(server.id) + '" ' + (!serviceConfigured ? 'disabled title="Railway control is not configured"' : '') + '>■ Stop</button>' +
        '</div></article>';
    }).join('');

    const rows = servers.flatMap(server => (server.users || []).map(user => ({ ...user, serverName: server.name || server.id, online: server.online })));
    $('serverUsersBody').innerHTML = rows.length ? rows.map(user => {
      const number = user.phoneNumber ? '+' + user.phoneNumber : '(pairing pending)';
      const state = String(user.state || 'UNKNOWN').toLowerCase().replace(/[^a-z_]/g, '');
      return '<tr><td>' + esc(user.serverName) + '</td><td><strong>' + esc(number) + '</strong><div class="muted-cell">' + esc(user.label || '') + '</div></td>' +
        '<td><span class="muted-cell">' + esc(user.sessionId) + '</span></td>' +
        '<td><span class="status-pill status-' + state + '">' + esc(user.state || 'UNKNOWN') + '</span></td>' +
        '<td><button type="button" class="server-user-logout secondary" data-id="' + esc(user.sessionId) + '" style="width:auto;padding:7px 10px">Log out</button> ' +
        '<button type="button" class="server-user-remove secondary" data-id="' + esc(user.sessionId) + '" style="width:auto;padding:7px 10px">Remove</button></td></tr>';
    }).join('') : '<tr><td colspan="5" class="muted-cell">No paired WhatsApp users are currently visible. Check the worker-server configuration and refresh.</td></tr>';

    $('serverCards').querySelectorAll('.server-restart').forEach(button => button.addEventListener('click', () => runServerAction(button, 'restart')));
    $('serverCards').querySelectorAll('.server-stop').forEach(button => button.addEventListener('click', () => runServerAction(button, 'stop')));
    $('serverUsersBody').querySelectorAll('.server-user-logout').forEach(button => button.addEventListener('click', () => runSessionAction(button, 'logout')));
    $('serverUsersBody').querySelectorAll('.server-user-remove').forEach(button => button.addEventListener('click', () => runSessionAction(button, 'remove')));
  }

  async function loadServers() {
    $('serverControlMsg').textContent = 'Refreshing servers…';
    try {
      const data = await api('/api/admin/servers');
      render(data);
      $('serverControlMsg').textContent = data.controlsConfigured
        ? 'Server controls are configured. Enter the control key to use them.'
        : 'Monitoring is available. Add Railway API and server-control variables on Server 1 to enable restart/stop.';
    } catch (error) {
      $('serverControlMsg').textContent = error.message;
    }
  }

  async function runServerAction(button, action) {
    const server = servers.find(item => item.id === button.dataset.server);
    const key = $('serverControlKey').value;
    if (!key) { $('serverControlMsg').textContent = 'Enter your server control key first.'; return; }
    if (!confirm(action === 'stop'
      ? 'Stop ' + (server?.name || button.dataset.server) + '? The bot on that server will go offline.'
      : 'Restart ' + (server?.name || button.dataset.server) + '? WhatsApp connections on that server may briefly disconnect.')) return;
    button.disabled = true;
    try {
      const result = await api('/api/admin/servers/' + encodeURIComponent(button.dataset.server) + '/action', {
        method: 'POST', headers: { 'x-server-control-key': key }, body: JSON.stringify({ action })
      });
      $('serverControlMsg').textContent = result.action + ' request sent for ' + result.serverId + '. Refresh in a few seconds.';
      setTimeout(loadServers, 4000);
    } catch (error) {
      $('serverControlMsg').textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  async function runSessionAction(button, action) {
    const id = button.dataset.id;
    if (action === 'remove' && !confirm('Remove this WhatsApp session? It will need to be paired again.')) return;
    button.disabled = true;
    try {
      const response = await fetch('/api/sessions/' + encodeURIComponent(id) + (action === 'logout' ? '/logout' : ''), {
        method: action === 'logout' ? 'POST' : 'DELETE'
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not manage this session.');
      await loadServers();
      if (typeof window.loadWhatsapp === 'function') await window.loadWhatsapp();
    } catch (error) {
      $('serverControlMsg').textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  $('refreshServersBtn')?.addEventListener('click', loadServers);
  $('clearServerControlKey')?.addEventListener('click', () => {
    $('serverControlKey').value = '';
    $('serverControlMsg').textContent = 'Control key cleared from this page.';
  });
  window.loadServerManagement = loadServers;
  document.addEventListener('click', event => {
    const link = event.target.closest('[data-section="servers"]');
    if (link) loadServers();
  });
})();
