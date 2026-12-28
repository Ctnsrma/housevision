"""HTTP API against PostgreSQL + pgvector (TEST_DATABASE_URL), the offline provider and fake upstream services."""
from __future__ import annotations

import time
import uuid
from typing import Any

import jwt
import pytest
from conftest import CONTRACTS, ROOT
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi.testclient import TestClient

from ai_svc.app import Deps, create_app
from ai_svc.auth import create_verifier
from ai_svc.db import Db
from ai_svc.kb import KnowledgeBase
from ai_svc.main import seed_kb
from ai_svc.problems import Problem
from ai_svc.providers import ProviderUnavailable
from ai_svc.providers.offline import OfflineProvider
from ai_svc.usage import handle

KEY = Ed25519PrivateKey.generate()
OWNER, VIEWER, DESIGNER, ADMIN, OUTSIDER = (str(uuid.uuid4()) for _ in range(5))
PROJECT, DESIGN = str(uuid.uuid4()), str(uuid.uuid4())
LAYOUT = {"schemaVersion": 1, "plot": {"width": 30, "depth": 40, "northDeg": 0}, "floors": [{"level": 0, "openings": [],
          "rooms": [{"id": "k1", "type": "kitchen", "x": 0, "y": 0, "w": 10, "d": 8}]}]}


def token(user: str, roles: tuple[str, ...] = ("user",), scope: str | None = None) -> dict[str, str]:
    p: dict[str, Any] = {"sub": user, "sid": "s", "roles": list(roles), "acct": "homeowner", "ev": True,
                         "iss": "housevision-identity", "aud": "housevision", "exp": int(time.time()) + 600}
    if scope is not None:
        p["scope"] = scope
    return {"authorization": "Bearer " + jwt.encode(p, KEY, algorithm="EdDSA")}


class FakeUpstreams:
    def __init__(self) -> None:
        self.roles = {OWNER: "owner", VIEWER: "viewer", DESIGNER: "designer"}
        self.membership_extra: dict[str, Any] = {}

    def _who(self, token: str) -> str:
        return jwt.decode(token, options={"verify_signature": False})["sub"]

    def membership(self, project_id: str, token: str) -> dict[str, Any]:
        role = self.roles.get(self._who(token))
        if project_id != PROJECT or role is None:
            raise Problem(404, "not-found", "Not found", "no such project")
        return {"projectId": PROJECT, "userId": self._who(token), "role": role, "state": "active", "status": "draft",
                "region": "default", **self.membership_extra}

    def design(self, design_id: str, token: str) -> dict[str, Any]:
        if design_id != DESIGN or self._who(token) not in self.roles:
            raise Problem(404, "not-found", "Not found", "no such design")
        return {"id": DESIGN, "projectId": PROJECT, "head": {"revision": 7, "layout": LAYOUT}}


class FlakyProvider(OfflineProvider):
    down = False

    def parse(self, text: str):
        if self.down:
            raise ProviderUnavailable
        return super().parse(text)


@pytest.fixture(scope="module")
def env(database_url):
    db = Db(database_url)
    seed_kb(KnowledgeBase(db), ROOT / "seed" / "kb.json")
    up, prov = FakeUpstreams(), FlakyProvider()
    app = create_app(Deps(db=db, verify=create_verifier(key=KEY.public_key()), upstreams=up, provider=prov,
                          contracts_dir=CONTRACTS))
    with TestClient(app) as c:
        yield c, db, up, prov
    db.close()


def test_health_and_auth(env):
    c, *_ = env
    assert c.get("/healthz").json()["status"] == "ok"
    r = c.get("/v1/ai/status")
    assert r.status_code == 401 and r.headers["content-type"].startswith("application/problem+json")
    assert c.get("/v1/ai/status", headers={"authorization": "Bearer junk"}).status_code == 401
    s = c.get("/v1/ai/status", headers=token(OUTSIDER)).json()
    assert s["available"] is True and s["provider"] == "offline" and s["usage"]["used"] == 0 and s["usage"]["limit"] == 50


