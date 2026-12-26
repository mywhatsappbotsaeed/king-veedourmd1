const store = require('../store');

function isOwner(msg) {
  const { settings } = store.getState();
  if (!settings.ownerNumber) return false;
  const sender = (msg.key.participant || msg.key.remoteJid || '').replace(/[^0-9]/g, '');
  return sender.endsWith(settings.ownerNumber.replace(/[^0-9]/g, ''));
}

function fmtDuration(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}h ${m}m ${sec}s`;
}

function register(register) {
  register('ping', {
    category: 'GENERAL',
    description: 'Show bot response latency',
    handler: async (sock, msg) => {
      const start = Date.now();
      const sent = await sock.sendMessage(msg.key.remoteJid, { text: '🏓 Pinging...' }, { quoted: msg });
      const latency = Date.now() - start;
      await sock.sendMessage(msg.key.remoteJid, { text: `🏓 Pong! *${latency}ms*`, edit: sent?.key }).catch(async () => {
        await sock.sendMessage(msg.key.remoteJid, { text: `🏓 Pong! *${latency}ms*` });
      });
    }
  });

  register('alive', {
    category: 'GENERAL',
    description: 'Show bot uptime and status',
    handler: async (sock, msg) => {
      const { settings, stats } = store.getState();
      const uptime = fmtDuration(Date.now() - stats.startedAt);
      await sock.sendMessage(msg.key.remoteJid, {
        text: `👑 *${settings.botName}* is alive\n\nVersion: ${settings.version}\nUptime: ${uptime}\nPrefix: ${settings.prefix}`
      }, { quoted: msg });
    }
  });

  register('runtime', {
    category: 'GENERAL',
    description: 'Show how long the bot has been running',
    handler: async (sock, msg) => {
      const { stats } = store.getState();
      await sock.sendMessage(msg.key.remoteJid, { text: `⏱️ Runtime: ${fmtDuration(Date.now() - stats.startedAt)}` }, { quoted: msg });
    }
  });

  register('owner', {
    category: 'GENERAL',
    description: 'Show the bot owner contact',
    handler: async (sock, msg) => {
      const { settings } = store.getState();
      await sock.sendMessage(msg.key.remoteJid, {
        text: `👤 Owner: ${settings.ownerName}\n📞 Number: ${settings.ownerNumber || 'not set'}`
      }, { quoted: msg });
    }
  });

  register('prefix', {
    category: 'GENERAL',
    description: 'Show the current command prefix',
    handler: async (sock, msg) => {
      const { settings } = store.getState();
      await sock.sendMessage(msg.key.remoteJid, { text: `Current prefix: *${settings.prefix}*` }, { quoted: msg });
    }
  });

  register('setprefix', {
    category: 'OWNER',
    description: 'Change the command prefix (owner only)',
    handler: async (sock, msg, args) => {
      if (!isOwner(msg)) return sock.sendMessage(msg.key.remoteJid, { text: '❌ Owner only.' }, { quoted: msg });
      const newPrefix = args[0];
      if (!newPrefix || newPrefix.length > 3) {
        return sock.sendMessage(msg.key.remoteJid, { text: 'Usage: .setprefix <symbol>' }, { quoted: msg });
      }
      store.updateSettings({ prefix: newPrefix });
      await sock.sendMessage(msg.key.remoteJid, { text: `✅ Prefix changed to *${newPrefix}*` }, { quoted: msg });
    }
  });

  // Wraps command names into lines of several-per-row (inline), instead of one per line.
  function wrapInline(names, prefix, maxWidth = 26) {
    const lines = [];
    let current = '';
    for (const n of names) {
      const token = `${prefix}${n}`;
      const candidate = current ? `${current} ${token}` : token;
      if (candidate.length > maxWidth && current) {
        lines.push(current);
        current = token;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  register('menu', {
    category: 'GENERAL',
    description: 'Show the full command menu',
    handler: async (sock, msg) => {
      const { listCommands } = require('./index');
      const { settings, stats } = store.getState();
      const cmds = listCommands().filter((c) => c.enabled);
      const byCat = {};
      for (const c of cmds) {
        byCat[c.category] = byCat[c.category] || [];
        byCat[c.category].push(c.name);
      }

      let text = `╭─〔 👑 ${settings.botName.toUpperCase()} 〕─╮\n`;
      text += `│ Owner: ${settings.ownerName}\n`;
      text += `│ Prefix: ${settings.prefix}  •  Version: ${settings.version}\n`;
      text += `│ Commands: ${cmds.length}  •  Uptime: ${fmtDuration(Date.now() - stats.startedAt)}\n`;
      text += `╰────────────────────────╯\n\n`;

      for (const [cat, names] of Object.entries(byCat)) {
        text += `╭─〔 ✦ ${cat} · ${names.length} 〕─╮\n`;
        for (const line of wrapInline(names, settings.prefix)) {
          text += `│ ${line}\n`;
        }
        text += `╰────────────────────────╯\n\n`;
      }

      const imageUrl = settings.botPictureUrl;
      if (imageUrl) {
        await sock.sendMessage(msg.key.remoteJid, { image: { url: imageUrl }, caption: text }, { quoted: msg });
      } else {
        await sock.sendMessage(msg.key.remoteJid, { text }, { quoted: msg });
      }
    }
  });

  register('help', {
    category: 'GENERAL',
    description: 'Show help for using the bot',
    handler: async (sock, msg) => {
      const { settings } = store.getState();
      await sock.sendMessage(msg.key.remoteJid, {
        text: `Send *${settings.prefix}menu* to see all commands. For anything else, contact the owner with *${settings.prefix}owner*.`
      }, { quoted: msg });
    }
  });

  const toggle = (key, label) => async (sock, msg, args) => {
    if (!isOwner(msg)) return sock.sendMessage(msg.key.remoteJid, { text: '❌ Owner only.' }, { quoted: msg });
    const arg = (args[0] || '').toLowerCase();
    if (arg !== 'on' && arg !== 'off') {
      return sock.sendMessage(msg.key.remoteJid, { text: `Usage: .${key.toLowerCase()} on|off` }, { quoted: msg });
    }
    store.updateSettings({ [key]: arg === 'on' });
    await sock.sendMessage(msg.key.remoteJid, { text: `✅ ${label} turned *${arg}*` }, { quoted: msg });
  };

  register('autoreply', { category: 'AUTOMATION', description: 'Toggle auto-reply in DMs (owner only)', handler: toggle('autoReply', 'Auto-reply') });
  register('autoreact', { category: 'AUTOMATION', description: 'Toggle auto-react to messages (owner only)', handler: toggle('autoReact', 'Auto-react') });
  register('autoread', { category: 'AUTOMATION', description: 'Toggle auto-read messages (owner only)', handler: toggle('autoRead', 'Auto-read') });
  register('autotyping', { category: 'AUTOMATION', description: 'Toggle auto-typing indicator (owner only)', handler: toggle('autoTyping', 'Auto-typing') });
}

module.exports = { register, isOwner, fmtDuration };
