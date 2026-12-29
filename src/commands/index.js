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
const { toMonospace, formatText, box } = require('../font');
const { isOwner } = require('./general');

// name -> { category, description, handler(sock, msg, args, text) }
const registry = new Map();
const commandCooldowns = new Map();

function register(name, meta) {
  registry.set(name, meta);
}

[general, group, media, downloader, extended, groupExtra, groupTools, mediaExtra].forEach((mod) => mod.register(register));

function getCustomFooter(sessionId) {
  const globalSettings = store.getState().settings || {};
  const sessionSettings = store.getSessionSettings(sessionId);
  const template = String(globalSettings.menuFooter || '').trim();
  if (!template) return '';
  return template
    .replace(/\{botName\}/gi, String(globalSettings.botName || sessionSettings.botName || 'KING VEEDOUR MD'))
    .replace(/\{ownerName\}/gi, String(globalSettings.ownerName || sessionSettings.ownerName || ''))
    .replace(/\{prefix\}/gi, String(sessionSettings.prefix || globalSettings.prefix || '.'));
}

function appendCustomFooter(value, sessionId) {
  const text = String(value ?? '');
  const footer = getCustomFooter(sessionId);
  if (!footer || text.includes(footer)) return text;
  return text.replace(/\s*$/, '') + '\n\n' + footer;
}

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
    menu:'📜', help:'❔', alwaysonline:'🟢', autoreply:'💬', autoreact:'✨', autoread:'👀', autotyping:'⌨️',
    mode:'🌐', maintenance:'🛠️', warn:'⚠️', warnings:'📋', clearwarnings:'🧹',
    ban:'⛔', unban:'🔓', promote:'⬆️', demote:'⬇️', tagall:'📢', hidetag:'📣',
    antilink:'🔗', sticker:'🎨', play:'🎵', song:'🎶', meme:'😂', weather:'🌤️',
    translate:'🌍', news:'📰', movie:'🎬', ai:'🤖', calc:'🧮', password:'🔐',
    qr:'🔳', poll:'📊', backup:'💾', save:'📥', report:'📝', feedback:'💡',
    bugreport:'🐛', pair:'🔗', delpair:'🗑️', groupinfo:'👥', admins:'🛡️',
    welcome:'🎉', goodbye:'👋', lock:'🔒', unlock:'🔓'
  };
  if (exact[name]) return exact[name];
  const semantic = [
    [/weather|forecast|climate/, '🌦️'], [/news|headline|article/, '📰'],
    [/translate|language|dictionary|define/, '🌍'], [/music|song|play|audio|sound/, '🎵'],
    [/video|movie|gif|meme|screenshot/, '🎬'], [/sticker|image|photo|blur|crop|rotate|pixel|enhance/, '🎨'],
    [/group|member|admin|tag|mention|welcome|goodbye/, '👥'], [/ban|block|kick|remove|lock|restrict/, '🛡️'],
    [/warn|report|bug|feedback|appeal/, '⚠️'], [/backup|restore|save|export|download|upload/, '💾'],
    [/pair|session|connect|link|qr/, '🔗'], [/mode|privacy|security|password|secret|auth/, '🔐'],
    [/calc|math|convert|currency|unit/, '🧮'], [/time|date|day|runtime|uptime|ping|alive/, '⏱️'],
    [/ai|chat|ask|explain|summar|write|generate/, '🤖'], [/poll|vote|rank|leaderboard|stats|count/, '📊'],
    [/auto|schedule|remind|timer|repeat/, '⚙️'], [/fun|joke|truth|dare|dice|coin|game|quote/, '🎲']
  ];
  const match = semantic.find(([pattern]) => pattern.test(name));
  if (match) return match[1];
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

