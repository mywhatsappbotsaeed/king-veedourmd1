const store = require('../store');
const { isOwner } = require('./general');
const { toMonospace, box } = require('../font');

const LINK_REGEX = /(chat\.whatsapp\.com\/|https?:\/\/)/i;

async function isSenderAdmin(sock, jid, participant) {
  const meta = await sock.groupMetadata(jid);
  const p = meta.participants.find((x) => x.id === participant);
  return p && (p.admin === 'admin' || p.admin === 'superadmin');
}

async function checkAntilink(sock, msg, text) {
  const jid = msg.key.remoteJid;
  if (!jid?.endsWith('@g.us')) return false;
  const settings = store.getSessionSettings(sock.sessionId);
  const groupSettings = store.getState().groups[jid] || {};
  if (!settings.antilink && !groupSettings.antilink) return false;
  if (!LINK_REGEX.test(text)) return false;
  const approved = groupSettings.approvedLinks || [];
  const links = text.match(/(?:https?:\/\/)?(?:chat\.whatsapp\.com\/|[a-z0-9.-]+\.[a-z]{2,}[^\s]*)/gi) || [];
  const unapproved = links.some((link) => { try { const host = new URL(link.startsWith('http') ? link : 'https://' + link).hostname.toLowerCase(); return !approved.includes(host); } catch (_) { return true; } });
  if (!unapproved) return false;

  const sender = msg.key.participant || msg.key.remoteJid;
  const senderIsAdmin = await isSenderAdmin(sock, jid, sender).catch(() => false);
  if (senderIsAdmin) return false;

  await sock.sendMessage(jid, { delete: msg.key }).catch(() => {});
  await sock.sendMessage(jid, { text: `🔗 Link removed. Links are not allowed in this group.`, mentions: [sender] }).catch(() => {});
  store.log('group', `Anti-link removed a message from ${sender} in ${jid}`);
  return true;
}

async function handleGroupParticipantsUpdate(sock, update, sessionId) {
  const { id: jid, participants, action } = update;
  const settings = store.getSessionSettings(sessionId || sock.sessionId);
  const groupSettings = store.getState().groups[jid] || {};
  if (action === 'add' && groupSettings.antibot) {
    try {
      const meta = await sock.groupMetadata(jid);
      const botId = String(sock.user?.id || '').replace(/:\\d+(?=@)/g, '').toLowerCase();
      const added = new Set((participants || []).map(p => String(p).toLowerCase()));
      const detectedBots = meta.participants.filter(p => {
        const id = String(p.id || '').replace(/:\\d+(?=@)/g, '').toLowerCase();
        if (!added.has(id) || !id || id === botId || p.admin === 'admin' || p.admin === 'superadmin') return false;
        return p.isBot === true || p.isBusinessBot === true || p.isAutomated === true || p.bot === true || /@bot$/i.test(id);
      }).map(p => p.id);
      if (detectedBots.length) {
        await sock.groupParticipantsUpdate(jid, detectedBots, 'remove');
        store.log('group', `Anti-bot removed ${detectedBots.length} explicitly identified bot account(s) from ${jid}`);
      }
    } catch (err) {
      store.log('error', `Anti-bot check failed for ${jid}: ${err.message}`);
    }
  }
  const welcomeEnabled = typeof groupSettings.welcomeEnabled === 'boolean' ? groupSettings.welcomeEnabled : settings.welcomeEnabled;
  const goodbyeEnabled = typeof groupSettings.goodbyeEnabled === 'boolean' ? groupSettings.goodbyeEnabled : settings.goodbyeEnabled;
  const welcomeText = groupSettings.welcomeText || settings.welcomeText;
  const goodbyeText = groupSettings.goodbyeText || settings.goodbyeText;

  if (action === 'add' && welcomeEnabled) {
    for (const p of participants) {
      const text = welcomeText.replace('{user}', `@${p.split('@')[0]}`);
      await sock.sendMessage(jid, { text, mentions: [p] }).catch(() => {});
    }
  }
  if (action === 'remove' && goodbyeEnabled) {
    for (const p of participants) {
      const text = goodbyeText.replace('{user}', `@${p.split('@')[0]}`);
      await sock.sendMessage(jid, { text, mentions: [p] }).catch(() => {});
    }
  }
}

