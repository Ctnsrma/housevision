"""Environment configuration. Every setting has a local-development default except secrets."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

# packages/contracts in the repo; the Dockerfile copies it to the same relative place.
_REPO = Path(__file__).resolve().parents[4]


@dataclass(frozen=True)
class Config:
    port: int
    database_url: str
    amqp_url: str | None
    jwks_url: str
    project_url: str
    design_url: str
    # offline = deterministic rules, no model calls (tests, CI, demo without a key); claude = the Claude API.
    provider: str
    model: str
    contracts_dir: Path


def load() -> Config:
    provider = os.environ.get("AI_PROVIDER", "offline")
    if provider not in ("offline", "claude"):
        raise ValueError("AI_PROVIDER must be offline or claude")
    return Config(
        port=int(os.environ.get("PORT", "4012")),
        database_url=os.environ.get("DATABASE_URL", "postgres://postgres:postgres@localhost:5432/housevision_ai"),
        amqp_url=os.environ.get("AMQP_URL"),
        jwks_url=os.environ.get("JWKS_URL", "http://localhost:4001/.well-known/jwks.json"),
        project_url=os.environ.get("PROJECT_URL", "http://localhost:4002"),
        design_url=os.environ.get("DESIGN_URL", "http://localhost:4004"),
        provider=provider,
        model=os.environ.get("AI_MODEL", "claude-opus-5-5"),
        contracts_dir=Path(os.environ.get("CONTRACTS_DIR", str(_REPO / "packages" / "contracts"))),
    )
