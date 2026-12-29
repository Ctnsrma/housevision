"""
Logs, correlation ids and metrics for ai-svc, matching @housevision/shared on the Node side (NFR-OBS-01, 02, 06, 07;
ADR-034): one JSON object per log line with service and correlationId, the x-correlation-id header taken in and given
back, RED metrics per route template, and a metrics port of its own that the gateway never exposes.
"""
from __future__ import annotations

import contextvars
import hashlib
import json
import logging
import re
import time
import traceback
import uuid
from datetime import datetime, timezone
from typing import Any

from prometheus_client import CollectorRegistry, Counter, Histogram, start_http_server
from prometheus_client import GC_COLLECTOR, PLATFORM_COLLECTOR, PROCESS_COLLECTOR  # noqa: F401  (default collectors)
from starlette.types import ASGIApp, Message, Receive, Scope, Send

SERVICE = "ai-svc"
CORRELATION_HEADER = "x-correlation-id"
_VALID_ID = re.compile(r"^[\w.-]{1,128}$")
_OWN_PATH = re.compile(r".*[\\/](ai_svc)[\\/]")
_correlation: contextvars.ContextVar[str | None] = contextvars.ContextVar("correlation_id", default=None)

# Same masking as the Node logger (NFR-PRIV-05): no secrets, no e-mail addresses or phone numbers.
_SECRET_KEY = re.compile(r"pass(word)?|secret|token|authorization|cookie|api[-_]?key|otp|signature", re.I)
_EMAIL = re.compile(r"([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})")
_PHONE = re.compile(r"(?<![\w-])\+?\d[\d -]{8,}\d(?![\w-])")


def mask(s: str) -> str:
    s = _EMAIL.sub(r"\1***@\2", s)
    return _PHONE.sub(lambda m: "***" + re.sub(r"\D", "", m.group())[-4:] if len(re.sub(r"\D", "", m.group())) >= 10 else m.group(), s)


def correlation_id() -> str | None:
    return _correlation.get()


def bind_correlation(value: str | None) -> str:
    """Bind a correlation id (a valid incoming one, else a new one) to the current context and return it."""
    cid = value if value and _VALID_ID.match(value) else str(uuid.uuid4())
    _correlation.set(cid)
    return cid


def fingerprint(exc: BaseException) -> str:
    """Error type plus the innermost frame in our own code, without line numbers (NFR-OBS-06)."""
    frames = [f for f in traceback.extract_tb(exc.__traceback__) if "site-packages" not in f.filename]
    where = ""
    if frames:
        f = frames[-1]
        where = _OWN_PATH.sub(r"\1/", f.filename) + ":" + f.name
    return hashlib.sha256(f"{type(exc).__name__}|{where}".encode()).hexdigest()[:12]


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        out: dict[str, Any] = {
            "level": record.levelname.lower(), "time": datetime.fromtimestamp(record.created, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "service": SERVICE, "name": record.name,
        }
        cid = correlation_id()
        if cid:
            out["correlationId"] = cid
        for k, v in (getattr(record, "fields", None) or {}).items():
            out[k] = "[REDACTED]" if _SECRET_KEY.search(k) else (mask(v) if isinstance(v, str) else v)
        if record.exc_info and record.exc_info[1] is not None:
            exc = record.exc_info[1]
            out["err"] = {"type": type(exc).__name__, "message": mask(str(exc)), "stack": mask("".join(traceback.format_exception(exc)))}
            out.setdefault("fingerprint", fingerprint(exc))
        out["msg"] = mask(record.getMessage())
        return json.dumps(out, default=str)


def configure_logging(level: int = logging.INFO) -> None:
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level)


def info(logger: logging.Logger, msg: str, **fields: Any) -> None:
    """Log a message with structured fields (they become top-level keys of the JSON line)."""
    logger.info(msg, extra={"fields": fields})


# --- metrics --------------------------------------------------------------------------------------------------------
REGISTRY = CollectorRegistry()
for _c in (PROCESS_COLLECTOR, PLATFORM_COLLECTOR, GC_COLLECTOR):
    try:
        REGISTRY.register(_c)
    except ValueError:  # already registered (tests importing twice)
        pass

HTTP_REQUESTS = Counter("hv_http_requests_total", "HTTP requests handled, by route template and status code.",
                        ["service", "method", "route", "status"], registry=REGISTRY)
HTTP_DURATION = Histogram("hv_http_request_duration_seconds", "HTTP request latency, by route template.",
                          ["service", "method", "route"], registry=REGISTRY,
                          buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 90))
EVENTS_HANDLED = Counter("hv_events_handled_total", "Events taken from a queue, by type and outcome.",
                         ["service", "queue", "type", "outcome"], registry=REGISTRY)
ERRORS = Counter("hv_errors_total", "Unexpected errors, by error type and where they happened.",
                 ["service", "type", "where"], registry=REGISTRY)
# NFR-OBS-07: every AI call, by kind (parse, answer, assist) and the model that actually answered.
AI_CALLS = Counter("hv_ai_calls_total", "Calls to the AI provider, by kind, model and outcome.",
                   ["service", "kind", "model", "outcome"], registry=REGISTRY)
AI_TOKENS = Counter("hv_ai_tokens_total", "Tokens used by AI calls, by kind, model and direction.",
                    ["service", "kind", "model", "direction"], registry=REGISTRY)
AI_COST = Counter("hv_ai_cost_usd_micros_total", "Estimated provider cost of AI calls, in millionths of a US dollar.",
                  ["service", "kind", "model"], registry=REGISTRY)
AI_DURATION = Histogram("hv_ai_call_duration_seconds", "Latency of AI calls, by kind.", ["service", "kind"],
                        registry=REGISTRY, buckets=(0.5, 1, 2, 5, 10, 20, 40, 60, 120))


def start_metrics_server(port: int) -> None:
    start_http_server(port, addr="0.0.0.0", registry=REGISTRY)


class ObservabilityMiddleware:
    """Correlation id in and out, one log line and RED metrics per request."""

    def __init__(self, app: ASGIApp):
        self.app = app
        self.log = logging.getLogger("ai-svc.http")

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = {k.decode("latin-1"): v.decode("latin-1") for k, v in scope.get("headers", [])}
        cid = bind_correlation(headers.get(CORRELATION_HEADER))
        started, status = time.perf_counter(), 500

        async def send_with_header(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                message.setdefault("headers", [])
                message["headers"] = [*message["headers"], (CORRELATION_HEADER.encode(), cid.encode())]
            await send(message)

        try:
            # A crash propagates to the app's catch-all handler (problems.install), which logs it once with its
            # fingerprint and answers 500; status stays 500 here for the metrics.
            await self.app(scope, receive, send_with_header)
        finally:
            route = scope.get("route")
            label = getattr(route, "path", None) or ("unmatched" if status == 404 else "unknown")
            elapsed = time.perf_counter() - started
            HTTP_REQUESTS.labels(SERVICE, scope["method"], label, str(status)).inc()
            HTTP_DURATION.labels(SERVICE, scope["method"], label).observe(elapsed)
            info(self.log, "request", method=scope["method"], url=label, status=status, ms=round(elapsed * 1000))
