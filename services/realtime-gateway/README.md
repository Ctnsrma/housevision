# realtime-gateway
Live collaboration on a design: who is viewing, what they selected, and each change as it is saved (FR-COL-14..16). Port 4009, WebSocket at `/realtime`. Frames: `packages/contracts/schemas/realtime.v1.json`. Decision: ADR-028.

Edits never travel here. They are commands to design-svc, which orders them, rebases a stale one when it touches other elements, and publishes each saved one on Redis (`rt:design:<designId>`). This service passes those on to the people watching.

| Frame (browser → gateway) | What it does |
|---|---|
| `hello { token }` | Must be first, within 10 s. The access token travels in the frame, never the URL |
| `auth { token }` | Renews the token before it expires (the socket closes with 4401 when it runs out) |
| `join { designId }` / `leave` | Watch a design: design-svc gives the project, project-svc the caller's role, both read with the caller's token |
| `select { designId, selection, floor }` | Shows the others what is selected here |
| `ping` | `pong` |

The gateway sends `ready`, `joined`, `presence` (viewers with role and selection), `change` (from design-svc), `event` (project events to refresh for), `notification` (the user's unread count) and `error`.

`notification { unread }` goes to every signed-in socket of that user, whether or not it watches a design. notification-svc publishes it on Redis `rt:user:<userId>` (ADR-029); the web app keeps one socket open while signed in for it.

Rules worth knowing:
- **Presence** is a Redis hash per design, shared by all instances. Each instance refreshes its own viewers every 10 s, and stale ones drop out after `PRESENCE_TTL_S` (30 s).
- **Project events** (members, versions, reviews, comments, project state) come from the broker on a private queue per instance (`broadcast`).
  - `member.removed` closes the removed member's rooms at once, with close code 4403 when nothing else is open (ADR-003).
  - `member.role_changed` updates the role shown.
- **Limits:**
  - 8 KB text frames;
  - 20 messages a second per socket;
  - `MAX_CONNECTIONS_PER_USER` (10) per instance, 4 designs per socket;
  - a socket buffering over 1 MB is dropped.
  - Scoped (agent) tokens are refused.
- **Close codes:** 4401 sign in again, 4403 access removed, 4400 bad frame, 4429 too many, 4408 too slow; the web app reconnects on anything else.
- **No durable state.** A restart only makes browsers reconnect and join again.

| Env | Default |
|---|---|
| `REDIS_URL` | required |
| `AMQP_URL` | unset = project events are not pushed |
| `JWKS_URL`, `PROJECT_URL`, `DESIGN_URL` | localhost services |
| `PRESENCE_TTL_S` / `MAX_CONNECTIONS_PER_USER` | 30 / 10 |

```
npm test -w @housevision/realtime-gateway      # TEST_REDIS_URL adds two instances over real Redis and WebSockets
docker compose -f infra/docker-compose.yml --profile services up --build realtime-gateway
```
