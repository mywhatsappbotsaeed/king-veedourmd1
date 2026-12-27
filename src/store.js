// Simple, dependency-free JSON file store.
const fs = require('fs');
const path = require('path');
const DB_FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'store.json');

function defaultSettings() {
  return {
    botName: process.env.BOT_NAME || 'King Veedour MD', ownerName: process.env.OWNER_NAME || 'King Veedour',
    ownerNumber: process.env.OWNER_NUMBER || '', prefix: process.env.PREFIX || '.',
    version: '5.0.0', language: 'en', mode: 'private', maintenance: false, autoReply: false,
    aiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini', loginMaxAttempts: 8, loginWindowMinutes: 15,
    pairCreateLimit: 8, pairCreateWindowMinutes: 60, pairCodeLimit: 6, pairCodeWindowMinutes: 15,
    autoReplyText: 'Thanks for your message, I will get back to you soon.', autoReact: false,
    autoReactEmoji: '⚡', autoRead: false, autoTyping: false, autoViewStatus: false, autoReactStatus: false, welcomeEnabled: false,
    welcomeText: 'Welcome to the group, {user}! 🎉', goodbyeEnabled: false,
    goodbyeText: '{user} has left the group.', antilink: false, botPictureUrl: '', botPicturePath: ''
  };
}
function defaultState() {
  return {
    settings: { ...defaultSettings(), maxSessions: Math.max(1, Math.min(Number(process.env.MAX_SESSIONS) || 50, 500)) },
    sessionSettings: {}, commands: {}, commandPolicies: {}, users: {}, groups: {}, sessions: {}, scheduledJobs: [], logs: [],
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
      state.commandPolicies = parsed.commandPolicies || {};
      state.scheduledJobs = Array.isArray(parsed.scheduledJobs) ? parsed.scheduledJobs : [];
      // Migrate old global automation values into each existing session once.
      for (const id of Object.keys(state.sessions || {})) {
        if (!state.sessionSettings[id]) state.sessionSettings[id] = { ...defaultSettings(), ...Object.fromEntries(Object.keys(defaultSettings()).filter(k => parsed.settings && parsed.settings[k] !== undefined).map(k => [k, parsed.settings[k]])) };
      }
    } else save();
  } catch (err) { console.error('Failed to load store, starting fresh:', err.message); state = defaultState(); }
  return state;
}
function save() { try { fs.mkdirSync(path.dirname(DB_FILE), { recursive: true }); fs.writeFileSync(DB_FILE, JSON.stringify(state, null, 2)); } catch (err) { console.error('Failed to save store:', err.message); } }
function getState() { return state; }
function updateSettings(patch) { state.settings = { ...state.settings, ...patch }; for (const id of Object.keys(state.sessions || {})) { state.sessionSettings[id] = { ...(state.sessionSettings[id] || defaultSettings()) }; for (const key of ['botName', 'ownerName', 'ownerNumber', 'prefix']) if (Object.prototype.hasOwnProperty.call(patch, key)) state.sessionSettings[id][key] = patch[key]; } save(); return state.settings; }
function sessionDefaults() { return { ...defaultSettings(), botName: state.settings.botName, ownerName: state.settings.ownerName, ownerNumber: state.settings.ownerNumber, prefix: state.settings.prefix }; }
function getSessionSettings(id) {
  if (!state.sessionSettings[id]) { state.sessionSettings[id] = sessionDefaults(); save(); }
  return { ...sessionDefaults(), ...state.sessionSettings[id], botName: state.sessionSettings[id].botName || state.settings.botName, ownerName: state.sessionSettings[id].ownerName || state.settings.ownerName, ownerNumber: state.sessionSettings[id].ownerNumber || state.settings.ownerNumber };
}
function updateSessionSettings(id, patch) {
  if (!state.sessions[id]) throw new Error('Unknown WhatsApp session');
  state.sessionSettings[id] = { ...getSessionSettings(id), ...patch }; save(); return getSessionSettings(id);
}
function log(type, message) { state.logs.unshift({ time: Date.now(), type, message }); if (state.logs.length > 2000) state.logs.length = 2000; save(); }
function incCommandCount(name, user) { state.stats.commandsExecuted += 1; if (name) state.stats.commandStats[name] = (state.stats.commandStats[name] || 0) + 1; if (user) state.stats.userStats[user] = (state.stats.userStats[user] || 0) + 1; save(); }
function setCommandEnabled(name, enabled) { state.commands[name] = { ...(state.commands[name] || {}), enabled }; save(); }
function isCommandEnabled(name) { const c = state.commands[name]; return !c || c.enabled !== false; }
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
function backup() { return JSON.stringify(state, null, 2); }
function restore(json) { const parsed = JSON.parse(json); state = { ...defaultState(), ...parsed }; state.stats = { ...defaultState().stats, ...(parsed.stats || {}) }; state.stats.commandStats = state.stats.commandStats || {}; state.stats.userStats = state.stats.userStats || {}; state.sessionSettings = parsed.sessionSettings || {}; state.scheduledJobs = Array.isArray(parsed.scheduledJobs) ? parsed.scheduledJobs : []; save(); }
module.exports = { load, save, getState, updateSettings, getSessionSettings, updateSessionSettings, log, incCommandCount, setCommandEnabled, isCommandEnabled, getUserProfile, updateUserProfile, getCommandPolicy, updateCommandPolicy, addSession, updateSession, removeSession, listSessions, addScheduledJob, removeScheduledJob, removeScheduledJobsForSession, backup, restore };
