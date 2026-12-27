const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'king-veedour-server-'));
process.env.DB_FILE = path.join(tempDir, 'store.json');
process.env.ADMIN_USERNAME = 'owner-test';
process.env.ADMIN_PASSWORD = 'test-password-that-is-long-enough-123';
process.env.SESSION_SECRET = 'test-session-secret-that-is-long-and-random-0123456789';
process.env.NODE_ENV = 'test';

const store = require('../src/store');
store.load();
const { createServer } = require('../src/server');

async function listen(app) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  return {
    server,
    baseUrl: 'http://127.0.0.1:' + server.address().port,
    close: () => new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()))
  };
}

test('dashboard auth is protected and survives an application restart', async () => {
  let instance = await listen(createServer());
  let cookie;
  try {
    const denied = await fetch(instance.baseUrl + '/api/overview');
    assert.equal(denied.status, 401);

    const wrong = await fetch(instance.baseUrl + '/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'owner-test', password: 'wrong-password' })
    });
    assert.equal(wrong.status, 401);

    const login = await fetch(instance.baseUrl + '/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'owner-test', password: process.env.ADMIN_PASSWORD })
    });
    assert.equal(login.status, 200);
    cookie = login.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie, 'login should issue a session cookie');

    const settings = await fetch(instance.baseUrl + '/api/settings', { headers: { cookie } });
    assert.equal(settings.status, 200);

    const globalUpdate = await fetch(instance.baseUrl + '/api/settings', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ prefix: '!', maxSessions: 501 })
    });
    assert.equal(globalUpdate.status, 200);
    const globalSettings = await globalUpdate.json();
    assert.equal(globalSettings.prefix, '!');
    assert.equal(globalSettings.maxSessions, 500);

    const sessionId = 'settings01';
    store.addSession(sessionId, { id: sessionId, phoneNumber: '2348000000000' });
    const sessionUpdate = await fetch(instance.baseUrl + '/api/sessions/' + sessionId + '/settings', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'public', maintenance: true, autoReply: true, welcomeEnabled: true, prefix: '?' })
    });
    assert.equal(sessionUpdate.status, 200);
    const sessionSettings = await sessionUpdate.json();
    assert.equal(sessionSettings.mode, 'public');
    assert.equal(sessionSettings.maintenance, true);
    assert.equal(sessionSettings.autoReply, true);
    assert.equal(sessionSettings.welcomeEnabled, true);
    assert.equal(sessionSettings.prefix, '?');
    store.removeSession(sessionId);

    await fetch(instance.baseUrl + '/api/settings', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ maxSessions: 1 })
    });
    const capacitySession = 'capacity01';
    store.addSession(capacitySession, { id: capacitySession });
    const atCapacity = await fetch(instance.baseUrl + '/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ number: '2348012345678' })
    });
    assert.equal(atCapacity.status, 429);
    store.removeSession(capacitySession);
  } finally {
    await instance.close();
  }

  // The same signed session cookie must remain valid after an app restart.
  instance = await listen(createServer());
  try {
    const restored = await fetch(instance.baseUrl + '/api/settings', { headers: { cookie } });
    assert.equal(restored.status, 200);

    const logout = await fetch(instance.baseUrl + '/api/logout-session', {
      method: 'POST',
      headers: { cookie }
    });
    assert.equal(logout.status, 200);

    const afterLogout = await fetch(instance.baseUrl + '/api/settings', { headers: { cookie } });
    assert.equal(afterLogout.status, 401);
  } finally {
    await instance.close();
  }
});

test('production startup refuses placeholder dashboard credentials', () => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    username: process.env.ADMIN_USERNAME,
    password: process.env.ADMIN_PASSWORD,
    secret: process.env.SESSION_SECRET
  };
  try {
    process.env.NODE_ENV = 'production';
    process.env.ADMIN_USERNAME = 'admin';
    process.env.ADMIN_PASSWORD = 'change-this-password';
    process.env.SESSION_SECRET = 'change-this-to-a-long-random-string';
    assert.throws(() => createServer(), /Production security configuration is incomplete/);
  } finally {
    process.env.NODE_ENV = previous.nodeEnv;
    process.env.ADMIN_USERNAME = previous.username;
    process.env.ADMIN_PASSWORD = previous.password;
    process.env.SESSION_SECRET = previous.secret;
  }
});


test('public pairing session is bound to its submitted number and can be safely cancelled', async () => {
  const instance = await listen(createServer());
  const crypto = require('node:crypto');
  try {
    const pendingId = 'pending001';
    const expectedNumber = '2348012345678';
    store.addSession(pendingId, { id: pendingId, createdAt: Date.now(), phoneNumber: null });
    store.updateSession(pendingId, {
      pairingNumberHash: crypto.createHash('sha256').update(expectedNumber).digest('hex')
    });

    const wrongNumber = await fetch(instance.baseUrl + '/api/sessions/' + pendingId + '/pair', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ number: '2348099999999' })
    });
    assert.equal(wrongNumber.status, 403);

    const cancel = await fetch(instance.baseUrl + '/api/sessions/' + pendingId + '/pending', { method: 'DELETE' });
    assert.equal(cancel.status, 200);
    assert.equal(store.getState().sessions[pendingId], undefined);

    const pairedId = 'paired0001';
    store.addSession(pairedId, { id: pairedId, createdAt: Date.now(), phoneNumber: expectedNumber });
    const cannotCancelPaired = await fetch(instance.baseUrl + '/api/sessions/' + pairedId + '/pending', { method: 'DELETE' });
    assert.equal(cannotCancelPaired.status, 409);
    store.removeSession(pairedId);
  } finally {
    await instance.close();
  }
});
