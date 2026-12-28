// Simple, dependency-free JSON file store.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const DB_FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'store.json');

function defaultSettings() {
  return {
    botName: process.env.BOT_NAME || 'King Veedour MD', menuFooter: '🤖 {botName} 👑 • {prefix}menu', ownerName: process.env.OWNER_NAME || 'King Veedour',
    ownerNumber: process.env.OWNER_NUMBER || '', prefix: process.env.PREFIX || '.',
    version: '5.0.0', language: 'en', mode: 'public', maintenance: false, autoReply: false,
    aiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini', loginMaxAttempts: 8, loginWindowMinutes: 15,
    pairCreateLimit: 8, pairCreateWindowMinutes: 60, pairCodeLimit: 6, pairCodeWindowMinutes: 15,
    autoReplyText: 'Thanks for your message, I will get back to you soon.', autoReact: false,
    autoReactEmoji: '⚡', autoRead: false, autoTyping: false, autoViewStatus: false, autoReactStatus: false, alwaysOnline: false, welcomeEnabled: false,
    welcomeText: 'Welcome to the group, {user}! 🎉', goodbyeEnabled: false,
    goodbyeText: '{user} has left the group.', antilink: false, botPictureUrl: '', botPicturePath: ''
  };
}
function defaultState() {
  return {
    settings: { ...defaultSettings(), maxSessions: Math.max(1, Math.min(Number(process.env.MAX_SESSIONS) || 50, 500)) },
    sessionSettings: {}, commands: {}, commandPolicies: {}, users: {}, secrets: {}, groups: {}, sessions: {}, scheduledJobs: [], logs: [],
    stats: { startedAt: Date.now(), commandsExecuted: 0, commandStats: {}, userStats: {} }
  };
}
let state = defaultState();
function load() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      state = { ...defaultState(), ...parsed };
      state.settings = { ...defaultState().settings, ...(parsed.settings || {}) };
      state.stats = { ...defaultState().stats, ...(parsed.stats || {}) };
      state.stats.commandStats = state.stats.commandStats || {};
      state.stats.userStats = state.stats.userStats || {};
      state.sessionSettings = parsed.sessionSettings || {};
      state.users = parsed.users || {};
      state.secrets = parsed.secrets || {};
      state.commandPolicies = parsed.commandPolicies || {};
      state.scheduledJobs = Array.isArray(parsed.scheduledJobs) ? parsed.scheduledJobs : [];
      // Keep the persistent dashboard log history bounded to prevent unbounded disk growth.
      if (Array.isArray(state.logs) && state.logs.length > 200) {
        state.logs.length = 200;
        save();
      }
      // Migrate old global automation values into each existing session once.
      for (const id of Object.keys(state.sessions || {})) {
        if (!state.sessionSettings[id]) state.sessionSettings[id] = { ...defaultSettings(), ...Object.fromEntries(Object.keys(defaultSettings()).filter(k => parsed.settings && parsed.settings[k] !== undefined).map(k => [k, parsed.settings[k]])) };
      }
    } else save();
  } catch (err) {
    console.error('Failed to load store, starting fresh:', err.message);
    state = defaultState();
    // The JSON index is already unreadable (often a previous ENOSPC partial write).
    // Remove only this disposable index so a fresh compact one can be written;
    // WhatsApp auth directories are separate and are never touched here.
    try { if (fs.existsSync(DB_FILE)) fs.unlinkSync(DB_FILE); } catch (cleanupErr) {
      console.error('Could not remove corrupted store index:', cleanupErr.message);
    }
    save();
  }
  return state;
}
function save() { try { fs.mkdirSync(path.dirname(DB_FILE), { recursive: true }); const tmp = DB_FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(state)); fs.renameSync(tmp, DB_FILE); } catch (err) { try { if (fs.existsSync(DB_FILE + '.tmp')) fs.unlinkSync(DB_FILE + '.tmp'); } catch (_) {} console.error('Failed to save store:', err.message); } }
function getState() { return state; }
function updateSettings(patch) { state.settings = { ...state.settings, ...patch }; for (const id of Object.keys(state.sessions || {})) { state.sessionSettings[id] = { ...(state.sessionSettings[id] || defaultSettings()) }; for (const key of ['botName', 'ownerName', 'ownerNumber', 'prefix', 'mode']) if (Object.prototype.hasOwnProperty.call(patch, key)) state.sessionSettings[id][key] = patch[key]; } save(); return state.settings; }
function sessionDefaults() { return { ...defaultSettings(), botName: state.settings.botName, ownerName: state.settings.ownerName, ownerNumber: state.settings.ownerNumber, prefix: state.settings.prefix }; }
function getSessionSettings(id) {
  if (!state.sessionSettings[id]) { state.sessionSettings[id] = sessionDefaults(); save(); }
  return { ...sessionDefaults(), ...state.sessionSettings[id], botName: state.sessionSettings[id].botName || state.settings.botName, ownerName: state.sessionSettings[id].ownerName || state.settings.ownerName, ownerNumber: state.sessionSettings[id].ownerNumber || state.settings.ownerNumber };
}
function updateSessionSettings(id, patch) {
  if (!state.sessions[id]) throw new Error('Unknown WhatsApp session');
  state.sessionSettings[id] = { ...getSessionSettings(id), ...patch }; save(); return getSessionSettings(id);
}
function log(type, message) { state.logs.unshift({ time: Date.now(), type, message: String(message).slice(0, 1000) }); if (state.logs.length > 200) state.logs.length = 200; save(); }
function clearLogs() { const count = Array.isArray(state.logs) ? state.logs.length : 0; state.logs = []; save(); return count; }
function incCommandCount(name, user) { state.stats.commandsExecuted += 1; if (name) state.stats.commandStats[name] = (state.stats.commandStats[name] || 0) + 1; if (user) state.stats.userStats[user] = (state.stats.userStats[user] || 0) + 1; save(); }
function setCommandEnabled(name, enabled) { state.commands[name] = { ...(state.commands[name] || {}), enabled }; save(); }
function isCommandEnabled(name) { const c = state.commands[name]; return !c || c.enabled !== false; }
function setSecret(name, value, masterKey) {
  if (typeof masterKey !== 'string' || masterKey.length < 32) throw new Error('A stable SESSION_SECRET of at least 32 characters is required to encrypt integration credentials.');
  if (typeof value !== 'string' || !value || value.length > 1000) throw new Error('Secret value must contain 1–1000 characters.');
  const key = crypto.createHash('sha256').update(masterKey).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  state.secrets[name] = { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') };
  save();
}
function getSecret(name, masterKey) {
  const record = state.secrets?.[name];
  if (!record || typeof masterKey !== 'string' || masterKey.length < 32) return null;
  try {
    const key = crypto.createHash('sha256').update(masterKey).digest();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(record.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(record.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(record.ciphertext, 'base64')), decipher.final()]).toString('utf8');
  } catch (_) { return null; }
}
function deleteSecret(name) {
  if (state.secrets && Object.prototype.hasOwnProperty.call(state.secrets, name)) {
    delete state.secrets[name];
    save();
  }
}
function getUserProfile(userId) {
  return { role: 'member', banned: false, premiumUntil: 0, dailyLimit: 0, ...(state.users[userId] || {}) };
}
function updateUserProfile(userId, patch) {
  state.users[userId] = { ...getUserProfile(userId), ...patch, updatedAt: Date.now() };
  save();
  return getUserProfile(userId);
}
function getCommandPolicy(name) {
  return { allowedRoles: ['member', 'premium', 'admin'], cooldownSeconds: 0, ...(state.commandPolicies[name] || {}) };
}
function updateCommandPolicy(name, patch) {
  state.commandPolicies[name] = { ...getCommandPolicy(name), ...patch, updatedAt: Date.now() };
  save();
  return getCommandPolicy(name);
}
function addSession(id, meta) { state.sessions[id] = meta; state.sessionSettings[id] = sessionDefaults(); save(); }
function updateSession(id, patch) { state.sessions[id] = { ...(state.sessions[id] || {}), ...patch }; save(); }
function removeSession(id) { delete state.sessions[id]; delete state.sessionSettings[id]; removeScheduledJobsForSession(id); save(); }
function listSessions() { return Object.values(state.sessions); }
function addScheduledJob(job) { state.scheduledJobs = Array.isArray(state.scheduledJobs) ? state.scheduledJobs : []; state.scheduledJobs.push(job); save(); return job; }
function removeScheduledJob(id) { state.scheduledJobs = (state.scheduledJobs || []).filter(job => job.id !== id); save(); }
function removeScheduledJobsForSession(sessionId) { state.scheduledJobs = (state.scheduledJobs || []).filter(job => job.sessionId !== sessionId); save(); }
function backup() { return JSON.stringify({ ...state, secrets: {} }, null, 2); }
function restore(json) { const parsed = JSON.parse(json); const existingSecrets = state.secrets || {}; state = { ...defaultState(), ...parsed, secrets: existingSecrets }; state.stats = { ...defaultState().stats, ...(parsed.stats || {}) }; state.stats.commandStats = state.stats.commandStats || {}; state.stats.userStats = state.stats.userStats || {}; state.sessionSettings = parsed.sessionSettings || {}; state.scheduledJobs = Array.isArray(parsed.scheduledJobs) ? parsed.scheduledJobs : []; save(); }
module.exports = { load, save, getState, updateSettings, getSessionSettings, updateSessionSettings, log, incCommandCount, setCommandEnabled, isCommandEnabled, getUserProfile, updateUserProfile, getCommandPolicy, updateCommandPolicy, setSecret, getSecret, deleteSecret, addSession, updateSession, removeSession, listSessions, addScheduledJob, removeScheduledJob, removeScheduledJobsForSession, clearLogs, backup, restore };
