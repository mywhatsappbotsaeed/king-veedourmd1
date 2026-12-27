// Expandable owner settings: global identity/capacity plus per-WhatsApp-session behavior.
(() => {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const yesNo = (key, value) => '<label>' + key + '<select data-session="' + key + '" data-kind="boolean"><option value="false" ' + (value ? '' : 'selected') + '>Off</option><option value="true" ' + (value ? 'selected' : '') + '>On</option></select></label>';
  let globalSettings = {};
  let sessions = [];
  let activeSessionId = '';

  const oldSave = document.getElementById('saveSettingsBtn');
  if (oldSave) {
    const replacement = oldSave.cloneNode(true);
    oldSave.parentNode.replaceChild(replacement, oldSave);
    replacement.textContent = 'Save bot settings';
    replacement.style.display = 'none';
    replacement.addEventListener('click', saveGlobalSettings);
  }

  window.loadSettings = async function loadSettings() {
    const results = await Promise.all([fetch('/api/settings'), fetch('/api/sessions')]);
    if (!results[0].ok || !results[1].ok) return;
    globalSettings = await results[0].json();
    sessions = await results[1].json();
    if (!activeSessionId || !sessions.some((s) => s.id === activeSessionId)) activeSessionId = sessions[0]?.id || '';
    renderExpandableSettings();
    if (typeof renderMenuPicturePreview === 'function') renderMenuPicturePreview();
  };

  function renderExpandableSettings() {
    const root = document.getElementById('settingsForm');
    const auto = document.getElementById('autoFeaturesBox');
    if (auto) auto.innerHTML = '<p class="muted-cell">Automation is configured per WhatsApp connection in the expandable settings below.</p>';
    root.innerHTML =
      '<div class="settings-intro"><p>Open a section to manage detailed bot configuration. Settings are grouped to keep the page organised.</p></div>' +
      '<details class="settings-group" open><summary><span>Bot identity</span><small>Name, owner details and public bot identity</small></summary><div class="settings-fields">' +
      '<label>Bot display name<input data-global="botName" maxlength="40" value="' + esc(globalSettings.botName) + '"></label>' +
      '<label>Owner name<input data-global="ownerName" maxlength="40" value="' + esc(globalSettings.ownerName) + '"></label>' +
      '<label>Owner WhatsApp number<input data-global="ownerNumber" maxlength="20" value="' + esc(globalSettings.ownerNumber) + '" placeholder="2348012345678"></label></div></details>' +
      '<details class="settings-group"><summary><span>WhatsApp capacity</span><small>Connection and pairing limits</small></summary><div class="settings-fields">' +
      '<label>Maximum paired numbers (1–500)<input data-global="maxSessions" type="number" min="1" max="500" step="1" value="' + esc(globalSettings.maxSessions ?? 50) + '"></label></div></details>' +
      '<details class="settings-group" open><summary><span>Per-number bot behaviour</span><small>Select a WhatsApp connection to edit its independent settings</small></summary>' +
      '<div class="settings-fields"><label class="wide">WhatsApp connection<select id="settingsSessionSelect">' +
      (sessions.length ? sessions.map((s) => '<option value="' + esc(s.id) + '" ' + (s.id === activeSessionId ? 'selected' : '') + '>' + esc(s.phoneNumber || s.label || s.id) + ' · ' + esc(s.state || 'UNKNOWN') + '</option>').join('') : '<option value="">No WhatsApp sessions paired</option>') +
      '</select></label></div><div id="sessionSettingsFields"><p class="muted-cell">Loading connection settings…</p></div>' +
      '<div class="settings-actions"><button type="button" id="saveSessionSettingsBtn">Save connection settings</button><span id="sessionSettingsMsg" class="success-text"></span></div></details>' +
      '<details class="settings-group"><summary><span>Appearance</span><small>Menu image and presentation</small></summary><p class="settings-note">Menu picture controls are above this list. Upload a PNG, JPEG or WEBP image there.</p></details>' +
      '<div class="settings-actions global-save"><button type="button" id="saveGlobalSettingsBtn">Save bot settings</button><span id="globalSettingsMsg" class="success-text"></span></div>';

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
    if (!activeSessionId) {
      host.innerHTML = '<p class="settings-note">Pair a WhatsApp number first. Each connection has its own independent settings.</p>';
      return;
    }
    const res = await fetch('/api/sessions/' + encodeURIComponent(activeSessionId) + '/settings');
    if (!res.ok) {
      host.innerHTML = '<p class="error-text">Could not load this connection settings.</p>';
      return;
    }
    const s = await res.json();
    host.innerHTML =
      '<div class="settings-subgroup"><h4>Command behaviour</h4><div class="settings-fields">' +
      '<label>Command prefix<input data-session="prefix" maxlength="3" value="' + esc(s.prefix || '.') + '"></label>' +
      yesNo('Auto-read messages', !!s.autoRead) + yesNo('Auto-typing indicator', !!s.autoTyping) + yesNo('Auto-react to messages', !!s.autoReact) +
      '<label>Reaction emoji<input data-session="autoReactEmoji" maxlength="16" value="' + esc(s.autoReactEmoji || '⚡') + '"></label></div></div>' +
      '<div class="settings-subgroup"><h4>Private chat auto-reply</h4><div class="settings-fields">' +
      yesNo('Auto-reply', !!s.autoReply) +
      '<label class="wide">Auto-reply message<textarea data-session="autoReplyText" maxlength="500" rows="3">' + esc(s.autoReplyText || '') + '</textarea></label></div></div>' +
      '<div class="settings-subgroup"><h4>Group messages and moderation</h4><div class="settings-fields">' +
      yesNo('Welcome new members', !!s.welcomeEnabled) + yesNo('Goodbye messages', !!s.goodbyeEnabled) + yesNo('Anti-link protection', !!s.antilink) +
      '<label class="wide">Welcome message<textarea data-session="welcomeText" maxlength="500" rows="3">' + esc(s.welcomeText || '') + '</textarea><small>Use {user} for the member mention.</small></label>' +
      '<label class="wide">Goodbye message<textarea data-session="goodbyeText" maxlength="500" rows="3">' + esc(s.goodbyeText || '') + '</textarea><small>Use {user} for the member mention.</small></label></div></div>';
  }

  async function saveGlobalSettings() {
    const patch = {};
    document.querySelectorAll('#settingsForm [data-global]').forEach((el) => {
      patch[el.dataset.global] = el.type === 'number' ? Number(el.value) : el.value;
    });
    const res = await fetch('/api/settings', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(patch)});
    const msg = document.getElementById('globalSettingsMsg');
    if (msg) msg.textContent = res.ok ? 'Bot settings saved.' : 'Could not save bot settings.';
    if (res.ok) globalSettings = {...globalSettings, ...patch};
  }

  async function saveSessionSettings() {
    if (!activeSessionId) return;
    const patch = {};
    document.querySelectorAll('#sessionSettingsFields [data-session]').forEach((el) => {
      patch[el.dataset.session] = el.dataset.kind === 'boolean' ? el.value === 'true' : el.value;
    });
    const res = await fetch('/api/sessions/' + encodeURIComponent(activeSessionId) + '/settings', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(patch)
    });
    const msg = document.getElementById('sessionSettingsMsg');
    if (msg) msg.textContent = res.ok ? 'Connection settings saved.' : 'Could not save connection settings.';
  }
})();
