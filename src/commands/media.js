const sharp = require('sharp');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const ffmpegPath = require('ffmpeg-static');
const { toMonospace, box } = require('../font');

const MAX_STICKER_INPUT = 15 * 1024 * 1024;
const MAX_VIDEO_SECONDS = 6;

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

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', chunk => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('Video conversion timed out after 90 seconds.'));
    }, 90000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', code => {
      clearTimeout(timer);
      if (code === 0) return resolve();
      reject(new Error('Video conversion failed: ' + stderr.slice(-700)));
    });
  });
}

async function makeAnimatedSticker(buffer) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'king-sticker-'));
  const input = path.join(dir, 'input-video');
  const output = path.join(dir, 'sticker.webp');
  try {
    await fs.writeFile(input, buffer);
    await runFfmpeg([
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', input,
      '-t', String(MAX_VIDEO_SECONDS),
      '-an',
      '-vf', 'fps=15,scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000',
      '-vcodec', 'libwebp',
      '-lossless', '0',
      '-q:v', '70',
      '-loop', '0',
      '-vsync', '0',
      output
    ]);
    const result = await fs.readFile(output);
    if (!result.length) throw new Error('The converted sticker is empty.');
    return result;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function makeImageSticker(buffer) {
  return sharp(buffer, { failOn: 'none' })
    .rotate()
    .resize(512, 512, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    })
    .webp({ quality: 90, effort: 5 })
    .toBuffer();
}

async function makeVideoFromSticker(buffer) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'king-tovid-'));
  const input = path.join(dir, 'input.png');
  const output = path.join(dir, 'output.mp4');
  try {
    // Decode the sticker with Sharp first. This also handles animated WebP
    // safely by taking its first frame instead of letting FFmpeg loop forever.
    const frame = await sharp(buffer, { animated: false, failOn: 'none' })
      .rotate()
      .resize(512, 512, {
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 1 }
      })
      .png()
      .toBuffer();
    await fs.writeFile(input, frame);
    await runFfmpeg([
      '-hide_banner', '-loglevel', 'error', '-y',
      '-loop', '1', '-framerate', '24', '-i', input,
      '-t', '4',
      '-an',
      '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=black,format=yuv420p',
      '-c:v', 'libx264',
      '-threads', '1',
      '-preset', 'ultrafast',
      '-crf', '28',
      '-movflags', '+faststart',
      output
    ]);
    const result = await fs.readFile(output);
    if (result.length < 1000) throw new Error('The converted video is empty or incomplete.');
    return result;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function processOnMediaServer(operation, buffer, localProcessor) {
  const baseUrl = String(process.env.MEDIA_API_URL || '').replace(/\\/+$/, '');
  const token = String(process.env.MEDIA_API_TOKEN || '');
  if (!baseUrl || !token) return localProcessor(buffer);

  try {
    const response = await fetch(baseUrl + '/api/process/' + operation, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'application/octet-stream'
      },
      body: buffer,
      signal: AbortSignal.timeout(100000)
    });
    if (!response.ok) throw new Error('Server 3 returned HTTP ' + response.status + '.');
    const result = Buffer.from(await response.arrayBuffer());
    if (!result.length) throw new Error('Server 3 returned an empty converted file.');
    console.log('[media] ' + operation + ' processed by Server 3 (' + result.length + ' bytes).');
    return result;
  } catch (error) {
    console.warn('[media] Server 3 processor unavailable; using local fallback:', error.message);
    return localProcessor(buffer);
  }
}

