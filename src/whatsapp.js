const path = require('path');
const fs = require('fs');
const pino = require('pino');
const { nanoid } = require('nanoid');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');

const store = require('./store');
const { handleMessage } = require('./commands');
const { handleGroupParticipantsUpdate } = require('./commands/group');

// Each paired WhatsApp number is its own "session": its own auth folder, its
// own Baileys socket, independently connected/reconnected. Any number of
// people can pair their own number here — they all run the same bot/command
// set, not a single shared account.
const SESSIONS_ROOT = process.env.AUTH_DIR || path.join(__dirname, '..', 'data', 'auth');

// In-memory runtime only (the socket itself can't be persisted); the
// durable bits (id, label, phone number, timestamps) live in store.sessions.
const runtime = new Map(); // sessionId -> { sock, state, lastError, lastConnectedAt, pendingPairingNumber }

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
      transportReady: false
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
    printQRInTerminal: false,
    logger: pino({ level: 'silent' }),
    browser: ['King Veedour MD', 'Chrome', '5.0.0'],
    syncFullHistory: false
  });
  rt.sock = sock;
  sock.sessionId = sessionId;

  sock.ev.on('creds.update', saveCreds);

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
        rt.state = 'DISCONNECTED';
        rt.sock = null;
        store.log('whatsapp', `Session ${sessionId} disconnected (code ${statusCode || 'unknown'}). Reconnecting...`);
        if (!rt.stopping && !rt.reconnectTimer) {
          rt.reconnectTimer = setTimeout(() => {
            rt.reconnectTimer = null;
            if (rt.stopping || !store.getState().sessions[sessionId]) return;
            startSession(sessionId).catch((e) => {
              rt.lastError = e.message;
              rt.state = 'ERROR';
              store.log('error', `Reconnect failed for session ${sessionId}: ${e.message}`);
            });
          }, 3000);
          rt.reconnectTimer.unref?.();
        }
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      try {
        await handleMessage(sock, msg, sessionId);
      } catch (err) {
        store.log('error', `Command handling error (session ${sessionId}): ${err.message}`);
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

/**
 * Requests a real pairing code from WhatsApp for the given phone number,
 * scoped to one session. Each session can only be paired once (to one
 * number); pairing a different number means creating a new session.
 */
async function requestPairingCode(sessionId, phoneNumber) {
  const rt = getRuntime(sessionId);
  if (!store.getState().sessions[sessionId] || !rt.sock) throw new Error('Session not initialized yet');
  if (rt.authState?.creds?.registered) {
    throw new Error('This session is already paired. Create a new session to pair a different number.');
  }
  const cleaned = phoneNumber.replace(/[^0-9]/g, '');
  if (cleaned.length < 8 || cleaned.length > 15) throw new Error('Enter a full international phone number with 8–15 digits, e.g. 2348012345678');

  rt.state = 'PAIRING_REQUIRED';
  rt.pendingPairingNumber = cleaned;
  store.log('pairing', `Pairing code requested for +${cleaned} (session ${sessionId})`);

  try {
    // Do not call requestPairingCode against a socket that has only been
    // constructed. Wait until Baileys has received WhatsApp's initial QR
    // challenge (or the connection is already open).
    if (!rt.transportReady) {
      await new Promise((resolve, reject) => {
        const sock = rt.sock;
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
            finish(lastDisconnect?.error || new Error('WhatsApp closed the connection before pairing was ready.'));
          }
        };
        const timer = setTimeout(() => finish(new Error('Timed out while connecting to WhatsApp. Please request a new code.')), 20000);
        sock.ev.on('connection.update', onUpdate);
        if (rt.transportReady) finish();
      });
    }
    const code = await rt.sock.requestPairingCode(cleaned);
    store.log('pairing', `Pairing code issued for +${cleaned} (session ${sessionId})`);
    return code;
  } catch (err) {
    rt.state = 'ERROR';
    rt.lastError = err.message;
    store.log('pairing', `Pairing request failed for +${cleaned} (session ${sessionId}): ${err.message}`);
    throw err;
  }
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
  const rt = runtime.get(sessionId);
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

/** On boot, reconnect every session that was already paired before restart. */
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
