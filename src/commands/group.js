const store = require('../store');
const { isOwner } = require('./general');

const LINK_REGEX = /(chat\.whatsapp\.com\/|https?:\/\/)/i;

async function isSenderAdmin(sock, jid, participant) {
  const meta = await sock.groupMetadata(jid);
  const p = meta.participants.find((x) => x.id === participant);
  return p && (p.admin === 'admin' || p.admin === 'superadmin');
}

async function checkAntilink(sock, msg, text) {
  const jid = msg.key.remoteJid;
  if (!jid?.endsWith('@g.us')) return false;
  const { settings } = store.getState();
  if (!settings.antilink) return false;
  if (!LINK_REGEX.test(text)) return false;

  const sender = msg.key.participant || msg.key.remoteJid;
  const senderIsAdmin = await isSenderAdmin(sock, jid, sender).catch(() => false);
  if (senderIsAdmin) return false;

  await sock.sendMessage(jid, { delete: msg.key }).catch(() => {});
  await sock.sendMessage(jid, { text: `🔗 Link removed. Links are not allowed in this group.`, mentions: [sender] }).catch(() => {});
  store.log('group', `Anti-link removed a message from ${sender} in ${jid}`);
  return true;
}

async function handleGroupParticipantsUpdate(sock, update) {
  const { id: jid, participants, action } = update;
  const { settings } = store.getState();

  if (action === 'add' && settings.welcomeEnabled) {
    for (const p of participants) {
      const text = settings.welcomeText.replace('{user}', `@${p.split('@')[0]}`);
      await sock.sendMessage(jid, { text, mentions: [p] }).catch(() => {});
    }
  }
  if (action === 'remove' && settings.goodbyeEnabled) {
    for (const p of participants) {
      const text = settings.goodbyeText.replace('{user}', `@${p.split('@')[0]}`);
      await sock.sendMessage(jid, { text, mentions: [p] }).catch(() => {});
    }
  }
}

function register(register) {
  register('groupinfo', {
    category: 'GROUP',
    description: 'Show information about this group',
    handler: async (sock, msg) => {
      const jid = msg.key.remoteJid;
      if (!jid.endsWith('@g.us')) return sock.sendMessage(jid, { text: 'This command only works in groups.' }, { quoted: msg });
      const meta = await sock.groupMetadata(jid);
      await sock.sendMessage(jid, {
        text: `*${meta.subject}*\n\nMembers: ${meta.participants.length}\nCreated: ${new Date(meta.creation * 1000).toDateString()}\nDescription: ${meta.desc || 'none'}`
      }, { quoted: msg });
    }
  });

  register('admins', {
    category: 'GROUP',
    description: 'List group admins',
    handler: async (sock, msg) => {
      const jid = msg.key.remoteJid;
      if (!jid.endsWith('@g.us')) return sock.sendMessage(jid, { text: 'This command only works in groups.' }, { quoted: msg });
      const meta = await sock.groupMetadata(jid);
      const admins = meta.participants.filter((p) => p.admin);
      await sock.sendMessage(jid, {
        text: `*Admins*\n${admins.map((a) => `• @${a.id.split('@')[0]}`).join('\n')}`,
        mentions: admins.map((a) => a.id)
      }, { quoted: msg });
    }
  });

  register('tagall', {
    category: 'GROUP',
    description: 'Mention every member of the group',
    handler: async (sock, msg, args, text) => {
      const jid = msg.key.remoteJid;
      if (!jid.endsWith('@g.us')) return sock.sendMessage(jid, { text: 'This command only works in groups.' }, { quoted: msg });
      const senderIsAdmin = await isSenderAdmin(sock, jid, msg.key.participant).catch(() => false);
      if (!senderIsAdmin && !isOwner(msg)) return sock.sendMessage(jid, { text: '❌ Admins only.' }, { quoted: msg });
      const meta = await sock.groupMetadata(jid);
      const mentions = meta.participants.map((p) => p.id);
      const body = text || 'Attention everyone';
      await sock.sendMessage(jid, {
        text: `${body}\n\n${mentions.map((m) => `@${m.split('@')[0]}`).join(' ')}`,
        mentions
      }, { quoted: msg });
    }
  });

  register('promote', {
    category: 'GROUP',
    description: 'Promote a tagged/replied member to admin',
    handler: async (sock, msg) => {
      const jid = msg.key.remoteJid;
      if (!jid.endsWith('@g.us')) return sock.sendMessage(jid, { text: 'This command only works in groups.' }, { quoted: msg });
      const senderIsAdmin = await isSenderAdmin(sock, jid, msg.key.participant).catch(() => false);
      if (!senderIsAdmin && !isOwner(msg)) return sock.sendMessage(jid, { text: '❌ Admins only.' }, { quoted: msg });
      const target = msg.message.extendedTextMessage?.contextInfo?.participant;
      if (!target) return sock.sendMessage(jid, { text: 'Reply to the member you want to promote.' }, { quoted: msg });
      const res = await sock.groupParticipantsUpdate(jid, [target], 'promote');
      const ok = res?.[0]?.status === '200';
      await sock.sendMessage(jid, { text: ok ? `✅ Promoted @${target.split('@')[0]}` : `❌ WhatsApp rejected the promotion.`, mentions: [target] }, { quoted: msg });
    }
  });

  register('demote', {
    category: 'GROUP',
    description: 'Demote a tagged/replied admin',
    handler: async (sock, msg) => {
      const jid = msg.key.remoteJid;
      if (!jid.endsWith('@g.us')) return sock.sendMessage(jid, { text: 'This command only works in groups.' }, { quoted: msg });
      const senderIsAdmin = await isSenderAdmin(sock, jid, msg.key.participant).catch(() => false);
      if (!senderIsAdmin && !isOwner(msg)) return sock.sendMessage(jid, { text: '❌ Admins only.' }, { quoted: msg });
      const target = msg.message.extendedTextMessage?.contextInfo?.participant;
      if (!target) return sock.sendMessage(jid, { text: 'Reply to the admin you want to demote.' }, { quoted: msg });
      const res = await sock.groupParticipantsUpdate(jid, [target], 'demote');
      const ok = res?.[0]?.status === '200';
      await sock.sendMessage(jid, { text: ok ? `✅ Demoted @${target.split('@')[0]}` : `❌ WhatsApp rejected the demotion.`, mentions: [target] }, { quoted: msg });
    }
  });

  const toggle = (key, label) => async (sock, msg, args) => {
    if (!isOwner(msg)) return sock.sendMessage(msg.key.remoteJid, { text: '❌ Owner only.' }, { quoted: msg });
    const arg = (args[0] || '').toLowerCase();
    if (arg !== 'on' && arg !== 'off') return sock.sendMessage(msg.key.remoteJid, { text: `Usage: .${key} on|off` }, { quoted: msg });
    store.updateSettings({ [key]: arg === 'on' });
    await sock.sendMessage(msg.key.remoteJid, { text: `✅ ${label} turned *${arg}*` }, { quoted: msg });
  };

  register('welcome', { category: 'GROUP', description: 'Toggle welcome messages (owner only)', handler: toggle('welcomeEnabled', 'Welcome messages') });
  register('goodbye', { category: 'GROUP', description: 'Toggle goodbye messages (owner only)', handler: toggle('goodbyeEnabled', 'Goodbye messages') });
  register('antilink', { category: 'GROUP', description: 'Toggle anti-link protection (owner only)', handler: toggle('antilink', 'Anti-link') });
}

module.exports = { register, checkAntilink, handleGroupParticipantsUpdate };
