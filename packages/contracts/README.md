# @housevision/contracts
Contracts first: every event and service API is defined here before it is implemented (see ADR-005).

## Events (`events/`)
- `envelope.json` — HLD 4 envelope: `id` (uuid, dedupe key), `type` (routing key), `version`, `occurredAt` (UTC, ends in `Z`), `producer`, `correlationId`, `actor?`, `data`.
- `<type>.v<N>.json` — JSON Schema (2020-12) for `data` of each event in HLD 4. Payloads are closed (`additionalProperties: false`).
- Changing a payload: additive optional fields may stay in the same version; anything else adds a new `vN+1` file.
- The generation job carries its whole engine input (`generation.requested.input`), and the results carry scores, labels, provenance and an explanation (`generation.completed`, `generation.failed`). See ADR-014.

```ts
import { createEvent, validateEvent } from '@housevision/contracts';
const evt = createEvent({ type: 'project.created', producer: 'project-svc', correlationId, data: { projectId, ownerId, region } });
validateEvent(incoming); // { ok: true } | { ok: false, errors }
```

## APIs (`openapi/`)
`common.yaml` holds shared pieces (RFC 7807 `Problem`, `X-Correlation-Id`, `Idempotency-Key`, cursor pagination, `/healthz`). One stub per service as it comes online; Increment 1: identity, project, site, design.

## Documents (`schemas/`)
- `layout.v1.json`: the layout document (design-engine `types.ts`). A bathroom's optional `attachedTo` names its bedroom.
- `command.v1.json`: the edit commands, the one edit path (ADR-012).
- `realtime.v1.json`: realtime-gateway's WebSocket frames, and the live change design-svc publishes on Redis (ADR-028). `validateRealtime('client' | 'server' | 'liveChange', msg)`.
- These check shape only. Whether a design is valid is decided by the design-engine.
- `validateLayoutDocument(doc)` and `validateCommand(cmd)` return the same result shape as `validateEvent`.

## Tests
`npm test -w @housevision/contracts` — checks the catalog matches HLD 4, sample valid/invalid events, and that every OpenAPI `$ref` resolves.
