require('dotenv').config();

const store = require('./src/store');
const wa = require('./src/whatsapp');
const { createServer } = require('./src/server');
const fs = require('fs');
const path = require('path');

function recoverSessionIndexFromAuthFiles() {
  const authRoot = process.env.AUTH_DIR || path.join(__dirname, 'data', 'auth');
  if (!fs.existsSync(authRoot)) return 0;
  let recovered = 0;
  for (const id of fs.readdirSync(authRoot)) {
    const dir = path.join(authRoot, id);
    const credsFile = path.join(dir, 'creds.json');
    try {
      if (!fs.statSync(dir).isDirectory() || !fs.existsSync(credsFile)) continue;
      let creds = {};
      try { creds = JSON.parse(fs.readFileSync(credsFile, 'utf8')); } catch (_) {}
      if (!store.getState().sessions[id]) {
        const phoneNumber = creds.me?.id?.split(':')[0]?.split('@')[0] || null;
        store.addSession(id, { id, label: null, phoneNumber, createdAt: Date.now() });
        recovered++;
      }
    } catch (err) {
      console.error('Could not inspect saved auth folder ' + id + ':', err.message);
    }
  }
  return recovered;
}

async function main() {
  store.load();
  const recoveredSessions = recoverSessionIndexFromAuthFiles();
  if (recoveredSessions) {
    console.log('Recovered ' + recoveredSessions + ' WhatsApp session record(s) from existing auth files.');
  }
  store.log('server', 'Server starting up');

  await wa.restoreExistingSessions();
  store.log('whatsapp', `Restored ${store.listSessions().length} existing WhatsApp session(s)`);
  require('./src/scheduler').start();

  const app = createServer();
  const port = process.env.PORT || 3000;
  app.listen(port, () => {
    store.log('server', `Dashboard listening on port ${port}`);
    console.log(`King Veedour MD dashboard running on port ${port}`);
  });
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
