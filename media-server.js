'use strict';

const http = require('node:http');
const crypto = require('node:crypto');

const DEFAULT_PORT = Number(process.env.MEDIA_PORT || process.env.PORT || 8080);
const ENDPOINT = process.env.MEDIA_S3_ENDPOINT;
const BUCKET = process.env.MEDIA_S3_BUCKET;
const REGION = process.env.MEDIA_S3_REGION || 'auto';
const ACCESS_KEY = process.env.MEDIA_S3_ACCESS_KEY_ID;
const SECRET_KEY = process.env.MEDIA_S3_SECRET_ACCESS_KEY;
const API_TOKEN = process.env.MEDIA_API_TOKEN;
const MAX_BYTES = Number(process.env.MEDIA_MAX_BYTES || 50 * 1024 * 1024);

function requiredConfig() {
  const missing = [];
  for (const [name, value] of Object.entries({
    MEDIA_S3_ENDPOINT: ENDPOINT,
    MEDIA_S3_BUCKET: BUCKET,
    MEDIA_S3_ACCESS_KEY_ID: ACCESS_KEY,
    MEDIA_S3_SECRET_ACCESS_KEY: SECRET_KEY,
    MEDIA_API_TOKEN: API_TOKEN
  })) if (!value) missing.push(name);
  if (missing.length) throw new Error('Missing required media service configuration: ' + missing.join(', '));
}

function hmac(key, value, encoding) {
  return crypto.createHmac('sha256', key).update(value, 'utf8').digest(encoding);
}

function signingKey(date) {
  const kDate = hmac('AWS4' + SECRET_KEY, date);
  const kRegion = hmac(kDate, REGION);
  const kService = hmac(kRegion, 's3');
  return hmac(kService, 'aws4_request');
}

function objectUrl(key) {
  const endpoint = new URL(ENDPOINT);
  endpoint.hostname = BUCKET + '.' + endpoint.hostname;
  endpoint.pathname = '/' + key.split('/').map(encodeURIComponent).join('/');
  endpoint.search = '';
  endpoint.hash = '';
  return endpoint;
}

function signedHeaders(method, url, payloadHash) {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const canonicalHeaders =
    'host:' + url.host + '\n' +
    'x-amz-content-sha256:' + payloadHash + '\n' +
    'x-amz-date:' + amzDate + '\n';
  const signed = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = [
    method, url.pathname, '', canonicalHeaders, signed, payloadHash
  ].join('\n');
  const scope = date + '/' + REGION + '/s3/aws4_request';
  const stringToSign = [
    'AWS4-HMAC-SHA256', amzDate, scope,
    crypto.createHash('sha256').update(canonicalRequest).digest('hex')
  ].join('\n');
  const signature = crypto.createHmac('sha256', signingKey(date))
    .update(stringToSign).digest('hex');
  return {
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
    authorization: 'AWS4-HMAC-SHA256 Credential=' + ACCESS_KEY + '/' + scope +
      ', SignedHeaders=' + signed + ', Signature=' + signature
  };
}

async function s3Request(method, key, body, contentType) {
  const url = objectUrl(key);
  const payload = body || Buffer.alloc(0);
  const payloadHash = crypto.createHash('sha256').update(payload).digest('hex');
  const headers = signedHeaders(method, url, payloadHash);
  if (contentType) headers['content-type'] = contentType;
  if (method === 'PUT') headers['content-length'] = String(payload.length);
  const response = await fetch(url, {
    method,
    headers,
    body: method === 'PUT' ? payload : undefined,
    signal: AbortSignal.timeout(60000)
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error('Object storage returned HTTP ' + response.status + ': ' + detail);
  }
  return response;
}

function sendJson(res, status, value) {
  const body = Buffer.from(JSON.stringify(value));
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store'
  });
  res.end(body);
}

function authorized(req) {
  const header = req.headers.authorization || '';
  const supplied = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!supplied || !API_TOKEN) return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(API_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function readBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BYTES) {
      const error = new Error('File exceeds the ' + MAX_BYTES + ' byte upload limit.');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, service: 'media-storage', storageConfigured: true });
  }
  if (!authorized(req)) return sendJson(res, 401, { error: 'Unauthorized' });

  try {
    if (req.method === 'POST' && url.pathname === '/api/media') {
      const contentType = String(req.headers['content-type'] || 'application/octet-stream').slice(0, 150);
      const body = await readBody(req);
      if (!body.length) return sendJson(res, 400, { error: 'Empty file.' });
      const id = crypto.randomUUID();
      const key = 'media/' + id;
      await s3Request('PUT', key, body, contentType);
      return sendJson(res, 201, {
        ok: true, id, key, size: body.length, contentType,
        url: '/api/media/' + id
      });
    }

    const match = /^\/api\/media\/([0-9a-f-]{36})$/i.exec(url.pathname);
    if (match && req.method === 'GET') {
      const object = await s3Request('GET', 'media/' + match[1], null, null);
      const data = Buffer.from(await object.arrayBuffer());
      res.writeHead(200, {
        'content-type': object.headers.get('content-type') || 'application/octet-stream',
        'content-length': data.length,
        'cache-control': 'private, no-store'
      });
      return res.end(data);
    }
    if (match && req.method === 'DELETE') {
      await s3Request('DELETE', 'media/' + match[1], null, null);
      return sendJson(res, 200, { ok: true, deleted: match[1] });
    }
    return sendJson(res, 404, { error: 'Route not found.' });
  } catch (error) {
    console.error('[media-storage]', error.message);
    return sendJson(res, error.statusCode || 502, { error: error.message });
  }
});

server.requestTimeout = 65000;
server.headersTimeout = 66000;

function startMediaServer(port = DEFAULT_PORT) {
  requiredConfig();
  if (server.listening) return server;
  server.listen(port, '0.0.0.0', () => {
    console.log('[media-storage] listening on port ' + server.address().port + '; object storage bucket configured.');
  });
  return server;
}

if (require.main === module) {
  try {
    startMediaServer();
  } catch (error) {
    console.error('[media-storage] startup failed:', error.message);
    process.exit(1);
  }
}

module.exports = { startMediaServer };
