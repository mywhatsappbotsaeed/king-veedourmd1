const play = require('play-dl');
const ffmpegPath = require('ffmpeg-static');
const ffmpeg = require('fluent-ffmpeg');
const { PassThrough } = require('stream');
const { toMonospace, box } = require('../font');

ffmpeg.setFfmpegPath(ffmpegPath);

function buildUrl(parts) {
  return parts.join('');
}

function formatViews(views) {
  const n = Number(views);
  if (!Number.isFinite(n) || n <= 0) return 'N/A';
  if (n >= 1_000_000_000) return (n / 1_000_000_000).toFixed(1).replace(/\.0$/, '') + 'B';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
  return String(n);
}

function sanitizeFileName(name) {
  return String(name || 'track')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'track';
}

function formatSeconds(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

async function fetchJson(url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': 'application/json',
        ...(options.headers || {})
      }
    });
    const raw = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (raw.trim().startsWith('<')) throw new Error('HTML page');
    return JSON.parse(raw);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchAudioBuffer(downloadUrl, timeoutMs = 45000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(downloadUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });
    if (!res.ok) throw new Error(`DL ${res.status}`);
    const arrayBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.length < 4096) throw new Error('Empty audio');
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

async function downloadViaBotApis(videoUrl) {
  const q = encodeURIComponent(videoUrl);
  const providers = [
    ['gifted', async () => {
      const endpoint = buildUrl(['https', '://', 'api.', 'giftedtech.web.id', '/api/download/ytmp3?apikey=gifted&url=', q]);
      const data = await fetchJson(endpoint);
      const link = data?.result?.download_url || data?.result?.url || data?.url;
      if (!link) throw new Error('no link');
      return fetchAudioBuffer(link);
    }],
    ['gifted-dl', async () => {
      const endpoint = buildUrl(['https', '://', 'api.', 'giftedtech.web.id', '/api/download/dlmp3?apikey=gifted&url=', q]);
      const data = await fetchJson(endpoint);
      const link = data?.result?.download_url || data?.result?.url || data?.url;
      if (!link) throw new Error('no link');
      return fetchAudioBuffer(link);
    }],
    ['davidcyril', async () => {
      const endpoint = buildUrl(['https', '://', 'apis.', 'davidcyriltech.my.id', '/download/ytmp3?url=', q]);
      const data = await fetchJson(endpoint);
      const link = data?.result?.download_url || data?.result?.url || data?.url;
      if (!link) throw new Error('no link');
      return fetchAudioBuffer(link);
    }],
    ['siputzx', async () => {
      const endpoint = buildUrl(['https', '://', 'api.', 'siputzx.my.id', '/api/d/ytmp3?url=', q]);
      const data = await fetchJson(endpoint);
      const link = data?.data?.dl || data?.data?.url || data?.result?.downloadUrl || data?.url;
      if (!link) throw new Error('no link');
      return fetchAudioBuffer(link);
    }],
    ['vreden', async () => {
      const endpoint = buildUrl(['https', '://', 'api.', 'vreden.my.id', '/api/ytmp3?url=', q]);
      const data = await fetchJson(endpoint);
      const link = data?.result?.download?.url || data?.result?.url || data?.url;
      if (!link) throw new Error('no link');
      return fetchAudioBuffer(link);
    }],
    ['agatz', async () => {
      const endpoint = buildUrl(['https', '://', 'api.', 'agatz.xyz', '/api/ytmp3?url=', q]);
      const data = await fetchJson(endpoint);
      const link = data?.data?.downloadUrl || data?.data?.url || data?.url;
      if (!link) throw new Error('no link');
      return fetchAudioBuffer(link);
    }]
  ];

  const errs = [];
  for (const [name, fn] of providers) {
    try {
      return await fn();
    } catch (e) {
      errs.push(`${name}:${e.message}`);
    }
  }
  throw new Error(errs.join(', '));
}

