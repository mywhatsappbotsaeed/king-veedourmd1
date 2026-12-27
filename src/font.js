// Converts plain ASCII text into Unicode "Mathematical Monospace" characters —
// the same font style used by menus like the Squichy-bot example
// (𝙰𝙱𝙲... 𝟶𝟷𝟸...). Falls back to the original character for anything
// outside A-Z, a-z, 0-9 (spaces, punctuation, emoji stay untouched).

const UPPER_OFFSET = 0x1d670 - 'A'.charCodeAt(0); // Mathematical Monospace Capital A
const LOWER_OFFSET = 0x1d68a - 'a'.charCodeAt(0); // Mathematical Monospace Small a
const DIGIT_OFFSET = 0x1d7f6 - '0'.charCodeAt(0); // Mathematical Monospace Digit 0

function toMonospace(input) {
  let out = '';
  for (const ch of String(input)) {
    const code = ch.codePointAt(0);
    if (code >= 65 && code <= 90) {
      out += String.fromCodePoint(code + UPPER_OFFSET);
    } else if (code >= 97 && code <= 122) {
      out += String.fromCodePoint(code + LOWER_OFFSET);
    } else if (code >= 48 && code <= 57) {
      out += String.fromCodePoint(code + DIGIT_OFFSET);
    } else {
      out += ch;
    }
  }
  return out;
}

// Wraps a title + a list of already-built lines into the Squichy-style box:
//   ╭┈〔 *TITLE* 〕
//   ┆𖤍╭────↯
//   ┃𖤍│➣ line
//   ┆𖤍╰────↯
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄〩
// `title` is run through toMonospace automatically; each entry in `lines` is
// used as-is (so callers can mix monospaced labels with normal values/mentions).
const TITLE_EMOJI = {
  PONG: '🏓', ALIVE: '💚', RUNTIME: '⏱️', OWNER: '👑', PREFIX: '🔣',
  MENU: '📜', 'INFO BOT': '🤖', HELP: '❔', SUCCESS: '✅', DENIED: '🚫',
  'ACCESS DENIED': '🚫', ERROR: '❌', USAGE: '⚠️', WARNING: '⚠️',
  'DAILY LIMIT': '⛔', COOLDOWN: '⏳', DISABLED: '🚧', 'GROUP INFO': '👥',
  ADMINS: '🛡️', 'TAG ALL': '📢', 'HIDE TAG': '📣', 'GROUP ADMINS': '🛡️',
  SEARCHING: '🔎', 'NOW PLAYING': '🎵', CALCULATOR: '🧮', PASSWORD: '🔐',
  MODE: '🌐', MAINTENANCE: '🛠️', 'IMAGE PALETTE': '🎨', 'VIDEO INFO': '🎬',
  TRANSCRIPTION: '📝', 'BOT STATS': '📊', 'CHAT ID': '🆔', 'MY JID': '🆔',
  'MESSAGE INFO': 'ℹ️', 'WELCOME BACK': '👋', 'COIN FLIP': '🪙', DICE: '🎲',
  '8 BALL': '🎱', CHOICE: '🎯', RANDOM: '🎲', TRUTH: '🤫', DARE: '🔥',
  JOKE: '😂', MOTIVATION: '💪', FACT: '💡', EMOJI: '😎', 'QR CODE': '🔳'
};

function formatText(input) {
  // Preserve clickable links while applying the bot's established Unicode font.
  return String(input).split(/(https?:\/\/[^\s]+|www\.[^\s]+)/g)
    .map((part) => /^(https?:\/\/|www\.)/i.test(part) ? part : toMonospace(part))
    .join('');
}
function box(title, lines) {
  const emoji = TITLE_EMOJI[String(title).toUpperCase()] || '✨';
  let out = `╭┈〔 ${emoji} *${toMonospace(title)}* 〕\n`;
  out += `┆𖤍╭────↯\n`;
  for (const line of lines) {
    // A line already starting with '→' is a sub-header (like Squichy's
    // "→ `CATEGORY`" rows) and gets two spaces instead of the ➣ bullet.
    const styledLine = formatText(line);
    out += styledLine.startsWith('→') ? `┃𖤍│  ${styledLine}\n` : `┃𖤍│➣ ${styledLine}\n`;
  }
  out += `┆𖤍╰────↯\n`;
  out += `╰┄┄┄┄┄┄┄┄┄┄┄┄┄〩`;
  return out;
}

module.exports = { toMonospace, formatText, box };
