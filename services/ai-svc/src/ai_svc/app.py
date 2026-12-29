"""HTTP API (packages/contracts/openapi/ai-svc.yaml)."""
from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from fastapi import Depends, FastAPI, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from . import problems
from .observability import ObservabilityMiddleware
from .auth import User, Verifier, bearer
from .clients import Upstreams
from .db import Db
from .guard import ROLE_COMMANDS, check_commands
from .kb import KnowledgeBase
from .problems import Problem, ai_unavailable, conflict, forbidden, not_found
from .providers import Provider, ProviderDeclined, ProviderUnavailable
from .requirements import to_fields
from .usage import Usage

log = logging.getLogger("ai-svc")
CAN_EDIT_REQUIREMENTS = ("owner", "architect")
KB_ADMINS = ("content_admin", "super_admin")


@dataclass
class Deps:
    db: Db
    verify: Verifier
    upstreams: Upstreams
    provider: Provider
    contracts_dir: Path
    ready: Callable[[], bool] = lambda: True


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ParseBody(_Body):
    text: str = Field(min_length=1, max_length=4000)


class AskBody(_Body):
    question: str = Field(min_length=1, max_length=2000)


class AssistBody(_Body):
    message: str = Field(min_length=1, max_length=2000)


class FeedbackBody(_Body):
    helpful: bool


class Section(_Body):
    heading: str = Field(min_length=1, max_length=200)
    text: str = Field(min_length=1, max_length=20000)


class KbDocumentBody(_Body):
    title: str = Field(min_length=1, max_length=200)
    source: str | None = Field(None, max_length=500)
    sections: list[Section] = Field(min_length=1, max_length=200)


def _uuid(v: str) -> str:
    try:
        return str(uuid.UUID(v))
    except ValueError:
        raise not_found("no such resource") from None


def writable(m: dict[str, Any]) -> None:
    """authorize(..., { writable: true }) in @housevision/shared."""
    if m.get("state") != "active":
        raise conflict(f"project is {m.get('state')}; restore it first")
    if m.get("status") == "approved":
        raise conflict("project is approved; reopen it before changing its inputs")
    if m.get("limited"):
        raise Problem(409, "project-limited", "Project is read-only",
                      "the Owner's plan allows fewer active projects; this one is read-only until they upgrade or archive another")


