const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'king-veedour-media-'));
process.env.DB_FILE = path.join(tempDir, 'store.json');
process.env.SESSION_SECRET = 'media-test-session-secret-long-enough-0123456789';
process.env.NODE_ENV = 'test';
process.env.CLUSTER_ROLE = 'worker';
process.env.CLUSTER_TOKEN = 'media-test-cluster-token-long-enough-0123456789';
process.env.SERVER_ID = 'server-3';
process.env.MEDIA_S3_ENDPOINT = 'https://storage.example.test';
process.env.MEDIA_S3_BUCKET = 'test-bucket';
process.env.MEDIA_S3_REGION = 'auto';
process.env.MEDIA_S3_ACCESS_KEY_ID = 'test-access-key';
process.env.MEDIA_S3_SECRET_ACCESS_KEY = 'test-secret-key';
process.env.MEDIA_API_TOKEN = 'test-media-api-token';

const store = require('../src/store');
store.load();
const { createServer } = require('../src/server');
const { startMediaServer } = require('../media-server');

async function close(server) {
  if (!server.listening) return;
  const closed = new Promise(resolve => server.close(() => resolve()));
  server.closeAllConnections?.();
  server.closeIdleConnections?.();
  await closed;
}

test('Server 3 runs a private media API and reports it in worker health', { timeout: 15000 }, async () => {
  const mediaServer = startMediaServer(0);
  await new Promise((resolve, reject) => {
    mediaServer.once('listening', resolve);
    mediaServer.once('error', reject);
  });
  process.env.MEDIA_PORT = String(mediaServer.address().port);

  const workerServer = createServer().listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    workerServer.once('listening', resolve);
    workerServer.once('error', reject);
  });

  try {
    const mediaUrl = 'http://127.0.0.1:' + mediaServer.address().port;
    const mediaHealth = await fetch(mediaUrl + '/api/health');
    assert.equal(mediaHealth.status, 200);
    const mediaBody = await mediaHealth.json();
    assert.equal(mediaBody.service, 'media-storage');
    assert.equal(mediaBody.storageConfigured, true);

    const unauthorized = await fetch(mediaUrl + '/api/media', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.from('test')
    });
    assert.equal(unauthorized.status, 401);

    const inputImage = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 255, g: 0, b: 0 } }
    }).png().toBuffer();
    const convertedSticker = await fetch(mediaUrl + '/api/process/sticker-image', {
      method: 'POST',
      headers: {
        authorization: 'Bearer test-media-api-token',
        'content-type': 'application/octet-stream'
      },
      body: inputImage
    });
    assert.equal(convertedSticker.status, 200);
    assert.match(convertedSticker.headers.get('content-type') || '', /image\\/webp/);
    assert.ok(Buffer.from(await convertedSticker.arrayBuffer()).length > 0);

    const workerUrl = 'http://127.0.0.1:' + workerServer.address().port;
    const workerHealth = await fetch(workerUrl + '/api/health');
    assert.equal(workerHealth.status, 200);
    const workerBody = await workerHealth.json();
    assert.equal(workerBody.mediaStorage, true);
  } finally {
    await close(workerServer);
    await close(mediaServer);
  }
});
