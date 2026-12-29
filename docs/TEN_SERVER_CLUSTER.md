# Ten-server deployment layout

This change keeps one public dashboard and one pairing page. Server 1 is the control plane. Servers 2–10 are independent WhatsApp worker nodes; each worker owns the sessions assigned to it and runs the bot's message/command, media, and scheduled-message processing for those sessions.

## Server 1 (existing dashboard service)

Keep the existing service and its current persistent volume. Configure:

- `CLUSTER_ROLE=master`
- `SERVER_ID=server-1`
- `SERVER_NAME=Server 1`
- `CLUSTER_TOKEN`: a random secret of at least 32 characters, shared only with workers.
- `WORKERS_JSON`: JSON array containing each worker's stable ID, display name, and HTTPS public URL, for example:
  `[{"id":"server-2","name":"Server 2","url":"https://worker-2.example.up.railway.app"},{"id":"server-3","name":"Server 3","url":"https://worker-3.example.up.railway.app"}]`

Keep the existing `ADMIN_PASSWORD`, `SESSION_SECRET`, and other bot integration variables on Server 1.

## Each worker (Servers 2–10)

Deploy this same repository from the `feature/10-server-cluster` branch. Set:

- `CLUSTER_ROLE=worker`
- `SERVER_ID=server-N` (unique: server-2 through server-10)
- `SERVER_NAME=Server N`
- `CLUSTER_TOKEN`: exactly the same secret as Server 1.
- `SESSION_SECRET`: same stable secret used by Server 1.
- `DB_FILE=/data/store.json`
- `AUTH_DIR=/data/auth`
- `RAILWAY_VOLUME_MOUNT_PATH=/data`
- `MAX_SESSIONS=500`
- `NODE_ENV=production`

Attach a separate persistent volume to every worker at `/data`. Never mount one worker's auth volume on another worker. Each session's Baileys auth files must remain on its owning worker.

Workers must have public HTTPS Railway domains so Server 1 can call their private-token-protected cluster endpoints. Do not share a worker domain with another service.

## Pairing and session ownership

The public pairing page remains `/pair.html` on Server 1. Server 1 checks worker health and current session counts, then sends the new pairing request to the least-loaded online worker. It stores the worker ownership mapping so later status, pairing, logout, and removal requests reach the same worker. Existing Server 2 sessions are discovered and mapped when first accessed.

If a worker is offline, Server 1 does not silently create the session on a different server; it tries another available worker for new pairings. Existing sessions stay owned by their original worker until deliberately migrated.

## Storage

Volumes are independent, not one merged disk. Ten separate 500 MB volumes would provide 5 GB of aggregate capacity across the cluster, but a single WhatsApp session can use only the volume on its owning worker. Monitor and back up each volume separately.

## Important rollout order

1. Back up the existing Server 1 and Server 2 volumes.
2. Deploy and verify the updated code on a non-production test service first.
3. Configure the existing Server 2 as worker `server-2`, preserving its current volume and auth directory.
4. Provision workers 3–10, each with its own volume and HTTPS domain.
5. Set `WORKERS_JSON` on Server 1 and only then switch the production control plane to the new branch.
6. Verify one new pairing, an existing Server 2 session, message commands, media handling, scheduled messages, logout, and recovery after a worker restart before declaring the cluster ready.

Do not delete or recreate existing session volumes during this rollout.
