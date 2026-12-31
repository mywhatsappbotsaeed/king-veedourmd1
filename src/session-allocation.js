function canAcceptNewSessions(server) {
  if (!server || server.online !== true || server.acceptsNewSessions === false) return false;
  // Keep new WhatsApp sessions off workers whose persistent volumes are full.
  // Existing sessions stay on their current server and are never moved or removed.
  if (server.storage && (
    (Number.isFinite(Number(server.storage.freeMB)) && Number(server.storage.freeMB) <= 20) ||
    (Number.isFinite(Number(server.storage.percentUsed)) && Number(server.storage.percentUsed) >= 95)
  )) return false;
  const active = Math.max(0, Number(server.totalSessions) || 0);
  const reserved = Math.max(0, Number(server.reservedSessions) || 0);
  const capacity = Math.max(0, Number(server.maxSessions) || 0);
  return active + reserved < capacity;
}

module.exports = { canAcceptNewSessions };
