(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const checks = [
    { key:'health', label:'Bot health', url:'/api/health', help:'The web process is responding. If this fails, inspect Railway deployment status and runtime logs.' },
    { key:'overview', label:'Dashboard data', url:'/api/overview', help:'The dashboard can read live bot statistics. If this fails, sign in again and inspect Activity Logs.' },
    { key:'sessions', label:'WhatsApp sessions', url:'/api/sessions', help:'The session list is reachable. A disconnected number can be checked in WhatsApp Connections and paired again if needed.' },
    { key:'storage', label:'Persistent storage', url:'/api/storage', help:'Storage usage is readable. If space is high, review Storage Cleanup; authentication and paired-session files are protected.' },
    { key:'servers', label:'Server monitoring', url:'/api/admin/servers', help:'The central server monitor is reachable. If a worker is offline, review Server Management before using Restart.' },
    { key:'logs', label:'Activity logs', url:'/api/logs?limit=5', help:'The log service is reachable. Open Activity Logs to inspect recent errors and connection events.' }
  ];
  function render(results) {
    const passed = results.filter(x => x.ok).length;
    $('diagnosticSummary').innerHTML = [
      ['Checks passed', passed + ' / ' + results.length],
      ['Needs attention', results.length - passed],
      ['Last checked', new Date().toLocaleTimeString()]
    ].map(([label,value]) => '<div class="stat-card"><div class="label">' + esc(label) + '</div><div class="value">' + esc(value) + '</div></div>').join('');
    $('diagnosticResults').innerHTML = results.map(item =>
      '<div class="settings-subgroup"><h4>' + (item.ok ? '🟢 ' : '🔴 ') + esc(item.label) + ' — ' + (item.ok ? 'Healthy' : 'Needs attention') + '</h4>' +
      '<p class="settings-note">' + esc(item.detail) + '</p><p class="settings-note">' + esc(item.help) + '</p></div>'
    ).join('');
  }
  async function run() {
    const button = $('runDiagnosticsBtn');
    button.disabled = true;
    button.textContent = 'Checking…';
    $('diagnosticResults').innerHTML = '<p class="muted-cell">Running read-only checks…</p>';
    const results = await Promise.all(checks.map(async check => {
      try {
        const response = await fetch(check.url, { credentials:'same-origin', cache:'no-store' });
        if (!response.ok) throw new Error('HTTP ' + response.status + (response.status === 401 ? ' — sign in again.' : ''));
        const data = await response.json();
        let detail = 'Endpoint responded successfully.';
        if (check.key === 'health') detail = data.ok ? 'Bot process is responding · ' + Number(data.connected || 0) + ' connected of ' + Number(data.sessions || 0) + ' sessions.' : 'Health endpoint returned an unhealthy result.';
        if (check.key === 'sessions') detail = data.length + ' WhatsApp sessions found · ' + data.filter(s => s.state === 'CONNECTED').length + ' connected.';
        if (check.key === 'storage') detail = Number(data.totalMB || 0) + ' MB used in ' + (data.root || 'persistent storage') + '.';
        if (check.key === 'servers') detail = (data.servers || []).length + ' server records · ' + (data.servers || []).filter(s => s.online).length + ' online.';
        if (check.key === 'logs') detail = data.length + ' recent log entries available.';
        return { key:check.key, label:check.label, ok:true, detail, help:check.help };
      } catch (error) {
        return { key:check.key, label:check.label, ok:false, detail:error.message || 'Request failed.', help:check.help };
      }
    }));
    render(results);
    button.disabled = false;
    button.textContent = '↻ Run check again';
  }
  $('runDiagnosticsBtn')?.addEventListener('click', run);
  document.addEventListener('click', event => {
    const link = event.target.closest('[data-section="troubleshooting"]');
    if (link) run();
  });
})();
