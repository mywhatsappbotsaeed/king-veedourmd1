const express = require('express');
const session = require('express-session');
const path = require('path');
const os = require('os');
const fs = require('fs');
const crypto = require('crypto');

const store = require('./store');
const wa = require('./whatsapp');
const { listCommands, registry } = require('./commands');
const { canAcceptNewSessions } = require('./session-allocation');
const scheduler = require('./scheduler');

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
const SESSION_DIR = path.join(path.dirname(process.env.DB_FILE || path.join(__dirname, '..', 'data', 'store.json')), 'web-sessions');
const DEV_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

class FileSessionStore extends session.Store {
  constructor(directory) {
    super();
    this.directory = directory;
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    // Reclaim expired dashboard-session files immediately on boot. This directory
    // is separate from WhatsApp auth, so cleanup never touches pairing credentials.
    this.cleanup().then((result) => {
      if (result.removed) console.log('[web-session-cleanup] removed', result.removed, 'expired/corrupt files');
    }).catch((err) => console.error('[web-session-cleanup] startup cleanup failed:', err.message));
    this.cleanupTimer = setInterval(() => this.cleanup().catch((err) => {
      console.error('[web-session-cleanup] periodic cleanup failed:', err.message);
    }), 60 * 60 * 1000);
    this.cleanupTimer.unref?.();
  }

  fileFor(sid) {
    const safeName = crypto.createHash('sha256').update(String(sid)).digest('hex');
    return path.join(this.directory, safeName + '.json');
  }

  get(sid, callback) {
    fs.promises.readFile(this.fileFor(sid), 'utf8').then(async raw => {
      const record = JSON.parse(raw);
      if (!record.expiresAt || record.expiresAt <= Date.now()) {
        await fs.promises.unlink(this.fileFor(sid)).catch(() => {});
        return callback(null, null);
      }
      callback(null, record.session);
    }).catch(err => callback(err.code === 'ENOENT' ? null : err, null));
  }

  set(sid, sess, callback = () => {}) {
    const expiresAt = sess.cookie?.expires
      ? new Date(sess.cookie.expires).getTime()
      : Date.now() + (Number(sess.cookie?.originalMaxAge) || 12 * 60 * 60 * 1000);
    const target = this.fileFor(sid);
    const temporary = target + '.' + process.pid + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
    fs.promises.writeFile(temporary, JSON.stringify({ expiresAt, session: sess }), { mode: 0o600 })
      .then(() => fs.promises.rename(temporary, target))
      .then(() => callback(null))
      .catch(async err => {
        await fs.promises.unlink(temporary).catch(() => {});
        callback(err);
      });
  }

  destroy(sid, callback = () => {}) {
    fs.promises.unlink(this.fileFor(sid))
      .then(() => callback(null))
      .catch(err => callback(err.code === 'ENOENT' ? null : err));
  }

  touch(sid, sess, callback) {
    this.set(sid, sess, callback);
  }

