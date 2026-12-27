const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const ffmpegPath = require('ffmpeg-static');
const { toMonospace, box } = require('../font');

const YT_DLP_BIN = path.join('/tmp', 'yt-dlp');
const YT_COOKIES_FILE = path.join('/tmp', 'yt-cookies.txt');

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

function formatSeconds(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function sanitizeFileName(name) {
  return String(name || 'track')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'track';
}

// 1. Pure Node.js YouTube Search (Finds the exact official song + cover + stats)
async function searchYouTubeNode(query) {
  const trimmed = query.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return {
      url: trimmed,
      title: trimmed,
      artist: 'YouTube',
      durationRaw: 'N/A',
      views: 'N/A',
      uploadedAt: 'N/A',
      thumbnail: null
    };
  }

  const searchUrl = new URL(buildUrl(['https', '://', 'www.', 'youtube.com', '/results']));
  searchUrl.searchParams.set('search_query', trimmed);

  const res = await fetch(searchUrl.toString(), {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9'
    }
  });
  if (!res.ok) throw new Error(`YouTube search HTTP ${res.status}`);
  const html = await res.text();

  const marker = 'var ytInitialData = ';
  const start = html.indexOf(marker);
  if (start === -1) throw new Error('Could not parse YouTube search results');

  const jsonStart = start + marker.length;
  const end = html.indexOf(';</script>', jsonStart);
  const data = JSON.parse(html.slice(jsonStart, end));

  const sections =
    data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];

  let video = null;
  for (const sec of sections) {
    const items = sec?.itemSectionRenderer?.contents || [];
    for (const item of items) {
      if (item?.videoRenderer?.videoId) {
        video = item.videoRenderer;
        break;
      }
    }
    if (video) break;
  }

  if (!video?.videoId) throw new Error('No matching song found on YouTube');

  const title = video.title?.runs?.map((r) => r.text).join('') || trimmed;
  const artist = video.ownerText?.runs?.map((r) => r.text).join('') || 'Unknown Artist';
  const durationRaw = video.lengthText?.simpleText || '0:00';
  const views = video.shortViewCountText?.simpleText || video.viewCountText?.simpleText || 'N/A';
  const uploadedAt = video.publishedTimeText?.simpleText || 'N/A';
  const thumbs = video.thumbnail?.thumbnails || [];
  const thumbnail = thumbs.length
    ? thumbs[thumbs.length - 1].url
    : buildUrl(['https', '://', 'i.', 'ytimg.com', '/vi/', video.videoId, '/hqdefault.jpg']);

  return {
    url: buildUrl(['https', '://', 'www.', 'youtube.com', '/watch?v=', video.videoId]),
    title,
    artist,
    durationRaw,
    views,
    uploadedAt,
    thumbnail
  };
}

async function fetchJson(url, options = {}, timeoutMs = 25000) {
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

async function fetchAudioBuffer(downloadUrl, timeoutMs = 50000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(downloadUrl, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });
    if (!res.ok) throw new Error(`Audio HTTP ${res.status}`);
    const contentType = String(res.headers.get('content-type') || '');
    if (contentType.includes('text/html')) throw new Error('Audio URL returned HTML');
    const arrayBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.length < 8192) throw new Error('Audio file too small');
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

