function canAcceptNewSessions(server) {
  if (!server || server.online !== true || server.acceptsNewSessions === false) return false;
  const active = Math.max(0, Number(server.totalSessions) || 0);
  const reserved = Math.max(0, Number(server.reservedSessions) || 0);
  const capacity = Math.max(0, Number(server.maxSessions) || 0);
  return active + reserved < capacity;
}

module.exports = { canAcceptNewSessions };
