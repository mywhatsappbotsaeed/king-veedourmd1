// Full settings catalogue: global bot settings and independent per-session controls.
(() => {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const field = (key, label, value, opts = {}) => {
    const wide = opts.wide ? ' wide' : '';
    if (opts.type === 'textarea') return '<label class="' + wide.trim() + '">' + label + '<textarea data-session="' + key + '" maxlength="' + (opts.max || 500) + '" rows="3">' + esc(value) + '</textarea>' + (opts.help ? '<small>' + opts.help + '</small>' : '') + '</label>';
    return '<label class="' + wide.trim() + '">' + label + '<input data-' + (opts.global ? 'global' : 'session') + '="' + key + '" type="' + (opts.type || 'text') + '" maxlength="' + (opts.max || 100) + '" ' + (opts.min !== undefined ? 'min="' + opts.min + '"' : '') + ' ' + (opts.maxValue !== undefined ? 'max="' + opts.maxValue + '"' : '') + ' value="' + esc(value) + '" ' + (opts.placeholder ? 'placeholder="' + esc(opts.placeholder) + '"' : '') + '></label>';
  };
  const toggle = (key, label, value) => '<label>' + label + '<select data-session="' + key + '" data-kind="boolean"><option value="false" ' + (value ? '' : 'selected') + '>🔴 Off</option><option value="true" ' + (value ? 'selected' : '') + '>🟢 On</option></select></label>';
  let globalSettings = {};
  let sessions = [];
  let activeSessionId = '';
  let loadToken = 0;

  const oldSave = document.getElementById('saveSettingsBtn');
  if (oldSave) {
    const replacement = oldSave.cloneNode(true);
    oldSave.parentNode.replaceChild(replacement, oldSave);
    replacement.addEventListener('click', saveGlobalSettings);
  }

  window.loadSettings = async function loadSettings() {
    const results = await Promise.all([fetch('/api/settings'), fetch('/api/sessions')]);
    if (!results[0].ok || !results[1].ok) return;
    globalSettings = await results[0].json();
    sessions = await results[1].json();
    if (!activeSessionId || !sessions.some((s) => s.id === activeSessionId)) activeSessionId = sessions[0]?.id || '';
    renderSettings();
    if (typeof renderMenuPicturePreview === 'function') renderMenuPicturePreview();
  };

  function group(title, description, tone, content, open = false) {
    return '<details class="settings-group tone-' + tone + '"' + (open ? ' open' : '') + '><summary><span>' + title + '</span><small>' + description + '</small></summary>' + content + '</details>';
  }
  function renderSettings() {
    const root = document.getElementById('settingsForm');
    const auto = document.getElementById('autoFeaturesBox');
    if (auto) auto.innerHTML = '<div class="settings-hint">🤖 Automation belongs to each WhatsApp connection. Choose a number in <b>All Settings → Session settings</b> to control its auto-reply, auto-read, auto-react, typing indicator, welcome, goodbye and anti-link features.</div>';
    const identity = '<div class="settings-fields">' +
      field('botName','Bot display name',globalSettings.botName,{global:true,max:40}) +
      field('ownerName','Owner name',globalSettings.ownerName,{global:true,max:40}) +
      field('ownerNumber','Owner WhatsApp number',globalSettings.ownerNumber,{global:true,max:20,placeholder:'2348012345678'}) +
      field('prefix','Default command prefix',globalSettings.prefix || '.',{global:true,max:3,placeholder:'.'}) + field('menuFooter','Menu footer text',globalSettings.menuFooter || '🤖 {botName} 👑 • {prefix}menu',{global:true,max:180,placeholder:'🤖 {botName} 👑 • {prefix}menu'}) + '</div><p class="settings-note" style="padding:0 18px 12px">Footer placeholders: {botName} inserts your bot name and {prefix} inserts your command prefix.</p><div class="settings-actions"><button type="button" id="saveGlobalSettingsBtn">💾 Save global settings</button><span id="globalSettingsMsg" class="success-text" role="status"></span></div>';
    const capacity = '<div class="settings-fields">' + field('maxSessions','Maximum paired numbers (1–500)',globalSettings.maxSessions ?? 50,{global:true,type:'number',min:1,maxValue:500}) + '</div><p class="settings-note" style="padding:0 18px 14px">This is the maximum number of independent WhatsApp sessions the public pairing page can create.</p>';
    const sessionSelect = '<div class="settings-fields"><label class="wide">Choose WhatsApp connection<select id="settingsSessionSelect">' +
      (sessions.length ? sessions.map((s) => '<option value="' + esc(s.id) + '" ' + (s.id === activeSessionId ? 'selected' : '') + '>' + esc(s.phoneNumber || s.label || s.id) + ' · ' + esc(s.state || 'UNKNOWN') + '</option>').join('') : '<option value="">No WhatsApp sessions paired</option>') +
      '</select></label></div><div id="sessionSettingsFields"><p class="muted-cell">Loading session settings…</p></div><div class="settings-actions"><button type="button" id="saveSessionSettingsBtn">💾 Save this connection</button><span id="sessionSettingsMsg" class="success-text" role="status"></span></div>';
    root.innerHTML = '<div class="settings-intro"><p>Use the coloured categories to find every configuration currently supported by King Veedour MD. Open a category to edit it.</p></div>' +
      group('👑 Bot identity','Bot name and owner contact details','gold',identity,true) +
      group('📡 Connection capacity','Maximum number of paired WhatsApp accounts','violet',capacity) +
      group('📱 Session settings','Choose a connected number, then edit its independent controls','pink',sessionSelect,true) +
      group('🎨 Appearance & menu','Menu image is managed in the Menu Appearance card above','green','<p class="settings-note" style="padding:0 18px 16px">The dashboard colour theme is part of the interface. The uploaded menu picture is used by the WhatsApp .menu command.</p>');
    document.getElementById('settingsSessionSelect')?.addEventListener('change', async (e) => {
      activeSessionId = e.target.value;
      await renderSessionSettings();
    });
    document.getElementById('saveSessionSettingsBtn')?.addEventListener('click', saveSessionSettings);
    document.getElementById('saveGlobalSettingsBtn')?.addEventListener('click', saveGlobalSettings);
    renderSessionSettings();
  }

  async function renderSessionSettings() {
    const host = document.getElementById('sessionSettingsFields');
    if (!host) return;
    const token = ++loadToken;
    if (!activeSessionId) {
      host.innerHTML = '<p class="settings-note">No WhatsApp connection is paired yet. Pair a number first to configure per-session features.</p>';
      return;
    }
    const res = await fetch('/api/sessions/' + encodeURIComponent(activeSessionId) + '/settings');
    if (token !== loadToken) return;
    if (!res.ok) {
      host.innerHTML = '<p class="error-text">Could not load this connection settings. Refresh the session list and try again.</p>';
      return;
    }
    const s = await res.json();
    const command = '<div class="settings-subgroup"><h4>⌨️ Command controls</h4><div class="settings-fields">' +
      field('prefix','Command prefix',s.prefix || '.',{max:3,placeholder:'.'}) +
      '<label>Command access mode<select data-session="mode"><option value="private" ' + ((s.mode || 'private') === 'private' ? 'selected' : '') + '>Private (owner only)</option><option value="public" ' + (s.mode === 'public' ? 'selected' : '') + '>Public (all users)</option></select></label>' +
      toggle('maintenance','Maintenance mode (owner commands only)',!!s.maintenance) + '</div></div>';
    const automation = '<div class="settings-subgroup"><h4>🤖 Message automation</h4><div class="settings-fields">' +
      toggle('autoReply','Automatic private-chat reply',!!s.autoReply) +
      toggle('autoRead','Automatically read incoming messages',!!s.autoRead) +
      toggle('autoTyping','Show typing indicator',!!s.autoTyping) +
      toggle('autoReact','Automatically react to messages',!!s.autoReact) +
      toggle('autoViewStatus','Automatically view WhatsApp statuses',!!s.autoViewStatus) +
      toggle('autoReactStatus','Automatically react to WhatsApp statuses',!!s.autoReactStatus) +
      field('autoReactEmoji','Auto-reaction emoji',s.autoReactEmoji || '⚡',{max:16}) +
      field('autoReplyText','Private-chat auto-reply text',s.autoReplyText || '',{type:'textarea',wide:true,max:500}) +
      '</div></div>';
    const moderation = '<div class="settings-subgroup"><h4>🛡️ Group safety & moderation</h4><div class="settings-fields">' +
      toggle('antilink','Anti-link protection',!!s.antilink) +
      toggle('welcomeEnabled','Welcome new group members',!!s.welcomeEnabled) +
      toggle('goodbyeEnabled','Send goodbye messages',!!s.goodbyeEnabled) + '</div></div>';
    const templates = '<div class="settings-subgroup"><h4>💬 Group message templates</h4><div class="settings-fields">' +
      field('welcomeText','Welcome message',s.welcomeText || '',{type:'textarea',wide:true,max:500,help:'Use {user} where the new member should be mentioned.'}) +
      field('goodbyeText','Goodbye message',s.goodbyeText || '',{type:'textarea',wide:true,max:500,help:'Use {user} where the departing member should be mentioned.'}) +
      '</div></div>';
    host.innerHTML = command + automation + moderation + templates;
  }

  async function saveGlobalSettings() {
    const patch = {};
    document.querySelectorAll('#settingsForm [data-global]').forEach((el) => {
      patch[el.dataset.global] = el.type === 'number' ? Number(el.value) : el.value.trim();
    });
    const res = await fetch('/api/settings', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(patch)});
    const msg = document.getElementById('globalSettingsMsg');
    if (msg) msg.textContent = res.ok ? 'Global settings saved ✓' : 'Could not save global settings.';
    if (res.ok) {
      globalSettings = {...globalSettings,...patch};
      const status = document.getElementById('settingsMsg');
      if (status) status.textContent = 'Global settings saved successfully.';
    } else if (msg) {
      const error = await res.json().catch(() => ({}));
      msg.textContent = error.error || 'Could not save global settings.';
    }
  }

  async function saveSessionSettings() {
    if (!activeSessionId) return;
    const patch = {};
    document.querySelectorAll('#sessionSettingsFields [data-session]').forEach((el) => {
      patch[el.dataset.session] = el.dataset.kind === 'boolean' ? el.value === 'true' : el.value;
    });
    const res = await fetch('/api/sessions/' + encodeURIComponent(activeSessionId) + '/settings', {
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(patch)
    });
    const msg = document.getElementById('sessionSettingsMsg');
    if (msg) {
      if (res.ok) msg.textContent = 'Connection settings saved ✓';
      else {
        const error = await res.json().catch(() => ({}));
        msg.textContent = error.error || 'Could not save connection settings.';
      }
    }
  }
})();