def test_parse_returns_fields_without_saving(env):
    c, *_ = env
    r = c.post(f"/v1/ai/projects/{PROJECT}/requirements/parse", headers=token(OWNER),
               json={"text": "3BHK on 30x40 plot, 2 bathrooms, mandir, budget 45 lakh"})
    assert r.status_code == 200, r.text
    b = r.json()
    assert b["aiGenerated"] is True and uuid.UUID(b["responseId"])
    got = {f["path"]: f["value"] for f in b["fields"]}
    assert got["/rooms/bedrooms"] == 3 and got["/rooms/extras"] == ["puja"] and got["/budgetPaise"] == 4_500_000_00
    assert "/builtUpArea" in b["missing"]


def test_parse_needs_a_requirement_editor_on_a_writable_project(env):
    c, _, up, _ = env
    url = f"/v1/ai/projects/{PROJECT}/requirements/parse"
    assert c.post(url, headers=token(VIEWER), json={"text": "x"}).status_code == 403
    assert c.post(url, headers=token(OUTSIDER), json={"text": "x"}).status_code == 404
    assert c.post(url, headers=token(OWNER), json={"text": ""}).status_code == 422
    assert c.post(url, headers=token(OWNER), json={"text": "x", "apply": True}).status_code == 422
    assert c.post(url, headers=token(OWNER, scope="ai:ask"), json={"text": "x"}).status_code == 403
    up.membership_extra = {"limited": True}
    try:
        r = c.post(url, headers=token(OWNER), json={"text": "x"})
        assert r.status_code == 409 and r.json()["type"].endswith("/project-limited")
    finally:
        up.membership_extra = {}


def test_ask_answers_from_the_knowledge_base_with_citations(env):
    c, *_ = env
    b = c.post("/v1/ai/ask", headers=token(OUTSIDER), json={"question": "What front setback does a house need?"}).json()
    assert b["known"] is True and "5 ft" in b["answer"]
    assert b["citations"][0]["section"] == "Setbacks" and "setback" in b["citations"][0]["quote"].lower()
    assert b["citations"][0]["title"].startswith("SAMPLE (placeholder)")


def test_ask_says_it_does_not_know(env):
    c, *_ = env
    b = c.post("/v1/ai/ask", headers=token(OUTSIDER), json={"question": "Who won the cricket world cup?"}).json()
    assert b["known"] is False and b["citations"] == [] and "don't know" in b["answer"]


def test_assistant_proposes_checked_commands_for_the_users_role(env):
    c, *_ = env
    url = f"/v1/ai/designs/{DESIGN}/assistant"
    b = c.post(url, headers=token(OWNER), json={"message": "make the kitchen 2 ft wider"}).json()
    assert b["proposal"] == {"baseRevision": 7, "summary": "Enlarge the kitchen to 12 × 8",
                             "commands": [{"type": "resizeRoom", "roomId": "k1", "x": 0, "y": 0, "w": 12, "d": 8}]}
    d = c.post(url, headers=token(DESIGNER), json={"message": "make the kitchen 2 ft wider"}).json()
    assert d["proposal"] is None and "not a change this user may make" in d["reply"]
    assert c.post(url, headers=token(VIEWER), json={"message": "make the kitchen bigger"}).status_code == 403
    assert c.post(url, headers=token(OUTSIDER), json={"message": "x"}).status_code == 404
    assert c.post(f"/v1/ai/designs/not-a-uuid/assistant", headers=token(OWNER), json={"message": "x"}).status_code == 404


def test_feedback_only_by_the_user_who_got_it(env):
    c, db, *_ = env
    rid = c.post("/v1/ai/ask", headers=token(OUTSIDER), json={"question": "setback"}).json()["responseId"]
    assert c.put(f"/v1/ai/responses/{rid}/feedback", headers=token(OWNER), json={"helpful": True}).status_code == 404
    assert c.put(f"/v1/ai/responses/{rid}/feedback", headers=token(OUTSIDER), json={"helpful": False}).status_code == 204
    with db.tx() as t:
        assert t.execute("SELECT helpful FROM ai_responses WHERE id = %s", (rid,)).fetchone()["helpful"] is False


