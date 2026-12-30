# Three-server workload rollout

## Safe first step: stop new pairing allocation on a selected worker

Set `SESSION_ALLOCATION_DISABLED=true` only on the worker that is being reserved for another workload. That worker continues to restore and serve every WhatsApp session already stored on its own volume; it is only excluded from receiving newly paired sessions.

The setting is intentionally opt-in. When it is absent or false, the worker continues accepting new sessions as before.

Do not delete, move, or merge any `/data` volume or WhatsApp auth directory during this stage. Existing session ownership remains local to the server that already stores its credentials.

## Planned responsibilities

- Server 1: dashboard, customer management, pairing coordination.
- Server 2: primary WhatsApp session and command worker.
- Server 3: media/storage workload, while existing WhatsApp sessions remain online until a separately tested migration is available.

This first change is only the safe allocation control. It does not claim that media conversion commands have been moved to Server 3 yet.
