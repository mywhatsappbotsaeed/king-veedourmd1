const test = require('node:test');
const assert = require('node:assert/strict');
const { canAcceptNewSessions } = require('../src/session-allocation');

test('accepts an online server with free capacity', () => {
  assert.equal(canAcceptNewSessions({ online: true, totalSessions: 2, reservedSessions: 1, maxSessions: 5 }), true);
});

test('rejects a server explicitly reserved for a different workload', () => {
  assert.equal(canAcceptNewSessions({ online: true, acceptsNewSessions: false, totalSessions: 0, maxSessions: 50 }), false);
});

test('rejects an offline server', () => {
  assert.equal(canAcceptNewSessions({ online: false, totalSessions: 0, maxSessions: 50 }), false);
});

test('rejects a server at capacity', () => {
  assert.equal(canAcceptNewSessions({ online: true, totalSessions: 4, reservedSessions: 1, maxSessions: 5 }), false);
});
