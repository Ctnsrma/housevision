"""AI usage per user per calendar month, UTC, against the plan's aiMessagesPerMonth (FR-AI-27), and plan read models."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import psycopg

from .db import Db
from .problems import plan_limit


def period(now: datetime | None = None) -> str:
    return (now or datetime.now(timezone.utc)).strftime("%Y-%m")


def limit_for(c: psycopg.Connection, user_id: str) -> int:
    r = c.execute(
        """SELECT COALESCE((SELECT ai_messages_per_month FROM user_plans WHERE user_id = %s),
                           (SELECT ai_messages_per_month FROM plan_limits WHERE plan_id = 'free'), 0) AS n""",
        (user_id,)).fetchone()
    return int(r["n"])


class Usage:
    def __init__(self, db: Db):
        self.db = db

    def status(self, user_id: str) -> dict[str, Any]:
        p = period()
        with self.db.tx() as c:
            used = c.execute("SELECT used FROM ai_usage WHERE user_id = %s AND period = %s", (user_id, p)).fetchone()
            return {"used": int(used["used"]) if used else 0, "limit": limit_for(c, user_id), "period": p}

    def take(self, user_id: str) -> str:
        """Count one AI request, or refuse with 429 plan-limit. Returns the period, to give the request back on failure."""
        p = period()
        with self.db.tx() as c:
            limit = limit_for(c, user_id)
            row = c.execute(
                """INSERT INTO ai_usage (user_id, period, used) SELECT %s, %s, 1 WHERE %s > 0
                   ON CONFLICT (user_id, period) DO UPDATE SET used = ai_usage.used + 1 WHERE ai_usage.used < %s
                   RETURNING used""", (user_id, p, limit, limit)).fetchone()
        if row is None:
            raise plan_limit(f"your plan allows {limit} AI requests a month; upgrade or wait until next month")
        return p

    def give_back(self, user_id: str, p: str) -> None:
        """The provider failed: the request does not count."""
        with self.db.tx() as c:
            c.execute("UPDATE ai_usage SET used = used - 1 WHERE user_id = %s AND period = %s AND used > 0", (user_id, p))


PLAN_EVENTS = ("plan.updated", "subscription.changed", "user.deletion.requested")


def apply_event(c: psycopg.Connection, evt: dict[str, Any]) -> None:
    """Keep the plan read models (ADR-031): the newest subscription per user, the newest version per plan."""
    d = evt["data"]
    if evt["type"] == "subscription.changed":
        c.execute(
            """INSERT INTO user_plans (user_id, plan_id, ai_messages_per_month, event_at) VALUES (%s, %s, %s, %s)
               ON CONFLICT (user_id) DO UPDATE SET plan_id = EXCLUDED.plan_id,
                 ai_messages_per_month = EXCLUDED.ai_messages_per_month, event_at = EXCLUDED.event_at, updated_at = now()
               WHERE user_plans.event_at < EXCLUDED.event_at""",
            (d["userId"], d["planId"], d["entitlements"]["aiMessagesPerMonth"], evt["occurredAt"]))
    elif evt["type"] == "plan.updated":
        n = d["entitlements"]["aiMessagesPerMonth"]
        r = c.execute(
            """INSERT INTO plan_limits (plan_id, version, ai_messages_per_month) VALUES (%s, %s, %s)
               ON CONFLICT (plan_id) DO UPDATE SET version = EXCLUDED.version,
                 ai_messages_per_month = EXCLUDED.ai_messages_per_month, updated_at = now()
               WHERE plan_limits.version < EXCLUDED.version""", (d["planId"], d["version"], n))
        if r.rowcount:
            c.execute("UPDATE user_plans SET ai_messages_per_month = %s, updated_at = now() WHERE plan_id = %s", (n, d["planId"]))
    elif evt["type"] == "user.deletion.requested":
        uid = d["userId"]
        for table in ("ai_responses", "ai_usage", "user_plans"):
            c.execute(f"DELETE FROM {table} WHERE user_id = %s", (uid,))  # noqa: S608 - fixed table names
        c.execute("UPDATE kb_documents SET created_by = NULL WHERE created_by = %s", (uid,))


def handle(db: Db, evt: dict[str, Any]) -> bool:
    """Idempotent consumer: an event id is applied once. Returns False for a duplicate."""
    with db.tx() as c:
        if not c.execute("INSERT INTO processed_events (event_id) VALUES (%s) ON CONFLICT DO NOTHING", (evt["id"],)).rowcount:
            return False
        apply_event(c, evt)
        return True
