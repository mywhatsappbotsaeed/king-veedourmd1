const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'king-veedour-scheduled-admin-'));
process.env.DB_FILE = path.join(tempDir, 'store.json');
process.env.SESSION_SECRET = 'scheduled-admin-test-secret-that-is-long-and-random-0123456789';
process.env.NODE_ENV = 'test';

const store = require('../src/store');
store.load();
const { createServer } = require('../src/server');

test('owner can create, list and cancel a scheduled message', async () => {
  const sessionId = 'schedtest01';
  store.addSession(sessionId, { id: sessionId, phoneNumber: '2348012345678' });
  const server = createServer().listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  let cookie = '';
  try {
    const login = await fetch(baseUrl + '/api/login', { method: 'POST' });
    assert.equal(login.status, 200);
    cookie = login.headers.get('set-cookie')?.split(';')[0] || '';
    assert.ok(cookie);

    const created = await fetch(baseUrl + '/api/admin/scheduled', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        chatJid: '2348012345678@s.whatsapp.net',
        text: 'Scheduled admin test',
        runAt: Date.now() + 60 * 1000
      })
    });
    assert.equal(created.status, 201);
    const job = await created.json();
    assert.ok(job.id);

    const listed = await fetch(baseUrl + '/api/admin/scheduled', { headers: { cookie } });
    assert.equal(listed.status, 200);
    assert.ok((await listed.json()).some(item => item.id === job.id));

    const cancelled = await fetch(baseUrl + '/api/admin/scheduled/' + encodeURIComponent(job.id), {
      method: 'DELETE', headers: { cookie }
    });
    assert.equal(cancelled.status, 200);

    const afterCancel = await fetch(baseUrl + '/api/admin/scheduled', { headers: { cookie } });
    assert.ok(!(await afterCancel.json()).some(item => item.id === job.id));
  } finally {
    store.removeSession(sessionId);
    await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
});
