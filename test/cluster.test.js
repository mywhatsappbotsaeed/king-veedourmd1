const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'king-veedour-cluster-'));
process.env.DB_FILE = path.join(tempDir, 'store.json');
process.env.SESSION_SECRET = 'cluster-test-session-secret-long-enough-0123456789';
process.env.NODE_ENV = 'test';
process.env.CLUSTER_ROLE = 'master';
process.env.CLUSTER_TOKEN = 'cluster-test-token-long-enough-0123456789';

const store = require('../src/store');
store.load();
const { createServer } = require('../src/server');

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

async function listen(app) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  return {
    server,
    url: 'http://127.0.0.1:' + server.address().port
  };
}

async function close(server) {
  if (!server.listening) return;
  const closed = new Promise(resolve => server.close(() => resolve()));
  server.closeAllConnections?.();
  server.closeIdleConnections?.();
  await closed;
}

test('master distributes pairing to the least-loaded worker and proxies that worker session', { timeout: 15000 }, async () => {
  const originalFetch = global.fetch;
  process.env.WORKER_URL = 'http://server-2.test';
  process.env.WORKER_URL_3 = 'http://server-3.test';

  global.fetch = async (input, options = {}) => {
    const url = new URL(String(input));
    if (url.hostname !== 'server-2.test' && url.hostname !== 'server-3.test') {
      return originalFetch(input, options);
    }
    const id = url.hostname === 'server-3.test' ? 'server-3' : 'server-2';
    const method = String(options.method || 'GET').toUpperCase();
    const headers = options.headers || {};
    if (headers.authorization !== 'Bearer ' + process.env.CLUSTER_TOKEN) {
      return json(404, { error: 'Not found.' });
    }
    if (method === 'GET' && url.pathname === '/api/cluster/management') {
      const totalSessions = id === 'server-2' ? 1 : 0;
      const maxSessions = id === 'server-2' ? 1 : 10;
      return json(200, {
        id, name: id === 'server-3' ? 'Server 3' : 'Server 2', role: 'worker',
        online: true, uptimeMs: 1000, totalSessions, maxSessions,
        connectedSessions: totalSessions, registeredUsers: 0, users: []
      });
    }
    if (method === 'POST' && url.pathname === '/api/cluster/sync') {
      return json(200, { ok: true });
    }
    if (method === 'POST' && url.pathname === '/api/sessions') {
      return id === 'server-3'
        ? json(201, { sessionId: 'worker0003', server: id })
        : json(429, { error: 'At capacity.' });
    }
    if (method === 'GET' && url.pathname === '/api/sessions/worker0003/status' && id === 'server-3') {
      return json(200, { state: 'CONNECTED', sessionId: 'worker0003' });
    }
    return json(404, { error: 'Session not found.' });
  };

  const app = await listen(createServer());
  try {
    store.updateSettings({ maxSessions: 1 });
    store.addSession('localfull1', { id: 'localfull1', phoneNumber: '2348000000000' });

    const created = await originalFetch(app.url + '/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ number: '2348012345678' })
    });
    assert.equal(created.status, 201);
    assert.deepEqual(await created.json(), { sessionId: 'worker0003', server: 'server-3' });

    const status = await originalFetch(app.url + '/api/sessions/worker0003/status');
    assert.equal(status.status, 200);
    assert.equal((await status.json()).state, 'CONNECTED');

    const health = await originalFetch(app.url + '/api/health');
    assert.equal(health.status, 200);
    const healthBody = await health.json();
    assert.equal(healthBody.cluster.server3Online, true);
  } finally {
    global.fetch = originalFetch;
    store.removeSession('localfull1');
    await close(app.server);
  }
});

test('private workers expose only the healthcheck without a cluster token', { timeout: 15000 }, async () => {
  const previousRole = process.env.CLUSTER_ROLE;
  const previousServerId = process.env.SERVER_ID;
  process.env.CLUSTER_ROLE = 'worker';
  process.env.SERVER_ID = 'server-3';
  const app = await listen(createServer());
  try {
    const health = await fetch(app.url + '/api/health');
    assert.equal(health.status, 200);
    const privateManagement = await fetch(app.url + '/api/cluster/management');
    assert.equal(privateManagement.status, 404);
    const authenticatedManagement = await fetch(app.url + '/api/cluster/management', {
      headers: { authorization: 'Bearer ' + process.env.CLUSTER_TOKEN }
    });
    assert.equal(authenticatedManagement.status, 200);
    const snapshot = await authenticatedManagement.json();
    assert.equal(snapshot.id, 'server-3');
    assert.ok(Object.prototype.hasOwnProperty.call(snapshot, 'storage'));
  } finally {
    await close(app.server);
    process.env.CLUSTER_ROLE = previousRole;
    if (previousServerId === undefined) delete process.env.SERVER_ID;
    else process.env.SERVER_ID = previousServerId;
  }
});
