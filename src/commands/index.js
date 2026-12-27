const store = require('../store');
const general = require('./general');
const group = require('./group');
const media = require('./media');
const mediaExtra = require('./media-extra');
const downloader = require('./downloader');
const extended = require('./extended');
const groupExtra = require('./group-extra');
const groupTools = require('./group-tools');
const { checkAntilink } = require('./group');
const { toMonospace, box } = require('../font');
const { isOwner } = require('./general');

// name -> { category, description, handler(sock, msg, args, text) }
const registry = new Map();
const commandCooldowns = new Map();

function register(name, meta) {
  registry.set(name, meta);
}

[general, group, media, downloader, extended, groupExtra, groupTools, mediaExtra].forEach((mod) => mod.register(register));

function listCommands() {
  return Array.from(registry.entries()).map(([name, meta]) => ({
    name,
    category: meta.category,
    description: meta.description,
    enabled: store.isCommandEnabled(name),
    policy: store.getCommandPolicy(name)
  }));
}


function commandEmoji(name, category) {
  const exact = {
    ping:'🏓', alive:'💚', runtime:'⏱️', owner:'👑', prefix:'🔣', setprefix:'✅',
    menu:'📜', help:'❔', autoreply:'💬', autoreact:'✨', autoread:'👀', autotyping:'⌨️',
    mode:'🌐', maintenance:'🛠️', warn:'⚠️', warnings:'📋', clearwarnings:'🧹',
    ban:'⛔', unban:'🔓', promote:'⬆️', demote:'⬇️', tagall:'📢', hidetag:'📣',
    antilink:'🔗', sticker:'🎨', play:'🎵', song:'🎶', meme:'😂', weather:'🌤️',
    translate:'🌍', news:'📰', movie:'🎬', ai:'🤖', calc:'🧮', password:'🔐',
    qr:'🔳', poll:'📊', backup:'💾', save:'📥', report:'📝', feedback:'💡',
    bugreport:'🐛', pair:'🔗', delpair:'🗑️', groupinfo:'👥', admins:'🛡️',
    welcome:'🎉', goodbye:'👋', lock:'🔒', unlock:'🔓'
  };
  if (exact[name]) return exact[name];
  const group = String(category || '').toUpperCase();
  if (group.includes('OWNER') || group.includes('ADMIN')) return '👑';
  if (group.includes('GROUP')) return '👥';
  if (group.includes('MEDIA') || group.includes('DOWNLOAD')) return '🎬';
  if (group.includes('AUTOMATION')) return '⚙️';
  if (group.includes('FUN')) return '🎉';
  return '✨';
}

async function reactToCommand(sock, msg, emoji) {
  try {
    await sock.sendMessage(msg.key.remoteJid, { react: { text: emoji, key: msg.key } });
  } catch (_) {
    // A reaction must never interrupt command execution.
  }
}

function getText(msg) {
  const m = msg.message;
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ''
  );
}

async function applyAutoFeatures(sock, msg, sessionId) {
  const settings = store.getSessionSettings(sessionId || sock.sessionId);
  const jid = msg.key.remoteJid;
  if (msg.key.fromMe) return;
  if (jid === 'status@broadcast') {
    if (settings.autoViewStatus) await sock.readMessages([msg.key]);
    if (settings.autoReactStatus) await sock.sendMessage(jid, { react: { text: settings.autoReactEmoji || '⚡', key: msg.key } });
    return;
  }

  if (settings.autoRead) {
    await sock.readMessages([msg.key]);
  }
  if (settings.autoReact) {
    await sock.sendMessage(jid, {
      react: { text: settings.autoReactEmoji || '⚡', key: msg.key }
    });
  }
  if (settings.autoTyping) {
    await sock.sendPresenceUpdate('composing', jid);
  }
}