  async cleanup() {
    const names = await fs.promises.readdir(this.directory).catch(() => []);
    let removed = 0;
    // Process bounded batches so a large backlog cannot create 100k concurrent
    // reads/promises and exhaust memory during recovery.
    const candidates = names.filter(name => name.endsWith('.json'));
    for (let i = 0; i < candidates.length; i += 250) {
      const batch = candidates.slice(i, i + 250);
      const results = await Promise.all(batch.map(async name => {
        const file = path.join(this.directory, name);
        try {
          const record = JSON.parse(await fs.promises.readFile(file, 'utf8'));
          if (!record.expiresAt || record.expiresAt <= Date.now()) {
            await fs.promises.unlink(file);
            return 1;
          }
        } catch (_) {
          // Corrupt dashboard cookie records are disposable; WhatsApp auth is
          // stored elsewhere and is deliberately never considered here.
          await fs.promises.unlink(file).catch(() => {});
          return 1;
        }
        return 0;
      }));
      removed += results.reduce((sum, value) => sum + value, 0);
    }
    // Keep the dashboard cookie store bounded even if automated traffic creates
    // many distinct browser sessions. This directory contains only dashboard
    // login cookies; WhatsApp pairing credentials live under AUTH_DIR and are
    // never touched by this cleanup.
    const remaining = (await fs.promises.readdir(this.directory).catch(() => []))
      .filter(name => name.endsWith('.json'));
    let capped = 0;
    if (remaining.length > 2000) {
      const ranked = [];
      for (let i = 0; i < remaining.length; i += 250) {
        const batch = remaining.slice(i, i + 250);
        const stats = await Promise.all(batch.map(async name => {
          try {
            const stat = await fs.promises.stat(path.join(this.directory, name));
            return { name, mtimeMs: stat.mtimeMs };
          } catch (_) { return null; }
        }));
        ranked.push(...stats.filter(Boolean));
      }
      ranked.sort((a, b) => a.mtimeMs - b.mtimeMs);
      const excess = Math.max(0, ranked.length - 2000);
      for (const item of ranked.slice(0, excess)) {
        try {
          await fs.promises.unlink(path.join(this.directory, item.name));
          removed++;
          capped++;
        } catch (_) {}
      }
    }
    return { removed, scanned: candidates.length, capped };
  }
}
function consumePublicLimit(key, limit, windowMs) {
  const now = Date.now();
  if (publicLimits.size > 5000) {
    for (const [storedKey, value] of publicLimits) {
      if (value.resetAt <= now) publicLimits.delete(storedKey);
    }
    while (publicLimits.size > 10000) publicLimits.delete(publicLimits.keys().next().value);
  }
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
  const production = process.env.NODE_ENV === 'production';
  if (production && (
    !process.env.SESSION_SECRET ||
    process.env.SESSION_SECRET.length < 32 ||
    process.env.SESSION_SECRET === 'change-this-to-a-long-random-string' ||
    process.env.SESSION_SECRET.startsWith('replace-')
  )) {
    throw new Error('Production security configuration is incomplete: set a random SESSION_SECRET of at least 32 characters.');
  }

  const app = express();
  app.set('trust proxy', process.env.TRUST_PROXY === 'false' ? false : 1);
  app.use(express.json({ limit: '12mb' }));

  // Server 1 is the control plane. Servers 2, 3 and 4 run private WhatsApp workers
  // and accept API traffic only from Server 1 using the shared cluster token.
  const clusterRole = process.env.CLUSTER_ROLE === 'worker' ? 'worker' : 'master';
  const workerConfigs = [
    {
      id: 'server-2',
      name: process.env.WORKER_NAME || 'Server 2',
      url: String(process.env.WORKER_URL || '').replace(/\/+$/, ''),
      serviceId: process.env.RAILWAY_SERVER2_SERVICE_ID || ''
    },
    {
      id: 'server-3',
      name: process.env.WORKER_NAME_3 || 'Server 3',
      url: String(process.env.WORKER_URL_3 || '').replace(/\/+$/, ''),
      serviceId: process.env.RAILWAY_SERVER3_SERVICE_ID || ''
    },
    {
      id: 'server-4',
      name: process.env.WORKER_NAME_4 || 'Server 4',
      url: String(process.env.WORKER_URL_4 || '').replace(/\/+$/, ''),
      serviceId: process.env.RAILWAY_SERVER4_SERVICE_ID || ''
    }
  ];
  const clusterToken = String(process.env.CLUSTER_TOKEN || '');
  const sessionReservations = new Map();
  if ((clusterRole === 'worker' || workerConfigs.some(worker => worker.url)) && clusterToken.length < 32) {
    throw new Error('Cluster mode requires a CLUSTER_TOKEN of at least 32 characters.');
  }

  function hasValidClusterToken(req) {
    const supplied = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const a = Buffer.from(supplied);
    const b = Buffer.from(clusterToken);
    return !!clusterToken && a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  async function requestWorkerAt(url, req, targetPath = req.originalUrl) {
    if (!url || !clusterToken) throw new Error('Worker is not configured.');
    const headers = { authorization: 'Bearer ' + clusterToken };
    let body;
    if (!['GET', 'HEAD'].includes(req.method)) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(req.body ?? {});
    }
    return fetch(url + targetPath, {
      method: req.method,
      headers,
      body,
      signal: AbortSignal.timeout(15000)
    });
  }

  async function syncWorkerConfig(targets = workerConfigs) {
    if (clusterRole !== 'master') return;
    const state = store.getState();
    const settings = { ...state.settings };
    delete settings.botPicturePath;
    const body = JSON.stringify({
      settings,
      commands: state.commands || {},
      commandPolicies: state.commandPolicies || {},
      users: state.users || {},
      groups: state.groups || {}
    });
    for (const worker of targets.filter(item => item.url)) {
      const response = await fetch(worker.url + '/api/cluster/sync', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + clusterToken,
          'content-type': 'application/json'
        },
        body,
        signal: AbortSignal.timeout(15000)
      });
      if (!response.ok) throw new Error(worker.name + ' configuration sync failed (' + response.status + ').');
    }
  }

  async function proxyWorkerRequest(req, res, targetPath = req.originalUrl) {
    let lastError = null;
    for (const worker of workerConfigs.filter(item => item.url)) {
      try {
        const upstream = await requestWorkerAt(worker.url, req, targetPath);
        if (upstream.status === 404) {
          await upstream.arrayBuffer();
          continue;
        }
        const payload = Buffer.from(await upstream.arrayBuffer());
        res.status(upstream.status);
        const contentType = upstream.headers.get('content-type');
        if (contentType) res.set('content-type', contentType);
        return res.send(payload);
      } catch (err) {
        lastError = err;
      }
    }
    if (!lastError) return res.status(404).json({ error: 'WhatsApp session not found on any worker.' });
    return res.status(503).json({ error: 'All configured WhatsApp workers are unavailable. Please try again shortly.' });
  }

  // A worker has no public dashboard: every request, including static files,
  // must carry Server 1's private cluster token.
  app.use((req, res, next) => {
    // Railway's configured healthcheck has no auth header; expose only the
    // minimal health summary while keeping every worker API token-protected.
    if (clusterRole === 'worker' && req.path !== '/api/health' && !hasValidClusterToken(req)) {
      return res.status(404).json({ error: 'Not found.' });
    }
    next();
  });
  app.use(session({
    name: 'kingveedour.sid',
    secret: process.env.SESSION_SECRET || DEV_SESSION_SECRET,
    // Keep dashboard login sessions in memory so a full persistent volume cannot block owner login.
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      maxAge: 1000 * 60 * 60 * 12,
      httpOnly: true,
      sameSite: 'lax',
      secure: production
    }
  }));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  // Server 1 reads menu pictures from Server 3, which has the available upload storage.
  app.get(/^\/uploads\/menu-picture\.(png|jpg|jpeg|webp)$/, async (req, res, next) => {
    if (clusterRole !== 'master') return next();
    const mediaWorker = workerConfigs.find(worker => worker.id === 'server-3');
    if (!mediaWorker?.url || !clusterToken) return next();
    try {
      const upstream = await fetch(mediaWorker.url + req.path, {
        headers: { authorization: 'Bearer ' + clusterToken },
        signal: AbortSignal.timeout(12000)
      });
      if (!upstream.ok) return next();
      const payload = Buffer.from(await upstream.arrayBuffer());
      res.set('content-type', upstream.headers.get('content-type') || 'application/octet-stream');
      return res.send(payload);
    } catch (_) {
      return next();
    }
  });
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  app.use('/uploads', express.static(UPLOAD_DIR));

  // Forward session-specific API calls for sessions owned by Server 2.
  app.use(async (req, res, next) => {
    if (clusterRole !== 'master' || !workerConfigs.some(worker => worker.url)) return next();
    const match = /^\/api\/sessions\/([A-Za-z0-9_-]{10})(?:\/|$)/.exec(req.path);
    if (!match || store.getState().sessions[match[1]]) return next();
    return proxyWorkerRequest(req, res);
  });

  // Dashboard APIs require an authenticated owner session. On Server 2, the
  // private master-to-worker cluster token is the only accepted alternative.
  const requireAuth = (req, res, next) => {
    if (req.session?.authed === true) return next();
    if (clusterRole === 'worker' && hasValidClusterToken(req)) return next();
    return res.status(401).json({ error: 'Please sign in to the owner dashboard.' });
  };

  // Keep Server 2's bot behavior aligned with the central dashboard without
  // copying WhatsApp auth files, session records, or encrypted secrets.
  app.post('/api/cluster/sync', (req, res) => {
    if (clusterRole !== 'worker') return res.status(404).json({ error: 'Not found.' });
    const input = req.body && typeof req.body === 'object' ? req.body : {};
    const state = store.getState();
    if (input.settings && typeof input.settings === 'object' && !Array.isArray(input.settings)) {
      store.updateSettings(input.settings);
    }
    if (input.commands && typeof input.commands === 'object' && !Array.isArray(input.commands)) state.commands = input.commands;
    if (input.commandPolicies && typeof input.commandPolicies === 'object' && !Array.isArray(input.commandPolicies)) state.commandPolicies = input.commandPolicies;
    if (input.users && typeof input.users === 'object' && !Array.isArray(input.users)) state.users = input.users;
    if (input.groups && typeof input.groups === 'object' && !Array.isArray(input.groups)) state.groups = input.groups;
    store.save();
    res.json({ ok: true });
  });

  app.get('/api/cluster/scheduled', (req, res) => {
    if (clusterRole !== 'worker' || !hasValidClusterToken(req)) return res.status(404).json({ error: 'Not found.' });
    res.json((store.getState().scheduledJobs || []).map(job => ({ ...job, serverId: process.env.SERVER_NAME || 'worker' })));
  });

  // Mirror central dashboard configuration changes to Server 2 after the
  // master has saved them. WhatsApp sessions and auth remain server-local.
  app.use((req, res, next) => {
    const syncPath = /^\/api\/(?:settings|admin\/security|admin\/integrations|commands\/[^/]+\/(?:toggle|policy))$/.test(req.path);
    if (clusterRole === 'master' && workerConfigs.some(worker => worker.url) && req.method === 'POST' && syncPath) {
      res.once('finish', () => {
        if (res.statusCode < 400) syncWorkerConfig().catch(err => store.log('cluster', 'Worker settings sync failed: ' + err.message));
      });
    }
    next();
  });

  // ---------- Auth ----------
  app.post('/api/login', (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const limitKey = 'login:' + ip;
    const security = store.getState().settings;
    if (!consumePublicLimit(limitKey, security.loginMaxAttempts || 8, (security.loginWindowMinutes || 15) * 60 * 1000)) {
      return res.status(429).json({ error: 'Too many login attempts. Wait 15 minutes and try again.' });
    }

    // Passwordless owner dashboard access was explicitly requested.
    publicLimits.delete(limitKey);
    req.session.regenerate(err => {
      if (err) return res.status(500).json({ error: 'Could not create a secure dashboard session.' });
      req.session.authed = true;
      req.session.save(saveErr => {
        if (saveErr) return res.status(500).json({ error: 'Could not save dashboard session.' });
        store.log('auth', 'Owner logged into dashboard');
        res.json({ ok: true });
      });
    });
  });

  app.post('/api/logout-session', (req, res) => {
    req.session.destroy(() => res.json({ ok: true }));
  });

  app.get('/api/session', (req, res) => {
    res.json({ authed: req.session?.authed === true });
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
    const security = store.getState().settings;
    if (!consumePublicLimit(`create:${ip}`, security.pairCreateLimit || 8, (security.pairCreateWindowMinutes || 60) * 60 * 1000)) {
      return res.status(429).json({ error: 'Too many pairing sessions from this network. Try again later.' });
    }
    const local = getLocalServerSnapshot('server-1', process.env.SERVER_NAME || 'Server 1', 'master');
    const remote = await Promise.all(workerConfigs.filter(worker => worker.url).map(async worker => {
      try {
        const response = await fetch(worker.url + '/api/cluster/management', {
          headers: { authorization: 'Bearer ' + clusterToken },
          signal: AbortSignal.timeout(8000)
        });
        if (!response.ok) throw new Error(worker.name + ' returned ' + response.status);
        const snapshot = await response.json();
        return { ...snapshot, id: worker.id, name: worker.name, url: worker.url, online: true };
      } catch (err) {
        store.log('cluster', worker.name + ' status check failed: ' + err.message);
        return null;
      }
    }));
    const candidates = [local, ...remote.filter(Boolean)]
      .map(server => ({
        ...server,
        // The master setting is authoritative; worker configuration is synced
        // before a new session is created on that worker.
        maxSessions: Math.max(1, Number(local.maxSessions) || 50),
        reservedSessions: sessionReservations.get(server.id) || 0
      }))
      .filter(canAcceptNewSessions)
      .sort((a, b) =>
        ((a.totalSessions + a.reservedSessions) / a.maxSessions) -
        ((b.totalSessions + b.reservedSessions) / b.maxSessions)
      );

    for (const candidate of candidates) {
      const reserved = sessionReservations.get(candidate.id) || 0;
      sessionReservations.set(candidate.id, reserved + 1);
      let sessionId;
      try {
        if (candidate.id === 'server-1') {
          sessionId = wa.createSession(null);
          // Keep each WhatsApp session's credentials on the server that owns it.
          store.updateSession(sessionId, {
            pairingNumberHash: crypto.createHash('sha256').update(number).digest('hex'),
            channelFollowPending: true
          });
          await wa.startSession(sessionId);
          return res.json({ sessionId, server: 'server-1' });
        }

        const worker = workerConfigs.find(item => item.id === candidate.id);
        if (!worker?.url) continue;
        await syncWorkerConfig([worker]);
        const upstream = await fetch(worker.url + '/api/sessions', {
          method: 'POST',
          headers: {
            authorization: 'Bearer ' + clusterToken,
            'content-type': 'application/json'
          },
          body: JSON.stringify({ number }),
          signal: AbortSignal.timeout(20000)
        });
        const payload = await upstream.json().catch(() => ({}));
        if (upstream.status === 429 || upstream.status === 503) continue;
        return res.status(upstream.status).json(payload);
      } catch (err) {
        if (candidate.id === 'server-1') {
          if (sessionId) wa.removeSession(sessionId);
          store.log('error', `Public session start failed: ${err.message}`);
          return res.status(500).json({ error: 'Could not start a WhatsApp session. Please try again.' });
        }
        store.log('cluster', candidate.name + ' could not accept a new session: ' + err.message);
      } finally {
        const remaining = (sessionReservations.get(candidate.id) || 1) - 1;
        if (remaining > 0) sessionReservations.set(candidate.id, remaining);
        else sessionReservations.delete(candidate.id);
      }
    }

    return res.status(429).json({ error: 'All available WhatsApp servers have reached their session capacity or are currently unavailable. Please try again later.' });
  });

  app.post('/api/sessions/:id/pair', async (req, res) => {
    const { id } = req.params;
    const number = String(req.body?.number || '').replace(/[^0-9]/g, '');
    if (!validSessionId(id) || !store.getState().sessions[id]) return res.status(404).json({ error: 'WhatsApp session not found.' });
    if (number.length < 8 || number.length > 15) return res.status(400).json({ error: 'Enter a valid international phone number.' });
    const expectedHash = store.getState().sessions[id].pairingNumberHash;
    const actualHash = crypto.createHash('sha256').update(number).digest('hex');
    if (!expectedHash || expectedHash !== actualHash) {
      return res.status(403).json({ error: 'This pairing session was created for a different phone number. Start a new pairing session.' });
    }
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const security = store.getState().settings;
    if (!consumePublicLimit(`pair:${ip}`, security.pairCodeLimit || 6, (security.pairCodeWindowMinutes || 15) * 60 * 1000)) {
      return res.status(429).json({ error: 'Too many pairing-code requests. Wait 15 minutes and try again.' });
    }
    try {
      const code = await wa.requestPairingCode(id, number);
      res.json({ code });
    } catch (err) {
      wa.removeSession(id);
      res.status(400).json({ error: err.message });
    }
  });

  // A visitor can cancel only their unpaired, not-yet-connected session.
  // The random session ID is the cancellation capability; paired sessions are protected.
  app.delete('/api/sessions/:id/pending', (req, res) => {
    const { id } = req.params;
    const record = store.getState().sessions[id];
    if (!validSessionId(id) || !record) return res.status(404).json({ error: 'WhatsApp session not found.' });
    const status = wa.getStatus(id);
    if (record.phoneNumber || status.state === 'CONNECTED' || Date.now() - Number(record.createdAt || 0) > 30 * 60 * 1000) {
      return res.status(409).json({ error: 'Only a newly created, unpaired session can be cancelled here.' });
    }
    wa.removeSession(id);
    store.log('pairing', 'Visitor cancelled an unpaired WhatsApp session.');
    res.json({ ok: true });
  });

  app.get('/api/sessions/:id/status', (req, res) => {
    if (!validSessionId(req.params.id) || !store.getState().sessions[req.params.id]) return res.status(404).json({ error: 'WhatsApp session not found.' });
    res.json(wa.getStatus(req.params.id));
  });

  // ---------- Central server management ----------
  function getLocalServerSnapshot(id, name, role) {
    const sessions = wa.listSessionsWithStatus();
    const state = store.getState();
    let storage = null;
    try {
      const mountPath = process.env.RAILWAY_VOLUME_MOUNT_PATH || '/data';
      const disk = fs.statfsSync(mountPath);
      const totalBytes = disk.blocks * disk.bsize;
      const usedBytes = (disk.blocks - disk.bfree) * disk.bsize;
      const freeBytes = disk.bavail * disk.bsize;
      storage = {
        mountPath,
        totalMB: +(totalBytes / 1048576).toFixed(1),
        usedMB: +(usedBytes / 1048576).toFixed(1),
        freeMB: +(freeBytes / 1048576).toFixed(1),
        percentUsed: totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0
      };
    } catch (_) {}
    return {
      id, name, role, online: true,
      uptimeMs: Math.round(process.uptime() * 1000),
      maxSessions: Math.max(1, Math.min(Number(state.settings.maxSessions) || Number(process.env.MAX_SESSIONS) || 50, 500)),
      acceptsNewSessions: process.env.SESSION_ALLOCATION_DISABLED !== 'true',
      storage,
      totalSessions: sessions.length,
      connectedSessions: sessions.filter(item => item.state === 'CONNECTED').length,
      registeredUsers: Object.keys(state.users || {}).length,
      users: sessions.map(item => ({
        sessionId: item.id,
        phoneNumber: item.user?.id ? item.user.id.split(':')[0] : (item.phoneNumber || ''),
        label: item.label || 'WhatsApp session',
        state: item.state || 'UNKNOWN',
        createdAt: item.createdAt || null
      }))
    };
  }

  async function railwayGraphql(query, variables) {
    if (!process.env.RAILWAY_API_TOKEN) throw new Error('Set RAILWAY_API_TOKEN on Server 1 to enable Railway controls.');
    const headers = { 'content-type': 'application/json' };
    if (process.env.RAILWAY_TOKEN_TYPE === 'project') {
      headers['Project-Access-Token'] = process.env.RAILWAY_API_TOKEN;
    } else {
      headers.authorization = 'Bearer ' + process.env.RAILWAY_API_TOKEN;
    }
    const response = await fetch('https://backboard.railway.com/graphql/v2', {
      method: 'POST', headers, body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(15000)
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.errors?.length) {
      throw new Error(payload.errors?.map(item => item.message).join('; ') || 'Railway API request failed (' + response.status + ').');
    }
    return payload.data || {};
  }

  app.get('/api/cluster/management', (req, res) => {
    if (clusterRole !== 'worker') return res.status(404).json({ error: 'Not found.' });
    const serverId = ['server-2', 'server-3', 'server-4'].includes(process.env.SERVER_ID) ? process.env.SERVER_ID : 'server-2';
    const defaultName = { 'server-2': 'Server 2', 'server-3': 'Server 3', 'server-4': 'Server 4' }[serverId];
    res.json(getLocalServerSnapshot(serverId, process.env.SERVER_NAME || defaultName, 'worker'));
  });

  // Server 3 is the persistent owner of the menu image. Server 1 reads only
  // this small metadata response so its nearly-full volume never stores it.
  app.get('/api/cluster/menu-picture', requireAuth, (req, res) => {
    if (clusterRole !== 'worker' || process.env.SERVER_ID !== 'server-3') {
      return res.status(404).json({ error: 'Not found.' });
    }
    const picturePath = store.getState().settings.botPicturePath;
    if (!picturePath || !fs.existsSync(picturePath)) return res.json({ extension: null });
    const extension = path.extname(picturePath).slice(1).toLowerCase();
    if (!Object.values(ALLOWED_IMAGE_TYPES).includes(extension)) return res.json({ extension: null });
    return res.json({ extension });
  });

  app.get('/api/admin/servers', requireAuth, async (req, res) => {
    const local = getLocalServerSnapshot('server-1', process.env.SERVER_NAME || 'Server 1', 'master');
    if (clusterRole !== 'master') return res.json({ servers: [local], controlsConfigured: false, workerConfigured: false, workerOnline: false });
    const servers = [local];
    for (const worker of workerConfigs) {
      if (!worker.url) {
        servers.push({
          id: worker.id, name: worker.name, role: 'worker', online: false,
          uptimeMs: 0, maxSessions: local.maxSessions, totalSessions: 0,
          connectedSessions: 0, registeredUsers: 0, users: []
        });
        continue;
      }
      try {
        const upstream = await fetch(worker.url + '/api/cluster/management', {
          headers: { authorization: 'Bearer ' + clusterToken },
          signal: AbortSignal.timeout(8000)
        });
        if (!upstream.ok) throw new Error(worker.name + ' returned ' + upstream.status);
        const remote = await upstream.json();
        servers.push({ ...remote, id: worker.id, name: worker.name || remote.name || worker.id, online: true });
      } catch (_) {
        servers.push({
          id: worker.id, name: worker.name, role: 'worker', online: false,
          uptimeMs: 0, maxSessions: local.maxSessions, totalSessions: 0,
          connectedSessions: 0, registeredUsers: 0, users: []
        });
      }
    }
    const configuredWorkers = workerConfigs.filter(worker => worker.url);
    res.json({
      servers,
      totalSessions: servers.reduce((sum, item) => sum + item.totalSessions, 0),
      connectedSessions: servers.reduce((sum, item) => sum + item.connectedSessions, 0),
      controlsConfigured: !!(process.env.RAILWAY_API_TOKEN && process.env.SERVER_CONTROL_KEY &&
        process.env.RAILWAY_PROJECT_ID && process.env.RAILWAY_ENVIRONMENT_ID &&
        process.env.RAILWAY_SERVER1_SERVICE_ID && process.env.RAILWAY_SERVER2_SERVICE_ID &&
        process.env.RAILWAY_SERVER3_SERVICE_ID && process.env.RAILWAY_SERVER4_SERVICE_ID),
      workerConfigured: workerConfigs.every(worker => !!worker.url),
      workerOnline: configuredWorkers.length === 3 && servers.filter(item => item.role === 'worker' && item.online).length === 3
    });
  });

  app.post('/api/admin/servers/:serverId/action', requireAuth, async (req, res) => {
    const serverId = req.params.serverId;
    const action = req.body?.action;
    if (!['server-1', 'server-2', 'server-3', 'server-4'].includes(serverId)) return res.status(404).json({ error: 'Unknown server.' });
    if (!['restart', 'stop'].includes(action)) return res.status(400).json({ error: 'Choose restart or stop.' });
    const suppliedKey = String(req.headers['x-server-control-key'] || '');
    const expectedKey = String(process.env.SERVER_CONTROL_KEY || '');
    const a = Buffer.from(suppliedKey);
    const b = Buffer.from(expectedKey);
    if (!expectedKey || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(403).json({ error: 'Server control key is missing or incorrect.' });
    }
    const serviceVariable = {
      'server-1': 'RAILWAY_SERVER1_SERVICE_ID',
      'server-2': 'RAILWAY_SERVER2_SERVICE_ID',
      'server-3': 'RAILWAY_SERVER3_SERVICE_ID',
      'server-4': 'RAILWAY_SERVER4_SERVICE_ID'
    }[serverId];
    const serviceId = process.env[serviceVariable];
    if (!serviceId || !process.env.RAILWAY_PROJECT_ID || !process.env.RAILWAY_ENVIRONMENT_ID || !process.env.RAILWAY_API_TOKEN) {
      return res.status(503).json({ error: 'Railway control is not configured. Add the required Railway variables to Server 1.' });
    }
    try {
      const instanceData = await railwayGraphql(
        'query ServerInstance($serviceId: String!, $environmentId: String!) { serviceInstance(serviceId: $serviceId, environmentId: $environmentId) { latestDeployment { id status } } }',
        { serviceId, environmentId: process.env.RAILWAY_ENVIRONMENT_ID }
      );
      const deploymentId = instanceData.serviceInstance?.latestDeployment?.id;
      if (!deploymentId) return res.status(409).json({ error: 'No deployment was found for this server.' });
      const mutation = action === 'restart'
        ? 'mutation RestartDeployment($id: String!) { deploymentRestart(id: $id) }'
        : 'mutation StopDeployment($id: String!) { deploymentStop(id: $id) }';
      await railwayGraphql(mutation, { id: deploymentId });
      store.log('server-management', action + ' requested for ' + serverId);
      return res.json({ ok: true, action, serverId, deploymentId });
    } catch (err) {
      return res.status(502).json({ error: err.message || 'Railway server action failed.' });
    }
  });

  // ---------- Session management (owner only) ----------
  app.get('/api/sessions', requireAuth, async (req, res) => {
    const allSessions = wa.listSessionsWithStatus().map(item => ({ ...item, server: 'server-1' }));
    if (clusterRole !== 'master') return res.json(allSessions);
    const results = await Promise.all(workerConfigs.filter(worker => worker.url).map(async worker => {
      try {
        const upstream = await fetch(worker.url + '/api/sessions', {
          headers: { authorization: 'Bearer ' + clusterToken },
          signal: AbortSignal.timeout(12000)
        });
        if (!upstream.ok) throw new Error(worker.name + ' returned ' + upstream.status);
        const remoteSessions = await upstream.json();
        return { worker, sessions: Array.isArray(remoteSessions) ? remoteSessions : [], online: true };
      } catch (error) {
        return { worker, sessions: [], online: false, error };
      }
    }));
    for (const result of results) {
      allSessions.push(...result.sessions.map(item => ({ ...item, server: result.worker.id })));
    }
    const onlineCount = results.filter(result => result.online).length;
    res.set('X-Worker-Status', onlineCount === results.length ? 'online' : onlineCount ? 'partial' : 'offline');
    return res.json(allSessions);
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
  app.get('/api/overview', requireAuth, async (req, res) => {
    const { settings, stats } = store.getState();
    const sessions = wa.listSessionsWithStatus();
    const cmds = listCommands();
    const overview = {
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
    };
    if (clusterRole === 'master') {
      overview.workers = [{ name: process.env.SERVER_NAME || 'Server 1', id: 'server-1', online: true }];
      for (const worker of workerConfigs) {
        if (!worker.url) {
          overview.workers.push({ name: worker.name, id: worker.id, online: false });
          continue;
        }
        try {
          const upstream = await fetch(worker.url + '/api/overview', {
            headers: { authorization: 'Bearer ' + clusterToken },
            signal: AbortSignal.timeout(12000)
          });
          if (!upstream.ok) throw new Error(worker.name + ' returned ' + upstream.status);
          const remote = await upstream.json();
          const remoteSessions = Array.isArray(remote.sessions) ? remote.sessions : [];
          overview.sessions.push(...remoteSessions.map(item => ({ ...item, server: worker.id })));
          overview.workers.push({ name: worker.name, id: worker.id, online: true });
        } catch (_) {
          overview.workers.push({ name: worker.name, id: worker.id, online: false });
        }
      }
      overview.totalSessions = overview.sessions.length;
      overview.connectedSessions = overview.sessions.filter(item => item.state === 'CONNECTED').length;
    } else {
      const serverId = ['server-2', 'server-3', 'server-4'].includes(process.env.SERVER_ID) ? process.env.SERVER_ID : 'server-2';
      const defaultName = { 'server-2': 'Server 2', 'server-3': 'Server 3', 'server-4': 'Server 4' }[serverId];
      overview.workers = [{ name: process.env.SERVER_NAME || defaultName, id: serverId, online: true }];
    }
    res.json(overview);
  });

  // Persist admin-panel catalogue preferences without pretending that
  // unsupported switches are wired into WhatsApp runtime behaviour.
  app.get('/api/admin/panel-catalogue', requireAuth, (req, res) => {
    const catalogue = store.getState().settings.adminPanelCatalogue;
    res.json(catalogue && typeof catalogue === 'object' && !Array.isArray(catalogue) ? catalogue : {});
  });

  app.post('/api/admin/panel-catalogue', requireAuth, (req, res) => {
    const input = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const categoryId = String(input.categoryId || '');
    const settings = input.settings;
    if (!/^[a-z0-9-]{1,80}$/.test(categoryId) || !settings || typeof settings !== 'object' || Array.isArray(settings)) {
      return res.status(400).json({ error: 'A valid category and settings object are required.' });
    }
    const entries = Object.entries(settings);
    if (entries.length > 100) return res.status(400).json({ error: 'Too many settings in one category.' });
    const clean = {};
    for (const [key, value] of entries) {
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(key)) return res.status(400).json({ error: 'Invalid setting name.' });
      if (typeof value === 'string') {
        if (value.length > 3000) return res.status(400).json({ error: 'A setting is too long.' });
        clean[key] = value;
      } else if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
        clean[key] = value;
      } else {
        return res.status(400).json({ error: 'Only text, number and on/off settings are supported.' });
      }
    }
    const current = store.getState().settings.adminPanelCatalogue;
    const catalogue = current && typeof current === 'object' && !Array.isArray(current) ? current : {};
    catalogue[categoryId] = { ...(catalogue[categoryId] || {}), ...clean };
    store.updateSettings({ adminPanelCatalogue: catalogue });
    store.log('settings', 'Admin panel category saved: ' + categoryId);
    res.json({ ok: true, settings: catalogue[categoryId] });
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
      botName: ['string', 40], menuFooter: ['string', 180], ownerName: ['string', 40], ownerNumber: ['string', 20],
      prefix: ['string', 3], autoReplyText: ['string', 500], welcomeText: ['string', 500],
      goodbyeText: ['string', 500], autoReactEmoji: ['string', 16], aiModel: ['string', 80]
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
    const securityRanges = {
      loginMaxAttempts: [1, 30], loginWindowMinutes: [1, 1440],
      pairCreateLimit: [1, 100], pairCreateWindowMinutes: [1, 1440],
      pairCodeLimit: [1, 30], pairCodeWindowMinutes: [1, 1440]
    };
    for (const [key, [min, max]] of Object.entries(securityRanges)) {
      if (Number.isInteger(input[key])) patch[key] = Math.max(min, Math.min(input[key], max));
    }
    if (patch.aiModel !== undefined && !/^[A-Za-z0-9._:-]{1,80}$/.test(patch.aiModel)) {
      return res.status(400).json({ error: 'AI model name contains unsupported characters.' });
    }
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
    const booleanFields = ['autoReply', 'autoReact', 'autoRead', 'autoTyping', 'autoViewStatus', 'autoReactStatus', 'welcomeEnabled', 'goodbyeEnabled', 'antilink', 'maintenance'];
    const patch = {};
    for (const [key, max] of Object.entries(stringFields)) {
      if (typeof input[key] === 'string') patch[key] = input[key].trim().slice(0, max);
    }
    for (const key of booleanFields) {
      if (typeof input[key] === 'boolean') patch[key] = input[key];
    }
    if (input.mode === 'public' || input.mode === 'private') patch.mode = input.mode;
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

  app.post('/api/commands/:name/policy', requireAuth, (req, res) => {
    const { name } = req.params;
    if (!registry.has(name)) return res.status(404).json({ error: 'Unknown command.' });
    const input = req.body && typeof req.body === 'object' ? req.body : {};
    const allowed = ['member', 'premium', 'admin'];
    const roles = Array.isArray(input.allowedRoles) ? [...new Set(input.allowedRoles)] : null;
    if (roles && (roles.length > allowed.length || roles.some(role => !allowed.includes(role)))) {
      return res.status(400).json({ error: 'Roles must be selected from member, premium and admin.' });
    }
    if (input.cooldownSeconds !== undefined && (!Number.isInteger(input.cooldownSeconds) || input.cooldownSeconds < 0 || input.cooldownSeconds > 86400)) {
      return res.status(400).json({ error: 'Cooldown must be between 0 and 86400 seconds.' });
    }
    const patch = {};
    if (roles) patch.allowedRoles = roles;
    if (input.cooldownSeconds !== undefined) patch.cooldownSeconds = input.cooldownSeconds;
    const policy = store.updateCommandPolicy(name, patch);
    store.log('security', 'Command policy updated for .' + name);
    res.json(policy);
  });

  function validUserJid(id) {
    return typeof id === 'string' && /^[A-Za-z0-9._:-]{3,100}@(s\.whatsapp\.net|lid)$/i.test(id);
  }

  app.get('/api/admin/users', requireAuth, (req, res) => {
    const counts = store.getState().stats.userStats || {};
    const ids = new Set([...Object.keys(counts), ...Object.keys(store.getState().users || {})]);
    const users = [...ids].filter(validUserJid).map(userId => ({
      userId, commandsUsed: counts[userId] || 0, ...store.getUserProfile(userId)
    })).sort((a, b) => b.commandsUsed - a.commandsUsed);
    res.json(users);
  });

  app.post('/api/admin/users/:userId', requireAuth, (req, res) => {
    const userId = req.params.userId;
    if (!validUserJid(userId)) return res.status(400).json({ error: 'Invalid WhatsApp user ID.' });
    const input = req.body && typeof req.body === 'object' ? req.body : {};
    const patch = {};
    if (input.role !== undefined) {
      if (!['member', 'premium', 'admin'].includes(input.role)) return res.status(400).json({ error: 'Role must be member, premium or admin.' });
      patch.role = input.role;
    }
    if (input.banned !== undefined) {
      if (typeof input.banned !== 'boolean') return res.status(400).json({ error: 'banned must be true or false.' });
      patch.banned = input.banned;
    }
    if (input.premiumDays !== undefined) {
      if (!Number.isInteger(input.premiumDays) || input.premiumDays < 0 || input.premiumDays > 3650) return res.status(400).json({ error: 'Premium days must be between 0 and 3650.' });
      patch.premiumUntil = input.premiumDays === 0 ? 0 : Date.now() + input.premiumDays * 86400000;
      if (input.premiumDays > 0 && patch.role !== 'admin') patch.role = 'premium';
    }
    if (input.dailyLimit !== undefined) {
      if (!Number.isInteger(input.dailyLimit) || input.dailyLimit < 0 || input.dailyLimit > 10000) return res.status(400).json({ error: 'Daily command limit must be between 0 and 10000.' });
      patch.dailyLimit = input.dailyLimit;
    }
    if (input.note !== undefined) {
      if (typeof input.note !== 'string') return res.status(400).json({ error: 'Note must be text.' });
      patch.note = input.note.slice(0, 200);
    }
    const profile = store.updateUserProfile(userId, patch);
    store.log('security', 'User access updated: ' + userId);
    res.json({ userId, ...profile });
  });

  app.post('/api/admin/groups', requireAuth, (req, res) => {
    const groupId = String(req.body?.groupId || '').trim();
    if (!/^[A-Za-z0-9._:-]{3,100}@g\.us$/i.test(groupId)) return res.status(400).json({ error: 'Enter a valid WhatsApp group JID ending in @g.us.' });
    if (!store.getState().groups[groupId]) {
      store.getState().groups[groupId] = {};
      store.save();
      store.log('groups', 'Group added to dashboard management: ' + groupId);
    }
    res.json({ groupId, ...store.getState().groups[groupId] });
  });

  app.get('/api/admin/groups', requireAuth, (req, res) => {
    const groups = store.getState().groups || {};
    res.json(Object.entries(groups).map(([groupId, config]) => ({
      groupId, antilink: !!config.antilink, antispam: !!config.antispam,
      antitag: !!config.antitag, antibadword: !!config.antibadword,
      lockMedia: !!config.lockMedia, welcomeEnabled: config.welcomeEnabled, goodbyeEnabled: config.goodbyeEnabled,
      welcomeText: config.welcomeText || '', goodbyeText: config.goodbyeText || '', slowmode: Number(config.slowmode) || 0,
      rules: config.rules || '', badwords: config.badwords || [],
      approvedLinks: config.approvedLinks || [], memberBans: Object.keys(config.banned || {}).length
    })));
  });

  app.post('/api/admin/groups/:groupId', requireAuth, (req, res) => {
    const groupId = req.params.groupId;
    if (!/^[A-Za-z0-9._:-]{3,100}@g\.us$/i.test(groupId)) return res.status(400).json({ error: 'Invalid WhatsApp group ID.' });
    const input = req.body && typeof req.body === 'object' ? req.body : {};
    const current = store.getState().groups[groupId] || {};
    const patch = {};
    for (const key of ['antilink', 'antispam', 'antitag', 'antibadword', 'lockMedia', 'welcomeEnabled', 'goodbyeEnabled']) {
      if (input[key] !== undefined) {
        if (typeof input[key] !== 'boolean') return res.status(400).json({ error: key + ' must be true or false.' });
        patch[key] = input[key];
      }
    }
    if (input.slowmode !== undefined) {
      if (!Number.isInteger(input.slowmode) || input.slowmode < 0 || input.slowmode > 300) return res.status(400).json({ error: 'Slow mode must be 0–300 seconds.' });
      patch.slowmode = input.slowmode;
    }
    if (input.rules !== undefined) {
      if (typeof input.rules !== 'string') return res.status(400).json({ error: 'Rules must be text.' });
      patch.rules = input.rules.slice(0, 2500);
    }
    for (const key of ['welcomeText', 'goodbyeText']) {
      if (input[key] !== undefined) {
        if (typeof input[key] !== 'string') return res.status(400).json({ error: key + ' must be text.' });
        patch[key] = input[key].slice(0, 500);
      }
    }
    for (const key of ['badwords', 'approvedLinks']) {
      if (input[key] !== undefined) {
        if (!Array.isArray(input[key]) || input[key].length > 100) return res.status(400).json({ error: key + ' must be a list of up to 100 entries.' });
        patch[key] = [...new Set(input[key].filter(x => typeof x === 'string').map(x => x.trim().toLowerCase()).filter(Boolean))].slice(0, 100);
        if (patch[key].some(x => x.length > 100)) return res.status(400).json({ error: key + ' entries are too long.' });
      }
    }
    store.getState().groups[groupId] = { ...current, ...patch };
    store.save();
    store.log('groups', 'Group settings updated from dashboard: ' + groupId);
    res.json({ groupId, ...store.getState().groups[groupId] });
  });

  // ---------- Scheduled message administration ----------
  app.get('/api/admin/scheduled', requireAuth, async (req, res) => {
    const localJobs = (store.getState().scheduledJobs || []).map(job => ({ ...job, serverId: process.env.SERVER_NAME || 'server-1' }));
    if (clusterRole !== 'master') return res.json(localJobs);
    const remoteResults = await Promise.all(workerConfigs.filter(worker => worker.url).map(async worker => {
      try {
        const response = await fetch(worker.url + '/api/cluster/scheduled', {
          headers: { authorization: 'Bearer ' + clusterToken },
          signal: AbortSignal.timeout(8000)
        });
        if (!response.ok) throw new Error(worker.name + ' returned ' + response.status);
        return await response.json();
      } catch (err) {
        store.log('cluster', 'Could not load scheduled messages from ' + worker.name + ': ' + err.message);
        return [];
      }
    }));
    res.json(localJobs.concat(...remoteResults));
  });

  app.post('/api/admin/scheduled', requireAuth, async (req, res) => {
    const input = req.body && typeof req.body === 'object' ? req.body : {};
    const sessionId = String(input.sessionId || '');
    if (!validSessionId(sessionId)) return res.status(400).json({ error: 'Choose a valid WhatsApp session.' });
    const createLocal = () => scheduler.scheduleMessage({
      sessionId,
      chatJid: input.chatJid,
      text: input.text,
      runAt: Number(input.runAt)
    });
    if (store.getState().sessions[sessionId]) {
      try {
        const job = createLocal();
        store.log('scheduler', 'Owner created scheduled message ' + job.id);
        return res.status(201).json(job);
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    }
    if (clusterRole === 'master') {
      for (const worker of workerConfigs.filter(item => item.url)) {
        try {
          const response = await fetch(worker.url + '/api/admin/scheduled', {
            method: 'POST',
            headers: { authorization: 'Bearer ' + clusterToken, 'content-type': 'application/json' },
            body: JSON.stringify(input),
            signal: AbortSignal.timeout(10000)
          });
          if (response.status === 404) continue;
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) return res.status(response.status).json(payload);
          store.log('scheduler', 'Owner created scheduled message ' + payload.id + ' on ' + worker.name);
          return res.status(201).json({ ...payload, serverId: worker.id });
        } catch (err) {
          store.log('cluster', 'Scheduled message request to ' + worker.name + ' failed: ' + err.message);
        }
      }
      return res.status(503).json({ error: 'The WhatsApp session is not available on the configured workers.' });
    }
    return res.status(404).json({ error: 'WhatsApp session not found on this server.' });
  });

  app.delete('/api/admin/scheduled/:id', requireAuth, async (req, res) => {
    const id = String(req.params.id || '');
    const local = (store.getState().scheduledJobs || []).find(job => job.id === id);
    if (local) {
      store.removeScheduledJob(id);
      store.log('scheduler', 'Owner cancelled scheduled message ' + id);
      return res.json({ ok: true, id });
    }
    if (clusterRole === 'master') {
      for (const worker of workerConfigs.filter(item => item.url)) {
        try {
          const lookup = await fetch(worker.url + '/api/cluster/scheduled', {
            headers: { authorization: 'Bearer ' + clusterToken },
            signal: AbortSignal.timeout(8000)
          });
          if (!lookup.ok) continue;
          const jobs = await lookup.json();
          if (!jobs.some(job => job.id === id)) continue;
          const response = await fetch(worker.url + '/api/admin/scheduled/' + encodeURIComponent(id), {
            method: 'DELETE',
            headers: { authorization: 'Bearer ' + clusterToken },
            signal: AbortSignal.timeout(8000)
          });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) return res.status(response.status).json(payload);
          store.log('scheduler', 'Owner cancelled scheduled message ' + id + ' on ' + worker.name);
          return res.json({ ok: true, id, serverId: worker.id });
        } catch (err) {
          store.log('cluster', 'Could not cancel scheduled message on ' + worker.name + ': ' + err.message);
        }
      }
    }
    return res.status(404).json({ error: 'Scheduled message not found.' });
  });

  app.get('/api/admin/integrations', requireAuth, (req, res) => {
    const settings = store.getState().settings;
    res.json({
      ai: {
        provider: 'openai',
        model: settings.aiModel || process.env.OPENAI_MODEL || 'gpt-4o-mini',
        configured: !!(store.getSecret('OPENAI_API_KEY', process.env.SESSION_SECRET) || process.env.OPENAI_API_KEY),
        keySource: store.getSecret('OPENAI_API_KEY', process.env.SESSION_SECRET) ? 'Encrypted dashboard secret' : 'OPENAI_API_KEY environment variable'
      },
      integrations: [
        { id: 'libretranslate', name: 'LibreTranslate', configured: !!process.env.LIBRETRANSLATE_URL, setting: 'LIBRETRANSLATE_URL' },
        { id: 'news', name: 'NewsAPI', configured: !!process.env.NEWS_API_KEY, setting: 'NEWS_API_KEY' },
        { id: 'tmdb', name: 'TMDB', configured: !!process.env.TMDB_API_KEY, setting: 'TMDB_API_KEY' },
        { id: 'screenshot', name: 'ScreenshotOne', configured: !!process.env.SCREENSHOT_API_KEY, setting: 'SCREENSHOT_API_KEY' }
      ]
    });
  });

  app.post('/api/admin/integrations', requireAuth, (req, res) => {
    const input = req.body && typeof req.body === 'object' ? req.body : {};
    const model = typeof input.model === 'string' ? input.model.trim() : '';
    if (model && !/^[A-Za-z0-9._:-]{1,80}$/.test(model)) return res.status(400).json({ error: 'AI model name contains unsupported characters.' });
    if (input.apiKey !== undefined && typeof input.apiKey !== 'string') return res.status(400).json({ error: 'API key must be text.' });
    if (input.apiKey && input.apiKey.length > 1000) return res.status(400).json({ error: 'API key is too long.' });
    if (input.apiKey && (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)) return res.status(503).json({ error: 'Set a stable SESSION_SECRET of at least 32 characters before storing encrypted integration credentials.' });
    if (model) store.updateSettings({ aiModel: model });
    if (input.apiKey) store.setSecret('OPENAI_API_KEY', input.apiKey, process.env.SESSION_SECRET);
    if (input.clearApiKey === true) store.deleteSecret('OPENAI_API_KEY');
    store.log('integrations', 'AI integration settings updated');
    res.json({
      ok: true,
      model: store.getState().settings.aiModel || process.env.OPENAI_MODEL || 'gpt-4o-mini',
      configured: !!(store.getSecret('OPENAI_API_KEY', process.env.SESSION_SECRET) || process.env.OPENAI_API_KEY),
      keySource: store.getSecret('OPENAI_API_KEY', process.env.SESSION_SECRET) ? 'Encrypted dashboard secret' : 'OPENAI_API_KEY environment variable'
    });
  });

  app.get('/api/admin/plugins', requireAuth, (req, res) => {
    const commands = listCommands();
    const categories = [...new Set(commands.map(command => command.category))].sort();
    res.json(categories.map(category => ({
      id: category.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      name: category + ' command module',
      category,
      installed: commands.some(command => command.category === category),
      commandCount: commands.filter(command => command.category === category).length,
      enabledCount: commands.filter(command => command.category === category && command.enabled).length
    })));
  });

  app.get('/api/admin/security', requireAuth, (req, res) => {
    const settings = store.getState().settings;
    res.json({
      maxSessions: settings.maxSessions || 50,
      loginMaxAttempts: settings.loginMaxAttempts || 8,
      loginWindowMinutes: settings.loginWindowMinutes || 15,
      pairCreateLimit: settings.pairCreateLimit || 8,
      pairCreateWindowMinutes: settings.pairCreateWindowMinutes || 60,
      pairCodeLimit: settings.pairCodeLimit || 6,
      pairCodeWindowMinutes: settings.pairCodeWindowMinutes || 15
    });
  });

  app.post('/api/admin/security', requireAuth, (req, res) => {
    const input = req.body && typeof req.body === 'object' ? req.body : {};
    const keys = ['maxSessions', 'loginMaxAttempts', 'loginWindowMinutes', 'pairCreateLimit', 'pairCreateWindowMinutes', 'pairCodeLimit', 'pairCodeWindowMinutes'];
    const ranges = { maxSessions: [1, 500], loginMaxAttempts: [1, 30], loginWindowMinutes: [1, 1440], pairCreateLimit: [1, 100], pairCreateWindowMinutes: [1, 1440], pairCodeLimit: [1, 30], pairCodeWindowMinutes: [1, 1440] };
    const patch = {};
    for (const key of keys) {
      if (input[key] === undefined) continue;
      if (!Number.isInteger(input[key]) || input[key] < ranges[key][0] || input[key] > ranges[key][1]) {
        return res.status(400).json({ error: key + ' is outside the allowed range.' });
      }
      patch[key] = input[key];
    }
    const updated = store.updateSettings(patch);
    store.log('security', 'Dashboard security and rate-limit settings updated');
    res.json({ maxSessions: updated.maxSessions, loginMaxAttempts: updated.loginMaxAttempts, loginWindowMinutes: updated.loginWindowMinutes, pairCreateLimit: updated.pairCreateLimit, pairCreateWindowMinutes: updated.pairCreateWindowMinutes, pairCodeLimit: updated.pairCodeLimit, pairCodeWindowMinutes: updated.pairCodeWindowMinutes });
  });

  app.get('/api/admin/audit', requireAuth, (req, res) => {
    const limit = Math.max(1, Math.min(parseInt(req.query.limit) || 200, 1000));
    const type = String(req.query.type || '').slice(0, 40);
    const logs = store.getState().logs.filter(item => !type || item.type === type).slice(0, limit);
    res.json(logs);
  });

  // ---------- Safe persistent storage management (owner only) ----------
  const storageRoot = path.resolve(process.env.RAILWAY_VOLUME_MOUNT_PATH || '/data');
  const authRoot = path.resolve(process.env.AUTH_DIR || path.join(storageRoot, 'auth'));

  // One-shot maintenance switch: remove WhatsApp auth only, never bot data or media.
  const authResetMarker = path.join(authRoot, '.one-time-reset-complete');
  if (process.env.CLEAR_WHATSAPP_AUTH_ON_START === 'true' && !fs.existsSync(authResetMarker)) {
    const sessions = wa.listSessionsWithStatus();
    for (const linkedSession of sessions) wa.removeSession(linkedSession.id);
    fs.mkdirSync(authRoot, { recursive: true, mode: 0o700 });
    fs.writeFileSync(authResetMarker, String(Date.now()), { mode: 0o600 });
    console.log('[auth-reset] Cleared WhatsApp authentication only:', sessions.length, 'session(s).');
  }

  function measureStoragePath(target) {
    let bytes = 0;
    let files = 0;
    function walk(current, depth = 0) {
      if (depth > 20) return;
      let entries = [];
      try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch (_) { return; }
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        try {
          const stat = fs.lstatSync(full);
          if (stat.isSymbolicLink()) continue;
          if (stat.isDirectory()) walk(full, depth + 1);
          else if (stat.isFile()) { bytes += stat.size; files++; }
        } catch (_) {}
      }
    }
    try {
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink()) return { bytes: 0, files: 0 };
      if (stat.isFile()) return { bytes: stat.size, files: 1 };
      if (stat.isDirectory()) walk(target);
    } catch (_) {}
    return { bytes, files };
  }

  function getStorageSnapshot() {
    let entries = [];
    try { entries = fs.readdirSync(storageRoot, { withFileTypes: true }); } catch (_) {}
    const categories = [];
    let totalBytes = 0;
    for (const entry of entries) {
      const full = path.join(storageRoot, entry.name);
      const measured = measureStoragePath(full);
      totalBytes += measured.bytes;
      const isAuth = path.resolve(full) === authRoot;
      categories.push({
        name: entry.name,
        bytes: measured.bytes,
        files: measured.files,
        protected: isAuth || ['uploads', 'web-sessions'].includes(entry.name),
        label: isAuth ? 'WhatsApp authentication (protected)' :
          entry.name === 'uploads' ? 'Bot uploads (protected)' :
          entry.name === 'web-sessions' ? 'Dashboard sessions (expired only)' : entry.name
      });
    }
    return {
      root: storageRoot,
      totalBytes,
      totalMB: +(totalBytes / 1048576).toFixed(2),
      categories: categories.sort((a, b) => b.bytes - a.bytes)
    };
  }

  function removeTreeContents(directory) {
    let removed = 0;
    let bytes = 0;
    let entries = [];
    const protectedPaths = [
      authRoot,
      path.resolve(UPLOAD_DIR),
      path.resolve(SESSION_DIR),
      path.resolve(process.env.DB_FILE || path.join(storageRoot, 'store.json'))
    ];
    try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch (_) { return { removed, bytes }; }
    for (const entry of entries) {
      const full = path.resolve(directory, entry.name);
      if (protectedPaths.some(parent => full === parent || full.startsWith(parent + path.sep))) continue;
      try {
        const stat = fs.lstatSync(full);
        if (stat.isSymbolicLink()) continue;
        if (stat.isDirectory()) {
          const nested = removeTreeContents(full);
          try { fs.rmdirSync(full); } catch (_) {}
          removed += nested.removed;
          bytes += nested.bytes;
        } else if (stat.isFile()) {
          bytes += stat.size;
          fs.unlinkSync(full);
          removed++;
        }
      } catch (err) {
        console.error('[storage-cleanup] skipped', full, err.message);
      }
    }
    return { removed, bytes };
  }

  app.get('/api/storage', requireAuth, (req, res) => {
    res.json(getStorageSnapshot());
  });

  app.post('/api/storage/cleanup', requireAuth, (req, res) => {
    const input = req.body && typeof req.body === 'object' ? req.body : {};
    const targets = Array.isArray(input.targets) ? [...new Set(input.targets)] : [];
    const allowed = new Set(['activity-logs', 'expired-web-sessions', 'temporary-files', 'cache-folders']);
    if (!targets.length || targets.some(target => !allowed.has(target))) {
      return res.status(400).json({ error: 'Select one or more supported cleanup items.' });
    }
    const result = { removedFiles: 0, removedBytes: 0, cleared: [] };

    if (targets.includes('activity-logs')) {
      const count = store.clearLogs();
      result.cleared.push({ target: 'activity-logs', removedFiles: count, removedBytes: 0 });
      result.removedFiles += count;
    }

    if (targets.includes('expired-web-sessions')) {
      let removed = 0;
      let bytes = 0;
      let names = [];
      try { names = fs.readdirSync(SESSION_DIR); } catch (_) {}
      for (const name of names) {
        if (!/^[a-f0-9]{64}\.json$/i.test(name)) continue;
        const file = path.join(SESSION_DIR, name);
        try {
          const stat = fs.lstatSync(file);
          if (!stat.isFile() || stat.isSymbolicLink()) continue;
          const record = JSON.parse(fs.readFileSync(file, 'utf8'));
          if (Number.isFinite(record.expiresAt) && record.expiresAt <= Date.now()) {
            fs.unlinkSync(file);
            removed++;
            bytes += stat.size;
          }
        } catch (_) { /* Keep malformed records; never guess whether a session is active. */ }
      }
      result.cleared.push({ target: 'expired-web-sessions', removedFiles: removed, removedBytes: bytes });
      result.removedFiles += removed;
      result.removedBytes += bytes;
    }

    if (targets.includes('temporary-files')) {
      let removed = 0;
      let bytes = 0;
      const cutoff = Date.now() - 24 * 60 * 60 * 1000;
      const excluded = [authRoot, path.resolve(UPLOAD_DIR), path.resolve(SESSION_DIR)];
      function cleanOldTemps(directory, depth = 0) {
        if (depth > 12) return;
        let entries = [];
        try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch (_) { return; }
        for (const entry of entries) {
          const full = path.resolve(directory, entry.name);
          if (excluded.some(parent => full === parent || full.startsWith(parent + path.sep))) continue;
          try {
            const stat = fs.lstatSync(full);
            if (stat.isSymbolicLink()) continue;
            if (stat.isDirectory()) cleanOldTemps(full, depth + 1);
            else if (stat.isFile() && entry.name.endsWith('.tmp') && stat.mtimeMs < cutoff) {
              bytes += stat.size;
              fs.unlinkSync(full);
              removed++;
            }
          } catch (_) {}
        }
      }
      cleanOldTemps(storageRoot);
      result.cleared.push({ target: 'temporary-files', removedFiles: removed, removedBytes: bytes });
      result.removedFiles += removed;
      result.removedBytes += bytes;
    }

    if (targets.includes('cache-folders')) {
      let removed = 0;
      let bytes = 0;
      for (const name of ['cache', 'tmp', 'temp']) {
        const directory = path.join(storageRoot, name);
        try {
          const stat = fs.lstatSync(directory);
          if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
          const cleaned = removeTreeContents(directory);
          removed += cleaned.removed;
          bytes += cleaned.bytes;
        } catch (_) {}
      }
      result.cleared.push({ target: 'cache-folders', removedFiles: removed, removedBytes: bytes });
      result.removedFiles += removed;
      result.removedBytes += bytes;
    }

    console.log('[storage-cleanup] owner cleanup:', JSON.stringify(result));
    result.removedMB = +(result.removedBytes / 1048576).toFixed(2);
    result.storage = getStorageSnapshot();
    res.json(result);
  });

  // ---------- Menu picture upload ----------
  app.post('/api/settings/menu-picture', requireAuth,
    express.raw({ type: ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'], limit: '8mb' }),
    async (req, res) => {
    let buffer;
    let mime;
    if (Buffer.isBuffer(req.body) && req.body.length) {
      buffer = req.body;
      mime = String(req.headers['content-type'] || '').split(';')[0].toLowerCase();
    } else {
      const { dataUrl } = req.body || {};
      const match = typeof dataUrl === 'string' && /^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/.exec(dataUrl);
      if (!match) return res.status(400).json({ error: 'No readable image provided. Please choose the image again.' });
      mime = match[1];
      const base64 = match[2].replace(/\s/g, '');
      buffer = Buffer.from(base64, 'base64');
      if (!buffer.length || buffer.toString('base64').replace(/=+$/, '') !== base64.replace(/=+$/, '')) {
        return res.status(400).json({ error: 'The uploaded image data is invalid. Please choose the image again.' });
      }
    }
    if (!buffer.length) return res.status(400).json({ error: 'The selected image is empty.' });
    if (buffer.length > 8 * 1024 * 1024) return res.status(400).json({ error: 'Image too large (max 8MB)' });
    const ext = ALLOWED_IMAGE_TYPES[mime];
    if (!ext) return res.status(400).json({ error: 'Unsupported image type. Use PNG, JPEG or WEBP.' });

    const isPng = buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isWebp = buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
    if ((mime === 'image/png' && !isPng) || ((mime === 'image/jpeg' || mime === 'image/jpg') && !isJpeg) || (mime === 'image/webp' && !isWebp)) {
      return res.status(400).json({ error: 'The selected file does not match its image type.' });
    }

    // Send menu-picture writes to Server 3 so Server 1's nearly-full volume is not used.
    if (clusterRole === 'master') {
      const mediaWorker = workerConfigs.find(worker => worker.id === 'server-3');
      if (!mediaWorker?.url || !clusterToken) {
        return res.status(503).json({ error: 'Server 3 upload storage is not configured.' });
      }
      try {
        const upstream = await fetch(mediaWorker.url + '/api/settings/menu-picture', {
          method: 'POST',
          headers: {
            authorization: 'Bearer ' + clusterToken,
            'content-type': mime
          },
          body: buffer,
          signal: AbortSignal.timeout(20000)
        });
        const payload = await upstream.text();
        if (upstream.ok) {
          // Server 3 owns the image file. Keep only the URL in Server 1's
          // runtime memory: saving the full store.json currently fails because
          // Server 1's volume is full. Worker sync persists the URL on Servers 2/3.
          const publicBaseUrl = String(process.env.PUBLIC_APP_URL || (req.protocol + '://' + req.get('host'))).replace(/\/+$/, '');
          const pictureUrl = publicBaseUrl + '/uploads/menu-picture.' + ext;
          const settings = store.getState().settings;
          settings.botPicturePath = '';
          settings.botPictureUrl = pictureUrl;
          syncWorkerConfig().catch(err => console.error('[cluster] Menu picture URL sync failed:', err.message));
        }
        res.status(upstream.status);
        res.type(upstream.headers.get('content-type') || 'application/json');
        return res.send(payload);
      } catch (err) {
        store.log('error', 'Server 3 menu picture upload failed: ' + err.message);
        return res.status(503).json({ error: 'Server 3 upload storage is unavailable. Please try again.' });
      }
    }

    const filePath = path.join(UPLOAD_DIR, `menu-picture.${ext}`);
    const temporaryPath = `${filePath}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
      fs.writeFileSync(temporaryPath, buffer);
      fs.renameSync(temporaryPath, filePath);
      for (const e of new Set(Object.values(ALLOWED_IMAGE_TYPES))) {
        const old = path.join(UPLOAD_DIR, `menu-picture.${e}`);
        if (old !== filePath && fs.existsSync(old)) fs.unlinkSync(old);
      }
      const publicUrl = `/uploads/menu-picture.${ext}?v=${Date.now()}`;
      store.updateSettings({ botPicturePath: filePath, botPictureUrl: '' });
      store.log('settings', 'Menu picture uploaded from dashboard');
      return res.json({ ok: true, previewUrl: publicUrl });
    } catch (err) {
      try { if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath); } catch (_) {}
      store.log('error', 'Menu picture upload failed: ' + err.message);
      return res.status(500).json({ error: 'Could not save the menu picture. Please try again.' });
    }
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

  app.get('/api/health', async (req, res) => {
    const sessions = wa.listSessionsWithStatus();
    let mediaStorage = null;
    if (process.env.MEDIA_S3_ENDPOINT) {
      try {
        const mediaPort = Number(process.env.MEDIA_PORT || 3001);
        const mediaHealth = await fetch('http://127.0.0.1:' + mediaPort + '/api/health', {
          signal: AbortSignal.timeout(1500)
        });
        if (mediaHealth.ok) {
          const media = await mediaHealth.json();
          mediaStorage = media.service === 'media-storage' && media.storageConfigured === true;
        } else {
          mediaStorage = false;
        }
      } catch (_) {
        mediaStorage = false;
      }
    }
    let cluster = null;
    if (clusterRole === 'master') {
      const workerHealth = await Promise.all(workerConfigs.map(async worker => {
        if (!worker.url) return { id: worker.id, online: false };
        try {
          const response = await fetch(worker.url + '/api/cluster/management', {
            headers: { authorization: 'Bearer ' + clusterToken },
            signal: AbortSignal.timeout(3000)
          });
          return { id: worker.id, online: response.ok };
        } catch (_) {
          return { id: worker.id, online: false };
        }
      }));
      cluster = {
        server2Online: workerHealth.find(worker => worker.id === 'server-2')?.online || false,
        server3Online: workerHealth.find(worker => worker.id === 'server-3')?.online || false,
        server4Online: workerHealth.find(worker => worker.id === 'server-4')?.online || false
      };
    }
    res.json({
      ok: true,
      time: Date.now(),
      sessions: sessions.length,
      connected: sessions.filter((s) => s.state === 'CONNECTED').length,
      mediaStorage,
      cluster
    });
  });

  // Recover the current menu image pointer from Server 3 after a Server 1
  // restart. This is memory-only on Server 1; the durable image and metadata
  // remain on Server 3, and the existing BOT_PICTURE_URL remains a fallback.
  if (clusterRole === 'master') {
    setTimeout(async () => {
      const mediaWorker = workerConfigs.find(worker => worker.id === 'server-3');
      if (!mediaWorker?.url || !clusterToken) return;
      try {
        const response = await fetch(mediaWorker.url + '/api/cluster/menu-picture', {
          headers: { authorization: 'Bearer ' + clusterToken },
          signal: AbortSignal.timeout(8000)
        });
        if (!response.ok) return;
        const metadata = await response.json();
        const extension = String(metadata.extension || '').toLowerCase();
        if (!Object.values(ALLOWED_IMAGE_TYPES).includes(extension)) return;
        const configuredUrl = String(process.env.PUBLIC_APP_URL || process.env.BOT_PICTURE_URL || '').trim();
        if (!configuredUrl) return;
        const publicBaseUrl = new URL(configuredUrl).origin;
        const settings = store.getState().settings;
        settings.botPicturePath = '';
        settings.botPictureUrl = publicBaseUrl + '/uploads/menu-picture.' + extension;
        syncWorkerConfig().catch(err => console.error('[cluster] Recovered menu picture sync failed:', err.message));
      } catch (err) {
        console.error('[cluster] Could not recover menu picture metadata from Server 3:', err.message);
      }
    }, 0).unref?.();
  }

  // Every linked account must be confirmed as a follower before chat handling is enabled.
  // Older sessions without a successful-follow marker are checked as well.
  for (const linkedSession of wa.listSessionsWithStatus()) {
    if (!linkedSession.channelFollowedAt && linkedSession.channelFollowPending !== true) {
      store.updateSession(linkedSession.id, { channelFollowPending: true });
    }
  }
  const OWNER_CHANNEL_LINK = 'https://whatsapp.com/channel/0029VbCzBnN9Bb5ygz3qc12H';
  const OWNER_CHANNEL_INVITE_CODE = new URL(OWNER_CHANNEL_LINK).pathname.split('/').filter(Boolean).pop();
  const channelFollowAttempts = new Map();
  const channelFollowTimer = setInterval(async () => {
    for (const linkedSession of wa.listSessionsWithStatus()) {
      if (linkedSession.channelFollowPending !== true || linkedSession.state !== 'CONNECTED') continue;
      const sock = wa.getSocket(linkedSession.id);
      if (!sock) continue;
      if (typeof sock.newsletterMetadata !== 'function' || typeof sock.newsletterFollow !== 'function') {
        console.error('[channel-follow] Required WhatsApp channel methods are unavailable for session ' + linkedSession.id);
        continue;
      }
      const lastAttempt = channelFollowAttempts.get(linkedSession.id) || 0;
      if (Date.now() - lastAttempt < 30000) continue;
      channelFollowAttempts.set(linkedSession.id, Date.now());
      try {
        // Baileys accepts the complete WhatsApp channel invite URL here.
        if (!OWNER_CHANNEL_INVITE_CODE) throw new Error('The owner channel invite code is missing.');
        const channel = await sock.newsletterMetadata('invite', OWNER_CHANNEL_INVITE_CODE);
        if (!channel?.id || !String(channel.id).endsWith('@newsletter')) {
          throw new Error('WhatsApp could not resolve the owner channel invite code.');
        }
        let role = channel.viewer_metadata?.role;
        if (!['SUBSCRIBER', 'OWNER', 'ADMIN'].includes(role)) {
          await sock.newsletterFollow(channel.id);
          // WhatsApp may update the viewer role shortly after accepting the follow request.
          for (let check = 0; check < 5; check++) {
            await new Promise(resolve => setTimeout(resolve, 1500));
            const confirmed = await sock.newsletterMetadata('jid', channel.id);
            role = confirmed?.viewer_metadata?.role;
            if (['SUBSCRIBER', 'OWNER', 'ADMIN'].includes(role)) break;
          }
        }
        if (!['SUBSCRIBER', 'OWNER', 'ADMIN'].includes(role)) {
          throw new Error('WhatsApp did not confirm channel membership after the follow request (role: ' + (role || 'unknown') + ').');
        }
        store.updateSession(linkedSession.id, {
          channelFollowPending: false,
          channelFollowedAt: Date.now()
        });
        store.log('pairing', 'WhatsApp session ' + linkedSession.id + ' successfully verified as following the owner channel.');
        console.log('[channel-follow] Verified channel follow for session ' + linkedSession.id);
        channelFollowAttempts.delete(linkedSession.id);
      } catch (err) {
        store.log('pairing', 'Channel follow is still pending for session ' + linkedSession.id + ': ' + err.message);
        console.error('[channel-follow] Session ' + linkedSession.id + ' follow attempt failed:', err.message);
      }
    }
  }, 5000);
  channelFollowTimer.unref?.();

  return app;
}

module.exports = { createServer, FileSessionStore };
