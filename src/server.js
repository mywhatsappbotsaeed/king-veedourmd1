const express = require('express');
const session = require('express-session');
const path = require('path');
const os = require('os');

const store = require('./store');
const wa = require('./whatsapp');
const { listCommands } = require('./commands');

function createServer() {
  const app = express();
  app.use(express.json());
  app.use(session({
    secret: process.env.SESSION_SECRET || 'insecure-dev-secret-change-me',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 1000 * 60 * 60 * 12 }
  }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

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
