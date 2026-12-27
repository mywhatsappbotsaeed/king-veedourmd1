const play = require('play-dl');
const ffmpegPath = require('ffmpeg-static');
const ffmpeg = require('fluent-ffmpeg');
const { PassThrough } = require('stream');
const { toMonospace, box } = require('../font');

ffmpeg.setFfmpegPath(ffmpegPath);

async function searchAndDownload(query) {
  const results = await play.search(query, { limit: 1, source: { youtube: 'video' } });
  if (!results.length) throw new Error('No results found for that search.');
  const info = results[0];
  const streamInfo = await play.stream(info.url);

  const buffer = await new Promise((resolve, reject) => {
    const chunks = [];
    const out = new PassThrough();
    out.on('data', (c) => chunks.push(c));
    out.on('end', () => resolve(Buffer.concat(chunks)));
    out.on('error', reject);

    ffmpeg(streamInfo.stream)
      .audioBitrate(128)
      .format('mp3')
      .on('error', (e) => reject(new Error(`Audio conversion failed: ${e.message}`)))
      .pipe(out, { end: true });
  });

  return { buffer, title: info.title, durationRaw: info.durationRaw, url: info.url };
}

function register(register) {
  register('play', {
    category: 'DOWNLOADER',
    description: 'Search and send audio from a song/video name',
    handler: async (sock, msg, args, text) => {
      const jid = msg.key.remoteJid;
      if (!text) return sock.sendMessage(jid, { text: box('USAGE', [`.${toMonospace('play')} <song name>`]) }, { quoted: msg });

      await sock.sendMessage(jid, { text: box('SEARCHING', [text]) }, { quoted: msg });
      const result = await searchAndDownload(text);

      await sock.sendMessage(jid, {
        text: box('NOW PLAYING', [
          `*${toMonospace('TITLE')}:* ${result.title}`,
          `*${toMonospace('DURATION')}:* ${result.durationRaw}`,
          `*${toMonospace('LINK')}:* ${result.url}`
        ])
      }, { quoted: msg });

      await sock.sendMessage(jid, {
        audio: result.buffer,
        mimetype: 'audio/mpeg',
        fileName: `${result.title}.mp3`
      }, { quoted: msg });
    }
  });
  register('song', {
    category: 'SONG',
    description: 'Search and send audio from a song name',
    handler: async (sock, msg, args, text) => {
      if (!text) return sock.sendMessage(msg.key.remoteJid, { text: box('USAGE', [`.${toMonospace('song')} <song name>`]) }, { quoted: msg });
      await sock.sendMessage(msg.key.remoteJid, { text: box('SEARCHING', [text]) }, { quoted: msg });
      const result = await searchAndDownload(text);
      await sock.sendMessage(msg.key.remoteJid, { text: box('NOW PLAYING', [`*${toMonospace('TITLE')}:* ${result.title}`, `*${toMonospace('DURATION')}:* ${result.durationRaw}`, `*${toMonospace('LINK')}:* ${result.url}`]) }, { quoted: msg });
      await sock.sendMessage(msg.key.remoteJid, { audio: result.buffer, mimetype: 'audio/mpeg', fileName: `${result.title}.mp3` }, { quoted: msg });
    }
  });
}

module.exports = { register, searchAndDownload };
