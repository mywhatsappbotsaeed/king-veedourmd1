# King Veedour MD 👑

A real, working WhatsApp bot with phone-number pairing, a web dashboard, and a small
command manager — built with [Baileys](https://github.com/WhiskeySockets/Baileys),
Express and plain HTML/JS.

## What this actually is

This is a runnable WhatsApp bot built with Baileys, Express and a real owner dashboard. The command registry contains implemented handlers rather than menu-only labels. The expanded branch adds group moderation, media processing, AI/provider integrations, status tools and usage tracking.

**Important:** this repository's package version remains `5.0.0`. It is not an independently verified copy of a separate `King Veedour V7.6.9` release, and it does not yet implement every item from the 202-command menu supplied in the project request. Commands requiring third-party credentials explain which environment variable is missing instead of pretending to work.

### Implemented command areas
- **General and owner:** ping/alive/runtime/menu/help, prefix and mode controls, maintenance, command enable/disable, backup, session and system information, owner profile status.
- **Information and activity:** time/date/day, command lists and statistics, per-user rank/level, memory/disk information, message metadata, profile pictures and update checks.
- **Group management:** group information, admins/members, tagging, promote/demote, kick/add/delete, mute/unmute, names/descriptions, invite links, polls, rules, warnings, ban/unban, lockdown, pin/unpin, media lock, slow mode, anti-link, anti-spam, anti-tag and blocked-word filters.
- **Media and stickers:** sticker/image conversion, text stickers, image blur/crop/rotate/flip/mirror/pixelation/enhancement/colour adjustment, colour palette, QR codes, video-to-audio/MP4/GIF conversion, video metadata, text-to-speech, audio transcription and status save/reply/reaction tools.
- **Tools and fun:** calculator, password generation, weather, definitions, URL shortening, translation, reminders, timers, news, movie search, text formatting, summaries, quotes, jokes, trivia, stories and more.
- **Support:** reports, feedback and bug reports are saved to dashboard logs and optionally forwarded to the configured owner.

### Optional provider integrations
- `OPENAI_API_KEY` and optional `OPENAI_MODEL` enable `.ai`, `.explain`, `.tts` and `.transcribe`.
- `LIBRETRANSLATE_URL` enables `.translate` using a LibreTranslate-compatible server.
- `NEWS_API_KEY` enables `.news`.
- `TMDB_API_KEY` enables `.movie`.
- `SCREENSHOT_API_KEY` enables `.screenshot` for public websites only.
- `.weather`, `.define` and `.shorten` use public services and do not require a key.
- `.remind` and `.timer` are persisted to the bot data store and are retried when the matching WhatsApp session reconnects. Pending jobs are removed when that session is logged out or removed.

### Runtime requirement

Use Node.js `22.18.0` or newer, matching the Docker image and CI runtime.

### Multi-pairing — pairing code only
This isn't locked to one WhatsApp number. The pairing page (`/pair.html`) can be used
by anyone, as many times as allowed by the owner — each time, it opens a brand new, independent
WhatsApp connection ("session"). So you (and anyone you share the pairing link with)
can each link your own number, and all of them run the exact same bot and command set
side by side. Pairing is by WhatsApp phone-number pairing code only; the web UI does not offer a QR-code flow. The owner dashboard's "WhatsApp Connections" page lists every paired
number with its live status, and lets you log out or fully remove any of them.

### Dashboard
- Owner login (password-only; set ADMIN_PASSWORD via environment variables)
- Live overview: how many numbers are connected, uptime, command counts, memory/CPU — all real
- WhatsApp pairing page (public — phone-number pairing code, no QR, supports multiple numbers)
- WhatsApp Connections page (owner-only): every paired number, its status, log out / remove
- Command manager with per-command role permissions and per-user cooldown policies.
- User access manager: member/admin/premium roles, premium expiry, daily command limits, bans and account notes.
- Group manager: group rules, anti-link, anti-spam, anti-tag, blocked-word filters, approved domains, media lock and slow mode.
- AI & integrations: configure the OpenAI model and securely store an OpenAI key encrypted at rest; view whether optional LibreTranslate, NewsAPI, TMDB and ScreenshotOne integrations are configured.
- Security centre: configurable login/pairing rate limits, session capacity and audit trail.
- Built-in module inventory showing command categories and enabled command counts. Arbitrary third-party packages are not installed from the dashboard.
- Settings (bot identity, menu picture upload, and configurable session capacity from 1–500). Automation toggles are controlled inside each WhatsApp session.
- Logs (connections, pairing, commands run, errors and administrative changes).
- Backup/restore (downloads/restores bot configuration and user/group/command policies as JSON; encrypted integration secrets are intentionally excluded from backups and preserved locally during restore. WhatsApp sessions are never included — re-pair each number separately after a restore).

---

## 1. Run it locally first

```bash
npm install
cp .env.example .env
# edit .env: set ADMIN_PASSWORD, SESSION_SECRET, OWNER_NUMBER at minimum
npm start
```

Open `http://localhost:3000/pair.html` to pair WhatsApp, and
`http://localhost:3000` to log into the dashboard with your admin password.

## 2. Push to GitHub

```bash
git init
git add .
git commit -m "King Veedour MD v5.0.0"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

## 3. Deploy on Railway

1. Railway → **New Project** → **Deploy from GitHub repo** → pick this repo.
2. Railway detects the `Dockerfile` and builds it automatically.
3. **Add a Volume** (Railway → your service → Settings → Volumes), mount it at `/data`.
   This is what keeps your WhatsApp session and settings alive across restarts/deploys
   — without it, you'd have to re-pair every time Railway redeploys.
4. Set these **environment variables** on the service:

   | Variable | Value |
   |---|---|
      | `ADMIN_PASSWORD` | a strong password of at least 12 characters — don't reuse it anywhere else |
   | `SESSION_SECRET` | a private random string of at least 32 characters |
   | `BOT_NAME` | King Veedour MD |
   | `OWNER_NAME` | your name |
   | `OWNER_NUMBER` | your WhatsApp number, digits only, with country code |
   | `PREFIX` | `.` |
   | `AUTH_DIR` | `/data/auth` |
   | `DB_FILE` | `/data/store.json` |

5. Set `ADMIN_PASSWORD` to a unique password of at least 12 characters and `SESSION_SECRET` to at least 32 random characters. The dashboard uses password-only login; no username is needed.\n6. Deploy. Railway will give you a public URL like `https://<something>.up.railway.app`.
   That's your real dashboard URL — bookmark it.
7. Visit `https://<your-url>/pair.html`, enter your WhatsApp number, press
   **GENERATE PAIRING CODE**. WhatsApp will prompt you on your phone to link a device —
   enter the code shown on the page there.
8. Once linked, the pairing page shows **CONNECTED** and the bot is live. Log into
   `https://<your-url>` with your admin credentials to manage it.

### A couple of things to be upfront about
- Railway's free tier sleeps/limits usage; for a bot that must stay online 24/7 you'll
  likely want a paid Railway plan (or a small VPS with PM2, which this same code also
  runs on unmodified).
- WhatsApp can rate-limit or ban numbers that behave like spam bots (mass messaging,
  aggressive auto-reply in groups, etc.) — that risk is inherent to any Baileys-based
  bot, not something a dashboard setting can turn off.
- I can't click through Railway's UI for you from here, but every step above is exact
  and in order — ping me if any step errors and I'll help you fix it.



### Advanced admin controls

The owner dashboard also supports user roles and bans, premium access windows, command role policies and cooldowns, per-group moderation settings, security rate limits, audit history, and a built-in module/integration inventory. Owner-only commands remain protected by the bot's owner-number checks regardless of role settings. OpenAI keys entered in the dashboard are encrypted with AES-256-GCM using the configured `SESSION_SECRET`; never change that secret after storing a key unless you first move or re-enter the integration key. Secret values are never returned to the browser and are excluded from configuration backups. Other provider credentials remain environment variables.

## Adding more commands

Open `src/commands/general.js` (or `group.js` / `media.js` / `downloader.js`) and add
a new `register('name', { category, description, handler })` block — it will show up
in `.menu` and the dashboard's command manager automatically.