function register(register) {
  register('sticker', {
    category: 'MEDIA',
    description: 'Create a static or animated sticker from an image or video',
    handler: async (sock, msg) => {
      const jid = msg.key.remoteJid;
      const root = unwrapMessage(msg.message) || msg.message;
      const direct = root?.imageMessage || root?.videoMessage ? { key: msg.key, message: root } : getQuoted(msg);
      const media = unwrapMessage(direct?.message) || direct?.message;
      const image = media?.imageMessage;
      const video = media?.videoMessage;

      if (!image && !video) {
        return sock.sendMessage(jid, {
          text: box('STICKER USAGE', [
            '📸 Send or reply to an image with .sticker',
            '🎬 Send or reply to a video/GIF with .sticker',
            '⏱️ Animated stickers use the first 6 seconds of video.',
            '📌 Supported input limit: 15 MB.'
          ])
        }, { quoted: msg });
      }

      try {
        const buffer = await downloadMediaMessage(direct, 'buffer', {}, {
          logger: sock.logger,
          reuploadRequest: sock.updateMediaMessage
        });
        if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
          throw new Error('WhatsApp returned an empty media file.');
        }
        if (buffer.length > MAX_STICKER_INPUT) {
          throw new Error('This file is larger than the 15 MB sticker input limit.');
        }

        const sticker = await processOnMediaServer(
          video ? 'sticker-video' : 'sticker-image',
          buffer,
          video ? makeAnimatedSticker : makeImageSticker
        );

        await sock.sendMessage(jid, {
          sticker,
          isAnimated: Boolean(video),
          mimetype: 'image/webp'
        }, { quoted: msg });
      } catch (error) {
        const reason = /decrypt|media.?key|expired|not found|download|directPath/i.test(String(error.message))
          ? 'Could not download that media. Try again, or send the image/video normally.'
          : String(error.message || 'Unknown error').slice(0, 180);
        await sock.sendMessage(jid, {
          text: box('STICKER FAILED', ['❌ ' + reason, '💡 Try another image or a shorter video.'])
        }, { quoted: msg });
      }
    }
  });


  register('tovid', {
    category: 'MEDIA',
    description: 'Convert a replied static or animated sticker into an MP4 video',
    handler: async (sock, msg) => {
      const jid = msg.key.remoteJid;
      const root = unwrapMessage(msg.message) || msg.message;
      const direct = root?.stickerMessage ? { key: msg.key, message: root } : getQuoted(msg);
      const unwrapped = direct && unwrapMessage(direct.message);
      if (!unwrapped?.stickerMessage) {
        return sock.sendMessage(jid, {
          text: box('TOVID USAGE', ['🎞️ Reply directly to a sticker with .tovid', '📹 Converts it into an MP4 video.'])
        }, { quoted: msg });
      }

      let stage = 'starting';
      try {
        stage = 'sending progress message';
        await sock.sendMessage(jid, {
          text: box('TOVID', ['⏳ Sticker received. Downloading and converting it to MP4...', '📌 Please wait.'])
        }, { quoted: msg });

        stage = 'downloading sticker';
        console.log('[tovid] Download started');
        const target = { ...direct, message: unwrapped };
        const buffer = await Promise.race([
          downloadMediaMessage(target, 'buffer', {}, {
            logger: sock.logger,
            reuploadRequest: sock.updateMediaMessage
          }),
          new Promise((_, reject) => setTimeout(() => reject(new Error('Sticker download timed out after 45 seconds.')), 45000))
        ]);
        if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
          throw new Error('WhatsApp returned an empty sticker file.');
        }
        if (buffer.length > MAX_STICKER_INPUT) {
          throw new Error('This sticker is larger than the 15 MB input limit.');
        }

        stage = 'converting sticker to MP4';
        console.log('[tovid] Download complete (' + buffer.length + ' bytes); conversion started');
        const video = await processOnMediaServer('to-video', buffer, makeVideoFromSticker);
        if (!video?.length) throw new Error('The converted video is empty.');

        stage = 'sending MP4 video';
        console.log('[tovid] Conversion complete (' + video.length + ' bytes); sending video');
        await sock.sendMessage(jid, {
          video,
          mimetype: 'video/mp4',
          fileName: 'sticker.mp4',
          caption: box('STICKER TO VIDEO', ['✅ Converted successfully.'])
        }, { quoted: msg });
        console.log('[tovid] Video send completed');
      } catch (error) {
        console.error('[tovid] Failed while ' + stage + ':', error);
        const reason = /decrypt|media.?key|expired|not found|download|directPath/i.test(String(error.message))
          ? 'Could not download that sticker. Send it again and retry.'
          : String(error.message || 'Unknown error').slice(0, 180);
        await sock.sendMessage(jid, {
          text: box('TOVID FAILED', ['❌ Failed while ' + stage + '.', reason, '💡 Reply to the sticker again with .tovid.'])
        }, { quoted: msg }).catch(sendError => {
          console.error('[tovid] Could not send failure notice:', sendError);
        });
      }
    }
  });

  register('toimg', {
    category: 'MEDIA',
    description: 'Convert a replied sticker back into an image',
    handler: async (sock, msg) => {
      const jid = msg.key.remoteJid;
      const root = unwrapMessage(msg.message) || msg.message;
      const direct = root?.stickerMessage ? { key: msg.key, message: root } : getQuoted(msg);
      const target = direct && unwrapMessage(direct.message)?.stickerMessage ? direct : null;
      if (!target) {
        return sock.sendMessage(jid, { text: box('USAGE', [toMonospace('REPLY TO A STICKER WITH .toimg')]) }, { quoted: msg });
      }
      const buffer = await downloadMediaMessage(target, 'buffer', {});
      const png = await processOnMediaServer('to-image', buffer, input => sharp(input).png().toBuffer());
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

  register('sreact', {
    category: 'MEDIA',
    description: 'React to a replied message with a random emoji',
    handler: async (sock, msg) => {
      const jid = msg.key.remoteJid;
      const quoted = getQuoted(msg);
      if (!quoted) {
        return sock.sendMessage(jid, {
          text: box('SREACT USAGE', [
            '💬 Reply directly to a message with .sreact',
            '🎲 The bot will react to that message with a random emoji.',
            '📌 WhatsApp does not support sticker images as native message reactions.'
          ])
        }, { quoted: msg });
      }

      const reactions = ['❤️', '😂', '😍', '🔥', '😭', '😮', '👏', '💯', '🥰', '🤣', '🤔', '🙏', '✨', '😎', '🙌'];
      const emoji = reactions[Math.floor(Math.random() * reactions.length)];
      await sock.sendMessage(jid, {
        react: { text: emoji, key: quoted.key }
      });
    }
  });

}

module.exports = { register };