def test_knowledge_base_admin(env):
    c, *_ = env
    doc = {"title": "Plumbing notes", "sections": [{"heading": "Traps", "text": "Every floor drain needs a water seal trap."}]}
    assert c.post("/v1/ai/kb/documents", headers=token(OWNER), json=doc).status_code == 403
    r = c.post("/v1/ai/kb/documents", headers=token(ADMIN, ("content_admin",)), json=doc)
    assert r.status_code == 201 and r.json()["sections"] == ["Traps"]
    a = c.post("/v1/ai/ask", headers=token(OUTSIDER), json={"question": "does a floor drain need a trap"}).json()
    assert a["known"] and a["citations"][0]["title"] == "Plumbing notes"
    assert any(d["title"] == "Plumbing notes" for d in c.get("/v1/ai/kb/documents", headers=token(OWNER)).json()["items"])
    doc_id = r.json()["id"]
    assert c.delete(f"/v1/ai/kb/documents/{doc_id}", headers=token(ADMIN, ("super_admin",))).status_code == 204
    assert c.delete(f"/v1/ai/kb/documents/{doc_id}", headers=token(ADMIN, ("super_admin",))).status_code == 404


def evt(type_: str, data: dict[str, Any], at: str = "2026-12-01T00:00:00Z") -> dict[str, Any]:
    return {"id": str(uuid.uuid4()), "type": type_, "version": 1, "occurredAt": at, "producer": "billing-svc",
            "correlationId": str(uuid.uuid4()), "data": data}


ENT = {"maxActiveProjects": 3, "maxCollaborators": 5, "generationsPerDay": 10, "exportFormats": ["png"]}


def test_usage_limit_follows_plan_events(env):
    c, db, _, prov = env
    user = str(uuid.uuid4())
    e = evt("subscription.changed", {"userId": user, "planId": "free", "entitlements": {**ENT, "aiMessagesPerMonth": 2}})
    assert handle(db, e) is True and handle(db, e) is False  # idempotent
    # an older event does not win
    handle(db, evt("subscription.changed", {"userId": user, "planId": "pro", "entitlements": {**ENT, "aiMessagesPerMonth": 500}},
                   at="2026-11-01T00:00:00Z"))
    q = {"question": "setback"}
    assert c.post("/v1/ai/ask", headers=token(user), json=q).status_code == 200
    # a provider failure does not count
    prov.down = True
    try:
        up = env[2]
        up.roles[user] = "owner"
        r = c.post(f"/v1/ai/projects/{PROJECT}/requirements/parse", headers=token(user), json={"text": "2 bedrooms"})
        assert r.status_code == 503 and r.json()["type"].endswith("/ai-unavailable")
    finally:
        prov.down = False
    assert c.post("/v1/ai/ask", headers=token(user), json=q).status_code == 200
    r = c.post("/v1/ai/ask", headers=token(user), json=q)
    assert r.status_code == 429 and r.json()["type"].endswith("/plan-limit")
    u = c.get("/v1/ai/status", headers=token(user)).json()["usage"]
    assert (u["used"], u["limit"]) == (2, 2)
    # the plan's limit changes with a newer plan version
    handle(db, evt("plan.updated", {"planId": "free", "version": 9, "entitlements": {**ENT, "aiMessagesPerMonth": 3}}))
    assert c.post("/v1/ai/ask", headers=token(user), json=q).status_code == 200
    handle(db, evt("user.deletion.requested", {"userId": user}))
    with db.tx() as t:
        assert t.execute("SELECT count(*) AS n FROM ai_responses WHERE user_id = %s", (user,)).fetchone()["n"] == 0
        t.execute("UPDATE plan_limits SET version = 0, ai_messages_per_month = 50 WHERE plan_id = 'free'")
