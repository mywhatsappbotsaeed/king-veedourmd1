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