function escapeVCard(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function register(register) {
  register('groupinfo', {
    category: 'GROUP',
    description: 'Show information about this group',
    handler: async (sock, msg) => {
      const jid = msg.key.remoteJid;
      if (!jid.endsWith('@g.us')) return sock.sendMessage(jid, { text: box('ERROR', [toMonospace('GROUPS ONLY')]) }, { quoted: msg });
      const meta = await sock.groupMetadata(jid);
      const text = box('GROUP INFO', [
        `*${toMonospace('NAME')}:* ${meta.subject}`,
        `*${toMonospace('MEMBERS')}:* ${meta.participants.length}`,
        `*${toMonospace('CREATED')}:* ${new Date(meta.creation * 1000).toDateString()}`,
        `*${toMonospace('DESC')}:* ${meta.desc || 'none'}`
      ]);
      await sock.sendMessage(jid, { text }, { quoted: msg });
    }
  });

  register('admins', {
    category: 'GROUP',
    description: 'List group admins',
    handler: async (sock, msg) => {
      const jid = msg.key.remoteJid;
      if (!jid.endsWith('@g.us')) return sock.sendMessage(jid, { text: box('ERROR', [toMonospace('GROUPS ONLY')]) }, { quoted: msg });
      const meta = await sock.groupMetadata(jid);
      const admins = meta.participants.filter((p) => p.admin);
      const text = box('ADMINS', admins.map((a) => `@${a.id.split('@')[0]}`));
      await sock.sendMessage(jid, { text, mentions: admins.map((a) => a.id) }, { quoted: msg });
    }
  });

  register('tagall', {
    category: 'GROUP',
    description: 'Mention every member of the group',
    handler: async (sock, msg, args, text) => {
      const jid = msg.key.remoteJid;
      if (!jid.endsWith('@g.us')) return sock.sendMessage(jid, { text: box('ERROR', [toMonospace('GROUPS ONLY')]) }, { quoted: msg });
      const senderIsAdmin = await isSenderAdmin(sock, jid, msg.key.participant).catch(() => false);
      if (!senderIsAdmin && !isOwner(msg, sock)) return sock.sendMessage(jid, { text: box('DENIED', [toMonospace('ADMINS ONLY')]) }, { quoted: msg });
      const meta = await sock.groupMetadata(jid);
      const mentions = meta.participants.map((p) => p.id);
      const body = text || 'Attention everyone';
      const out = box('TAG ALL', [body, ...mentions.map((m) => `@${m.split('@')[0]}`)]);
      await sock.sendMessage(jid, { text: out, mentions }, { quoted: msg });
    }
  });

  register('promote', {
    category: 'GROUP',
    description: 'Promote a tagged/replied member to admin',
    handler: async (sock, msg) => {
      const jid = msg.key.remoteJid;
      if (!jid.endsWith('@g.us')) return sock.sendMessage(jid, { text: box('ERROR', [toMonospace('GROUPS ONLY')]) }, { quoted: msg });
      const senderIsAdmin = await isSenderAdmin(sock, jid, msg.key.participant).catch(() => false);
      if (!senderIsAdmin && !isOwner(msg, sock)) return sock.sendMessage(jid, { text: box('DENIED', [toMonospace('ADMINS ONLY')]) }, { quoted: msg });
      const ctx = msg.message?.extendedTextMessage?.contextInfo;
      const target = ctx?.mentionedJid?.[0] || ctx?.participant;
      if (!target) return sock.sendMessage(jid, { text: box('USAGE', [toMonospace('REPLY TO A MEMBER')]) }, { quoted: msg });
      const res = await sock.groupParticipantsUpdate(jid, [target], 'promote');
      const ok = res?.[0]?.status === '200';
      const text = box(ok ? 'PROMOTED' : 'FAILED', [`@${target.split('@')[0]}`]);
      await sock.sendMessage(jid, { text, mentions: [target] }, { quoted: msg });
    }
  });

  register('demote', {
    category: 'GROUP',
    description: 'Demote a tagged/replied admin',
    handler: async (sock, msg) => {
      const jid = msg.key.remoteJid;
      if (!jid.endsWith('@g.us')) return sock.sendMessage(jid, { text: box('ERROR', [toMonospace('GROUPS ONLY')]) }, { quoted: msg });
      const senderIsAdmin = await isSenderAdmin(sock, jid, msg.key.participant).catch(() => false);
      if (!senderIsAdmin && !isOwner(msg, sock)) return sock.sendMessage(jid, { text: box('DENIED', [toMonospace('ADMINS ONLY')]) }, { quoted: msg });
      const target = msg.message.extendedTextMessage?.contextInfo?.participant;
      if (!target) return sock.sendMessage(jid, { text: box('USAGE', [toMonospace('REPLY TO AN ADMIN')]) }, { quoted: msg });
      const res = await sock.groupParticipantsUpdate(jid, [target], 'demote');
      const ok = res?.[0]?.status === '200';
      const text = box(ok ? 'DEMOTED' : 'FAILED', [`@${target.split('@')[0]}`]);
      await sock.sendMessage(jid, { text, mentions: [target] }, { quoted: msg });
    }
  });

  register('vcf', {
    category: 'GROUP',
    description: 'Export group members as an importable VCF contacts file',
    handler: async (sock, msg) => {
      const jid = msg.key.remoteJid;
      if (!jid.endsWith('@g.us')) {
        return sock.sendMessage(jid, { text: box('ERROR', [toMonospace('GROUPS ONLY')]) }, { quoted: msg });
      }

      await sock.sendMessage(jid, { text: '📇 Collecting available group contacts...' }, { quoted: msg });
      const meta = await sock.groupMetadata(jid);
      const seen = new Set();
      const cards = [];

      for (const participant of (meta.participants || [])) {
        const rawPhone = participant.phoneNumber || (String(participant.id || '').endsWith('@s.whatsapp.net') ? participant.id : '');
        const number = String(rawPhone).split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
        if (number.length < 7 || seen.has(number)) continue;
        seen.add(number);

        const name = participant.notify || participant.name || participant.verifiedName || `Contact ${cards.length + 1}`;
        cards.push([
          'BEGIN:VCARD',
          'VERSION:3.0',
          `FN:${escapeVCard(name)}`,
          `TEL;TYPE=CELL:+${number}`,
          'END:VCARD'
        ].join('\r\n'));
      }

      if (!cards.length) {
        return sock.sendMessage(jid, { text: box('VCF UNAVAILABLE', [
          'No phone numbers were exposed by WhatsApp for this group.',
          'Some members may use hidden phone-number privacy or LID-only identifiers.'
        ]) }, { quoted: msg });
      }

      const file = Buffer.from(cards.join('\r\n') + '\r\n', 'utf8');
      await sock.sendMessage(jid, {
        document: file,
        mimetype: 'text/vcard',
        fileName: `group-contacts-${cards.length}.vcf`,
        caption: box('GROUP CONTACTS', [
          `📇 Contacts exported: ${cards.length}`,
          'Download this VCF file and open it to import the contacts into your phone.'
        ])
      }, { quoted: msg });
      store.log('group', `Exported ${cards.length} VCF contacts for ${jid}`);
    }
  });

  const toggle = (key, label) => async (sock, msg, args) => {
    if (!isOwner(msg, sock)) return sock.sendMessage(msg.key.remoteJid, { text: box('DENIED', [toMonospace('OWNER ONLY')]) }, { quoted: msg });
    const arg = (args[0] || '').toLowerCase();
    if (arg !== 'on' && arg !== 'off') return sock.sendMessage(msg.key.remoteJid, { text: box('USAGE', [`.${toMonospace(key)} on|off`]) }, { quoted: msg });
    store.updateSessionSettings(sock.sessionId, { [key]: arg === 'on' });
    await sock.sendMessage(msg.key.remoteJid, { text: box('SUCCESS', [`*${toMonospace(label)}:* ${arg.toUpperCase()}`]) }, { quoted: msg });
  };

  register('welcome', { category: 'GROUP', description: 'Toggle welcome messages (owner only)', handler: toggle('welcomeEnabled', 'Welcome messages') });
  register('goodbye', { category: 'GROUP', description: 'Toggle goodbye messages (owner only)', handler: toggle('goodbyeEnabled', 'Goodbye messages') });
  register('antilink', { category: 'GROUP', description: 'Toggle anti-link protection (owner only)', handler: toggle('antilink', 'Anti-link') });
}

module.exports = { register, checkAntilink, handleGroupParticipantsUpdate };
