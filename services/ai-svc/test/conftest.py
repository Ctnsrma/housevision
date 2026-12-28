from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
CONTRACTS = ROOT.parents[1] / "packages" / "contracts"


@pytest.fixture(scope="session")
def database_url():
    """A database of its own on the test server (TEST_DATABASE_URL needs the pgvector extension available)."""
    base = os.environ.get("TEST_DATABASE_URL")
    if not base:
        pytest.skip("TEST_DATABASE_URL not set")
    import psycopg
    url = base.rsplit("/", 1)[0] + "/hv_test_ai"
    with psycopg.connect(base, autocommit=True) as c:
        c.execute("DROP DATABASE IF EXISTS hv_test_ai WITH (FORCE)")
        c.execute("CREATE DATABASE hv_test_ai")
    from ai_svc.db import run_migrations
    run_migrations(url)
    return url
