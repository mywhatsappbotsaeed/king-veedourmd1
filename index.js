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

function cleanupRedundantAuthBackups() {
  const authRoot = process.env.AUTH_DIR || path.join(__dirname, 'data', 'auth');
  if (!fs.existsSync(authRoot)) return { removed: 0, bytes: 0 };
  let removed = 0;
  let bytes = 0;
  function walk(dir, depth = 0) {
    if (depth > 30) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      try {
        const stat = fs.lstatSync(full);
        if (stat.isSymbolicLink()) continue;
        if (stat.isDirectory()) {
          walk(full, depth + 1);
          continue;
        }
        // Baileys keeps .bak fallbacks for multi-file auth state. Remove a backup
        // only when its matching primary JSON file exists and parses successfully.
        if (!stat.isFile() || !entry.name.endsWith('.json.bak')) continue;
        const primary = full.slice(0, -4);
        if (!fs.existsSync(primary) || !fs.statSync(primary).isFile()) continue;
        try {
          JSON.parse(fs.readFileSync(primary, 'utf8'));
          const size = stat.size;
          fs.unlinkSync(full);
          removed++;
          bytes += size;
        } catch (_) {
          // Keep the backup whenever the primary cannot be validated or removed.
        }
      } catch (err) {
        console.error('[storage-cleanup] skipped', path.relative(authRoot, full), err.message);
      }
    }
  }
  walk(authRoot);
  console.log('[storage-cleanup] removed redundant auth backups:', removed,
    'files,', +(bytes / 1048576).toFixed(2), 'MB; primary auth JSON files were validated and retained.');
  return { removed, bytes };
}

function reportPersistentStorage() {
  const root = process.env.RAILWAY_VOLUME_MOUNT_PATH || '/data';
  const files = [];
  const dirs = [];
  let count = 0;
  function walk(dir, depth = 0) {
    if (depth > 30) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      try {
        const stat = fs.lstatSync(full);
        if (stat.isSymbolicLink()) continue;
        if (stat.isDirectory()) {
          dirs.push({ path: path.relative(root, full), depth });
          walk(full, depth + 1);
        } else if (stat.isFile()) {
          count++;
          files.push({ path: path.relative(root, full), bytes: stat.size });
        }
      } catch (_) {}
    }
  }
  walk(root);
  files.sort((a, b) => b.bytes - a.bytes);
  const largest = files.slice(0, 40).map(f => ({ path: f.path, MB: +(f.bytes / 1048576).toFixed(2) }));
  console.log('[storage-report] root:', root, 'files:', count);
  console.log('[storage-report] largest files:', JSON.stringify(largest));
  console.log('[storage-report] total scanned MB:', +(files.reduce((n, f) => n + f.bytes, 0) / 1048576).toFixed(2));
}

async function main() {
  reportPersistentStorage();
  const backupCleanup = cleanupRedundantAuthBackups();
  store.load();
  const recoveredSessions = recoverSessionIndexFromAuthFiles();
  if (recoveredSessions) {
    console.log('Recovered ' + recoveredSessions + ' WhatsApp session record(s) from existing auth files.');
  }
  store.log('server', 'Server starting up');

  // Server 3 can run the private S3 media API alongside its WhatsApp worker.
  // Server 1 and Server 2 do not start this listener unless S3 credentials exist.
  const hasMediaStorageConfig = [
    'MEDIA_S3_ENDPOINT', 'MEDIA_S3_BUCKET',
    'MEDIA_S3_ACCESS_KEY_ID', 'MEDIA_S3_SECRET_ACCESS_KEY'
  ].some(name => Boolean(process.env[name]));
  if (hasMediaStorageConfig) {
    const { startMediaServer } = require('./media-server');
    startMediaServer(Number(process.env.MEDIA_PORT || 3001));
  }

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
