const { randomUUID } = require('crypto');
const store = require('./store');

const MAX_DELAY_MS = 24 * 60 * 60 * 1000;
const MAX_PENDING_PER_SESSION = 100;
const RETRY_DELAY_MS = 30 * 1000;
const DELIVERY_LEASE_MS = 60 * 1000;
let interval = null;
const inFlight = new Set();

function scheduleMessage({ sessionId, chatJid, text, runAt }) {
  if (!sessionId || !store.getState().sessions[sessionId]) throw new Error('WhatsApp session is no longer available.');
  if (typeof chatJid !== 'string' || !chatJid || chatJid.length > 200) throw new Error('Invalid chat for scheduled message.');
  if (typeof text !== 'string' || !text.trim() || text.length > 3000) throw new Error('Scheduled message must contain 1–3000 characters.');
  if (!Number.isFinite(runAt) || runAt <= Date.now() || runAt > Date.now() + MAX_DELAY_MS) {
    throw new Error('Scheduled time must be within the next 24 hours.');
  }

  const pending = (store.getState().scheduledJobs || []).filter(job => job.sessionId === sessionId).length;
  if (pending >= MAX_PENDING_PER_SESSION) throw new Error('This WhatsApp session already has 100 pending reminders or timers.');

  return store.addScheduledJob({
    id: randomUUID(),
    sessionId,
    chatJid,
    text: text.trim(),
    runAt,
    createdAt: Date.now(),
    attempts: 0,
    nextAttemptAt: runAt,
    lockedUntil: 0
  });
}

async function processDueJobs(getSocket, now = Date.now()) {
  // Resolve WhatsApp lazily to avoid a startup cycle: whatsapp loads command
  // modules, and command handlers may load this scheduler before whatsapp has
  // finished exporting getSocket.
  const getSocketForSession = getSocket || require('./whatsapp').getSocket;
  const jobs = [...(store.getState().scheduledJobs || [])]
    .filter(job => job.runAt <= now && (job.nextAttemptAt || job.runAt) <= now && (job.lockedUntil || 0) <= now)
    .slice(0, 20);

  for (const job of jobs) {
    if (inFlight.has(job.id)) continue;
    const sock = getSocketForSession(job.sessionId);
    if (!sock || !sock.user) continue;

    inFlight.add(job.id);
    const current = (store.getState().scheduledJobs || []).find(item => item.id === job.id);
    if (!current) {
      inFlight.delete(job.id);
      continue;
    }
    current.lockedUntil = now + DELIVERY_LEASE_MS;
    store.save();

    try {
      await sock.sendMessage(job.chatJid, { text: job.text });
      store.removeScheduledJob(job.id);
      store.log('scheduler', 'Delivered scheduled message ' + job.id + ' for session ' + job.sessionId);
    } catch (err) {
      const latest = (store.getState().scheduledJobs || []).find(item => item.id === job.id);
      if (latest) {
        latest.attempts = (latest.attempts || 0) + 1;
        latest.lockedUntil = 0;
        latest.nextAttemptAt = Date.now() + RETRY_DELAY_MS;
        if (latest.attempts >= 20 || Date.now() - latest.runAt > 24 * 60 * 60 * 1000) {
          store.removeScheduledJob(job.id);
          store.log('error', 'Scheduled message ' + job.id + ' expired after repeated delivery failures: ' + err.message);
        } else {
          store.save();
          store.log('error', 'Scheduled message ' + job.id + ' delivery failed; retry scheduled: ' + err.message);
        }
      }
    } finally {
      inFlight.delete(job.id);
    }
  }
}

function start() {
  if (interval) return;
  interval = setInterval(() => processDueJobs().catch(err => store.log('error', 'Scheduler error: ' + err.message)), 5000);
  interval.unref?.();
  processDueJobs().catch(err => store.log('error', 'Scheduler startup error: ' + err.message));
}

function stop() {
  if (interval) clearInterval(interval);
  interval = null;
}

module.exports = { scheduleMessage, processDueJobs, start, stop };
