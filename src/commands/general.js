const fs = require('fs');
const os = require('os');
const { performance } = require('perf_hooks');
const store = require('../store');
const { toMonospace, box } = require('../font');

function isOwner(msg, sock) {
  if (msg?.key?.fromMe) return true;
  const sender = String(msg?.key?.participant || msg?.key?.remoteJid || '').replace(/[^0-9]/g, '');
  if (!sender) return false;
  const sessionNumber = String(sock?.user?.id || '').split(':')[0].replace(/[^0-9]/g, '');
  const configured = String(store.getSessionSettings(sock?.sessionId).ownerNumber || store.getState().settings.ownerNumber || '').replace(/[^0-9]/g, '');
  return [sessionNumber, configured].filter(n => n.length >= 8).some(n => sender === n);
}

function fmtDuration(ms) {
  const totalSeconds = Math.max(0, Math.floor(Number(ms) / 1000) || 0);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts = [];
  if (days) parts.push(`${days}D`);
  if (hours || days) parts.push(`${hours}H`);
  if (minutes) parts.push(`${minutes}M`);
  parts.push(`${seconds}s`);
  return parts.join(' ');
}

function register(register) {
  register('storage', {
    category: 'OWNER',
    description: 'Inspect persistent storage usage without deleting WhatsApp data (owner only)',
    handler: async (sock, msg) => {
      if (!isOwner(msg, sock)) return sock.sendMessage(msg.key.remoteJid, { text: box('DENIED', ['OWNER ONLY']) }, { quoted: msg });
      const root = process.env.RAILWAY_VOLUME_MOUNT_PATH || '/data';
      let total = 0, files = 0, errors = 0;
      const largest = [];
      const top = new Map();
      const stack = [{ dir: root, depth: 0, bucket: null }];
      while (stack.length && files < 150000) {
        const item = stack.pop();
        let entries;
        try { entries = fs.readdirSync(item.dir, { withFileTypes: true }); } catch (_) { errors++; continue; }
        for (const entry of entries) {
          const full = require('path').join(item.dir, entry.name);
          try {
            const st = fs.lstatSync(full);
            if (st.isSymbolicLink()) continue;
            const bucket = item.bucket || entry.name;
            if (st.isDirectory()) {
              if (item.depth < 12) stack.push({ dir: full, depth: item.depth + 1, bucket });
            } else if (st.isFile()) {
              files++; total += st.size;
              top.set(bucket, (top.get(bucket) || 0) + st.size);
              largest.push({ path: full.slice(root.length + 1), size: st.size });
              if (largest.length > 25) { largest.sort((a,b) => b.size-a.size); largest.length = 15; }
            }
          } catch (_) { errors++; }
        }
      }
      let disk = 'unavailable';
      try {
        const s = fs.statfsSync(root);
        disk = ((s.blocks - s.bfree) * s.bsize / 1048576).toFixed(1) + ' MB used / ' + (s.blocks * s.bsize / 1048576).toFixed(1) + ' MB total';
      } catch (_) {}
      const topLines = [...top.entries()].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([name,bytes]) => name + ': ' + (bytes/1048576).toFixed(2) + ' MB');
      const bigLines = largest.sort((a,b)=>b.size-a.size).slice(0,8).map(x => x.path + ': ' + (x.size/1048576).toFixed(2) + ' MB');
      const lines = ['Mount: ' + root, 'Filesystem: ' + disk, 'Scanned: ' + (total/1048576).toFixed(2) + ' MB in ' + files + ' files', 'Scan errors: ' + errors, 'Top folders:', ...(topLines.length ? topLines : ['(none)']), 'Largest files:', ...(bigLines.length ? bigLines : ['(none)']), files >= 150000 ? 'Scan reached its 150,000-file safety limit.' : 'Read-only scan; no files were changed.'];
      await sock.sendMessage(msg.key.remoteJid, { text: box('STORAGE AUDIT', lines) }, { quoted: msg });
    }
  });
  register('ping', {
    category: 'GENERAL',
    description: 'Show bot response latency',
    handler: async (sock, msg) => {
      const startedAt = performance.now();
      const settings = store.getSessionSettings(sock.sessionId);
      const sent = await sock.sendMessage(msg.key.remoteJid, {
        text: box('PONG', [`*${toMonospace('STATUS')}:* 🔄 Measuring WhatsApp response time...`])
      }, { quoted: msg });
      // Measures the time taken to submit a message through the WhatsApp socket.
      const latency = Math.max(0, performance.now() - startedAt);
      const speed = latency <= 100 ? '🚀 VERY FAST' : latency <= 250 ? '⚡ FAST' : latency <= 500 ? '🟢 GOOD' : latency <= 1000 ? '🟡 FAIR' : '🐢 SLOW';
      const stats = store.getState().stats || {};
      const uptime = fmtDuration(Math.max(0, Date.now() - (stats.startedAt || Date.now())));
      const rssMb = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);
      const totalMemGb = (os.totalmem() / 1024 ** 3).toFixed(1);
      const text = box('PONG', [
        `*${toMonospace('STATUS')}:* 🟢 ONLINE`,
        `*${toMonospace('LATENCY')}:* ⚡ ${latency.toFixed(2)} ms`,
        `*${toMonospace('SPEED')}:* ${speed}`,
        `*${toMonospace('CONNECTION')}:* 📶 WhatsApp connected`,
        `*${toMonospace('BOT')}:* 🤖 ${settings.botName || 'KING VEEDOUR MD'}`,
        `*${toMonospace('VERSION')}:* ${settings.version || 'N/A'}`,
        `*${toMonospace('UPTIME')}:* ⏱️ ${uptime}`,
        `*${toMonospace('MEMORY')}:* 🧠 ${rssMb} MB RAM used`,
        `*${toMonospace('CPU CORES')}:* 💻 ${os.cpus().length}`,
        `*${toMonospace('HOST RAM')}:* ${totalMemGb} GB`
      ]);
      await sock.sendMessage(msg.key.remoteJid, { text, edit: sent?.key }, { quoted: msg }).catch(async () => {
        await sock.sendMessage(msg.key.remoteJid, { text }, { quoted: msg });
      });
    }
  });

  register('alive', {
    category: 'GENERAL',
    description: 'Show bot uptime and status',
    handler: async (sock, msg) => {
      const sessionSettings = store.getSessionSettings(sock.sessionId);
      const globalSettings = store.getState().settings;
      // The menu picture is configured globally in the owner panel, not per session.
      const settings = {
        ...sessionSettings,
        botPicturePath: globalSettings.botPicturePath || '',
        botPictureUrl: globalSettings.botPictureUrl || ''
      };
      const { stats } = store.getState();
      const text = box('ALIVE', [
        `*${toMonospace('STATUS')}:* ${settings.botName} is online`,
        `*${toMonospace('VERSION')}:* ${settings.version}`,
        `*${toMonospace('UPTIME')}:* ${fmtDuration(Date.now() - stats.startedAt)}`,
        `*${toMonospace('PREFIX')}:* ${settings.prefix}`
      ]);
      await sock.sendMessage(msg.key.remoteJid, { text }, { quoted: msg });
    }
  });

  register('runtime', {
    category: 'GENERAL',
    description: 'Show how long the bot has been running',
    handler: async (sock, msg) => {
      const { stats } = store.getState();
      const text = box('RUNTIME', [`*${toMonospace('UPTIME')}:* ${fmtDuration(Date.now() - stats.startedAt)}`]);
      await sock.sendMessage(msg.key.remoteJid, { text }, { quoted: msg });
    }
  });

  register('owner', {
    category: 'GENERAL',
    description: 'Show the bot owner contact',
    handler: async (sock, msg) => {
      const settings = store.getSessionSettings(sock.sessionId);
      const text = box('OWNER', [
        `*${toMonospace('NAME')}:* ${settings.ownerName}`,
        `*${toMonospace('NUMBER')}:* ${settings.ownerNumber || 'not set'}`
      ]);
      await sock.sendMessage(msg.key.remoteJid, { text }, { quoted: msg });
    }
  });

  register('prefix', {
    category: 'GENERAL',
    description: 'Show the current command prefix',
    handler: async (sock, msg) => {
      const settings = store.getSessionSettings(sock.sessionId);
      const text = box('PREFIX', [`*${toMonospace('CURRENT')}:* ${settings.prefix}`]);
      await sock.sendMessage(msg.key.remoteJid, { text }, { quoted: msg });
    }
  });

  register('setname', {
    category: 'OWNER',
    description: 'Change this connected WhatsApp account profile name (owner only)',
    handler: async (sock, msg, args, text) => {
      if (!isOwner(msg, sock)) {
        return sock.sendMessage(msg.key.remoteJid, { text: box('DENIED', [toMonospace('OWNER ONLY')]) }, { quoted: msg });
      }
      const name = String(text || '').trim().replace(/\s+/g, ' ');
      if (!name) {
        return sock.sendMessage(msg.key.remoteJid, { text: box('USAGE', [
          'Use: .setname Your WhatsApp Name',
          'Example: .setname King Veedour'
        ]) }, { quoted: msg });
      }
      if (name.length > 40) {
        return sock.sendMessage(msg.key.remoteJid, { text: box('INVALID NAME', ['WhatsApp profile name must be 40 characters or fewer.']) }, { quoted: msg });
      }
      if (typeof sock.updateProfileName !== 'function') {
        return sock.sendMessage(msg.key.remoteJid, { text: box('UNAVAILABLE', ['This WhatsApp connection does not support profile-name updates.']) }, { quoted: msg });
      }
      try {
        await sock.updateProfileName(name);
        await sock.sendMessage(msg.key.remoteJid, { text: box('SUCCESS', [
          '*WHATSAPP ACCOUNT NAME UPDATED*',
          'New WhatsApp profile name: ' + name
        ]) }, { quoted: msg });
      } catch (err) {
        await sock.sendMessage(msg.key.remoteJid, { text: box('UPDATE FAILED', [
          'WhatsApp did not accept the profile-name change.',
          String(err?.message || 'Unknown error').slice(0, 180)
        ]) }, { quoted: msg });
      }
    }
  });

  register('setprefix', {
    category: 'OWNER',
    description: 'Change the command prefix (owner only)',
    handler: async (sock, msg, args) => {
      if (!isOwner(msg, sock)) return sock.sendMessage(msg.key.remoteJid, { text: box('DENIED', [`${toMonospace('OWNER ONLY')}`]) }, { quoted: msg });
      const newPrefix = args[0];
      if (!newPrefix || newPrefix.length > 3) {
        return sock.sendMessage(msg.key.remoteJid, { text: box('USAGE', [`.${toMonospace('setprefix')} <symbol>`]) }, { quoted: msg });
      }
      store.updateSessionSettings(sock.sessionId, { prefix: newPrefix });
      await sock.sendMessage(msg.key.remoteJid, { text: box('SUCCESS', [`*${toMonospace('NEW PREFIX')}:* ${newPrefix}`]) }, { quoted: msg });
    }
  });

  register('menu', {
    category: 'GENERAL',
    description: 'Show the full command menu',
    handler: async (sock, msg) => {
      const { listCommands } = require('./index');
      const sessionSettings = store.getSessionSettings(sock.sessionId);
      const globalSettings = store.getState().settings || {};
      // The owner dashboard stores the menu image globally; merge it into this session.
      const settings = {
        ...sessionSettings,
        // Bot name and menu picture are configured globally in the owner dashboard.
        botName: globalSettings.botName || sessionSettings.botName || 'KING VEEDOUR MD',
        botPicturePath: globalSettings.botPicturePath || sessionSettings.botPicturePath || '',
        botPictureUrl: globalSettings.botPictureUrl || sessionSettings.botPictureUrl || process.env.BOT_PICTURE_URL || ''
      };
      const { stats } = store.getState();
      const cmds = listCommands().filter((c) => c.enabled);
      const byCat = {};
      for (const c of cmds) {
        byCat[c.category] = byCat[c.category] || [];
        byCat[c.category].push(c.name);
      }

      const date = new Date();
      const weekday = date.toLocaleDateString('en-US', { weekday: 'long' });
      const dateStr = `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}`;

      const displayBotName = String(settings.botName || 'KING VEEDOUR MD').trim().slice(0, 40);
      let text = `╭━━〔 👑 *${displayBotName}* 🤖 〕━━╮\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯\n\n` + box('INFO BOT', [
        `*${toMonospace('OWNER')}:* ${settings.ownerName}`,
        `*${toMonospace('VERSION')}:* ${settings.version}`,
        `*${toMonospace('COMMANDS')}:* ${cmds.length}`,
        `*${toMonospace('PREFIX')}:* ${settings.prefix}`,
        `*${toMonospace('TODAY')}:* ${weekday}`,
        `*${toMonospace('DATE')}:* ${dateStr}`,
        `*${toMonospace('UPTIME')}:* ${fmtDuration(Date.now() - stats.startedAt)}`,
        `*${toMonospace('RUNTIME')}:* ${process.version}`
      ]) + '\n\n';

      for (const [cat, names] of Object.entries(byCat)) {
        const lines = [`→ \`${cat} COMMANDS\``, ...names.map((n) => `*.${toMonospace(n)}*`)];
        text += box(`${cat} MENU`, lines) + '\n\n';
      }

      const footerTemplate = String(globalSettings.menuFooter || '🤖 {botName} 👑 • {prefix}menu').trim();
      const menuFooter = footerTemplate
        .replace(/\{botName\}/gi, displayBotName)
        .replace(/\{prefix\}/gi, String(settings.prefix || '.'));
      const displayOwnerName = String(globalSettings.ownerName || settings.ownerName || 'BOT OWNER').trim().slice(0, 40);
      text += '\n\n╰┈┈┈〔 ' + displayOwnerName + ' 〕┈┈┈╯';
      text += '\n— ᴅᴇᴠ ⌁ 𝒌𝒊𝒏𝒈 𝒗𝒆𝒆𝒅𝒐𝒖𝒓👑 —';
      // The command wrapper appends the configured footer once for every reply.

      const picturePath = settings.botPicturePath;
      const pictureUrl = settings.botPictureUrl;

      if (picturePath && fs.existsSync(picturePath)) {
        const buffer = fs.readFileSync(picturePath);
        await sock.sendMessage(msg.key.remoteJid, { image: buffer, caption: text }, { quoted: msg });
      } else if (pictureUrl) {
        await sock.sendMessage(msg.key.remoteJid, { image: { url: pictureUrl }, caption: text }, { quoted: msg });
      } else {
        await sock.sendMessage(msg.key.remoteJid, { text }, { quoted: msg });
      }
    }
  });

  register('alwaysonline', {
    category: 'OWNER',
    description: 'Keep this bot WhatsApp account showing online (owner only)',
    handler: async (sock, msg, args) => {
      if (!isOwner(msg, sock)) {
        return sock.sendMessage(msg.key.remoteJid, { text: box('DENIED', [toMonospace('OWNER ONLY')]) }, { quoted: msg });
      }
      const value = String(args[0] || '').toLowerCase();
      const current = !!store.getSessionSettings(sock.sessionId).alwaysOnline;
      if (!['on', 'off'].includes(value)) {
        return sock.sendMessage(msg.key.remoteJid, { text: box('ALWAYS ONLINE', [
          'Status: ' + (current ? '🟢 ON' : '🔴 OFF'),
          'Usage: .alwaysonline on|off',
          'This changes presence for this bot WhatsApp account only, not for people using the bot.'
        ]) }, { quoted: msg });
      }
      const enabled = value === 'on';
      store.updateSessionSettings(sock.sessionId, { alwaysOnline: enabled });
      const { setAlwaysOnline } = require('../whatsapp');
      const active = await setAlwaysOnline(sock.sessionId, enabled);
      return sock.sendMessage(msg.key.remoteJid, { text: box('ALWAYS ONLINE', [
        enabled ? (active ? '🟢 Always-online presence enabled for this bot account.' : '🟡 Enabled. It will activate when this WhatsApp account reconnects.') : '🔴 Always-online presence disabled for this bot account.',
        'Only the bot WhatsApp account presence is affected.'
      ]) }, { quoted: msg });
    }
  });

  register('bugprotection', {
    category: 'OWNER',
    description: 'Automatically remove suspicious crash messages and block their sender (owner only)',
    handler: async (sock, msg, args) => {
      if (!isOwner(msg, sock)) return sock.sendMessage(msg.key.remoteJid, { text: box('DENIED', [toMonospace('OWNER ONLY')]) }, { quoted: msg });
      const value = String(args[0] || '').toLowerCase();
      if (!['on', 'off'].includes(value)) {
        const enabled = !!store.getSessionSettings(sock.sessionId).bugProtection;
        return sock.sendMessage(msg.key.remoteJid, { text: box('BUG PROTECTION', [
          'Status: ' + (enabled ? '🟢 ON' : '🔴 OFF'),
          'Usage: .bugprotection on|off',
          'When on, high-confidence crash payloads are deleted and the sender is blocked.'
        ]) }, { quoted: msg });
      }
      store.updateSessionSettings(sock.sessionId, { bugProtection: value === 'on' });
      return sock.sendMessage(msg.key.remoteJid, { text: box('BUG PROTECTION', [
        value === 'on' ? '🛡️ Protection enabled.' : 'Protection disabled.',
        value === 'on' ? 'Suspicious crash payloads will be deleted and their sender blocked.' : 'Incoming messages will no longer be auto-blocked.'
      ]) }, { quoted: msg });
    }
  });

  register('help', {
    category: 'GENERAL',
    description: 'Show help for using the bot',
    handler: async (sock, msg) => {
      const settings = store.getSessionSettings(sock.sessionId);
      const text = box('HELP', [
        `Send *${settings.prefix}menu* to see all commands`,
        `Contact the owner with *${settings.prefix}owner*`
      ]);
      await sock.sendMessage(msg.key.remoteJid, { text }, { quoted: msg });
    }
  });

  const toggle = (key, label) => async (sock, msg, args) => {
    if (!isOwner(msg, sock)) return sock.sendMessage(msg.key.remoteJid, { text: box('DENIED', [`${toMonospace('OWNER ONLY')}`]) }, { quoted: msg });
    const arg = (args[0] || '').toLowerCase();
    if (arg !== 'on' && arg !== 'off') {
      return sock.sendMessage(msg.key.remoteJid, { text: box('USAGE', [`.${toMonospace(key.toLowerCase())} on|off`]) }, { quoted: msg });
    }
    store.updateSessionSettings(sock.sessionId, { [key]: arg === 'on' });
    await sock.sendMessage(msg.key.remoteJid, { text: box('SUCCESS', [`*${toMonospace(label)}:* ${arg.toUpperCase()}`]) }, { quoted: msg });
  };

  register('autoreply', { category: 'AUTOMATION', description: 'Toggle auto-reply in DMs (owner only)', handler: toggle('autoReply', 'Auto-reply') });
  register('autoreact', { category: 'AUTOMATION', description: 'Toggle auto-react to messages (owner only)', handler: toggle('autoReact', 'Auto-react') });
  register('autoread', { category: 'AUTOMATION', description: 'Toggle auto-read messages (owner only)', handler: toggle('autoRead', 'Auto-read') });
  register('autotyping', { category: 'AUTOMATION', description: 'Toggle auto-typing indicator (owner only)', handler: toggle('autoTyping', 'Auto-typing') });
}

module.exports = { register, isOwner, fmtDuration };
