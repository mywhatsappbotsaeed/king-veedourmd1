# King Veedour MD 👑

A real, working WhatsApp bot with phone-number pairing, a web dashboard, and a small
command manager — built with [Baileys](https://github.com/WhiskeySockets/Baileys),
Express and plain HTML/JS.

## What this actually is (read this first)

This is a genuine, runnable bot — not a mockup. Everything in the dashboard (uptime,
WhatsApp status, command counts, logs) comes from the real server process, and the
pairing code comes directly from WhatsApp via Baileys.

What it is **not**: a 2000+ command bot, or a "hijack/crash/kill group" tool. Those
features either aren't real things a WhatsApp bot can safely do, or are used to attack
groups and accounts — I won't build that part. What's here is a solid, honest set of
~24 working commands, organized so you can add more yourself over time.

### Included commands
- **General:** `.ping` `.alive` `.runtime` `.owner` `.prefix` `.setprefix` `.menu` `.help`
- **Automation (per-session WhatsApp controls):** `.autoreply on|off` `.autoreact on|off` `.autoread on|off` `.autotyping on|off` `.welcome on|off` `.goodbye on|off` `.antilink on|off`
- **Group:** `.groupinfo` `.admins` `.tagall` `.promote` `.demote` `.welcome` `.goodbye` `.antilink`
- **Media:** `.sticker` `.toimg` `.vv` (reveal a replied view-once photo/video)
- **Downloader:** `.play <song name>` (searches YouTube, sends the audio)

### Private automation settings per WhatsApp session
Every paired number has its own saved automation preferences. Commands such as `.autoreply on`, `.autoreact off`, `.autoread on`, `.autotyping on`, `.welcome on`, `.goodbye off`, and `.antilink on` change only the WhatsApp session that received the command. A different paired number keeps its own settings unchanged. Settings are persisted separately per session across restarts. The paired account can manage its own settings from WhatsApp; no global automation switch is used.

### Multi-pairing — pairing code only
This isn't locked to one WhatsApp number. The pairing page (`/pair.html`) can be used
by anyone, as many times as allowed by the owner — each time, it opens a brand new, independent
WhatsApp connection ("session"). So you (and anyone you share the pairing link with)
can each link your own number, and all of them run the exact same bot and command set
side by side. Pairing is by WhatsApp phone-number pairing code only; the web UI does not offer a QR-code flow. The owner dashboard's "WhatsApp Connections" page lists every paired
number with its live status, and lets you log out or fully remove any of them.

### Dashboard
- Owner login (username/password you set via env vars)
- Live overview: how many numbers are connected, uptime, command counts, memory/CPU — all real
- WhatsApp pairing page (public — phone-number pairing code, no QR, supports multiple numbers)
- WhatsApp Connections page (owner-only): every paired number, its status, log out / remove
- Command manager (command availability is shared; automation preferences are private to each WhatsApp session)
- Settings (bot identity, menu picture upload, and configurable session capacity from 1–500). Automation toggles are controlled inside each WhatsApp session.
- Logs (connections, pairing, commands run, errors)
- Backup/restore (downloads/restores your settings as JSON — WhatsApp sessions are
  never included in this file, on purpose — re-pair each number separately after a restore)

---

## 1. Run it locally first

```bash
npm install
cp .env.example .env
# edit .env: set ADMIN_PASSWORD, SESSION_SECRET, OWNER_NUMBER at minimum
npm start
```

Open `http://localhost:3000/pair.html` to pair WhatsApp, and
`http://localhost:3000` to log into the dashboard.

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
   | `ADMIN_USERNAME` | your choice |
   | `ADMIN_PASSWORD` | a strong password — don't reuse this anywhere else |
   | `SESSION_SECRET` | a long random string |
   | `BOT_NAME` | King Veedour MD |
   | `OWNER_NAME` | your name |
   | `OWNER_NUMBER` | your WhatsApp number, digits only, with country code |
   | `PREFIX` | `.` |
   | `AUTH_DIR` | `/data/auth` |
   | `DB_FILE` | `/data/store.json` |

5. Deploy. Railway will give you a public URL like `https://<something>.up.railway.app`.
   That's your real dashboard URL — bookmark it.
6. Visit `https://<your-url>/pair.html`, enter your WhatsApp number, press
   **GENERATE PAIRING CODE**. WhatsApp will prompt you on your phone to link a device —
   enter the code shown on the page there.
7. Once linked, the pairing page shows **CONNECTED** and the bot is live. Log into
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

## Adding more commands

Open `src/commands/general.js` (or `group.js` / `media.js` / `downloader.js`) and add
a new `register('name', { category, description, handler })` block — it will show up
in `.menu` and the dashboard's command manager automatically.
