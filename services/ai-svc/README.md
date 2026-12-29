# ai-svc

AI assistance for HouseVision (FR-AI-01..31, [ADR-032](../../docs/adr/ADR-032-ai-assistance.md)). It is Python: FastAPI, PostgreSQL with pgvector, RabbitMQ. Port 4012. Contract: [`packages/contracts/openapi/ai-svc.yaml`](../../packages/contracts/openapi/ai-svc.yaml).

AI only parses, retrieves, proposes and explains; the design engine decides validity. Nothing ai-svc returns is applied by ai-svc:
- **Requirement values** are reviewed by the user before they reach the form.
- **Design proposals** are applied by the user through the editor, the same path as any edit.

| Endpoint | What |
| --- | --- |
| `GET /v1/ai/status` | Whether AI is on, which provider, the caller's usage this month |
| `POST /v1/ai/projects/{id}/requirements/parse` | Description (English/Hindi) → requirement form values, missing fields (Owner, Architect) |
| `POST /v1/ai/ask` | Answer from the knowledge base with citations, or "I don't know" |
| `POST /v1/ai/designs/{id}/assistant` | Instruction → reply and a proposal of checked editor commands for the caller's role |
| `PUT /v1/ai/responses/{id}/feedback` | Helpful or not |
| `GET/POST /v1/ai/kb/documents`, `DELETE /v1/ai/kb/documents/{id}` | Knowledge base (add/remove: content_admin, super_admin) |

Every AI answer has `aiGenerated: true`.

Errors:
- Over the plan's monthly AI limit: 429 `plan-limit`.
- Model unavailable: 503 `ai-unavailable`; everything else in HouseVision keeps working.

**Events consumed** (queue `ai-svc.plans`, idempotent by event id):
- `subscription.changed` and `plan.updated`: AI limits per user;
- `user.deletion.requested`: deletes the user's usage, ratings and plan copy.

**Publishes** nothing.

## Providers
- `AI_PROVIDER=offline` is the default. It uses deterministic rules and makes no model calls: tests, CI, the demo.
- `AI_PROVIDER=claude` uses `claude-opus-5-5` through the Anthropic SDK. Credentials: `ant auth login`, or set `ANTHROPIC_API_KEY`.

## Configuration
| Variable | Default |
| --- | --- |
| `PORT` | 4012 |
| `DATABASE_URL` | postgres://postgres:postgres@localhost:5432/housevision_ai (needs the `vector` extension available) |
| `AMQP_URL` | unset = no plan events (everyone on the seeded Free limit) |
| `JWKS_URL` | http://localhost:4001/.well-known/jwks.json |
| `PROJECT_URL`, `DESIGN_URL` | http://localhost:4002, http://localhost:4004 (called with the user's token) |
| `AI_PROVIDER` | offline |
| `AI_MODEL` | claude-opus-5-5 |
| `CONTRACTS_DIR` | the repo's packages/contracts (command and layout schemas) |
| `METRICS_PORT` | 9464 (`/metrics`, internal only; `off` to disable) |

Observability (ADR-034):
- **Logs:** JSON lines with `service` and `correlationId`, like the Node services. `x-correlation-id` is read, returned, and passed to project-svc and design-svc.
- **AI calls:** every call to Claude logs one `ai call` line: kind, the model that answered, outcome, token usage, estimated cost in millionths of a dollar, latency and the request id. It never logs the prompt, the answer or the user (NFR-OBS-07).
- **Metrics:** `hv_ai_calls_total`, `hv_ai_tokens_total`, `hv_ai_cost_usd_micros_total` and `hv_ai_call_duration_seconds`, plus the same HTTP and event series as the Node services.

On start-up it runs `migrations/`. If the knowledge base is empty, it loads `seed/kb.json`: three **SAMPLE (placeholder)** documents to replace with real bylaws.

## Run and test
```sh
cd services/ai-svc
python -m venv .venv && .venv/Scripts/pip install -r requirements-dev.txt   # .venv/bin/pip on Linux/macOS
TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/hv_test .venv/Scripts/python -m pytest -q test
cd src && ../.venv/Scripts/python -m ai_svc.main
```
- The API tests create their own database `hv_test_ai` on the `TEST_DATABASE_URL` server. That server must have pgvector (`pgvector/pgvector:pg16-trixie`). Without `TEST_DATABASE_URL` the API tests are skipped.
- `tools/test-all.sh` runs this suite from `.venv`.

Dependencies:
- `requirements.txt` lists what the service needs.
- `requirements.lock` holds the exact versions tested. Docker, CI and `pip-audit` use the lock.
- After changing `requirements.txt`, install into a fresh venv and regenerate the lock with `pip freeze` (leave out pytest and the Windows-only packages).

## MCP adapter
`src/ai_svc/mcp_server.py` exposes four tools to an MCP client such as Claude Desktop or Claude Code:
- `ask_knowledge_base`
- `parse_requirements`
- `propose_design_change`
- `list_projects`

It calls the gateway with the user's own access token, so an agent can do no more than the user can. It only reads and proposes.
```json
{ "mcpServers": { "housevision": {
  "command": "C:/path/to/housevision/services/ai-svc/.venv/Scripts/python",
  "args": ["-m", "ai_svc.mcp_server"],
  "cwd": "C:/path/to/housevision/services/ai-svc/src",
  "env": { "HV_API_URL": "http://localhost:18080", "HV_ACCESS_TOKEN": "<access token>" } } } }
```
