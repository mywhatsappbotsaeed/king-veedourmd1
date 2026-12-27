const express = require('express');
const session = require('express-session');
const path = require('path');
const os = require('os');
const fs = require('fs');

const store = require('./store');
const wa = require('./whatsapp');
const { listCommands, registry } = require('./commands');

const UPLOAD_DIR = path.join(path.dirname(process.env.DB_FILE || path.join(__dirname, '..', 'data', 'store.json')), 'uploads');

// Allowed image mime types -> file extension, so an uploaded file can't be
// written with an arbitrary/executable extension.
const ALLOWED_IMAGE_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp'
};

// Lightweight per-IP throttling for the public pairing endpoints. For multi-instance
// deployments, enforce an additional edge/WAF limit in front of this process.
const publicLimits = new Map();
function consumePublicLimit(key, limit, windowMs) {
  const now = Date.now();
  const entry = publicLimits.get(key);
  if (!entry || now >= entry.resetAt) {
    publicLimits.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count += 1;
  return true;
}

function validSessionId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{10}$/.test(id);
}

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

  // ---------- Multi-pairing (public — any number of people can pair their own number) ----------

  // Starts a brand new session (its own WhatsApp connection) and returns its id.
  // The pairing page calls this once per "pair a number" attempt.
  app.post('/api/sessions', async (req, res) => {
    const number = String(req.body?.number || '').replace(/[^0-9]/g, '');
    if (number.length < 8 || number.length > 15) {
      return res.status(400).json({ error: 'Enter a valid international phone number (8–15 digits).' });
    }
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!consumePublicLimit(`create:${ip}`, 8, 60 * 60 * 1000)) {
      return res.status(429).json({ error: 'Too many pairing sessions from this network. Try again later.' });
    }
    const maxSessions = Math.max(1, Math.min(Number(store.getState().settings.maxSessions) || Number(process.env.MAX_SESSIONS) || 50, 500));
    if (store.listSessions().length >= maxSessions) {
      return res.status(429).json({ error: 'The bot has reached its session capacity. Contact the owner.' });
    }
    let sessionId;
    try {
      sessionId = wa.createSession(null);
      await wa.startSession(sessionId);
      res.json({ sessionId });
    } catch (err) {
      if (sessionId) wa.removeSession(sessionId);
      res.status(500).json({ error: 'Could not start a WhatsApp session. Please try again.' });
      store.log('error', `Public session start failed: ${err.message}`);
    }
  });

  app.post('/api/sessions/:id/pair', async (req, res) => {
    const { id } = req.params;
    const number = String(req.body?.number || '').replace(/[^0-9]/g, '');
    if (!validSessionId(id)) return res.status(400).json({ error: 'Invalid session.' });
    if (number.length < 8 || number.length > 15) return res.status(400).json({ error: 'Enter a valid international phone number.' });
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    if (!consumePublicLimit(`pair:${ip}`, 6, 15 * 60 * 1000)) {
      return res.status(429).json({ error: 'Too many pairing-code requests. Wait 15 minutes and try again.' });
    }
    try {
      const code = await wa.requestPairingCode(id, number);
      res.json({ code });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/sessions/:id/status', (req, res) => {
    if (!validSessionId(req.params.id)) return res.status(400).json({ error: 'Invalid session.' });
    res.json(wa.getStatus(req.params.id));
  });

  // ---------- Session management (owner only) ----------
  app.get('/api/sessions', requireAuth, (req, res) => {
    res.json(wa.listSessionsWithStatus());
  });

  app.post('/api/sessions/:id/logout', requireAuth, async (req, res) => {
    if (!validSessionId(req.params.id)) return res.status(400).json({ error: 'Invalid session.' });
    await wa.logoutSession(req.params.id);
    res.json({ ok: true });
  });

  app.delete('/api/sessions/:id', requireAuth, async (req, res) => {
    if (!validSessionId(req.params.id)) return res.status(400).json({ error: 'Invalid session.' });
    await wa.logoutSession(req.params.id).catch(() => {});
    wa.removeSession(req.params.id);
    res.json({ ok: true });
  });

  // ---------- Dashboard data (requires login) ----------
  app.get('/api/overview', requireAuth, (req, res) => {
    const { settings, stats } = store.getState();
    const sessions = wa.listSessionsWithStatus();
    const cmds = listCommands();
    res.json({
      botName: settings.botName,
      ownerName: settings.ownerName,
      version: settings.version,
      prefix: settings.prefix,
      sessions,
      connectedSessions: sessions.filter((s) => s.state === 'CONNECTED').length,
      totalSessions: sessions.length,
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
    const settings = { ...store.getState().settings };
    delete settings.botPicturePath;
    if (!settings.botPictureUrl && store.getState().settings.botPicturePath && fs.existsSync(store.getState().settings.botPicturePath)) {
      const ext = path.extname(store.getState().settings.botPicturePath).slice(1);
      settings.botPictureUrl = `/uploads/menu-picture.${ext}`;
    }
    res.json(settings);
  });

  app.post('/api/settings', requireAuth, (req, res) => {
    const input = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const allowed = {
      botName: ['string', 40], ownerName: ['string', 40], ownerNumber: ['string', 20],
      prefix: ['string', 3], autoReplyText: ['string', 500], welcomeText: ['string', 500],
      goodbyeText: ['string', 500], autoReactEmoji: ['string', 16]
    };
    const booleans = ['autoReply', 'autoReact', 'autoRead', 'autoTyping', 'autoViewStatus', 'autoReactStatus', 'welcomeEnabled', 'goodbyeEnabled', 'antilink'];
    const patch = {};
    for (const [key, [type, max]] of Object.entries(allowed)) {
      if (typeof input[key] === type) patch[key] = input[key].trim().slice(0, max);
    }
    for (const key of booleans) {
      if (typeof input[key] === 'boolean') patch[key] = input[key];
    }
    if (Number.isInteger(input.maxSessions)) patch.maxSessions = Math.max(1, Math.min(input.maxSessions, 500));
    if (patch.prefix !== undefined && !patch.prefix) return res.status(400).json({ error: 'Prefix cannot be empty.' });
    const updated = store.updateSettings(patch);
    store.log('settings', 'Settings updated from dashboard');
    res.json(updated);
  });


  // ---------- Per-WhatsApp-session configuration (owner only) ----------
  app.get('/api/sessions/:id/settings', requireAuth, (req, res) => {
    const id = req.params.id;
    if (!validSessionId(id) || !store.getState().sessions[id]) {
      return res.status(404).json({ error: 'WhatsApp session not found' });
    }
    res.json(store.getSessionSettings(id));
  });

  app.post('/api/sessions/:id/settings', requireAuth, (req, res) => {
    const id = req.params.id;
    if (!validSessionId(id) || !store.getState().sessions[id]) {
      return res.status(404).json({ error: 'WhatsApp session not found' });
    }
    const input = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const stringFields = {
      prefix: 3, autoReplyText: 500, welcomeText: 500, goodbyeText: 500, autoReactEmoji: 16
    };
    const booleanFields = ['autoReply', 'autoReact', 'autoRead', 'autoTyping', 'autoViewStatus', 'autoReactStatus', 'welcomeEnabled', 'goodbyeEnabled', 'antilink'];
    const patch = {};
    for (const [key, max] of Object.entries(stringFields)) {
      if (typeof input[key] === 'string') patch[key] = input[key].trim().slice(0, max);
    }
    for (const key of booleanFields) {
      if (typeof input[key] === 'boolean') patch[key] = input[key];
    }
    if (patch.prefix !== undefined && !patch.prefix) {
      return res.status(400).json({ error: 'Prefix cannot be empty.' });
    }
    const updated = store.updateSessionSettings(id, patch);
    store.log('settings', 'Settings updated for WhatsApp session ' + id);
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
    const { enabled } = req.body || {};
    if (!registry.has(name)) return res.status(404).json({ error: 'Unknown command.' });
    if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be a boolean.' });
    store.setCommandEnabled(name, enabled);
    store.log('settings', `Command ${name} ${enabled ? 'enabled' : 'disabled'}`);
    res.json({ ok: true });
  });

  app.get('/api/logs', requireAuth, (req, res) => {
    const limit = Math.min(parseInt(req.query.limit) || 200, 2000);
    res.json(store.getState().logs.slice(0, limit));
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
    const sessions = wa.listSessionsWithStatus();
    res.json({
      ok: true,
      time: Date.now(),
      sessions: sessions.length,
      connected: sessions.filter((s) => s.state === 'CONNECTED').length
    });
  });

  return app;
}

module.exports = { createServer };
