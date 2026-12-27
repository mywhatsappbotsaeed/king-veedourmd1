const path = require('path');
const fs = require('fs');
const pino = require('pino');
const { nanoid } = require('nanoid');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  downloadMediaMessage
} = require('@whiskeysockets/baileys');

const store = require('./store');
const { handleMessage } = require('./commands');
const { handleGroupParticipantsUpdate } = require('./commands/group');

const SESSIONS_ROOT = process.env.AUTH_DIR || path.join(__dirname, '..', 'data', 'auth');
const VV_CACHE_FILE = path.join(__dirname, '..', 'data', 'vv-cache.json');

const runtime = new Map();
const msgCache = new Map();
const forwardedVvIds = new Set();

try {
  if (fs.existsSync(VV_CACHE_FILE)) {
    const saved = JSON.parse(fs.readFileSync(VV_CACHE_FILE, 'utf8'));
    for (const [k, v] of Object.entries(saved)) msgCache.set(k, v);
  }
} catch (_) {}

function saveVvCache() {
  try {
    fs.mkdirSync(path.dirname(VV_CACHE_FILE), { recursive: true });
    fs.writeFileSync(VV_CACHE_FILE, JSON.stringify(Object.fromEntries(msgCache)));
  } catch (_) {}
}

function unwrapAll(message) {
  let current = message;
  for (let i = 0; i < 6 && current; i++) {
    const next =
      current.ephemeralMessage?.message ||
      current.viewOnceMessageV2?.message ||
      current.viewOnceMessageV2Extension?.message ||
      current.viewOnceMessage?.message ||
      current.deviceSentMessage?.message ||
      current.documentWithCaptionMessage?.message;
    if (!next || next === current) break;
    current = next;
  }
  return current;
}

function isViewOnceMessage(message) {
  let current = message;
  for (let i = 0; i < 6 && current; i++) {
    if (
      current.viewOnceMessage ||
      current.viewOnceMessageV2 ||
      current.viewOnceMessageV2Extension
    ) {
      return true;
    }
    const inner = current.ephemeralMessage?.message || current.deviceSentMessage?.message;
    if (inner?.imageMessage?.viewOnce || inner?.videoMessage?.viewOnce || inner?.audioMessage?.viewOnce) {
      return true;
    }
    if (!inner || inner === current) break;
    current = inner;
  }
  return Boolean(
    message?.imageMessage?.viewOnce ||
    message?.videoMessage?.viewOnce ||
    message?.audioMessage?.viewOnce
  );
}

function cacheMessage(m) {
  if (!m?.key?.id || !m?.message) return;
  const existing = msgCache.get(m.key.id);
  msgCache.set(m.key.id, existing ? { ...existing, ...m, message: m.message } : m);
  if (msgCache.size > 500) {
    const oldestKey = msgCache.keys().next().value;
    msgCache.delete(oldestKey);
  }
  saveVvCache();
}