// 2. Active External Converter APIs (Bypasses Railway datacenter IP block)
async function downloadViaExternalApis(videoUrl) {
  const q = encodeURIComponent(videoUrl);
  const endpoints = [
    ['deline', async () => {
      const u = buildUrl(['https', '://', 'api.', 'deline.web.id', '/downloader/ytmp3?url=', q]);
      const data = await fetchJson(u);
      const link = data?.result?.dlink || data?.result?.download || data?.result?.url || data?.dlink || data?.url;
      if (!link) throw new Error('no dlink');
      return fetchAudioBuffer(link);
    }],
    ['zenzxz', async () => {
      const u = buildUrl(['https', '://', 'api.', 'zenzxz.my.id', '/downloader/ytmp3?url=', q]);
      const data = await fetchJson(u);
      const link = data?.result?.download_url || data?.result?.url || data?.data?.url || data?.url;
      if (!link) throw new Error('no url');
      return fetchAudioBuffer(link);
    }],
    ['nekolabs', async () => {
      const u = buildUrl(['https', '://', 'api.', 'nekolabs.web.id', '/downloader/youtube/v1?url=', q, '&format=mp3']);
      const data = await fetchJson(u);
      const link = data?.result?.downloadUrl || data?.result?.url || data?.data?.downloadUrl || data?.url;
      if (!link) throw new Error('no downloadUrl');
      return fetchAudioBuffer(link);
    }],
    ['elrayyxml', async () => {
      const u = buildUrl(['https', '://', 'api.', 'elrayyxml.web.id', '/api/downloader/ytmp3?url=', q]);
      const data = await fetchJson(u);
      const link = data?.result?.url || data?.result?.download_url || data?.data?.url || data?.url;
      if (!link) throw new Error('no url');
      return fetchAudioBuffer(link);
    }],
    ['ootaizumi', async () => {
      const u = buildUrl(['https', '://', 'api.', 'ootaizumi.web.id', '/downloader/youtube?url=', q, '&format=mp3']);
      const data = await fetchJson(u);
      const link = data?.result?.download || data?.result?.url || data?.data?.url || data?.url;
      if (!link) throw new Error('no url');
      return fetchAudioBuffer(link);
    }]
  ];

  const errs = [];
  for (const [name, fn] of endpoints) {
    try {
      return await fn();
    } catch (err) {
      errs.push(`${name}:${err.message}`);
    }
  }
  throw new Error(errs.join(', '));
}

// 3. Optional yt-dlp fallback (works if YT_COOKIES is configured in Railway Variables)
async function ensureYtDlp() {
  if (fs.existsSync(YT_DLP_BIN) && fs.statSync(YT_DLP_BIN).size > 1_000_000) {
    return YT_DLP_BIN;
  }
  const releaseUrl = buildUrl([
    'https', '://', 'github.com', '/yt-dlp/yt-dlp/releases/latest/download/yt-dlp'
  ]);
  const res = await fetch(releaseUrl, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`yt-dlp fetch ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(YT_DLP_BIN, buf, { mode: 0o755 });
  fs.chmodSync(YT_DLP_BIN, 0o755);
  return YT_DLP_BIN;
}

async function downloadViaYtDlp(videoUrl) {
  const bin = await ensureYtDlp();
  const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const outTemplate = path.join('/tmp', `kv_yt_${id}.%(ext)s`);
  const expectedMp3 = outTemplate.replace('%(ext)s', 'mp3');

  const args = [
    '--no-check-certificate',
    '--no-playlist',
    '--no-warnings',
    '--extract-audio',
    '--audio-format', 'mp3',
    '--audio-quality', '128K',
    '--ffmpeg-location', ffmpegPath,
    '-o', outTemplate,
    videoUrl
  ];

  if (process.env.YT_COOKIES && process.env.YT_COOKIES.trim()) {
    fs.writeFileSync(YT_COOKIES_FILE, process.env.YT_COOKIES.trim());
    args.unshift(YT_COOKIES_FILE);
    args.unshift('--cookies');
  }

  try {
    await new Promise((resolve, reject) => {
      execFile(bin, args, { timeout: 60000, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) {
          const msg = String(stderr || err.message || 'yt-dlp error').split('\n').filter(Boolean).slice(-1).join(' ');
          return reject(new Error(msg.slice(0, 140)));
        }
        resolve(stdout);
      });
    });
    if (!fs.existsSync(expectedMp3)) throw new Error('MP3 output missing');
    const buffer = fs.readFileSync(expectedMp3);
    if (buffer.length < 8192) throw new Error('Empty audio file');
    return buffer;
  } finally {
    try {
      if (fs.existsSync(expectedMp3)) fs.unlinkSync(expectedMp3);
    } catch (_) {}
  }
}

async function searchAndDownload(query) {
  const found = await searchYouTubeNode(query);

  let buffer;
  try {
    buffer = await downloadViaExternalApis(found.url);
  } catch (apiErr) {
    try {
      buffer = await downloadViaYtDlp(found.url);
    } catch (ytErr) {
      throw new Error(`APIs(${apiErr.message}) | YT(${ytErr.message})`);
    }
  }

  return {
    buffer,
    title: found.title,
    artist: found.artist,
    durationRaw: found.durationRaw,
    views: found.views,
    uploadedAt: found.uploadedAt,
    thumbnail: found.thumbnail,
    url: found.url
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
