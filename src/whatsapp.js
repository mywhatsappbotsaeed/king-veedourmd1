const path = require('path');
const fs = require('fs');
const pino = require('pino');
const { nanoid } = require('nanoid');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers
} = require('@whiskeysockets/baileys');

const store = require('./store');
const { handleMessage } = require('./commands');
const { handleGroupParticipantsUpdate } = require('./commands/group');

const SESSIONS_ROOT = process.env.AUTH_DIR || path.join(__dirname, '..', 'data', 'auth');
const VV_CACHE_FILE = path.join(__dirname, '..', 'data', 'vv-cache.json');

const runtime = new Map();
const msgCache = new Map();
// Keep status messages separately so normal chat traffic cannot evict media statuses.
const statusCache = new Map();
const STATUS_CACHE_MAX = 200;
const STATUS_CACHE_TTL = 24 * 60 * 60 * 1000;

function bufferReviver(_key, value) {
  if (value && typeof value === 'object' && value.type === 'Buffer' && Array.isArray(value.data)) {
    return Buffer.from(value.data);
  }
  return value;
}

try {
  if (fs.existsSync(VV_CACHE_FILE)) {
    const saved = JSON.parse(fs.readFileSync(VV_CACHE_FILE, 'utf8'), bufferReviver);
    for (const [k, v] of Object.entries(saved)) msgCache.set(k, v);
  }
} catch (_) {}
// This cache is only a convenience for quoted-message retrieval; keep it small and
// rewrite it on startup so old oversized cache files are compacted without touching auth.
if (msgCache.size > 50) {
  while (msgCache.size > 50) msgCache.delete(msgCache.keys().next().value);
}
// Rewrite the disposable cache immediately so any oversized old cache is reclaimed at startup.
if (fs.existsSync(VV_CACHE_FILE)) {
  try { fs.writeFileSync(VV_CACHE_FILE, JSON.stringify(Object.fromEntries(msgCache))); }
  catch (err) { console.error('Could not compact VV cache:', err.message); }
}

function saveVvCache() {
  try {
    fs.mkdirSync(path.dirname(VV_CACHE_FILE), { recursive: true });
    fs.writeFileSync(VV_CACHE_FILE, JSON.stringify(Object.fromEntries(msgCache)));
  } catch (_) {}
}

let cacheSaveTimer = null;
function scheduleVvCacheSave() {
  if (cacheSaveTimer) clearTimeout(cacheSaveTimer);
  cacheSaveTimer = setTimeout(() => { cacheSaveTimer = null; saveVvCache(); }, 3000);
  cacheSaveTimer.unref?.();
}

function cacheMessage(m) {
  if (!m?.key?.id || !m?.message) return;
  if (m.key.remoteJid === 'status@broadcast') {
    statusCache.delete(m.key.id);
    statusCache.set(m.key.id, { ...m, cachedAt: Date.now() });
    const cutoff = Date.now() - STATUS_CACHE_TTL;
    for (const [id, item] of statusCache) {
      if (!item?.cachedAt || item.cachedAt < cutoff) statusCache.delete(id);
    }
    while (statusCache.size > STATUS_CACHE_MAX) statusCache.delete(statusCache.keys().next().value);
  }
  const existing = msgCache.get(m.key.id);
  msgCache.set(m.key.id, existing ? { ...existing, ...m, message: m.message } : m);
  if (msgCache.size > 50) {
    const oldestKey = msgCache.keys().next().value;
    msgCache.delete(oldestKey);
  }
  scheduleVvCacheSave();
}

function authDirFor(sessionId) {
  return path.join(SESSIONS_ROOT, sessionId);
}

function getRuntime(sessionId) {
  if (!runtime.has(sessionId)) {
    runtime.set(sessionId, {
      sock: null,
      state: 'DISCONNECTED',
      lastError: null,
      lastConnectedAt: null,
      pendingPairingNumber: null,
      authState: null,
      reconnectTimer: null,
      stopping: false,
      transportReady: false,
      credsSavePromise: Promise.resolve(),
      pairingPromise: null,
      pairingCodeIssued: false,
      useDesktopFallback: false,
      alwaysOnline: false,
      alwaysOnlineTimer: null
    });
  }
  return runtime.get(sessionId);
}

function createSession(label) {
  const id = nanoid(10);
  store.addSession(id, { id, label: label || null, phoneNumber: null, createdAt: Date.now(), channelFollowPending: true });
  return id;
}