const STATUS_REACTION_EMOJIS = [
  '🖕','😂','💯','🥹','🙃','❤️','😘','💕','🙏','👌','🥰','🙄','😁','😊','🥳','😎','😇','😡','😭','🥵',
  '😵‍💫','😳','🫠','😈','👽','👻','🤕','💫','⭐','🌟','🌜','⚡','🌝','🌚','🌛','🔥','✅','❌','💢',
  '🌹','🎊','💨','🎉','😺','😹','😻','👏','🫰','✍️','💄','💋','🫁','😍','🤩','😋','😜','🤪','😏',
  '🤗','🤭','🫣','🤫','🤔','🫡','😴','🥱','😤','🤯','🥶','🤮','🤧','😷','💀','☠️','👀','💖','💗',
  '💓','💞','💘','💝','🩷','🧡','💛','💚','💙','💜','🖤','🤍','🤎','💔','❤️‍🔥','❤️‍🩹','💟','❣️',
  '✨','🌈','☀️','🌙','☁️','⛈️','🌊','🍀','🌸','🌺','🌻','🌼','🥀','🍓','🍒','🍑','🍍','🥑',
  '🎈','🎁','🎀','🏆','🥇','💎','👑','🚀','💥','💦','💤','🦋','🐱','🐸','🐼','🦄','🤖','👾',
  '🫶','🤝','👍','👎','✌️','🤞','🤟','🤘','☝️','👇','👉','👈','🙌','💪','🫂','🧠','🫀','🦷'
];

function randomStatusReactionEmoji() {
  return STATUS_REACTION_EMOJIS[Math.floor(Math.random() * STATUS_REACTION_EMOJIS.length)];
}

