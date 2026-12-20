# __NAME__
See docs/hld/02-services.md for responsibilities and docs/ROADMAP.md for its increment.

- Contract: `packages/contracts/openapi/__NAME__.yaml` (write it before the endpoint).
- Port: __PORT__ (env `PORT`). Health: `GET /healthz`.
- Config: env vars validated in `src/config.ts` (fails fast on startup).

```
npm run dev  -w @housevision/__NAME__     # watch mode
npm test     -w @housevision/__NAME__
docker build -f services/__NAME__/Dockerfile -t housevision/__NAME__ .
```
