const path = require('path');
const fs = require('fs');
const pino = require('pino');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');

const store = require('./store');
const { handleMessage } = require('./commands');
const { handleGroupParticipantsUpdate } = require('./commands/group');

const AUTH_DIR = process.env.AUTH_DIR || path.join(__dirname, '..', 'data', 'auth');

let sock = null;
let connectionState = 'DISCONNECTED'; // CONNECTING | PAIRING_REQUIRED | CONNECTED | DISCONNECTED | LOGGED_OUT | ERROR
let lastError = null;
let lastConnectedAt = null;
let pendingPairingNumber = null;

function getStatus() {
  return {
    state: connectionState,
    lastError,
    lastConnectedAt,
    user: sock?.user || null
  };
}

async function startSocket() {
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  const { state: authState, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();

  connectionState = 'CONNECTING';

  sock = makeWASocket({
    version,
    auth: authState,
    printQRInTerminal: false,
    logger: pino({ level: 'silent' }),
    browser: ['King Veedour MD', 'Chrome', '5.0.0'],
    syncFullHistory: false
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect } = update;

    if (connection === 'open') {
      connectionState = 'CONNECTED';
      lastConnectedAt = Date.now();
      lastError = null;
      store.log('whatsapp', `Connected as ${sock.user?.id || 'unknown'}`);
    } else if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const loggedOut = statusCode === DisconnectReason.loggedOut;

      if (loggedOut) {
        connectionState = 'LOGGED_OUT';
        store.log('whatsapp', 'Logged out from WhatsApp. Re-pairing required.');
        try {
          fs.rmSync(AUTH_DIR, { recursive: true, force: true });
        } catch (_) {}
      } else {
        connectionState = 'DISCONNECTED';
        store.log('whatsapp', `Disconnected (code ${statusCode || 'unknown'}). Reconnecting...`);
        setTimeout(() => startSocket().catch((e) => {
          lastError = e.message;
          connectionState = 'ERROR';
          store.log('error', `Reconnect failed: ${e.message}`);
        }), 3000);
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      try {
        await handleMessage(sock, msg);
      } catch (err) {
        store.log('error', `Command handling error: ${err.message}`);
      }
    }
  });

  sock.ev.on('group-participants.update', async (update) => {
    try {
      await handleGroupParticipantsUpdate(sock, update);
    } catch (err) {
      store.log('error', `Group update handling error: ${err.message}`);
    }
  });

  return sock;
}

/**
 * Requests a real pairing code from WhatsApp for the given phone number.
 * Must be called after startSocket() and before the socket is already registered.
 */
async function requestPairingCode(phoneNumber) {
  if (!sock) throw new Error('WhatsApp socket not initialized yet');
  if (sock.authState?.creds?.registered) {
    throw new Error('Already paired. Log out first to re-pair with a different number.');
  }
  const cleaned = phoneNumber.replace(/[^0-9]/g, '');
  if (cleaned.length < 8) throw new Error('Enter a full international phone number, e.g. 2348012345678');

  if (pendingPairingNumber === cleaned && connectionState === 'PAIRING_REQUIRED') {
    throw new Error('A pairing request for this number is already pending. Check WhatsApp or wait before retrying.');
  }

  connectionState = 'PAIRING_REQUIRED';
  pendingPairingNumber = cleaned;
  store.log('pairing', `Pairing code requested for +${cleaned}`);

  try {
    const code = await sock.requestPairingCode(cleaned);
    store.log('pairing', `Pairing code issued for +${cleaned}`);
    return code;
  } catch (err) {
    connectionState = 'ERROR';
    lastError = err.message;
    store.log('pairing', `Pairing request failed for +${cleaned}: ${err.message}`);
    throw err;
  }
}

async function logout() {
  if (sock) {
    try {
      await sock.logout();
    } catch (_) {}
  }
  try {
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
  } catch (_) {}
  connectionState = 'DISCONNECTED';
  pendingPairingNumber = null;
  store.log('whatsapp', 'Logged out and session cleared by owner.');
}

function getSocket() {
  return sock;
}

module.exports = {
  startSocket,
  requestPairingCode,
  getStatus,
  logout,
  getSocket
};