async function applyAutoFeatures(sock, msg, sessionId) {
  const settings = store.getSessionSettings(sessionId || sock.sessionId);
  const jid = msg.key.remoteJid;
  if (msg.key.fromMe) return;
  if (jid === 'status@broadcast') {
    if (settings.autoViewStatus) await sock.readMessages([msg.key]);
    if (settings.autoReactStatus) await sock.sendMessage(jid, { react: { text: randomStatusReactionEmoji(), key: msg.key } });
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

const bugStrikeBuckets = new Map();

function looksLikeBugPayload(msg, text) {
  const raw = typeof text === 'string' ? text : '';
  // High-confidence malformed-message indicators only; ordinary links, media,
  // and normal long conversations are deliberately not treated as bugs.
  const formatChars = (raw.match(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g) || []).length;
  if (raw.length >= 12000) return true;
  if (formatChars >= 80 && formatChars / Math.max(raw.length, 1) > 0.12) return true;
  if (/(.)\1{1999,}/u.test(raw)) return true;

  const serialized = (() => { try { return JSON.stringify(msg.message); } catch (_) { return ''; } })();
  if (serialized.length >= 250000) return true;
  const wrapperCount = (serialized.match(/"(?:ephemeralMessage|viewOnceMessageV2?|documentWithCaptionMessage|editedMessage)"/g) || []).length;
  return wrapperCount >= 12;
}

async function checkBugProtection(sock, msg, sessionId, text) {
  const settings = store.getSessionSettings(sessionId || sock.sessionId);
  if (!settings.bugProtection || msg.key?.fromMe || msg.key?.remoteJid === 'status@broadcast') return false;
  const sender = msg.key?.participant || msg.key?.remoteJid;
  if (!sender || sender === sock.user?.id || isOwner(msg, sock)) return false;
  const now = Date.now();
  const bucketKey = (sessionId || sock.sessionId) + '|' + sender;
  const strikes = (bugStrikeBuckets.get(bucketKey) || []).filter(t => now - t < 10000);
  strikes.push(now);
  bugStrikeBuckets.set(bucketKey, strikes);
  if (bugStrikeBuckets.size > 5000) bugStrikeBuckets.clear();
  const malicious = looksLikeBugPayload(msg, text) || strikes.length >= 8;
  if (!malicious) return false;

  try { await sock.sendMessage(msg.key.remoteJid, { delete: msg.key }); } catch (_) {}
  try {
    if (typeof sock.updateBlockStatus === 'function') {
      await sock.updateBlockStatus(sender, 'block');
    } else {
      store.log('security', 'Bug protection detected a suspicious sender but block API is unavailable: ' + sender);
    }
  } catch (err) {
    store.log('security', 'Bug protection could not block ' + sender + ': ' + err.message);
  }
  bugStrikeBuckets.delete(bucketKey);
  store.log('security', 'Bug protection removed a suspicious message and attempted to block sender ' + sender);
  return true;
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
  if (await checkBugProtection(sock, msg, sessionId, text).catch(() => false)) return;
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
    await reactToCommand(sock, msg, reaction);
    await sock.sendMessage(msg.key.remoteJid, { text: box('DISABLED', [
      `*.${toMonospace(cmdName)}* ${toMonospace('IS CURRENTLY DISABLED')}`,
      '🛠️ Ask the bot owner to enable this command.'
    ]) }, { quoted: msg });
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
      await reactToCommand(sock, msg, reaction);
      await sock.sendMessage(msg.key.remoteJid, { text: box('DAILY LIMIT', [
        `You have reached your daily limit of ${profile.dailyLimit} commands.`,
        '⏱️ Your daily command allowance will reset on the next usage day.'
      ]) }, { quoted: msg });
      return;
    }
  }
  const policy = store.getCommandPolicy(cmdName);
  if (!owner && !policy.allowedRoles.includes(role)) {
    await reactToCommand(sock, msg, reaction);
    await sock.sendMessage(msg.key.remoteJid, { text: box('ACCESS DENIED', [
      `Your account role (${role}) cannot use .${cmdName}.`,
      '🔐 Contact the owner if you believe your access level is incorrect.'
    ]) }, { quoted: msg });
    return;
  }

  const cooldownMs = Math.max(0, Math.min(Number(policy.cooldownSeconds) || 0, 86400)) * 1000;
  const cooldownKey = senderId + ':' + cmdName;
  const nextAllowedAt = commandCooldowns.get(cooldownKey) || 0;
  if (!owner && cooldownMs > 0 && Date.now() < nextAllowedAt) {
    await reactToCommand(sock, msg, reaction);
    const remaining = Math.ceil((nextAllowedAt - Date.now()) / 1000);
    await sock.sendMessage(msg.key.remoteJid, { text: box('COOLDOWN', [
      `Wait ${remaining} second(s) before using .${cmdName} again.`,
      '⏳ This cooldown helps keep command use fair and responsive.'
    ]) }, { quoted: msg });
    return;
  }

  try {
    // React immediately so the command-specific acknowledgement is visible
    // while long-running commands (downloads, AI, media) are still working.
    await reactToCommand(sock, msg, reaction);
    let sentAnyReply = false;
    let sentTextReply = false;
    // Enrich every text/caption with the command's own purpose and invocation.
    // Media-only commands receive a compact result note after the media.
    const commandSock = new Proxy(sock, {
      get(target, property) {
        if (property === 'sendMessage') {
          return async (jid, payload, options) => {
            if (payload && typeof payload === 'object' && !payload.react) {
              sentAnyReply = true;
              const next = { ...payload };
              const enrich = value => {
                let out = formatText(value);
                if (out.startsWith('╭┈〔')) {
                  const firstLineEnd = out.indexOf('\n');
                  const firstLine = firstLineEnd < 0 ? out : out.slice(0, firstLineEnd);
                  if (!firstLine.includes(reaction)) out = firstLine.replace('╭┈〔 ', '╭┈〔 ' + reaction + ' ') + (firstLineEnd < 0 ? '' : out.slice(firstLineEnd));
                } else if (!out.startsWith(reaction)) {
                  out = reaction + ' ' + out;
                }
                return appendCustomFooter(out, sessionId || sock.sessionId);
              };
              if (typeof next.text === 'string') {
                sentTextReply = true;
                next.text = enrich(next.text);
              }
              if (typeof next.caption === 'string') {
                sentTextReply = true;
                next.caption = enrich(next.caption);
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
    if (sentAnyReply && !sentTextReply) {
      const lines = [
        '✅ Your requested media or file was generated and sent successfully.',
        '📌 Check the attachment above.'
      ];
      const completionText = reaction + ' ' + box('COMPLETE', lines);
      await sock.sendMessage(msg.key.remoteJid, {
        text: appendCustomFooter(completionText, sessionId || sock.sessionId)
      }, { quoted: msg });
    }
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
