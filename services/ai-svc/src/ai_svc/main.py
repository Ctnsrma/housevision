"""Entry point: python -m ai_svc.main (from services/ai-svc/src)."""
from __future__ import annotations

import asyncio
import json
import logging
from contextlib import asynccontextmanager
from pathlib import Path

import uvicorn

from . import config
from .app import Deps, create_app
from .auth import create_verifier
from .clients import HttpUpstreams
from .consumers import start_consumer
from .db import Db, run_migrations
from .kb import KnowledgeBase
from .providers import create as create_provider
from .usage import PLAN_EVENTS, handle

SEED = Path(__file__).resolve().parents[2] / "seed" / "kb.json"


def seed_kb(kb: KnowledgeBase, path: Path = SEED) -> int:
    """An empty knowledge base gets the labelled sample documents, so the demo can answer something."""
    if kb.count():
        return 0
    docs = json.loads(path.read_text(encoding="utf-8"))
    for doc in docs:
        kb.add(doc["title"], doc.get("source"), doc["sections"], None)
    return len(docs)


def build():
    cfg = config.load()
    logging.basicConfig(level=logging.INFO, format='{"level":"%(levelname)s","name":"%(name)s","msg":"%(message)s"}')
    log = logging.getLogger("ai-svc")
    applied = run_migrations(cfg.database_url)
    if applied:
        log.info("applied migrations %s", applied)
    db = Db(cfg.database_url)
    seeded = seed_kb(KnowledgeBase(db))
    if seeded:
        log.info("seeded %d sample knowledge-base documents", seeded)
    provider = create_provider(cfg.provider, cfg.model)
    log.info("AI provider: %s%s", provider.name, f" ({cfg.model})" if provider.name == "claude" else "")
    state: dict = {}

    @asynccontextmanager
    async def lifespan(_app):
        if cfg.amqp_url:
            for attempt in range(30):
                try:
                    state["close"] = await start_consumer(cfg.amqp_url, "ai-svc.plans", PLAN_EVENTS, lambda e: handle(db, e))
                    break
                except Exception as e:  # broker still starting
                    log.warning("RabbitMQ not ready (%s), retrying", e)
                    await asyncio.sleep(min(2 ** attempt, 10))
        yield
        if "close" in state:
            await state["close"]()
        db.close()

    deps = Deps(db=db, verify=create_verifier(jwks_url=cfg.jwks_url), upstreams=HttpUpstreams(cfg.project_url, cfg.design_url),
                provider=provider, contracts_dir=cfg.contracts_dir)
    app = create_app(deps)
    app.router.lifespan_context = lifespan
    return cfg, app


def main() -> None:
    cfg, app = build()
    uvicorn.run(app, host="0.0.0.0", port=cfg.port, log_level="warning")


if __name__ == "__main__":
    main()
