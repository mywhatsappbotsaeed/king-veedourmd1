const sharp = require('sharp');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { toMonospace, box } = require('../font');

function unwrapMessage(message) {
  let current = message;
  for (let i = 0; i < 6 && current; i++) {
    const next =
      current.ephemeralMessage?.message ||
      current.viewOnceMessageV2?.message ||
      current.viewOnceMessageV2Extension?.message ||
      current.viewOnceMessage?.message ||
      current.deviceSentMessage?.message ||
      current.documentWithCaptionMessage?.message;
    if (!next || next === current) break;
    current = next;
  }
  return current;
}

function getQuoted(msg) {
  const root = unwrapMessage(msg.message) || msg.message;
  const ctx =
    root?.extendedTextMessage?.contextInfo ||
    msg.message?.extendedTextMessage?.contextInfo ||
    msg.message?.ephemeralMessage?.message?.extendedTextMessage?.contextInfo;
  if (!ctx?.quotedMessage || !ctx.stanzaId) return null;
  return {
    key: {
      remoteJid: msg.key.remoteJid,
      id: ctx.stanzaId,
      participant: ctx.participant,
      fromMe: Boolean(ctx.fromMe)
    },
    message: ctx.quotedMessage
  };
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
    description: 'Reveal a replied view-once photo, video, or voice note',
    handler: async (sock, msg) => {
      const jid = msg.key.remoteJid;
      const quoted = getQuoted(msg);
      if (!quoted) {
        return sock.sendMessage(jid, {
          text: box('USAGE', ['Reply directly to a view-once photo, video, or voice note with .vv'])
        }, { quoted: msg });
      }

      const cached = sock.msgCache?.get(quoted.key.id);
      const fullQuoted = cached?.message ? cached : quoted;

      const inner = unwrapMessage(fullQuoted.message) || unwrapMessage(quoted.message);
      const image = inner?.imageMessage;
      const video = inner?.videoMessage;
      const audio = inner?.audioMessage;
      if (!image && !video && !audio) {
        return sock.sendMessage(jid, {
          text: box('ERROR', ['The replied message is not a supported view-once photo, video, or voice note.'])
        }, { quoted: msg });
      }

      try {
        const target = { key: fullQuoted.key, message: inner };
        const buffer = await downloadMediaMessage(
          target,
          'buffer',
          {},
          {
            logger: sock.logger,
            reuploadRequest: sock.updateMediaMessage
          }
        );

        if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
          throw new Error('WhatsApp returned an empty media file.');
        }
        if (buffer.length > 25 * 1024 * 1024) {
          throw new Error('This media is larger than the 25 MB limit.');
        }

        const originalCaption = image?.caption || video?.caption || '';
        const caption = box('VIEW ONCE MEDIA', [
          '✅ Media retrieved successfully.',
          ...(originalCaption ? [originalCaption] : [])
        ]);

        if (image) {
          await sock.sendMessage(jid, {
            image: buffer,
            mimetype: image.mimetype || 'image/jpeg',
            caption,
            viewOnce: false
          }, { quoted: msg });
        } else if (video) {
          await sock.sendMessage(jid, {
            video: buffer,
            mimetype: video.mimetype || 'video/mp4',
            caption,
            viewOnce: false
          }, { quoted: msg });
        } else {
          await sock.sendMessage(jid, {
            audio: buffer,
            mimetype: audio.mimetype || 'audio/ogg; codecs=opus',
            ptt: Boolean(audio.ptt),
            viewOnce: false
          }, { quoted: msg });
        }
      } catch (error) {
        const reason = /decrypt|media.?key|empty media key|expired|not found|download|directPath/i.test(error.message)
          ? 'Could not download this view-once media. Re-pair your bot session after updating so Android companion mode is active, and reply .vv before opening it.'
          : 'Could not process this media: ' + String(error.message || 'unknown error').slice(0, 180);
        await sock.sendMessage(jid, {
          text: box('VV FAILED', [reason, '📌 Ask the sender to share it as a normal photo or video if needed.'])
        }, { quoted: msg });
      }
    }
  });
}

module.exports = { register };
