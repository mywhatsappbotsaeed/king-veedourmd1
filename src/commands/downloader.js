const play = require('play-dl');
const ffmpegPath = require('ffmpeg-static');
const ffmpeg = require('fluent-ffmpeg');
const { PassThrough } = require('stream');
const { toMonospace, box } = require('../font');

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
    if (raw.trim().startsWith('<')) throw new Error('HTML response');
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
    if (!res.ok) throw new Error(`DL HTTP ${res.status}`);
    const arrayBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.length < 4096) throw new Error('Empty audio buffer');
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

function convertUrlToMp3Buffer(streamUrl, userAgent) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const out = new PassThrough();
    out.on('data', (c) => chunks.push(c));
    out.on('end', () => resolve(Buffer.concat(chunks)));
    out.on('error', reject);

    const cmd = ffmpeg(streamUrl);
    if (userAgent) {
      cmd.inputOptions(['-user_agent', userAgent]);
    }
    cmd
      .audioBitrate(128)
      .format('mp3')
      .on('error', (e) => reject(new Error(`FFmpeg: ${e.message}`)))
      .pipe(out, { end: true });
  });
}

// Strategy 1: YouTube ANDROID_VR Innertube client (does not require poToken)
async function downloadViaAndroidVr(videoUrl) {
  const videoId = extractVideoId(videoUrl);
  if (!videoId) throw new Error('Bad videoId');

  const ua = 'com.google.android.apps.youtube.vr.oculus/1.56.21 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip';
  const endpoint = new URL('https://youtube.com');
  endpoint.pathname = '/youtubei/v1/player';

  const data = await fetchJson(endpoint.toString(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': ua,
      'X-YouTube-Client-Name': '28',
      'X-YouTube-Client-Version': '1.56.21'
    },
    body: JSON.stringify({
      videoId,
      context: {
        client: {
          clientName: 'ANDROID_VR',
          clientVersion: '1.56.21',
          deviceMake: 'Oculus',
          deviceModel: 'Quest 3',
          androidSdkVersion: 32,
          osName: 'Android',
          osVersion: '12L',
          hl: 'en',
          gl: 'US'
        }
      }
    })
  });

  if (data?.playabilityStatus?.status !== 'OK') {
    throw new Error(data?.playabilityStatus?.reason || 'VR unplayable');
  }

  const formats = [
    ...(data?.streamingData?.adaptiveFormats || []),
    ...(data?.streamingData?.formats || [])
  ];
  const audioFormat = formats
    .filter((f) => f.url && String(f.mimeType || '').startsWith('audio/'))
    .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];

  if (!audioFormat?.url) throw new Error('No VR audio URL');
  return convertUrlToMp3Buffer(audioFormat.url, ua);
}

// Strategy 2: Active YTMP3 & Piped community APIs (using api. subdomains)
async function downloadViaApis(videoUrl) {
  const videoId = extractVideoId(videoUrl);
  const endpoints = [
    async () => {
      const u = new URL('https://siputzx.my.id');
      u.pathname = '/api/d/ytmp3';
      u.searchParams.set('url', videoUrl);
      const data = await fetchJson(u.toString());
      const link = data?.data?.dl || data?.data?.url || data?.result?.downloadUrl || data?.url;
      if (!link) throw new Error('No siputzx link');
      return fetchAudioBuffer(link);
    },
    async () => {
      const u = new URL('https://giftedtech.web.id');
      u.pathname = '/api/download/ytmp3';
      u.searchParams.set('apikey', 'gifted');
      u.searchParams.set('url', videoUrl);
      const data = await fetchJson(u.toString());
      const link = data?.result?.download_url || data?.result?.url || data?.url;
      if (!link) throw new Error('No gifted link');
      return fetchAudioBuffer(link);
    },
    async () => {
      const u = new URL('https://davidcyriltech.my.id');
      u.pathname = '/download/ytmp3';
      u.searchParams.set('url', videoUrl);
      const data = await fetchJson(u.toString());
      const link = data?.result?.download_url || data?.result?.url || data?.url;
      if (!link) throw new Error('No davidcyril link');
      return fetchAudioBuffer(link);
    },
    async () => {
      const u = new URL('https://ryzendesu.vip');
      u.pathname = '/api/downloader/ytmp3';
      u.searchParams.set('url', videoUrl);
      const data = await fetchJson(u.toString());
      const link = data?.url || data?.data?.url;
      if (!link) throw new Error('No ryzendesu link');
      return fetchAudioBuffer(link);
    },
    async () => {
      if (!videoId) throw new Error('No videoId');
      const u = new URL('https://kavin.rocks');
      u.pathname = `/streams/${videoId}`;
      const data = await fetchJson(u.toString());
      const stream = (data?.audioStreams || []).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
      if (!stream?.url) throw new Error('No piped stream');
      return convertUrlToMp3Buffer(stream.url);
    }
  ];

  const errs = [];
  for (const tryProvider of endpoints) {
    try {
      return await tryProvider();
    } catch (err) {
      errs.push(err.message);
    }
  }
  throw new Error(errs.join(', '));
}

// Strategy 3: Direct play-dl fallback
async function downloadViaPlayDl(videoUrl) {
  const streamInfo = await play.stream(videoUrl, { discordPlayerCompatibility: true });
  return new Promise((resolve, reject) => {
    const chunks = [];
    const out = new PassThrough();
    out.on('data', (c) => chunks.push(c));
    out.on('end', () => resolve(Buffer.concat(chunks)));
    out.on('error', reject);

    ffmpeg(streamInfo.stream)
      .audioBitrate(128)
      .format('mp3')
      .on('error', (e) => reject(new Error(`play-dl FFmpeg: ${e.message}`)))
      .pipe(out, { end: true });
  });
}

async function searchAndDownload(query) {
  const results = await play.search(query, { limit: 1, source: { youtube: 'video' } });
  if (!results.length) throw new Error('No results found for that search.');
  const info = results[0];

  const strategies = [
    ['VR', () => downloadViaAndroidVr(info.url)],
    ['API', () => downloadViaApis(info.url)],
    ['PlayDL', () => downloadViaPlayDl(info.url)]
  ];

  let buffer = null;
  const errors = [];
  for (const [label, run] of strategies) {
    try {
      buffer = await run();
      if (buffer) break;
    } catch (err) {
      errors.push(`${label}: ${err.message}`);
    }
  }

  if (!buffer) {
    throw new Error(`Could not fetch MP3 (${errors.join(' | ').slice(0, 220)})`);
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
