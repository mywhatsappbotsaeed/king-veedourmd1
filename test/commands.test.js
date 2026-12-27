const test = require('node:test');
const assert = require('node:assert/strict');
const commands = require('../src/commands');
test('command registry loads and every entry has a handler', () => {
  assert.ok(commands.registry.size >= 50, 'expected expanded command registry');
  for (const [name, meta] of commands.registry) {
    assert.match(name, /^[a-z0-9]+$/);
    assert.equal(typeof meta.handler, 'function', name + ' has no handler');
    assert.ok(meta.category && meta.description, name + ' metadata missing');
  }
});
test('required command families are registered', () => {
  const expected = ['ping','menu','calc','password','mode','maintenance','disablecmd','enablecmd','warn','warnings','setrules','poll','grouplink','revokelink','blur','rotate','flip','mirror','pixelate','enhance','colorize','crop','caption','palette','qr'];
  for (const name of expected) assert.ok(commands.registry.has(name), 'missing .' + name);
});
test('command listing returns enabled state', () => {
  const list = commands.listCommands();
  assert.equal(list.length, commands.registry.size);
  assert.ok(list.every(x => typeof x.enabled === 'boolean'));
});
test('calculator respects arithmetic precedence and rejects code execution', () => {
  const { calculate } = require('../src/commands/extended');
  assert.equal(calculate('2 + 3 * 4'), 14);
  assert.equal(calculate('(10 - 4) / 2'), 3);
  assert.throws(() => calculate('process.exit()'));
  assert.throws(() => calculate('1 / 0'));
});
test('configured owner number is recognized without granting unrelated users access', () => {
  const store = require('../src/store');
  const { isOwner } = require('../src/commands/general');
  const id = 'ownercheck1';
  store.addSession(id, { id });
  store.updateSessionSettings(id, { ownerNumber: '2348012345678' });
  const sock = { sessionId: id, user: { id: '2348099999999:4@s.whatsapp.net' } };
  assert.equal(isOwner({ key: { remoteJid: '2348012345678@s.whatsapp.net', participant: '2348012345678@s.whatsapp.net', fromMe: false } }, sock), true);
  assert.equal(isOwner({ key: { remoteJid: '2348077777777@s.whatsapp.net', participant: '2348077777777@s.whatsapp.net', fromMe: false } }, sock), false);
  store.removeSession(id);
});