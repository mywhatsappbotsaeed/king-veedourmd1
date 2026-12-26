const express = require('express');
const session = require('express-session');
const path = require('path');
const os = require('os');
const fs = require('fs');

const store = require('./store');
const wa = require('./whatsapp');
const { listCommands } = require('./commands');

const UPLOAD_DIR = path.join(path.dirname(process.env.DB_FILE || path.join(__dirname, '..', 'data', 'store.json')), 'uploads');

// Allowed image mime types -> file extension, so an uploaded file can't be
// written with an arbitrary/executable extension.
const ALLOWED_IMAGE_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp'
};

function createServer() {
  const app = express();
  app.use(express.json({ limit: '12mb' })); // raised limit: menu picture arrives as base64 JSON
  app.use(session({
    secret: process.env.SESSION_SECRET || 'insecure-dev-secret-change-me',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 1000 * 60 * 60 * 12 }
  }));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  app.use('/uploads', express.static(UPLOAD_DIR));

  const requireAuth = (req, res, next) => {
    if (req.session?.authed) return next();
    return res.status(401).json({ error: 'Not authenticated' });
  };

  // ---------- Auth ----------
  app.post('/api/login', (req, res) => {
    const { username, password } = req.body || {};
    const okUser = username === (process.env.ADMIN_USERNAME || 'admin');
    const okPass = password === (process.env.ADMIN_PASSWORD || 'admin');
    if (!okUser || !okPass) return res.status(401).json({ error: 'Invalid credentials' });
    req.session.authed = true;
    store.log('auth', 'Owner logged into dashboard');
    res.json({ ok: true });
  });

  app.post('/api/logout-session', (req, res) => {
    req.session.destroy(() => res.json({ ok: true }));
  });

  app.get('/api/session', (req, res) => {
    res.json({ authed: !!req.session?.authed });
  });

  // ---------- Pairing (public - anyone may pair, per the bot's own spec) ----------
  app.post('/api/pair', async (req, res) => {
    const { number } = req.body || {};
    if (!number) return res.status(400).json({ error: 'Phone number required' });
    try {
      const code = await wa.requestPairingCode(number);
      res.json({ code });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/connection-status', (req, res) => {
    res.json(wa.getStatus());
  });

  // ---------- Dashboard data (requires login) ----------
  app.get('/api/overview', requireAuth, (req, res) => {
    const { settings, stats } = store.getState();
    const status = wa.getStatus();
    const cmds = listCommands();
    res.json({
      botName: settings.botName,
      ownerName: settings.ownerName,
      version: settings.version,
      prefix: settings.prefix,
      whatsapp: status,
      uptimeMs: Date.now() - stats.startedAt,
      commandsExecuted: stats.commandsExecuted,
      commandCount: cmds.length,
      enabledCommands: cmds.filter((c) => c.enabled).length,
      disabledCommands: cmds.filter((c) => !c.enabled).length,
      system: {
        nodeVersion: process.version,
        platform: os.platform(),
        cpuCount: os.cpus().length,
        totalMemMB: Math.round(os.totalmem() / 1024 / 1024),
        freeMemMB: Math.round(os.freemem() / 1024 / 1024),
        loadAvg: os.loadavg()
      }
    });
  });

  app.get('/api/settings', requireAuth, (req, res) => {
    res.json(store.getState().settings);
  });

  app.post('/api/settings', requireAuth, (req, res) => {
    const updated = store.updateSettings(req.body || {});
    store.log('settings', 'Settings updated from dashboard');
    res.json(updated);
  });

  app.get('/api/commands', requireAuth, (req, res) => {
    res.json(listCommands());
  });

  // ---------- Menu picture upload ----------
  app.post('/api/settings/menu-picture', requireAuth, (req, res) => {
    const { dataUrl } = req.body || {};
    if (!dataUrl || typeof dataUrl !== 'string') {
      return res.status(400).json({ error: 'No image provided' });
    }
    const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/.exec(dataUrl);
    if (!match) {
      return res.status(400).json({ error: 'Unsupported image type. Use PNG, JPEG or WEBP.' });
    }
    const mime = match[1];
    const ext = ALLOWED_IMAGE_TYPES[mime];
    const base64 = match[2];
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length > 8 * 1024 * 1024) {
      return res.status(400).json({ error: 'Image too large (max 8MB)' });
    }

    // Remove any previously uploaded menu picture (different extension included)
    for (const e of Object.values(ALLOWED_IMAGE_TYPES)) {
      const old = path.join(UPLOAD_DIR, `menu-picture.${e}`);
      if (fs.existsSync(old)) fs.unlinkSync(old);
    }

    const filePath = path.join(UPLOAD_DIR, `menu-picture.${ext}`);
    fs.writeFileSync(filePath, buffer);

    const publicUrl = `/uploads/menu-picture.${ext}?v=${Date.now()}`;
    store.updateSettings({ botPicturePath: filePath, botPictureUrl: '' });
    store.log('settings', 'Menu picture uploaded from dashboard');
    res.json({ ok: true, previewUrl: publicUrl });
  });

  app.delete('/api/settings/menu-picture', requireAuth, (req, res) => {
    for (const e of Object.values(ALLOWED_IMAGE_TYPES)) {
      const old = path.join(UPLOAD_DIR, `menu-picture.${e}`);
      if (fs.existsSync(old)) fs.unlinkSync(old);
    }
    store.updateSettings({ botPicturePath: '' });
    store.log('settings', 'Menu picture removed from dashboard');
    res.json({ ok: true });
  });

  app.post('/api/commands/:name/toggle', requireAuth, (req, res) => {
    const { name } = req.params;
    const { enabled } = req.body;
    store.setCommandEnabled(name, !!enabled);
    store.log('settings', `Command ${name} ${enabled ? 'enabled' : 'disabled'}`);
    res.json({ ok: true });
  });

  app.get('/api/logs', requireAuth, (req, res) => {
    const limit = Math.min(parseInt(req.query.limit) || 200, 2000);
    res.json(store.getState().logs.slice(0, limit));
  });

  app.post('/api/whatsapp/logout', requireAuth, async (req, res) => {
    await wa.logout();
    res.json({ ok: true });
  });

  app.get('/api/backup', requireAuth, (req, res) => {
    res.setHeader('Content-Disposition', 'attachment; filename="king-veedour-backup.json"');
    res.send(store.backup());
  });

  app.post('/api/restore', requireAuth, (req, res) => {
    try {
      store.restore(JSON.stringify(req.body));
      store.log('settings', 'Configuration restored from backup');
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, time: Date.now(), whatsapp: wa.getStatus().state });
  });

  return app;
}

module.exports = { createServer };
