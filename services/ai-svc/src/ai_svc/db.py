"""PostgreSQL access: a connection pool and the migration runner (same bookkeeping as @housevision/shared runMigrations)."""
from __future__ import annotations

from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

MIGRATIONS = Path(__file__).resolve().parents[2] / "migrations"


class Db:
    def __init__(self, url: str, min_size: int = 1, max_size: int = 8):
        # check: test a connection before lending it, so one closed by a database restart is replaced instead of
        # failing the request that gets it (ADR-034).
        self.pool = ConnectionPool(url, min_size=min_size, max_size=max_size, open=True, check=ConnectionPool.check_connection,
                                   kwargs={"row_factory": dict_row, "autocommit": False})

    @contextmanager
    def tx(self) -> Iterator[psycopg.Connection]:
        """One transaction: committed when the block ends, rolled back when it raises."""
        with self.pool.connection() as conn:
            yield conn

    def close(self) -> None:
        self.pool.close()


def run_migrations(url: str, directory: Path = MIGRATIONS) -> list[str]:
    applied: list[str] = []
    with psycopg.connect(url, autocommit=False) as conn:
        conn.execute("SELECT pg_advisory_xact_lock(hashtext('ai-svc migrations'))")
        conn.execute("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())")
        done = {r[0] for r in conn.execute("SELECT name FROM schema_migrations").fetchall()}
        for f in sorted(directory.glob("*.sql")):
            if f.name in done:
                continue
            conn.execute(f.read_text(encoding="utf-8"))
            conn.execute("INSERT INTO schema_migrations (name) VALUES (%s)", (f.name,))
            applied.append(f.name)
        conn.commit()
    return applied
