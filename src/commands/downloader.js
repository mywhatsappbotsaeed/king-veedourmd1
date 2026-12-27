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

function formatUploadDate(raw) {
  const s = String(raw || '');
  if (/^\d{8}$/.test(s)) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  return s || 'N/A';
}

function sanitizeFileName(name) {
  return String(name || 'track')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'track';
}

// Squichy-style pure Node.js YouTube search (uses Node's built-in SSL certs)
async function searchYouTubeNode(query) {
  const trimmed = query.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return { url: trimmed, title: trimmed, artist: 'YouTube', durationRaw: 'N/A', views: 'N/A', uploadedAt: 'N/A', thumbnail: null };
  }

  const searchUrl = new URL(buildUrl(['https', '://', 'youtube.com', '/results']));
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
    : buildUrl(['https', '://', 'ytimg.com', '/vi/', video.videoId, '/hqdefault.jpg']);

  return {
    url: buildUrl(['https', '://', 'youtube.com', '/watch?v=', video.videoId]),
    title,
    artist,
    durationRaw,
    views,
    uploadedAt,
    thumbnail
  };
}

async function ensureYtDlp() {
  if (fs.existsSync(YT_DLP_BIN) && fs.statSync(YT_DLP_BIN).size > 1_000_000) {
    return YT_DLP_BIN;
  }
  const releaseUrl = buildUrl([
    'https', '://', 'github.com', '/yt-dlp/yt-dlp/releases/latest/download/yt-dlp'
  ]);
  const res = await fetch(releaseUrl, {
    redirect: 'follow',
    headers: { 'User-Agent': 'Mozilla/5.0' }
  });
  if (!res.ok) throw new Error(`Could not fetch yt-dlp (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(YT_DLP_BIN, buf, { mode: 0o755 });
  fs.chmodSync(YT_DLP_BIN, 0o755);
  return YT_DLP_BIN;
}

function runYtDlp(bin, args, timeoutMs = 75000) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 15 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = String(stderr || err.message || 'yt-dlp error')
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(-2)
          .join(' ');
        return reject(new Error(msg.slice(0, 220)));
      }
      resolve(stdout);
    });
  });
}

async function downloadMp3FromUrl(videoUrl) {
  const bin = await ensureYtDlp();
  const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const outTemplate = path.join('/tmp', `kv_yt_${id}.%(ext)s`);
  const expectedMp3 = outTemplate.replace('%(ext)s', 'mp3');

  const args = [
    '--no-check-certificate',
    '--no-playlist',
    '--no-warnings',
    '--geo-bypass',
    '--print-json',
    '--extract-audio',
    '--audio-format', 'mp3',
    '--audio-quality', '128K',
    '--ffmpeg-location', ffmpegPath,
    '--extractor-args', 'youtube:player_client=tv_embedded,web_safari,mweb,android_vr',
    '-o', outTemplate,
    videoUrl
  ];

  if (process.env.YT_COOKIES && process.env.YT_COOKIES.trim()) {
    fs.writeFileSync(YT_COOKIES_FILE, process.env.YT_COOKIES.trim());
    args.unshift(YT_COOKIES_FILE);
    args.unshift('--cookies');
  }

  try {
    const stdout = await runYtDlp(bin, args);
    const jsonLine = String(stdout || '')
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.startsWith('{') && l.endsWith('}'));
    const meta = jsonLine ? JSON.parse(jsonLine) : {};

    if (!fs.existsSync(expectedMp3)) {
      throw new Error('MP3 conversion output missing');
    }
    const buffer = fs.readFileSync(expectedMp3);
    if (buffer.length < 4096) {
      throw new Error('Downloaded audio file was empty');
    }
    return { buffer, meta };
  } finally {
    try {
      if (fs.existsSync(expectedMp3)) fs.unlinkSync(expectedMp3);
    } catch (_) {}
  }
}

async function searchAndDownload(query) {
  const found = await searchYouTubeNode(query);
  const { buffer, meta } = await downloadMp3FromUrl(found.url);

  return {
    buffer,
    title: meta.track || meta.title || found.title,
    artist: meta.artist || meta.creator || meta.uploader || found.artist,
    durationRaw: meta.duration_string || (meta.duration ? formatSeconds(meta.duration) : found.durationRaw),
    views: meta.view_count ? formatViews(meta.view_count) : found.views,
    uploadedAt: meta.upload_date ? formatUploadDate(meta.upload_date) : found.uploadedAt,
    thumbnail: meta.thumbnail || found.thumbnail,
    url: meta.webpage_url || found.url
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