async function handleMessage(sock, msg, sessionId) {
  if (!msg.message) return;
  if (msg.key.remoteJid?.endsWith('@g.us') && !store.getState().groups[msg.key.remoteJid]) {
    store.getState().groups[msg.key.remoteJid] = {};
    store.save();
  }

  const senderId = msg.key.participant || msg.key.remoteJid;
  const senderProfile = store.getUserProfile(senderId);
  if (senderProfile.banned && !isOwner(msg, sock)) return;

  await applyAutoFeatures(sock, msg, sessionId).catch(() => {});
  if (msg.key.remoteJid === 'status@broadcast') return;

  const text = getText(msg).trim();
  const settings = store.getSessionSettings(sessionId || sock.sessionId);
  if (settings.maintenance && !isOwner(msg, sock)) return;
  if ((settings.mode || 'public') === 'private' && !isOwner(msg, sock)) return;
  const prefix = settings.prefix || '.';

  const filtered = await groupTools.checkGroupFilters(sock, msg, text).catch(() => false);
  if (filtered) return;

  const wasRemoved = await checkAntilink(sock, msg, text).catch(() => false);
  if (wasRemoved) return;

  if (!text.startsWith(prefix)) {
    // Not a command. Auto-reply to DMs only, never in groups, to avoid spam.
    const jid = msg.key.remoteJid;
    const isGroup = jid?.endsWith('@g.us');
    if (!msg.key.fromMe && !isGroup && settings.autoReply && text.length > 0) {
      await sock.sendMessage(jid, { text: settings.autoReplyText });
    }
    return;
  }

  const withoutPrefix = text.slice(prefix.length).trim();
  const [cmdNameRaw, ...rest] = withoutPrefix.split(/\s+/);
  const cmdName = cmdNameRaw.toLowerCase();
  const args = rest;
  const argText = rest.join(' ');

  const meta = registry.get(cmdName);
  if (!meta) return; // unknown command: stay silent, don't spam groups

  const reaction = commandEmoji(cmdName, meta.category);

  if (!store.isCommandEnabled(cmdName)) {
    await reactToCommand(sock, msg, '⚠️');
    await sock.sendMessage(msg.key.remoteJid, { text: box('DISABLED', [`*.${toMonospace(cmdName)}* ${toMonospace('IS CURRENTLY DISABLED')}`]) }, { quoted: msg });
    return;
  }

  const owner = isOwner(msg, sock);
  const profile = store.getUserProfile(senderId);
  const role = profile.role === 'admin' ? 'admin' : (profile.role === 'premium' && (!profile.premiumUntil || Number(profile.premiumUntil) > Date.now()) ? 'premium' : 'member');
  const today = new Date().toISOString().slice(0, 10);
  if (!owner && Number(profile.dailyLimit) > 0) {
    if (profile.dailyUsageDate !== today) {
      profile.dailyUsageDate = today;
      profile.dailyUsage = 0;
      store.updateUserProfile(senderId, { dailyUsageDate: today, dailyUsage: 0 });
    }
    if (Number(profile.dailyUsage) >= Number(profile.dailyLimit)) {
      await reactToCommand(sock, msg, '⚠️');
      await sock.sendMessage(msg.key.remoteJid, { text: box('DAILY LIMIT', [`You have reached your daily limit of ${profile.dailyLimit} commands.`]) }, { quoted: msg });
      return;
    }
  }
  const policy = store.getCommandPolicy(cmdName);
  if (!owner && !policy.allowedRoles.includes(role)) {
    await reactToCommand(sock, msg, '🚫');
    await sock.sendMessage(msg.key.remoteJid, { text: box('ACCESS DENIED', [`Your account role (${role}) cannot use .${cmdName}.`]) }, { quoted: msg });
    return;
  }

  const cooldownMs = Math.max(0, Math.min(Number(policy.cooldownSeconds) || 0, 86400)) * 1000;
  const cooldownKey = senderId + ':' + cmdName;
  const nextAllowedAt = commandCooldowns.get(cooldownKey) || 0;
  if (!owner && cooldownMs > 0 && Date.now() < nextAllowedAt) {
    await reactToCommand(sock, msg, '⏳');
    const remaining = Math.ceil((nextAllowedAt - Date.now()) / 1000);
    await sock.sendMessage(msg.key.remoteJid, { text: box('COOLDOWN', [`Wait ${remaining} second(s) before using .${cmdName} again.`]) }, { quoted: msg });
    return;
  }

  try {
    // Add matching emojis to every command text response and media caption.
    // Boxed messages already receive a title emoji from font.box().
    const commandSock = new Proxy(sock, {
      get(target, property) {
        if (property === 'sendMessage') {
          return async (jid, payload, options) => {
            if (payload && typeof payload === 'object' && !payload.react) {
              const next = { ...payload };
              const botSettings = store.getSessionSettings(sessionId || sock.sessionId);
              const botLabel = botSettings.botName || 'KING VEEDOUR MD';
              const signature = '\n\n🤖 ' + botLabel + ' • .' + cmdName;
              if (typeof next.text === 'string') {
                if (!next.text.startsWith('╭┈〔') && !(next.text.codePointAt(0) > 0x2600)) next.text = reaction + ' ' + next.text;
                if (!next.text.includes('🤖 ' + botLabel + ' • .')) next.text += signature;
              }
              if (typeof next.caption === 'string') {
                if (!(next.caption.codePointAt(0) > 0x2600)) next.caption = reaction + ' ' + next.caption;
                if (!next.caption.includes('🤖 ' + botLabel + ' • .')) next.caption += signature;
              }
              return target.sendMessage(jid, next, options);
            }
            return target.sendMessage(jid, payload, options);
          };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      }
    });
    await meta.handler(commandSock, msg, args, argText);
    await reactToCommand(sock, msg, reaction);
    if (!owner && cooldownMs > 0) commandCooldowns.set(cooldownKey, Date.now() + cooldownMs);
    if (!owner && Number(profile.dailyLimit) > 0) {
      store.updateUserProfile(senderId, { dailyUsageDate: today, dailyUsage: Number(profile.dailyUsage || 0) + 1 });
    }
    store.incCommandCount(cmdName, senderId);
    store.log('command', `${cmdName} executed in ${msg.key.remoteJid}`);
  } catch (err) {
    await reactToCommand(sock, msg, '❌');
    store.log('command', `${cmdName} failed: ${err.message}`);
    await sock.sendMessage(msg.key.remoteJid, { text: box('ERROR', [`*.${toMonospace(cmdName)}* failed: ${err.message}`]) }, { quoted: msg }).catch(() => {});
  }
}

module.exports = { handleMessage, listCommands, registry, getText };
