const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'king-veedour-session-settings-'));
process.env.DB_FILE = path.join(dir, 'store.json');
const store = require('../src/store');

test('automation settings are isolated between WhatsApp sessions', () => {
  store.load();
  store.addSession('session_A01', { id: 'session_A01' });
  store.addSession('session_B02', { id: 'session_B02' });

  store.updateSessionSettings('session_A01', {
    autoReply: true,
    autoReact: true,
    autoRead: true,
    autoTyping: true,
    welcomeEnabled: true,
    goodbyeEnabled: true,
    antilink: true
  });

  const a = store.getSessionSettings('session_A01');
  const b = store.getSessionSettings('session_B02');

  for (const key of ['autoReply', 'autoReact', 'autoRead', 'autoTyping', 'welcomeEnabled', 'goodbyeEnabled', 'antilink']) {
    assert.equal(a[key], true, `session A should have ${key} enabled`);
    assert.equal(b[key], false, `session B should remain unchanged for ${key}`);
  }
});

test('session automation preferences survive a store reload', () => {
  store.updateSessionSettings('session_A01', { autoReact: false, welcomeEnabled: false });
  store.load();
  assert.equal(store.getSessionSettings('session_A01').autoReact, false);
  assert.equal(store.getSessionSettings('session_A01').welcomeEnabled, false);
  assert.equal(store.getSessionSettings('session_B02').autoReact, false);
});

test('removing a session also removes only that session preferences', () => {
  store.updateSessionSettings('session_B02', { antilink: true });
  store.removeSession('session_A01');
  assert.equal(store.getSessionSettings('session_B02').antilink, true);
  assert.equal(store.listSessions().some((s) => s.id === 'session_A01'), false);
  assert.equal(store.getState().sessionSettings.session_A01, undefined);
});

test('message and group automation handlers read the active session settings', () => {
  const commands = fs.readFileSync(path.join(__dirname, '..', 'src', 'commands', 'index.js'), 'utf8');
  const group = fs.readFileSync(path.join(__dirname, '..', 'src', 'commands', 'group.js'), 'utf8');
  assert.match(commands, /getSessionSettings\(sessionId \|\| sock\.sessionId\)/);
  assert.match(group, /getSessionSettings\(sock\.sessionId\)/);
  assert.match(group, /getSessionSettings\(sessionId \|\| sock\.sessionId\)/);
  assert.match(commands, /handleMessage\(sock, msg, sessionId\)/);
});


test('all documented commands are registered with executable handlers', () => {
  const { registry, listCommands } = require('../src/commands');
  const expected = [
    'ping', 'alive', 'runtime', 'owner', 'prefix', 'setprefix', 'menu', 'help',
    'autoreply', 'autoreact', 'autoread', 'autotyping',
    'groupinfo', 'admins', 'tagall', 'promote', 'demote', 'welcome', 'goodbye', 'antilink',
    'sticker', 'toimg', 'vv', 'play'
  ];
  const actual = listCommands().map((command) => command.name).sort();
  assert.deepEqual(actual, expected.slice().sort());
  for (const name of expected) {
    assert.equal(typeof registry.get(name)?.handler, 'function', `${name} must have a handler`);
  }
});

test('session owner checks require an exact number match', () => {
  const { isOwner } = require('../src/commands/general');
  const sock = { user: { id: '2348012345678:4@s.whatsapp.net' } };
  assert.equal(isOwner({ key: { fromMe: false, remoteJid: '2348012345678@s.whatsapp.net' } }, sock), true);
  assert.equal(isOwner({ key: { fromMe: false, remoteJid: '9992348012345678@s.whatsapp.net' } }, sock), false);
  assert.equal(isOwner({ key: { fromMe: true, remoteJid: 'status@broadcast' } }, sock), true);
});
