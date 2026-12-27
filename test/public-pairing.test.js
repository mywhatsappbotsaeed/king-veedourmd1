const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'king-veedour-public-pair-'));
process.env.DB_FILE = path.join(tempDir, 'store.json');
process.env.ADMIN_PASSWORD = 'public-pair-test-password-123';
process.env.SESSION_SECRET = 'public-pair-test-session-secret-0123456789abcdef';
process.env.NODE_ENV = 'test';

const store = require('../src/store');
store.load();
const { createServer } = require('../src/server');

test('public pairing page is accessible without an admin session and exposes no admin link', async () => {
  const app = createServer();
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  try {
    const page = await fetch(baseUrl + '/pair.html');
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /WhatsApp Pairing/);
    assert.match(html, /REQUEST WHATSAPP CODE/);
    assert.match(html, /copyCodeBtn/);
    assert.doesNotMatch(html, /Owner dashboard login|<a\\s+href=["']\\/["']/i);

    const session = await fetch(baseUrl + '/api/session');
    assert.deepEqual(await session.json(), { authed: false });

    const ownerSessions = await fetch(baseUrl + '/api/sessions');
    assert.equal(ownerSessions.status, 401);
  } finally {
    await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
  }
});
