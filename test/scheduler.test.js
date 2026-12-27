const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'king-veedour-scheduler-'));
process.env.DB_FILE = path.join(tempDir, 'store.json');

const store = require('../src/store');
store.load();
const scheduler = require('../src/scheduler');

test('scheduled reminders persist and are delivered when their session reconnects', async () => {
  const sessionId = 'schedtest01';
  store.addSession(sessionId, { id: sessionId, phoneNumber: '2348000000000' });

  const job = scheduler.scheduleMessage({
    sessionId,
    chatJid: '2348000000000@s.whatsapp.net',
    text: '⏰ Persistent reminder',
    runAt: Date.now() + 1000
  });
  assert.equal(store.getState().scheduledJobs.length, 1);

  const diskState = JSON.parse(fs.readFileSync(process.env.DB_FILE, 'utf8'));
  assert.equal(diskState.scheduledJobs[0].id, job.id);

  let sent = 0;
  await scheduler.processDueJobs(() => null, Date.now() + 2000);
  assert.equal(store.getState().scheduledJobs.length, 1, 'offline sessions must keep pending reminders');

  await scheduler.processDueJobs(() => ({
    user: { id: '2348000000000:1@s.whatsapp.net' },
    sendMessage: async (jid, payload) => {
      assert.equal(jid, '2348000000000@s.whatsapp.net');
      assert.equal(payload.text, '⏰ Persistent reminder');
      sent += 1;
    }
  }), Date.now() + 2000);

  assert.equal(sent, 1);
  assert.equal(store.getState().scheduledJobs.length, 0);
  store.removeSession(sessionId);
});

test('reminders are removed when their WhatsApp session is removed', () => {
  const sessionId = 'schedtest02';
  store.addSession(sessionId, { id: sessionId });
  scheduler.scheduleMessage({
    sessionId,
    chatJid: 'chat@s.whatsapp.net',
    text: 'Will be cleared',
    runAt: Date.now() + 5000
  });
  store.removeSession(sessionId);
  assert.equal(store.getState().scheduledJobs.some(job => job.sessionId === sessionId), false);
});


test('scheduler does not eagerly import WhatsApp while command modules initialize', () => {
  assert.equal(require.cache[require.resolve('../src/whatsapp')], undefined);
});
