const test = require('node:test');
const assert = require('node:assert/strict');

process.env.MEDIA_S3_ENDPOINT = 'https://storage.example.test';
process.env.MEDIA_S3_BUCKET = 'test-bucket';
process.env.MEDIA_S3_REGION = 'auto';
process.env.MEDIA_S3_ACCESS_KEY_ID = 'test-access-key';
process.env.MEDIA_S3_SECRET_ACCESS_KEY = 'test-secret-key';
process.env.MEDIA_API_TOKEN = 'test-media-api-token';

const { startMediaServer } = require('../media-server');

test('media API starts on its own port and protects storage routes', { timeout: 10000 }, async () => {
  const server = startMediaServer(0);
  try {
    await new Promise((resolve, reject) => {
      if (server.listening) return resolve();
      server.once('listening', resolve);
      server.once('error', reject);
    });
    const baseUrl = 'http://127.0.0.1:' + server.address().port;
    const health = await fetch(baseUrl + '/api/health');
    assert.equal(health.status, 200);
    const healthBody = await health.json();
    assert.equal(healthBody.service, 'media-storage');
    assert.equal(healthBody.storageConfigured, true);

    const unauthorized = await fetch(baseUrl + '/api/media', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.from('test')
    });
    assert.equal(unauthorized.status, 401);
  } finally {
    const closed = new Promise(resolve => server.close(() => resolve()));
    server.closeAllConnections?.();
    server.closeIdleConnections?.();
    await closed;
  }
});
