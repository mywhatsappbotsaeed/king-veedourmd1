const play = require('play-dl');
const ffmpegPath = require('ffmpeg-static');
const ffmpeg = require('fluent-ffmpeg');
const { PassThrough } = require('stream');
const { toMonospace, box } = require('../font');

let ruhendScraper = null;
try {
  ruhendScraper = require('ruhend-scraper');
} catch (_) {}

ffmpeg.setFfmpegPath(ffmpegPath);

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

function extractVideoId(videoUrl) {
  try {
    const u = new URL(videoUrl);
    if (u.hostname.includes('youtu.be')) return u.pathname.replace('/', '').trim();
    return u.searchParams.get('v') || '';
  } catch (_) {
    return '';
  }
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
    if (raw.trim().startsWith('<')) throw new Error('Endpoint returned HTML instead of JSON');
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
    if (!res.ok) throw new Error(`Audio download failed (${res.status})`);
    const arrayBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.length < 4096) throw new Error('Received invalid or empty audio file.');
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

function convertUrlToMp3Buffer(streamUrl) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const out = new PassThrough();
    out.on('data', (c) => chunks.push(c));
    out.on('end', () => resolve(Buffer.concat(chunks)));
    out.on('error', reject);

    ffmpeg(streamUrl)
      .audioBitrate(128)
      .format('mp3')
      .on('error', (e) => reject(new Error(`Audio conversion failed: ${e.message}`)))
      .pipe(out, { end: true });
  });
}

async function downloadViaRuhend(videoUrl) {
  if (!ruhendScraper || typeof ruhendScraper.ytmp3 !== 'function') {
    throw new Error('ruhend-scraper not installed');
  }
  const data = await ruhendScraper.ytmp3(videoUrl);
  const link = data?.audio || data?.url || data?.download || data?.result?.url;
  if (!link) throw new Error('No audio link from ruhend-scraper');
  return fetchAudioBuffer(link);
}

async function downloadViaInnertube(videoUrl) {
  const videoId = extractVideoId(videoUrl);
  if (!videoId) throw new Error('Invalid YouTube video ID');

  const endpoint = new URL('https://www.youtube.com');
  endpoint.pathname = '/youtubei/v1/player';

  const data = await fetchJson(endpoint.toString(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'com.google.ios.youtube/19.29.1 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X;)'
    },
    body: JSON.stringify({
      videoId,
      context: {
        client: {
          clientName: 'IOS',
          clientVersion: '19.29.1',
          deviceMake: 'Apple',
          deviceModel: 'iPhone16,2',
          osName: 'iPhone',
          osVersion: '17.5.1.21F90',
          hl: 'en',
          gl: 'US'
        }
      }
    })
  });

  const formats = [
    ...(data?.streamingData?.adaptiveFormats || []),
    ...(data?.streamingData?.formats || [])
  ];
  const audioFormat = formats
    .filter((f) => f.url && String(f.mimeType || '').startsWith('audio/'))
    .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];

  if (!audioFormat?.url) throw new Error('No direct audio stream returned');
  return convertUrlToMp3Buffer(audioFormat.url);
}

async function downloadViaApis(videoUrl) {
  const endpoints = [
    async () => {
      const u = new URL('https://siputzx.my.id');
      u.pathname = '/api/d/ytmp3';
      u.searchParams.set('url', videoUrl);
      const data = await fetchJson(u.toString());
      const link = data?.data?.dl || data?.data?.url || data?.result?.downloadUrl || data?.url;
      if (!link) throw new Error('No audio link returned');
      return fetchAudioBuffer(link);
    },
    async () => {
      const u = new URL('https://giftedtech.web.id');
      u.pathname = '/api/download/ytmp3';
      u.searchParams.set('apikey', 'gifted');
      u.searchParams.set('url', videoUrl);
      const data = await fetchJson(u.toString());
      const link = data?.result?.download_url || data?.result?.url || data?.url;
      if (!link) throw new Error('No audio link returned');
      return fetchAudioBuffer(link);
    },
    async () => {
      const u = new URL('https://davidcyriltech.my.id');
      u.pathname = '/download/ytmp3';
      u.searchParams.set('url', videoUrl);
      const data = await fetchJson(u.toString());
      const link = data?.result?.download_url || data?.result?.url || data?.url;
      if (!link) throw new Error('No audio link returned');
      return fetchAudioBuffer(link);
    },
    async () => {
      const u = new URL('https://ryzendesu.vip');
      u.pathname = '/api/downloader/ytmp3';
      u.searchParams.set('url', videoUrl);
      const data = await fetchJson(u.toString());
      const link = data?.url || data?.data?.url;
      if (!link) throw new Error('No audio link returned');
      return fetchAudioBuffer(link);
    }
  ];

  let lastErr = null;
  for (const tryProvider of endpoints) {
    try {
      return await tryProvider();
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('All audio download servers are temporarily busy.');
}

async function searchAndDownload(query) {
  const results = await play.search(query, { limit: 1, source: { youtube: 'video' } });
  if (!results.length) throw new Error('No results found for that search.');
  const info = results[0];

  const strategies = [
    () => downloadViaRuhend(info.url),
    () => downloadViaApis(info.url),
    () => downloadViaInnertube(info.url)
  ];

  let buffer = null;
  const errors = [];
  for (const run of strategies) {
    try {
      buffer = await run();
      if (buffer) break;
    } catch (err) {
      errors.push(err.message);
    }
  }

  if (!buffer) {
    throw new Error(`Could not fetch MP3 (${errors.slice(-2).join(' | ')}).`);
  }

  const thumbs = Array.isArray(info.thumbnails) ? info.thumbnails : [];
  const thumbnail = thumbs.length ? thumbs[thumbs.length - 1]?.url : null;

  return {
    buffer,
    title: info.title || 'Unknown Title',
    artist: info.channel?.name || 'Unknown Artist',
    durationRaw: info.durationRaw || '0:00',
    views: formatViews(info.views),
    uploadedAt: info.uploadedAt || 'N/A',
    thumbnail,
    url: info.url
  };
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