def create_app(d: Deps) -> FastAPI:
    app = FastAPI(title="ai-svc", docs_url=None, redoc_url=None, openapi_url=None)
    problems.install(app)
    app.add_middleware(ObservabilityMiddleware)
    kb, usage = KnowledgeBase(d.db), Usage(d.db)

    def user(request: Request) -> User:
        return d.verify(bearer(request.headers.get("authorization")))

    def record(u: User, kind: str, project_id: str | None = None, known: bool | None = None) -> str:
        rid = str(uuid.uuid4())
        with d.db.tx() as c:
            c.execute("INSERT INTO ai_responses (id, user_id, kind, project_id, provider, known) VALUES (%s, %s, %s, %s, %s, %s)",
                      (rid, u.user_id, kind, project_id, d.provider.name, known))
        return rid

    def run(u: User, fn: Callable[[], Any]) -> Any:
        """Count the request, call the provider, give the count back if the provider fails (FR-AI-24, 27)."""
        p = usage.take(u.user_id)
        try:
            return fn()
        except ProviderUnavailable:
            usage.give_back(u.user_id, p)
            raise ai_unavailable() from None
        except ProviderDeclined:
            usage.give_back(u.user_id, p)
            raise Problem(422, "ai-declined", "AI declined", "the AI could not help with this request") from None

    @app.get("/livez")
    def livez() -> dict[str, Any]:
        return {"status": "ok", "service": "ai-svc"}

    @app.get("/healthz")
    def healthz() -> dict[str, Any]:
        return {"status": "ok" if d.ready() else "degraded", "service": "ai-svc"}

    @app.get("/v1/ai/status")
    def status(u: User = Depends(user)) -> dict[str, Any]:
        return {"available": d.ready(), "provider": d.provider.name, "usage": usage.status(u.user_id)}

    @app.post("/v1/ai/projects/{project_id}/requirements/parse")
    def parse(project_id: str, body: ParseBody, u: User = Depends(user)) -> dict[str, Any]:
        u.require_scope("ai:requirements")
        project_id = _uuid(project_id)
        m = d.upstreams.membership(project_id, u.token)
        if m.get("role") not in CAN_EDIT_REQUIREMENTS:
            raise forbidden("your project role does not allow editing requirements")
        writable(m)
        out = to_fields(run(u, lambda: d.provider.parse(body.text)))
        return {"responseId": record(u, "parse", project_id), **out, "aiGenerated": True}

    @app.post("/v1/ai/ask")
    def ask(body: AskBody, u: User = Depends(user)) -> dict[str, Any]:
        u.require_scope("ai:ask")
        passages = kb.search(body.question)
        if not passages:  # FR-AI-11: nothing relevant, so nothing to ask a model about
            usage.take(u.user_id)
            return {"responseId": record(u, "ask", known=False), "known": False,
                    "answer": "I don't know: the knowledge base does not cover this.", "citations": [], "aiGenerated": True}
        res = run(u, lambda: d.provider.answer(body.question, passages))
        seen: set[tuple[int, str]] = set()
        citations = []
        for i, quote in res.citations:
            if (i, quote) in seen:
                continue
            seen.add((i, quote))
            p = passages[i]
            citations.append({"documentId": p.document_id, "title": p.title, "section": p.heading, "quote": quote[:500]})
        known = bool(citations)  # an answer that cites nothing is not grounded (FR-AI-10, 11)
        answer = res.text if known else "I don't know: the knowledge base does not cover this."
        return {"responseId": record(u, "ask", known=known), "known": known, "answer": answer,
                "citations": citations, "aiGenerated": True}

    @app.post("/v1/ai/designs/{design_id}/assistant")
    def assistant(design_id: str, body: AssistBody, u: User = Depends(user)) -> dict[str, Any]:
        u.require_scope("ai:design")
        design = d.upstreams.design(_uuid(design_id), u.token)
        m = d.upstreams.membership(design["projectId"], u.token)
        allowed = ROLE_COMMANDS.get(m.get("role", ""), ())
        if not allowed:
            raise forbidden("your project role cannot change this design")
        writable(m)
        head = design["head"]

        def check(cmds: Any) -> list[str]:
            return check_commands(cmds, allowed, d.contracts_dir)

        res = run(u, lambda: d.provider.assist(body.message, head["layout"], allowed, check))
        proposal = None
        if res.commands:
            if check(res.commands):  # never trust a provider to have checked (FR-AI-26)
                raise ai_unavailable("the AI proposal did not pass the checks")
            proposal = {"baseRevision": head["revision"], "summary": res.summary or "", "commands": res.commands}
        return {"responseId": record(u, "assistant", design["projectId"]), "reply": res.reply,
                "proposal": proposal, "aiGenerated": True}

    @app.put("/v1/ai/responses/{response_id}/feedback", status_code=204)
    def feedback(response_id: str, body: FeedbackBody, u: User = Depends(user)) -> Response:
        with d.db.tx() as c:
            n = c.execute("UPDATE ai_responses SET helpful = %s, rated_at = now() WHERE id = %s AND user_id = %s",
                          (body.helpful, _uuid(response_id), u.user_id)).rowcount
        if not n:
            raise not_found("no such response")
        return Response(status_code=204)

    @app.get("/v1/ai/kb/documents")
    def kb_list(u: User = Depends(user)) -> dict[str, Any]:
        return {"items": kb.list()}

    @app.post("/v1/ai/kb/documents", status_code=201)
    def kb_add(body: KbDocumentBody, u: User = Depends(user)) -> dict[str, Any]:
        if not any(r in KB_ADMINS for r in u.roles):
            raise forbidden("role not permitted")
        return kb.add(body.title, body.source, [s.model_dump() for s in body.sections], u.user_id)

    @app.delete("/v1/ai/kb/documents/{document_id}", status_code=204)
    def kb_delete(document_id: str, u: User = Depends(user)) -> Response:
        if not any(r in KB_ADMINS for r in u.roles):
            raise forbidden("role not permitted")
        kb.delete(_uuid(document_id))
        return Response(status_code=204)

    return app