async function autoForwardViewOnce(sock, msg, sessionId) {
  if (!msg?.key?.id || !msg?.message || msg.key.fromMe) return;
  if (forwardedVvIds.has(msg.key.id)) return;
  if (!isViewOnceMessage(msg.message)) return;

  const ownerJid = sock.user?.id
    ? sock.user.id.replace(/:\d+@/, '@')
    : null;
  if (!ownerJid) return;

  const inner = unwrapAll(msg.message);
  const image = inner?.imageMessage;
  const video = inner?.videoMessage;
  const audio = inner?.audioMessage;
  const mediaObj = image || video || audio;

  // Skip silently if WhatsApp stripped the media key for linked devices
  if (!mediaObj || (!mediaObj.mediaKey && !mediaObj.url && !mediaObj.directPath)) {
    return;
  }

  forwardedVvIds.add(msg.key.id);
  if (forwardedVvIds.size > 1000) {
    const first = forwardedVvIds.values().next().value;
    forwardedVvIds.delete(first);
  }

  try {
    const target = { key: msg.key, message: inner };
    const buffer = await downloadMediaMessage(
      target,
      'buffer',
      {},
      { logger: sock.logger, reuploadRequest: sock.updateMediaMessage }
    );
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) return;

    const fromChat = msg.key.remoteJid || 'unknown';
    const sender = (msg.key.participant || msg.key.remoteJid || '').split('@')[0];
    const origCaption = image?.caption || video?.caption || '';
    const infoCaption =
      `👁️ *AUTO VIEW-ONCE CAPTURED*\n` +
      `• *From:* +${sender}\n` +
      `• *Chat:* ${fromChat}` +
      (origCaption ? `\n• *Caption:* ${origCaption}` : '');

    if (image) {
      await sock.sendMessage(ownerJid, {
        image: buffer,
        mimetype: image.mimetype || 'image/jpeg',
        caption: infoCaption,
        viewOnce: false
      });
    } else if (video) {
      await sock.sendMessage(ownerJid, {
        video: buffer,
        mimetype: video.mimetype || 'video/mp4',
        caption: infoCaption,
        viewOnce: false
      });
    } else if (audio) {
      await sock.sendMessage(ownerJid, {
        audio: buffer,
        mimetype: audio.mimetype || 'audio/ogg; codecs=opus',
        ptt: Boolean(audio.ptt),
        viewOnce: false
      });
      await sock.sendMessage(ownerJid, { text: infoCaption });
    }

    store.log('whatsapp', `Auto-forwarded view-once media from ${sender} (session ${sessionId})`);
  } catch (err) {
    store.log('error', `Auto view-once capture skipped (${sessionId}): ${err.message}`);
  }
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
      pairingCodeIssued: false
    });
  }
  return runtime.get(sessionId);
}

function createSession(label) {
  const id = nanoid(10);
  store.addSession(id, { id, label: label || null, phoneNumber: null, createdAt: Date.now() });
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

  const sock = makeWASocket({
    version,
    auth: authState,
    logger: pino({ level: 'silent' }),
    browser: ['King Veedour MD', 'Chrome', '5.0.0'],
    syncFullHistory: false,
    getMessage: async (key) => msgCache.get(key?.id)?.message
  });
  rt.sock = sock;
  sock.sessionId = sessionId;
  sock.msgCache = msgCache;

  sock.ev.on('creds.update', () => {
    rt.credsSavePromise = rt.credsSavePromise.then(() => saveCreds()).catch((err) => {
      rt.lastError = 'Could not save WhatsApp credentials: ' + err.message;
      store.log('error', 'Credential save failed for session ' + sessionId + ': ' + err.message);
    });
  });

  sock.ev.on('connection.update', (update) => {
    const { qr, connection, lastDisconnect } = update;

    if (rt.sock !== sock || rt.stopping || !store.getState().sessions[sessionId]) return;

    if (qr || connection === 'open') rt.transportReady = true;

    if (connection === 'open') {
      rt.state = 'CONNECTED';
      rt.lastConnectedAt = Date.now();
      rt.lastError = null;
      const phoneNumber = sock.user?.id?.split(':')[0] || sock.user?.id || null;
      store.updateSession(sessionId, { phoneNumber, connectedAt: Date.now() });
      store.log('whatsapp', `Session ${sessionId} connected as ${sock.user?.id || 'unknown'}`);
    } else if (connection === 'close') {
      rt.transportReady = false;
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
      autoForwardViewOnce(sock, msg, sessionId).catch(() => {});
    }
    if (type !== 'notify') return;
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
        const merged = { key: u.key, message: u.update.message };
        cacheMessage(merged);
        autoForwardViewOnce(sock, merged, sessionId).catch(() => {});
      }
    }
  });

  sock.ev.on('group-participants.update', async (update) => {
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

  const sock = rt.sock;
  rt.pairingPromise = (async () => {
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
          if (qr || connection === 'open') {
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
  })().catch((err) => {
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

async function logoutSession(sessionId) {
  const rt = getRuntime(sessionId);
  rt.stopping = true;
  if (rt.reconnectTimer) clearTimeout(rt.reconnectTimer);
  rt.reconnectTimer = null;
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
  logoutSession,
  removeSession,
  restoreExistingSessions
};