async function downloadViaSoundCloud(query) {
  const clientID = await play.getFreeClientID();
  await play.setToken({ soundcloud: { client_id: clientID } });

  const tracks = await play.search(query, { limit: 3, source: { soundcloud: 'tracks' } });
  const track = Array.isArray(tracks) ? tracks.find((t) => t && t.url) : null;
  if (!track) throw new Error('No SoundCloud match');

  const streamInfo = await play.stream(track.url);
  const buffer = await new Promise((resolve, reject) => {
    const chunks = [];
    const out = new PassThrough();
    out.on('data', (c) => chunks.push(c));
    out.on('end', () => resolve(Buffer.concat(chunks)));
    out.on('error', reject);

    ffmpeg(streamInfo.stream)
      .audioBitrate(128)
      .format('mp3')
      .on('error', (e) => reject(new Error(`FFmpeg: ${e.message}`)))
      .pipe(out, { end: true });
  });

  return {
    buffer,
    title: track.name || query,
    artist: track.user?.name || 'Unknown Artist',
    durationRaw: formatSeconds(track.durationInSec),
    views: 'SoundCloud',
    uploadedAt: 'N/A',
    thumbnail: track.thumbnail || null,
    url: track.url
  };
}

async function searchAndDownload(query) {
  let ytInfo = null;
  try {
    const results = await play.search(query, { limit: 1, source: { youtube: 'video' } });
    if (Array.isArray(results) && results[0]?.url) ytInfo = results[0];
  } catch (_) {}

  if (ytInfo) {
    try {
      const buffer = await downloadViaBotApis(ytInfo.url);
      const thumbs = Array.isArray(ytInfo.thumbnails) ? ytInfo.thumbnails : [];
      const thumbnail = thumbs.length ? thumbs[thumbs.length - 1]?.url : null;
      return {
        buffer,
        title: ytInfo.title || 'Unknown Title',
        artist: ytInfo.channel?.name || 'Unknown Artist',
        durationRaw: ytInfo.durationRaw || '0:00',
        views: formatViews(ytInfo.views),
        uploadedAt: ytInfo.uploadedAt || 'N/A',
        thumbnail,
        url: ytInfo.url
      };
    } catch (ytApiErr) {
      try {
        return await downloadViaSoundCloud(query);
      } catch (scErr) {
        throw new Error(`YT(${ytApiErr.message}) | SC(${scErr.message})`);
      }
    }
  }

  return await downloadViaSoundCloud(query);
}

async function sendTrackWithDetails(sock, msg, query, cmdLabel) {
  const jid = msg.key.remoteJid;
  if (!query) {
    return sock.sendMessage(jid, {
      text: box('USAGE', [`.${toMonospace(cmdLabel)} <song name>`])
    }, { quoted: msg });
  }

  await sock.sendMessage(jid, {
    text: box('SEARCHING', [`🔎 ${query}`])
  }, { quoted: msg });

  const result = await searchAndDownload(query);

  const detailsCaption = box('NOW PLAYING', [
    `🎵 *${toMonospace('TITLE')}:* ${result.title}`,
    `👤 *${toMonospace('ARTIST')}:* ${result.artist}`,
    `⏱️ *${toMonospace('DURATION')}:* ${result.durationRaw}`,
    `👁️ *${toMonospace('VIEWS')}:* ${result.views}`,
    `📅 *${toMonospace('RELEASED')}:* ${result.uploadedAt}`,
    `🔗 *${toMonospace('LINK')}:* ${result.url}`
  ]);

  if (result.thumbnail) {
    try {
      await sock.sendMessage(jid, {
        image: { url: result.thumbnail },
        caption: detailsCaption
      }, { quoted: msg });
    } catch (_) {
      await sock.sendMessage(jid, { text: detailsCaption }, { quoted: msg });
    }
  } else {
    await sock.sendMessage(jid, { text: detailsCaption }, { quoted: msg });
  }

  const safeName = sanitizeFileName(result.title);
  await sock.sendMessage(jid, {
    audio: result.buffer,
    mimetype: 'audio/mpeg',
    fileName: `${safeName}.mp3`,
    ptt: false,
    contextInfo: {
      externalAdReply: {
        title: result.title,
        body: `${result.artist} • ${result.durationRaw}`,
        mediaType: 2,
        thumbnailUrl: result.thumbnail || undefined,
        sourceUrl: result.url,
        mediaUrl: result.url,
        renderLargerThumbnail: true
      }
    }
  }, { quoted: msg });
}

function register(register) {
  register('play', {
    category: 'DOWNLOADER',
    description: 'Search and send music details and MP3 audio from a song/video name',
    handler: async (sock, msg, args, text) => {
      await sendTrackWithDetails(sock, msg, text, 'play');
    }
  });

  register('song', {
    category: 'SONG',
    description: 'Search and send music details and MP3 audio from a song name',
    handler: async (sock, msg, args, text) => {
      await sendTrackWithDetails(sock, msg, text, 'song');
    }
  });
}

module.exports = { register, searchAndDownload };
