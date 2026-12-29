"""RFC 9457 problem responses, the same shape and codes as @housevision/shared errors."""
from __future__ import annotations

from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

BASE = "https://housevision.dev/problems/"
CONTENT_TYPE = "application/problem+json"


class Problem(Exception):
    def __init__(self, status: int, code: str, title: str, detail: str | None = None,
                 errors: list[dict[str, str]] | None = None):
        super().__init__(detail or title)
        self.status, self.code, self.title, self.detail, self.errors = status, code, title, detail, errors

    def body(self, instance: str | None = None) -> dict[str, Any]:
        out: dict[str, Any] = {"type": BASE + self.code, "title": self.title, "status": self.status}
        if self.detail:
            out["detail"] = self.detail
        if self.errors:
            out["errors"] = self.errors
        if instance:
            out["instance"] = instance
        from .observability import correlation_id  # late import: observability does not depend on problems
        cid = correlation_id()
        if cid:
            out["correlationId"] = cid
        return out


def unauthorized(detail: str | None = None) -> Problem:
    return Problem(401, "unauthorized", "Authentication required", detail)


def forbidden(detail: str | None = None) -> Problem:
    return Problem(403, "forbidden", "Not allowed", detail)


def not_found(detail: str | None = None) -> Problem:
    return Problem(404, "not-found", "Not found", detail)


def conflict(detail: str | None = None) -> Problem:
    return Problem(409, "conflict", "Conflict", detail)


def validation_failed(errors: list[dict[str, str]], detail: str | None = None) -> Problem:
    return Problem(422, "validation", "Validation failed", detail, errors)


def plan_limit(detail: str) -> Problem:
    return Problem(429, "plan-limit", "Plan limit reached", detail)


def ai_unavailable(detail: str = "AI features are temporarily unavailable; everything else keeps working") -> Problem:
    return Problem(503, "ai-unavailable", "AI unavailable", detail)


def install(app: FastAPI) -> None:
    @app.exception_handler(Problem)
    async def _problem(req: Request, exc: Problem):  # noqa: ANN202
        return JSONResponse(exc.body(req.url.path), status_code=exc.status, media_type=CONTENT_TYPE)

    @app.exception_handler(RequestValidationError)
    async def _validation(req: Request, exc: RequestValidationError):  # noqa: ANN202
        errors = [{"path": "/" + "/".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()]
        return JSONResponse(validation_failed(errors).body(req.url.path), status_code=422, media_type=CONTENT_TYPE)

    @app.exception_handler(Exception)
    async def _internal(req: Request, exc: Exception):  # noqa: ANN202
        import logging
        from .observability import CORRELATION_HEADER, ERRORS, SERVICE, correlation_id
        ERRORS.labels(SERVICE, type(exc).__name__, "http").inc()
        logging.getLogger("ai-svc").error("unexpected error", exc_info=exc, extra={"fields": {"where": "http", "route": getattr(req.scope.get("route"), "path", "unmatched")}})
        cid = correlation_id()
        body = {"type": BASE + "internal", "title": "Internal error", "status": 500, "instance": req.url.path,
                **({"correlationId": cid} if cid else {})}
        return JSONResponse(body, status_code=500, media_type=CONTENT_TYPE, headers={CORRELATION_HEADER: cid} if cid else None)
