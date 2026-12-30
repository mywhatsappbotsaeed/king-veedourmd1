const test = require('node:test');
const assert = require('node:assert/strict');
const commands = require('../src/commands');
test('command registry loads and every entry has a handler', () => {
  console.log('Registered command handlers:', commands.registry.size);
  assert.ok(commands.registry.size >= 50, 'expected expanded command registry');
  for (const [name, meta] of commands.registry) {
    assert.match(name, /^[a-z0-9]+$/);
    assert.equal(typeof meta.handler, 'function', name + ' has no handler');
    assert.ok(meta.category && meta.description, name + ' metadata missing');
  }
});
test('required command families are registered', () => {
  const expected = ['ping','menu','calc','password','mode','maintenance','disablecmd','enablecmd','warn','warnings','setrules','poll','grouplink','revokelink','blur','rotate','flip','mirror','pixelate','enhance','colorize','crop','caption','palette','qr','weather','define','shorten','translate','news','movie','ai','explain','tts','transcribe','stickertext','toaudio','tomp4','gif','videoinfo','song','autoreactstatus','autoviewstatus','hidetag','ban','unban','antibadword','antispam','antitag','lockdown','clearwarnings','groupstats','leaderboard','antilinkmode','approvedlist','pin','pinmsg','unpin','broadcast','lockmedia','unlockmedia','slowmode','purge','purgeuser','savestatus','statuslike','statusreply','rank','mylevel','save','report','feedback','bugreport','info','mysession','backup','checkupdate','pair','delpair','bio','privacy','edit','meme','screenshot','groupage','memecreate','autoreactstatus','autoviewstatus','movie'];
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
test('group bad-word filter removes messages containing configured blocked phrases', async () => {
  const store = require('../src/store');
  const { checkGroupFilters } = require('../src/commands/group-tools');
  const jid = 'test-group@g.us';
  store.getState().groups[jid] = { antiebadword: true, antibadword: true, badwords: ['blocked phrase'] };
  let deleted = false;
  const sock = { sendMessage: async (_jid, payload) => { if (payload.delete) deleted = true; } };
  const msg = { key: { remoteJid: jid, participant: '2348000000000@s.whatsapp.net', fromMe: false }, message: {} };
  assert.equal(await checkGroupFilters(sock, msg, 'This contains a blocked phrase'), true);
  assert.equal(deleted, true);
  delete store.getState().groups[jid];
});
test('global identity updates propagate to existing sessions', () => {
  const store = require('../src/store');
  const id = 'globaltest1';
  store.addSession(id, { id });
  store.updateSettings({ ownerNumber: '2348012345678', ownerName: 'Test Owner' });
  assert.equal(store.getSessionSettings(id).ownerNumber, '2348012345678');
  assert.equal(store.getSessionSettings(id).ownerName, 'Test Owner');
  store.removeSession(id);
});
test('per-group anti-link allows approved domains and deletes other links', async () => {
  const store = require('../src/store');
  const { checkAntilink } = require('../src/commands/group');
  const jid = 'allowlist-test@g.us';
  store.getState().groups[jid] = { antilink: true, approvedLinks: ['example.com'] };
  const deleted = [];
  const sock = { sessionId: 'antitest01', groupMetadata: async () => ({ participants: [{ id: '2348000000000@s.whatsapp.net', admin: null }] }), sendMessage: async (_jid, payload) => { if (payload.delete) deleted.push(payload.delete); } };
  const msg = { key: { remoteJid: jid, participant: '2348000000000@s.whatsapp.net', fromMe: false } };
  assert.equal(await checkAntilink(sock, msg, 'https://example.com/page'), false);
  assert.equal(await checkAntilink(sock, msg, 'https://not-approved.test/path'), true);
  assert.equal(deleted.length, 1);
  delete store.getState().groups[jid];
});

test('owner authorization requires exact configured or paired number matches', () => {
  const store = require('../src/store');
  const { isOwner } = require('../src/commands/general');
  const id = 'exactownercheck';
  store.addSession(id, { id });
  store.updateSessionSettings(id, { ownerNumber: '2348012345678' });
  const sock = { sessionId: id, user: { id: '2348099999999:4@s.whatsapp.net' } };
  const message = number => ({ key: { remoteJid: number + '@s.whatsapp.net', participant: number + '@s.whatsapp.net', fromMe: false } });
  assert.equal(isOwner(message('2348012345678'), sock), true);
  assert.equal(isOwner(message('9992348012345678'), sock), false);
  assert.equal(isOwner(message('2348099999999'), sock), true);
  assert.equal(isOwner(message('9992348099999'), sock), false);
  store.removeSession(id);
});

test('all 24 original King Veedour commands remain registered', () => {
  const original = [
    'ping','alive','runtime','owner','prefix','setprefix','menu','help',
    'autoreply','autoreact','autoread','autotyping','groupinfo','admins',
    'tagall','promote','demote','welcome','goodbye','antilink','sticker',
    'toimg','vv','play'
  ];
  for (const name of original) {
    assert.ok(commands.registry.has(name), 'original command missing: .' + name);
    assert.equal(typeof commands.registry.get(name).handler, 'function', 'original command has no handler: .' + name);
  }
});


test('user bans, command roles and cooldown policies are enforced', async () => {
  const store = require('../src/store');
  const { toMonospace } = require('../src/font');
  const { handleMessage } = require('../src/commands');
  const { isOwner } = require('../src/commands/general');
  const sessionId = 'policytest1';
  const originalStartedAt = store.getState().stats.startedAt;
  store.getState().stats.startedAt = Date.now() - 3_661_000;
  const userId = '2348012345678@s.whatsapp.net';
  store.addSession(sessionId, { id: sessionId });
  store.updateSessionSettings(sessionId, { mode: 'public', ownerNumber: '2348099999999' });
  const sent = [];
  const sock = {
    sessionId,
    user: { id: '2348099999999:1@s.whatsapp.net' },
    sendMessage: async (_jid, payload) => { sent.push(payload); return { key: { id: 'sent' } }; },
    readMessages: async () => {},
    sendPresenceUpdate: async () => {}
  };
  const msg = { key: { remoteJid: userId, participant: userId, fromMe: false }, message: { conversation: '.ping' } };
  assert.equal(store.getSessionSettings(sessionId).mode, 'public');
  assert.equal(isOwner(msg, sock), false);
  try {
    store.updateUserProfile(userId, { banned: true });
    await handleMessage(sock, msg, sessionId);
    assert.equal(sent.length, 0, 'banned users must not trigger commands or auto-features');

    store.updateUserProfile(userId, { banned: false, role: 'member' });
    store.updateCommandPolicy('ping', { allowedRoles: ['premium'], cooldownSeconds: 0 });
    await handleMessage(sock, msg, sessionId);
    assert.ok(sent.some(x => String(x.text || '').includes('𝚖𝚎𝚖𝚋𝚎𝚛') && String(x.text || '').includes('.𝚙𝚒𝚗𝚐')), JSON.stringify(sent));

    sent.length = 0;
    store.updateUserProfile(userId, { role: 'premium' });
    store.updateCommandPolicy('ping', { allowedRoles: ['premium'], cooldownSeconds: 30 });
    await handleMessage(sock, msg, sessionId);
    assert.equal(sent.filter(x => !x.react).length, 2, 'ping should replace its measuring placeholder with the complete reply');
    assert.ok(sent.some(x => x.react?.text === '🏓'), 'ping should react with a ping emoji');
    assert.ok(sent.some(x => typeof x.text === 'string' && x.text.startsWith('╭┈〔 🏓')), 'ping response should include a matching emoji in its header');
    const pingReply = sent.find(x => x.edit && typeof x.text === 'string') || sent.find(x => typeof x.text === 'string' && x.text.startsWith('╭┈〔 🏓'));
    const latencyLine = pingReply.text.split('\n').find(line => line.includes('𝙻𝙰𝚃𝙴𝙽𝙲𝚈'));
    assert.ok(latencyLine && latencyLine.includes('𝚖𝚜'), 'ping latency should include formatted milliseconds');
    assert.ok(['VERY FAST','FAST','GOOD','FAIR','SLOW'].some(label => pingReply.text.includes(toMonospace(label))));
    const uptimeLine = pingReply.text.split('\n').find(line => line.includes('𝚄𝙿𝚃𝙸𝙼𝙴'));
    assert.ok(uptimeLine && uptimeLine.includes('𝙷') && uptimeLine.includes('𝚜'), 'ping uptime should include compact hours and seconds');
    assert.ok(pingReply.text.includes('🤖 ' + toMonospace('King Veedour MD')));
    assert.doesNotMatch(pingReply.text, /📖 DETAILS:|🧩 COMMAND:|🗂️ CATEGORY:/);

    sent.length = 0;
    await handleMessage(sock, msg, sessionId);
    assert.ok(sent.some(x => String(x.text || '').includes(toMonospace('Wait')) && String(x.text || '').includes('.𝚙𝚒𝚗𝚐')));

    sent.length = 0;
    store.updateCommandPolicy('ping', { allowedRoles: ['premium'], cooldownSeconds: 0 });
    store.updateUserProfile(userId, { role: 'premium', dailyLimit: 1, dailyUsageDate: new Date().toISOString().slice(0, 10), dailyUsage: 1 });
    await handleMessage(sock, msg, sessionId);
    assert.ok(sent.some(x => String(x.text || '').includes(toMonospace('daily limit'))));
  } finally {
    store.getState().stats.startedAt = originalStartedAt;
    store.removeSession(sessionId);
    delete store.getState().users[userId];
    delete store.getState().commandPolicies.ping;
    store.save();
  }
});


test('group-specific welcome and goodbye templates override session defaults', async () => {
  const store = require('../src/store');
  const { handleGroupParticipantsUpdate } = require('../src/commands/group');
  const sessionId = 'groupmsg001';
  const groupId = '12345-67890@g.us';
  const member = '2348012345678@s.whatsapp.net';
  store.addSession(sessionId, { id: sessionId });
  store.updateSessionSettings(sessionId, { welcomeEnabled: false, goodbyeEnabled: false });
  store.getState().groups[groupId] = {
    welcomeEnabled: true, goodbyeEnabled: true,
    welcomeText: 'Welcome {user} to this group!',
    goodbyeText: 'Goodbye {user}!'
  };
  const sent = [];
  const sock = { sessionId, sendMessage: async (jid, payload) => { sent.push({ jid, ...payload }); } };
  try {
    await handleGroupParticipantsUpdate(sock, { id: groupId, participants: [member], action: 'add' }, sessionId);
    await handleGroupParticipantsUpdate(sock, { id: groupId, participants: [member], action: 'remove' }, sessionId);
    assert.equal(sent.length, 2);
    assert.ok(sent[0].text.includes('Welcome @2348012345678'));
    assert.ok(sent[1].text.includes('Goodbye @2348012345678'));
  } finally {
    store.removeSession(sessionId);
    delete store.getState().groups[groupId];
    store.save();
  }
});

test('all boxed command output uses the established King Veedour font and preserves links', () => {
  const { toMonospace, formatText, box } = require('../src/font');
  assert.equal(formatText('Status ONLINE'), toMonospace('Status ONLINE'));
  assert.equal(formatText('Open https://example.com now'), toMonospace('Open ') + 'https://example.com' + toMonospace(' now'));
  const output = box('PING', ['Status ONLINE', 'Latency 25 ms']);
  assert.ok(output.includes(toMonospace('Status ONLINE')));
  assert.ok(output.includes(toMonospace('Latency 25 ms')));
});
test('command responses do not append internal COMMAND, DETAILS, or CATEGORY labels', () => {
  const fs = require('node:fs');
  const source = fs.readFileSync(require.resolve('../src/commands/index'), 'utf8');
  assert.doesNotMatch(source, /🧩 COMMAND:|📖 DETAILS:|🗂️ CATEGORY:/);
});

test('bug protection command is owner-controlled and registered', async () => {
  const store = require('../src/store');
  const { registry } = require('../src/commands');
  const id = 'bugprotect01';
  store.addSession(id, { id });
  store.updateSessionSettings(id, { ownerNumber: '2348012345678' });
  const sent = [];
  const sock = { sessionId: id, user: { id: '2348099999999:1@s.whatsapp.net' }, sendMessage: async (_jid, payload) => sent.push(payload) };
  const msg = { key: { remoteJid: '2348012345678@s.whatsapp.net', participant: '2348012345678@s.whatsapp.net', fromMe: false } };
  try {
    assert.ok(registry.has('bugprotection'));
    await registry.get('bugprotection').handler(sock, msg, ['on']);
    assert.equal(store.getSessionSettings(id).bugProtection, true);
    await registry.get('bugprotection').handler(sock, msg, ['off']);
    assert.equal(store.getSessionSettings(id).bugProtection, false);
    assert.equal(sent.length, 2);
  } finally { store.removeSession(id); }
});

test('uptime formatter includes days and omits zero-valued units', () => {
  const { fmtDuration } = require('../src/commands/general');
  assert.equal(fmtDuration((86400 + 21 * 3600 + 25) * 1000), '1D 21H 25s');
  assert.equal(fmtDuration((2 * 86400 + 5 * 3600 + 30 * 60 + 12) * 1000), '2D 5H 30M 12s');
  assert.equal(fmtDuration((45 * 60 + 20) * 1000), '45M 20s');
});
