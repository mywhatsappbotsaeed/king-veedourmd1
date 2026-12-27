const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const play = require('play-dl');
const ffmpegPath = require('ffmpeg-static');
const ffmpeg = require('fluent-ffmpeg');
const { toMonospace, box } = require('../font');

ffmpeg.setFfmpegPath(ffmpegPath);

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
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function sanitizeFileName(name) {
  return String(name || 'track')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'track';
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

function runYtDlp(bin, args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = String(stderr || err.message || 'yt-dlp error').split('\n').filter(Boolean).slice(-2).join(' ');
        return reject(new Error(msg.slice(0, 180)));
      }
      resolve(stdout);
    });
  });
}

// Strategy 1: Official standalone yt-dlp binary + ffmpeg-static (Full YouTube Audio)
async function downloadViaYtDlp(videoUrl) {
  const bin = await ensureYtDlp();
  const outTemplate = path.join('/tmp', `kv_audio_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.%(ext)s`);
  const expectedMp3 = outTemplate.replace('%(ext)s', 'mp3');

  const args = [
    '--no-playlist',
    '--no-warnings',
    '--extract-audio',
    '--audio-format', 'mp3',
    '--audio-quality', '128K',
    '--ffmpeg-location', ffmpegPath,
    '--extractor-args', 'youtube:player_client=tv_embedded,web_safari,mweb',
    '-o', outTemplate,
    videoUrl
  ];

  if (process.env.YT_COOKIES && process.env.YT_COOKIES.trim()) {
    fs.writeFileSync(YT_COOKIES_FILE, process.env.YT_COOKIES.trim());
    args.unshift(YT_COOKIES_FILE);
    args.unshift('--cookies');
  }

  try {
    await runYtDlp(bin, args);
    if (!fs.existsSync(expectedMp3)) throw new Error('MP3 output missing');
    const buffer = fs.readFileSync(expectedMp3);
    if (buffer.length < 4096) throw new Error('Empty MP3 file');
    return buffer;
  } finally {
    try {
      if (fs.existsSync(expectedMp3)) fs.unlinkSync(expectedMp3);
    } catch (_) {}
  }
}

// Strategy 2: Official Audius Open Music API (Full Songs, Keyless, No IP Block)
async function downloadViaAudius(query) {
  const searchUrl = new URL(buildUrl(['https', '://', 'api.audius.co', '/v1/tracks/search']));
  searchUrl.searchParams.set('query', query);
  searchUrl.searchParams.set('app_name', 'KingVeedourMD');

  const res = await fetch(searchUrl.toString(), {
    headers: { 'Accept': 'application/json', 'User-Agent': 'KingVeedourMD/5.0' }
  });
  if (!res.ok) throw new Error(`Audius HTTP ${res.status}`);
  const json = await res.json();
  const tracks = Array.isArray(json?.data) ? json.data : [];
  const track = tracks.find((t) => t && t.id && t.is_streamable !== false);
  if (!track) throw new Error('No streamable track on Audius');

  const streamUrl = new URL(buildUrl(['https', '://', 'api.audius.co', `/v1/tracks/${encodeURIComponent(track.id)}/stream`]));
  streamUrl.searchParams.set('app_name', 'KingVeedourMD');

  const audioRes = await fetch(streamUrl.toString(), {
    redirect: 'follow',
    headers: { 'User-Agent': 'KingVeedourMD/5.0' }
  });
  if (!audioRes.ok) throw new Error(`Audius stream ${audioRes.status}`);
  const buffer = Buffer.from(await audioRes.arrayBuffer());
  if (buffer.length < 4096) throw new Error('Empty Audius audio');

  const art = track.artwork || {};
  const thumbnail = art['1000x1000'] || art['480x480'] || art['150x150'] || null;
  const permalink = track.permalink
    ? buildUrl(['https', '://', 'audius.co', track.permalink])
    : buildUrl(['https', '://', 'audius.co']);

  return {
    buffer,
    title: track.title || query,
    artist: track.user?.name || track.user?.handle || 'Unknown Artist',
    durationRaw: formatSeconds(track.duration),
    views: formatViews(track.play_count),
    uploadedAt: track.release_date ? String(track.release_date).slice(0, 10) : 'N/A',
    thumbnail,
    url: permalink
  };
}

async function searchAndDownload(query) {
  let ytInfo = null;
  try {
    const results = await play.search(query, { limit: 1, source: { youtube: 'video' } });
    if (Array.isArray(results) && results[0]?.url) ytInfo = results[0];
  } catch (_) {}

  let ytErrMsg = 'No YouTube search result';
  if (ytInfo) {
    try {
      const buffer = await downloadViaYtDlp(ytInfo.url);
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
    } catch (err) {
      ytErrMsg = err.message;
    }
  }

  try {
    return await downloadViaAudius(query);
  } catch (audiusErr) {
    throw new Error(`YT: ${ytErrMsg} | Audius: ${audiusErr.message}`);
  }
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
