const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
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

function json(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return 'http://127.0.0.1:' + server.address().port;
}

async function close(server) {
  if (!server.listening) return;
  const closed = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  server.closeAllConnections?.();
  server.closeIdleConnections?.();
  await closed;
}

function fakeWorker({ id, totalSessions, maxSessions, acceptNewSessions = false }) {
  return http.createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer ' + process.env.CLUSTER_TOKEN) {
      return json(res, 404, { error: 'Not found.' });
    }
    if (req.method === 'GET' && req.url === '/api/cluster/management') {
      return json(res, 200, {
        id, name: id === 'server-3' ? 'Server 3' : 'Server 2', role: 'worker',
        online: true, uptimeMs: 1000, totalSessions, maxSessions,
        connectedSessions: totalSessions, registeredUsers: 0, users: []
      });
    }
    if (req.method === 'POST' && req.url === '/api/cluster/sync') {
      req.resume();
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && req.url === '/api/sessions') {
      req.resume();
      if (!acceptNewSessions) return json(res, 429, { error: 'At capacity.' });
      return json(res, 201, { sessionId: 'worker0003', server: id });
    }
    if (req.method === 'GET' && req.url === '/api/sessions/worker0003/status' && id === 'server-3') {
      return json(res, 200, { state: 'CONNECTED', sessionId: 'worker0003' });
    }
    if (req.url.startsWith('/api/sessions/')) return json(res, 404, { error: 'Session not found.' });
    return json(res, 404, { error: 'Not found.' });
  });
}

test('master distributes pairing to the least-loaded worker and proxies that worker session', { timeout: 15000 }, async () => {
  const worker2 = fakeWorker({ id: 'server-2', totalSessions: 1, maxSessions: 1 });
  const worker3 = fakeWorker({ id: 'server-3', totalSessions: 0, maxSessions: 10, acceptNewSessions: true });
  const worker2Url = await listen(worker2);
  const worker3Url = await listen(worker3);
  process.env.WORKER_URL = worker2Url;
  process.env.WORKER_URL_3 = worker3Url;
  const appServer = createServer();
  const appUrl = await listen(appServer);

  try {
    store.updateSettings({ maxSessions: 1 });
    store.addSession('localfull1', { id: 'localfull1', phoneNumber: '2348000000000' });

    const created = await fetch(appUrl + '/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ number: '2348012345678' })
    });
    assert.equal(created.status, 201);
    assert.deepEqual(await created.json(), { sessionId: 'worker0003', server: 'server-3' });

    const status = await fetch(appUrl + '/api/sessions/worker0003/status');
    assert.equal(status.status, 200);
    assert.equal((await status.json()).state, 'CONNECTED');
  } finally {
    store.removeSession('localfull1');
    await close(appServer);
    await close(worker2);
    await close(worker3);
  }
});

test('private workers expose only the healthcheck without a cluster token', { timeout: 15000 }, async () => {
  const previousRole = process.env.CLUSTER_ROLE;
  const previousServerId = process.env.SERVER_ID;
  process.env.CLUSTER_ROLE = 'worker';
  process.env.SERVER_ID = 'server-3';
  const workerServer = createServer();
  const workerUrl = await listen(workerServer);
  try {
    const health = await fetch(workerUrl + '/api/health');
    assert.equal(health.status, 200);
    const privateManagement = await fetch(workerUrl + '/api/cluster/management');
    assert.equal(privateManagement.status, 404);
    const authenticatedManagement = await fetch(workerUrl + '/api/cluster/management', {
      headers: { authorization: 'Bearer ' + process.env.CLUSTER_TOKEN }
    });
    assert.equal(authenticatedManagement.status, 200);
    const snapshot = await authenticatedManagement.json();
    assert.equal(snapshot.id, 'server-3');
    assert.ok(Object.prototype.hasOwnProperty.call(snapshot, 'storage'));
  } finally {
    await close(workerServer);
    process.env.CLUSTER_ROLE = previousRole;
    if (previousServerId === undefined) delete process.env.SERVER_ID;
    else process.env.SERVER_ID = previousServerId;
  }
});
