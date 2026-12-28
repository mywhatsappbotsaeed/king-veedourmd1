const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const ffmpegPath = require('ffmpeg-static');
const { toMonospace, box } = require('../font');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const YT_DLP_BIN = path.join(DATA_DIR, 'yt-dlp');
const YT_COOKIES_FILE = path.join(DATA_DIR, 'yt-cookies.txt');

function buildUrl(parts) {
  return parts.join('');
}

function sanitizeFileName(name) {
  return String(name || 'track')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'track';
}

function cleanupTempPrefix(prefix) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    for (const file of fs.readdirSync(DATA_DIR)) {
      if (file.startsWith(prefix)) {
        try { fs.unlinkSync(path.join(DATA_DIR, file)); } catch (_) {}
      }
    }
  } catch (_) {}
}

// Restores proper multi-line Netscape cookie formatting even if Skyhost/Pterodactyl flattened newlines
function prepareCookiesFile(rawCookies) {
  let text = String(rawCookies || '').replace(/\\n/g, '\n').trim();
  if (!text) return null;

  // If the hosting panel flattened all lines onto 1 line, split before each domain entry
  const nonCommentLines = text.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
  if (nonCommentLines.length <= 1) {
    text = text
      .replace(/#\s*Netscape HTTP Cookie File/gi, '')
      .replace(/#\s*https?:\/\/\S+/gi, '')
      .replace(/#\s*This is a generated file!\s*Do not edit\./gi, '')
      .replace(/\s+(\.[a-z0-9.-]+\.[a-z]{2,}\s+(?:TRUE|FALSE)\s+\/)/gi, '\n$1')
      .trim();
    text = `# Netscape HTTP Cookie File\n${text}`;
  } else if (!text.startsWith('# Netscape HTTP Cookie File')) {
    text = `# Netscape HTTP Cookie File\n${text}`;
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(YT_COOKIES_FILE, text + '\n', 'utf8');
  return YT_COOKIES_FILE;
}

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

async function ensureYtDlp() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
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

function execYtDlp(bin, args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 15 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = String(stderr || err.message || 'yt-dlp error')
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(-2)
          .join(' ');
        return reject(new Error(msg.slice(0, 180)));
      }
      resolve(stdout);
    });
  });
}

async function downloadViaYtDlp(videoUrl) {
  const bin = await ensureYtDlp();
  const prefix = `kv_yt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const outTemplate = path.join(DATA_DIR, `${prefix}.%(ext)s`);
  const expectedMp3 = path.join(DATA_DIR, `${prefix}.mp3`);

  const baseArgs = [
    '--no-check-certificate',
    '--no-playlist',
    '--no-warnings',
    '--no-cache-dir',
    '--max-filesize', '25M',
    '--js-runtimes', `node:${process.execPath}`,
    '--extract-audio',
    '--audio-format', 'mp3',
    '--audio-quality', '128K',
    '--ffmpeg-location', ffmpegPath,
    '-o', outTemplate
  ];

  const cookiePath = prepareCookiesFile(process.env.YT_COOKIES);
  if (cookiePath) {
    baseArgs.unshift(cookiePath);
    baseArgs.unshift('--cookies');
  }

  const formatAttempts = [
    ['-f', 'ba/b', videoUrl],
    ['-f', 'best[ext=mp4]/best/worst', videoUrl],
    ['--extractor-args', 'youtube:player_client=web_safari,mweb', '-f', 'b/ba', videoUrl]
  ];

  let lastErr = null;
  try {
    for (const extra of formatAttempts) {
      try {
        await execYtDlp(bin, [...baseArgs, ...extra]);
        if (fs.existsSync(expectedMp3)) {
          const buffer = fs.readFileSync(expectedMp3);
          if (buffer.length >= 8192) return buffer;
        }
      } catch (err) {
        lastErr = err;
        cleanupTempPrefix(prefix);
      }
    }
    throw lastErr || new Error('MP3 conversion failed');
  } finally {
    cleanupTempPrefix(prefix);
  }
}

async function searchAndDownload(query) {
  const found = await searchYouTubeNode(query);
  const buffer = await downloadViaYtDlp(found.url);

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
