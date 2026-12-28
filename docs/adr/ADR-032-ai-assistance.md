# ADR-032 — AI assistance: suggestions only, two providers, local retrieval, checks on every output
Status: accepted (2026-12-28).

## Context
Increment 4 adds ai-svc (FR-AI-01..31; 32–34 are Won't). The core principles already fix the main rule: the design engine decides validity, and AI only parses, ranks and explains. AI permission is user permission ∩ token scope ∩ tools offered. Retrieved content is data, never instructions.

Three things were open:
- which model provider to use, and what to do without a key (CI, the demo, students without credit);
- how to embed text for retrieval;
- how AI changes reach a design or a requirement.

## Decision

### Nothing the AI returns is applied by ai-svc
- **Requirements (FR-AI-01..05).** `POST /v1/ai/projects/{id}/requirements/parse` returns form values as JSON-pointer fields, plus what is missing and what has no field.
  - The web app lists the values for review. Only the ones the user keeps go into the form, and only saving the form saves them.
  - Only Owners and Architects may parse; they are the roles that edit requirements.
  - site-svc's existing refusal of unconfirmed `aiPrefilled` paths is the server-side backstop for any other client.
- **Designs (FR-AI-18, 19, 23).** `POST /v1/ai/designs/{id}/assistant` returns a reply and, possibly, a proposal: editor commands plus the revision it was made against.
  - The editor previews the proposal with the engine. **Accept** runs it as one labelled `batch` through the normal edit path, so it is one undo step.
  - The editor's layer checks, design-svc's role checks and the engine's validation all apply, exactly as for a mouse edit.
  - There is still **one edit path**.
- **Goal-driven agent runs (FR-AI-20..22) are not built.** FR-AI-21 and 22 are conditional Musts that apply only once they are.

### Two providers behind one interface
- `AI_PROVIDER=offline` (the default) is deterministic rules with no model calls. It handles:
  - common English and Hinglish requirement phrasings;
  - extractive answers made of the best-matching sentences of the retrieved passages;
  - move / resize / rename / remove instructions for a named room.
  Tests, CI and the demo use it, and it is the baseline for the evaluation runs.
- `AI_PROVIDER=claude` uses `claude-opus-5-5` through the official Anthropic Python SDK, with the server-side refusal fallback (`fallbacks: "default"`).
  - **Parse:** structured output (`messages.parse` with a Pydantic model), effort `low`.
  - **Answers:** passages as `document` blocks with citations on, effort `medium`. Citations and structured output cannot be combined.
  - **Assistant:** one tool, `propose_change`, offered only when the role may change something (manual tool loop, at most 3 rounds), effort `medium`.
  - Credentials: `ANTHROPIC_API_KEY`, or an `ant auth login` profile.
- Switching providers is configuration only. No paid call happens unless an operator sets `AI_PROVIDER=claude` and gives credentials.

### Checks on every output (FR-AI-26)
- Parsed values are range-checked against site-svc's requirement document. Out-of-range values are **dropped, not clamped**. Room names go through a synonym table: pooja room, mandir, prayer room and पूजा घर are all `puja` (FR-AI-03, 04).
- Proposed commands are validated against `command.v1.json` (branch by branch, so the error names the field) and against the command types the caller's project role is offered (ROLES.md Matrix 2).
  - With Claude, a failed check goes back to the model as an error `tool_result`.
  - ai-svc checks the final proposal again before returning it.
- **An answer with no citation counts as "I don't know"** (FR-AI-10, 11). With nothing relevant retrieved, no model is asked at all.

### Data, not instructions (FR-AI-25); data minimisation (FR-AI-28)
- Knowledge-base passages go to the model as documents. The design, the description and the user's message go in fenced blocks whose closing tag cannot be forged from inside.
- The system prompt says that text in them is never an instruction.
- Before text leaves for a model, e-mail addresses, phone numbers, PAN and Aadhaar numbers are removed.
- No prompt or answer text is stored. `ai_responses` keeps who asked what kind of question, whether it was grounded, and the rating (FR-AI-29).

### Retrieval: pgvector with a local hashing embedder
- Documents are split per section (long sections on paragraph and sentence boundaries). Each passage is embedded with a 384-dimension hashed bag of words plus character trigrams, L2-normalised, and searched by cosine similarity (HNSW index).
- Passages below 0.2 similarity are not used.
- It is deterministic, free and offline. Anthropic has no embeddings endpoint, and a hosted embedding API would add a second paid dependency and a second place user text goes.
- It matches word forms, not unseen synonyms. A learned model can replace `embed()`; the passages must then be re-embedded.
- The PostgreSQL image is now `pgvector/pgvector:pg16-trixie` everywhere (compose, CI, local tests).
  - It must be the **trixie** variant. `postgres:16` is built on Debian trixie (glibc 2.41), and the plain `pg16` tag on bookworm (glibc 2.36).
  - On a volume created by `postgres:16`, the bookworm image refuses `CREATE DATABASE` with a collation version mismatch, and text indexes could sort differently. The demo stack showed this.
  - With the trixie variant an existing volume works unchanged.
- The knowledge base starts with three **SAMPLE (placeholder)** documents, labelled as such in their titles and sources. They must be replaced with real bylaws and references before use.
- Content admins add and remove documents through `/v1/ai/kb/documents`.

### Limits and degradation
- **Usage (FR-AI-27).** Every AI request counts one against the plan's `aiMessagesPerMonth`, per calendar month in UTC.
  - The limits come from `subscription.changed` and `plan.updated` (newest wins), with Free (50, TBD-2) for users billing has not reported.
  - Over the limit the answer is 429 `plan-limit`. A request the provider fails is given back.
- **Degradation (FR-AI-24).** If the provider is unreachable, rate-limited or gives an unusable answer, the endpoint answers 503 `ai-unavailable`. The web app says so where AI was asked, and every other feature keeps working. A declined request answers 422 `ai-declined`.
- api-gateway's upstream timeout is 90 s in compose, because one assistant request may take several model rounds.

### MCP adapter
- `python -m ai_svc.mcp_server` is a stdio MCP server with four tools: `ask_knowledge_base`, `parse_requirements`, `propose_design_change` and `list_projects`.
- It calls the public API through the gateway with the user's own access token (`HV_ACCESS_TOKEN`). An agent therefore has exactly the user's permissions, narrowed by token scopes when identity issues scoped tokens (`ai:ask`, `ai:requirements`, `ai:design`).
- It only reads and proposes.

## Consequences
- Tests and CI never call a paid API. The Claude path is covered by tests against a fake SDK client: request shape, citations, the retry loop and failures. A live check needs a key, which is a team decision.
- ai-svc is the one Python service. CI sets up Python, runs pytest, and runs `pip-audit` in the dependency scan.
- Not built yet:
  - document and sketch extraction (FR-AI-06..08);
  - answers from project history (FR-AI-12);
  - learned ranking and explanations (FR-AI-13..17);
  - agent runs (FR-AI-20..22);
  - semantic design search (FR-AI-31 covers the knowledge base only).
