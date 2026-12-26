const sharp = require('sharp');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { toMonospace, box } = require('../font');

function getQuoted(msg) {
  const ctx = msg.message?.extendedTextMessage?.contextInfo;
  if (!ctx?.quotedMessage) return null;
  return {
    key: {
      remoteJid: msg.key.remoteJid,
      id: ctx.stanzaId,
      participant: ctx.participant,
      fromMe: false
    },
    message: ctx.quotedMessage
  };
}

function unwrapViewOnce(message) {
  return (
    message?.viewOnceMessageV2?.message ||
    message?.viewOnceMessage?.message ||
    message
  );
}

function register(register) {
  register('sticker', {
    category: 'MEDIA',
    description: 'Convert a replied/attached image into a sticker',
    handler: async (sock, msg) => {
      const jid = msg.key.remoteJid;
      const direct = msg.message.imageMessage ? msg : getQuoted(msg);
      const target = direct?.message?.imageMessage ? direct : null;
      if (!target) {
        return sock.sendMessage(jid, { text: box('USAGE', [toMonospace('SEND OR REPLY TO AN IMAGE WITH .sticker')]) }, { quoted: msg });
      }
      const buffer = await downloadMediaMessage(target, 'buffer', {});
      const webp = await sharp(buffer).resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp().toBuffer();
      await sock.sendMessage(jid, { sticker: webp }, { quoted: msg });
    }
  });

  register('toimg', {
    category: 'MEDIA',
    description: 'Convert a replied sticker back into an image',
    handler: async (sock, msg) => {
      const jid = msg.key.remoteJid;
      const direct = msg.message.stickerMessage ? msg : getQuoted(msg);
      const target = direct?.message?.stickerMessage ? direct : null;
      if (!target) {
        return sock.sendMessage(jid, { text: box('USAGE', [toMonospace('REPLY TO A STICKER WITH .toimg')]) }, { quoted: msg });
      }
      const buffer = await downloadMediaMessage(target, 'buffer', {});
      const png = await sharp(buffer).png().toBuffer();
      await sock.sendMessage(jid, { image: png }, { quoted: msg });
    }
  });

  register('vv', {
    category: 'MEDIA',
    description: 'Reveal a replied view-once photo/video',
    handler: async (sock, msg) => {
      const jid = msg.key.remoteJid;
      const quoted = getQuoted(msg);
      if (!quoted) return sock.sendMessage(jid, { text: box('USAGE', [toMonospace('REPLY TO A VIEW-ONCE MESSAGE WITH .vv')]) }, { quoted: msg });
      const inner = unwrapViewOnce(quoted.message);
      const isImage = !!inner.imageMessage;
      const isVideo = !!inner.videoMessage;
      if (!isImage && !isVideo) {
        return sock.sendMessage(jid, { text: box('ERROR', [toMonospace('NOT A VIEW-ONCE PHOTO OR VIDEO')]) }, { quoted: msg });
      }
      const target = { key: quoted.key, message: inner };
      const buffer = await downloadMediaMessage(target, 'buffer', {});
      const originalCaption = inner.imageMessage?.caption || inner.videoMessage?.caption || '';
      const caption = box('REVEALED', originalCaption ? [originalCaption] : [toMonospace('VIEW-ONCE REVEALED')]);
      if (isImage) {
        await sock.sendMessage(jid, { image: buffer, caption }, { quoted: msg });
      } else {
        await sock.sendMessage(jid, { video: buffer, caption }, { quoted: msg });
      }
    }
  });
}

module.exports = { register };