async function startSession(sessionId) {
  if (!store.getState().sessions[sessionId]) throw new Error('Unknown WhatsApp session');
  const rt = getRuntime(sessionId);
  if (rt.sock && ['CONNECTING', 'CONNECTED', 'PAIRING_REQUIRED'].includes(rt.state)) return rt.sock;
  rt.stopping = false;
  if (rt.reconnectTimer) clearTimeout(rt.reconnectTimer);
  rt.reconnectTimer = null;
  const dir = authDirFor(sessionId);
  fs.mkdirSync(dir, { recursive: true });
  const { state: authState, saveCreds } = await useMultiFileAuthState(dir);
  rt.authState = authState;
  const { version } = await fetchLatestBaileysVersion();

  rt.state = 'CONNECTING';
  rt.transportReady = false;

  const desktopPreset =
    typeof Browsers?.macOS === 'function'
      ? Browsers.macOS('Chrome')
      : ['Mac OS', 'Chrome', '131.0.0'];

  const androidPreset =
    typeof Browsers?.android === 'function'
      ? Browsers.android('Chrome')
      : desktopPreset;

  const browserPreset = rt.useDesktopFallback ? desktopPreset : androidPreset;

  const sock = makeWASocket({
    version,
    auth: authState,
    logger: pino({ level: 'silent' }),
    browser: browserPreset,
    syncFullHistory: false,
    getMessage: async (key) => msgCache.get(key?.id)?.message
  });
  rt.sock = sock;
  sock.sessionId = sessionId;
  sock.msgCache = msgCache;
  sock.statusCache = statusCache;

  sock.ev.on('creds.update', () => {
    rt.credsSavePromise = rt.credsSavePromise.then(() => saveCreds()).catch((err) => {
      rt.lastError = 'Could not save WhatsApp credentials: ' + err.message;
      store.log('error', 'Credential save failed for session ' + sessionId + ': ' + err.message);
    });
  });

  sock.ev.on('connection.update', (update) => {
    const { qr, connection, lastDisconnect } = update;

    if (rt.sock !== sock || rt.stopping || !store.getState().sessions[sessionId]) return;

    if (qr) rt.transportReady = true;

    if (connection === 'open') {
      rt.state = 'CONNECTED';
      rt.lastConnectedAt = Date.now();
      rt.lastError = null;
      const phoneNumber = sock.user?.id?.split(':')[0] || sock.user?.id || null;
      store.updateSession(sessionId, { phoneNumber, connectedAt: Date.now() });
      store.log('whatsapp', `Session ${sessionId} connected as ${sock.user?.id || 'unknown'} (${JSON.stringify(browserPreset)})`);
      if (store.getSessionSettings(sessionId).alwaysOnline) {
        setAlwaysOnline(sessionId, true).catch((err) => store.log('whatsapp', 'Always-online presence refresh failed: ' + err.message));
      }
    } else if (connection === 'close') {
      rt.transportReady = false;
      if (rt.alwaysOnlineTimer) clearInterval(rt.alwaysOnlineTimer);
      rt.alwaysOnlineTimer = null;
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const loggedOut = statusCode === DisconnectReason.loggedOut;

      if (loggedOut) {
        rt.state = 'LOGGED_OUT';
        rt.authState = null;
        store.log('whatsapp', `Session ${sessionId} logged out. Re-pairing required.`);
        try {
          fs.rmSync(dir, { recursive: true, force: true });
        } catch (_) {}
      } else {
        const restartRequired = statusCode === DisconnectReason.restartRequired;
        rt.state = restartRequired ? 'RESTARTING' : 'DISCONNECTED';
        rt.sock = null;
        store.log('whatsapp', restartRequired
          ? 'Session ' + sessionId + ' received WhatsApp restart-required (515) after pairing. Saving credentials and reconnecting...'
          : 'Session ' + sessionId + ' disconnected (code ' + (statusCode || 'unknown') + '). Reconnecting...');
        if (!rt.stopping && !rt.reconnectTimer) {
          rt.reconnectTimer = setTimeout(async () => {
            rt.reconnectTimer = null;
            if (rt.stopping || !store.getState().sessions[sessionId]) return;
            try {
              await rt.credsSavePromise;
              await startSession(sessionId);
            } catch (e) {
              rt.lastError = e.message;
              rt.state = 'ERROR';
              store.log('error', 'Reconnect failed for session ' + sessionId + ': ' + e.message);
            }
          }, restartRequired ? 500 : 3000);
          rt.reconnectTimer.unref?.();
        }
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    for (const msg of messages) {
      cacheMessage(msg);
    }
    if (type !== 'notify') return;
    // Do not let the bot process chats until this WhatsApp account has followed the owner channel.
    if (store.getState().sessions[sessionId]?.channelFollowPending === true) return;
    for (const msg of messages) {
      try {
        await handleMessage(sock, msg, sessionId);
      } catch (err) {
        store.log('error', `Command handling error (session ${sessionId}): ${err.message}`);
      }
    }
  });

  sock.ev.on('messages.update', (updates) => {
    for (const u of updates) {
      if (u?.key?.id && u?.update?.message) {
        cacheMessage({ key: u.key, message: u.update.message });
      }
    }
  });

  sock.ev.on('group-participants.update', async (update) => {
    if (store.getState().sessions[sessionId]?.channelFollowPending === true) return;
    try {
      await handleGroupParticipantsUpdate(sock, update, sessionId);
    } catch (err) {
      store.log('error', `Group update handling error (session ${sessionId}): ${err.message}`);
    }
  });

  return sock;
}

async function requestPairingCode(sessionId, phoneNumber) {
  const rt = getRuntime(sessionId);
  const cleaned = String(phoneNumber || '').replace(/[^0-9]/g, '');
  if (!store.getState().sessions[sessionId] || !rt.sock) throw new Error('WhatsApp session is not initialized yet. Please start a new pairing attempt.');
  if (cleaned.length < 8 || cleaned.length > 15) throw new Error('Enter a full international phone number with 8–15 digits, including the country code.');
  if (rt.authState?.creds?.registered) throw new Error('This WhatsApp session is already paired. Create a new session to link another number.');
  if (rt.pairingCodeIssued) throw new Error('A pairing code has already been requested for this session. Start a new pairing attempt if it has expired.');
  if (rt.pairingPromise) return rt.pairingPromise;

  const attemptPairing = async () => {
    const sock = rt.sock;
    rt.state = 'CONNECTING';
    rt.pendingPairingNumber = cleaned;
    store.log('pairing', 'Waiting for WhatsApp pairing challenge for +' + cleaned + ' (session ' + sessionId + ')');
    if (!rt.transportReady) {
      await new Promise((resolve, reject) => {
        let settled = false;
        const finish = (error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          sock.ev.off('connection.update', onUpdate);
          error ? reject(error) : resolve();
        };
        const onUpdate = ({ qr, connection, lastDisconnect } = {}) => {
          if (qr) {
            rt.transportReady = true;
            finish();
          } else if (connection === 'close') {
            finish(lastDisconnect?.error || new Error('WhatsApp closed before its pairing challenge was ready. Please try again.'));
          }
        };
        const timer = setTimeout(() => finish(new Error('WhatsApp took too long to prepare the pairing request. Please try again in a moment.')), 45000);
        sock.ev.on('connection.update', onUpdate);
        if (rt.transportReady) finish();
      });
    }
    if (rt.sock !== sock || rt.stopping || !store.getState().sessions[sessionId]) {
      throw new Error('WhatsApp disconnected before issuing the pairing code. Please start a new pairing attempt.');
    }
    if (sock.authState?.creds?.registered || rt.authState?.creds?.registered) {
      throw new Error('This WhatsApp session is already registered. Check its connection status.');
    }
    rt.pairingCodeIssued = true;
    rt.state = 'PAIRING_REQUIRED';
    store.log('pairing', 'Requesting a real WhatsApp pairing code for +' + cleaned + ' (session ' + sessionId + ')');
    const code = await sock.requestPairingCode(cleaned);
    if (typeof code !== 'string' || !code.trim()) throw new Error('WhatsApp did not return a valid pairing code. Please try again.');
    store.log('pairing', 'WhatsApp issued a pairing code for +' + cleaned + ' (session ' + sessionId + ')');
    return code.replace(/\s+/g, '').toUpperCase();
  };

  rt.pairingPromise = (async () => {
    try {
      return await attemptPairing();
    } catch (err) {
      const statusCode = err?.output?.statusCode;
      const isBadRequest = statusCode === 400 || /400|bad[\s_-]*request|not acceptable/i.test(String(err?.message || ''));
      if (!rt.useDesktopFallback && isBadRequest) {
        store.log('pairing', 'Android companion pairing returned bad-request; retrying with canonical macOS Chrome preset...');
        rt.useDesktopFallback = true;
        rt.pairingCodeIssued = false;
        rt.transportReady = false;
        rt.state = 'DISCONNECTED';
        try { rt.sock?.end?.(); } catch (_) {}
        rt.sock = null;
        try { fs.rmSync(authDirFor(sessionId), { recursive: true, force: true }); } catch (_) {}
        await startSession(sessionId);
        return await attemptPairing();
      }
      throw err;
    }
  })().catch((err) => {
    rt.pairingCodeIssued = false;
    rt.transportReady = false;
    rt.state = 'ERROR';
    rt.lastError = err.message;
    store.log('pairing', 'Pairing request failed for +' + cleaned + ' (session ' + sessionId + '): ' + err.message);
    throw err;
  }).finally(() => { rt.pairingPromise = null; });

  return rt.pairingPromise;
}

function getStatus(sessionId) {
  const rt = getRuntime(sessionId);
  return {
    state: rt.state,
    lastError: rt.lastError,
    lastConnectedAt: rt.lastConnectedAt,
    user: rt.sock?.user || null
  };
}

function listSessionsWithStatus() {
  return store.listSessions().map((s) => ({ ...s, ...getStatus(s.id) }));
}

function getSocket(sessionId) {
  const rt = runtime.get(sessionId);
  return rt?.state === 'CONNECTED' ? rt.sock : null;
}

// Keep the connected WhatsApp account's own presence available; this does not
// change or impersonate the online status of any other WhatsApp user.
async function setAlwaysOnline(sessionId, enabled) {
  const rt = getRuntime(sessionId);
  rt.alwaysOnline = !!enabled;
  if (rt.alwaysOnlineTimer) clearInterval(rt.alwaysOnlineTimer);
  rt.alwaysOnlineTimer = null;
  const sock = rt.sock;
  if (!enabled) {
    if (sock && rt.state === 'CONNECTED') {
      await sock.sendPresenceUpdate('unavailable').catch((err) => store.log('whatsapp', 'Could not set unavailable presence: ' + err.message));
    }
    return true;
  }
  if (!sock || rt.state !== 'CONNECTED') return false;
  await sock.sendPresenceUpdate('available');
  const publish = () => {
    if (rt.sock !== sock || rt.state !== 'CONNECTED' || !rt.alwaysOnline) return;
    sock.sendPresenceUpdate('available').catch((err) => store.log('whatsapp', 'Always-online presence update failed: ' + err.message));
  };
  rt.alwaysOnlineTimer = setInterval(publish, 25000);
  rt.alwaysOnlineTimer.unref?.();
  return true;
}

async function logoutSession(sessionId) {
  const rt = getRuntime(sessionId);
  rt.stopping = true;
  if (rt.reconnectTimer) clearTimeout(rt.reconnectTimer);
  rt.reconnectTimer = null;
  if (rt.alwaysOnlineTimer) clearInterval(rt.alwaysOnlineTimer);
  rt.alwaysOnlineTimer = null;
  const sock = rt.sock;
  if (sock) {
    try {
      await sock.logout();
    } catch (_) {}
  }
  try {
    fs.rmSync(authDirFor(sessionId), { recursive: true, force: true });
  } catch (_) {}
  rt.state = 'DISCONNECTED';
  rt.sock = null;
  rt.authState = null;
  rt.pendingPairingNumber = null;
  store.removeScheduledJobsForSession(sessionId);
  store.log('whatsapp', `Session ${sessionId} logged out and cleared.`);
}

function removeSession(sessionId) {
  const rt = getRuntime(sessionId);
  if (rt) {
    rt.stopping = true;
    if (rt.reconnectTimer) clearTimeout(rt.reconnectTimer);
    if (rt.alwaysOnlineTimer) clearInterval(rt.alwaysOnlineTimer);
    try { rt.sock?.end?.(new Error('Session removed')); } catch (_) {}
  }
  runtime.delete(sessionId);
  try {
    fs.rmSync(authDirFor(sessionId), { recursive: true, force: true });
  } catch (_) {}
  store.removeSession(sessionId);
}

async function restoreExistingSessions() {
  for (const s of store.listSessions()) {
    const dir = authDirFor(s.id);
    if (!s.phoneNumber && s.createdAt && Date.now() - s.createdAt > 30 * 60 * 1000) {
      removeSession(s.id);
      store.log('pairing', `Expired abandoned pairing session ${s.id} was removed.`);
      continue;
    }
    if (fs.existsSync(dir)) {
      await startSession(s.id).catch((e) => store.log('error', `Failed to restore session ${s.id}: ${e.message}`));
    }
  }
}

module.exports = {
  createSession,
  startSession,
  requestPairingCode,
  getStatus,
  listSessionsWithStatus,
  getSocket,
  setAlwaysOnline,
  logoutSession,
  removeSession,
  restoreExistingSessions
};
