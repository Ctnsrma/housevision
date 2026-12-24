# ADR-028 — Live collaboration: server-ordered commands, realtime-gateway for presence and push
Status: accepted (2026-12-24). Supersedes the "CRDT (Yjs)" wording in ROADMAP and in HLD 3 and 6 for design edits.

## Context
FR-COL-14 to 19 ask for:
- changes visible to others within seconds (NFR-PERF-08: p95 ≤ 500 ms);
- who is viewing, and their selections;
- convergence without losing anyone's unrelated changes;
- editing through a brief disconnection;
- an undo that reverses only your own actions.

The roadmap named a Yjs CRDT, but a CRDT document would conflict with CLAUDE.md's core rules:
- the design engine decides validity;
- a design changes only through validated, reversible commands;
- layer rights are enforced by design-svc.

With a CRDT, each browser merges edits on its own, so a refused edit would already be applied on other screens and would have to be taken back. The team chose server-ordered commands instead (decision of 2026-12-24).

## Decision
**Edits stay commands to design-svc, which puts them in one order.** A command names the revision it was made on.
- If that revision is the head, it is applied as before.
- If others have saved since, design-svc **rebases** it (`rebase`, `rewind` in the design engine):
  1. It rebuilds the old layout by applying the logged inverses of the missed commands (the last 200 are kept).
  2. It compares what the command changes with what those commands changed, element by element (`diffLayouts` keys such as `room:k1`).
  3. With no overlap, the command is applied to the head and checked as usual; the answer says `rebased: true`.
- The command is judged by what it does both on the old layout and on the head. A stale undo that changes nothing on the old layout but would move someone's room back is therefore refused.
- Overlap, a command that no longer applies, or a revision older than the log gives 409. The browser then reloads and says that someone changed the same thing.

This gives:
- **Convergence (FR-COL-17):** everyone ends with the server's head.
- **No unrelated work lost:** only edits to the same element clash, and the later one is refused visibly, never merged silently.
- **The engine still validates every result,** including combinations, such as two moved rooms that now overlap.

**Undo stays per person (FR-COL-19).**
- The browser's history holds only its own commands, and inverses carry absolute values.
- Other people's changes are applied to the layout without entering that history.
- An undo is an ordinary command, rebased like any other.

**Offline (FR-COL-18).**
- The edit session keeps unsaved commands and retries with backoff, as before.
- When the connection returns they are sent with their old base revision and rebased onto what others did meanwhile.

**Live push (FR-COL-14).**
- After each saved command, design-svc publishes `{ type: 'change', designId, revision, command, actorId, clientId }` on the Redis channel `rt:design:<id>`.
- This does **not** go through the outbox:
  - polling alone (500 ms) would use up the latency budget;
  - the message is temporary, and nothing depends on receiving it.
- Publishing is fire-and-forget and never fails an edit.
- A browser that misses one sees a revision gap and reloads the head.
- Each tab sends a `clientId` with its commands and ignores its own echoes.
- Others apply the command locally when it is the next revision and they have nothing of their own on the way. Otherwise they catch up from the server once their own edits are saved.
- Measured on one machine, Redis to both browsers across two gateway instances takes well under 500 ms. Edits are batched in the browser for up to 750 ms because of the API rate limit (ADR-021), so "within seconds" is met with room to spare. The 500 ms figure counts from the save.

**realtime-gateway (new, port 4009, Redis, no database).**
- A WebSocket at `/realtime`, which the web container proxies on the page's own origin. Frames are defined in `packages/contracts/schemas/realtime.v1.json`.
- **Sign-in and joining:**
  - The first frame is `hello` with the access token. It is never put in the URL, so it stays out of logs.
  - `auth` renews the token before expiry; a socket whose token runs out without renewal is closed with 4401.
  - Scoped (agent) tokens are refused.
  - `join` asks design-svc for the design and project-svc for the caller's role, with the caller's token (ADR-003: no service credentials).
- **Presence (FR-COL-15) and selections (FR-COL-16):**
  - Stored in a Redis hash per design.
  - Every instance refreshes its own entries every 10 s, so the viewers of a crashed instance drop out after 30 s.
  - A change is announced on the design's channel, and each instance sends the list to its own sockets.
  - The web app shows names and role next to each colour, never colour alone.
- **Project events:**
  - Each instance has its own broadcast queue, so it gets every event: member changes, versions, reviews, comments, project state.
  - It forwards them to the sockets of that project, and the page refreshes what they affect.
  - Pushing twice only refreshes twice, so no dedupe table is needed.
  - `member.removed` closes the removed member's rooms at once, with 4403 when nothing else is open (ADR-003). `member.role_changed` updates the role shown.
- **Limits:**
  - 8 KB frames, text only;
  - 20 messages a second per socket (burst 40);
  - 10 sockets per user per instance, 4 designs per socket;
  - slow readers (1 MB buffered) are dropped;
  - WebSocket pings find dead connections.

## Consequences
- design-svc needs `REDIS_URL` for live updates. Without it, edits still save and others see them on reload.
- realtime-gateway holds no durable state; restarting it only makes browsers reconnect.
- **Not done:**
  - **FR-COL-20 item locks (Could).** Layer rights are already enforced on every command by design-svc (FR-COL-13). Clashes are now limited to the same element and are refused, not lost.
  - **A live preview while dragging (before release).** Only saved commands are pushed; selections show where others are working.
- CLAUDE.md still says "CRDT collab" for the one edit path. The edit path is unchanged; what replicates is the command stream, ordered by the server.
