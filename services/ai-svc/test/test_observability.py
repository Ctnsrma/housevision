"""Logs, correlation ids, metrics and AI call records (NFR-OBS-01, 02, 06, 07). No database needed."""
from __future__ import annotations

import json
import logging
from types import SimpleNamespace as NS

from fastapi import FastAPI
from fastapi.testclient import TestClient

from ai_svc import problems
from ai_svc.observability import REGISTRY, JsonFormatter, ObservabilityMiddleware, correlation_id, fingerprint, mask
from ai_svc.problems import Problem
from ai_svc.providers import ProviderDeclined
from ai_svc.providers.claude import ClaudeProvider, cost_usd_micros


def sample(name: str, **labels: str) -> float:
    return REGISTRY.get_sample_value(name, {"service": "ai-svc", **labels}) or 0.0


def app() -> TestClient:
    a = FastAPI()
    problems.install(a)
    a.add_middleware(ObservabilityMiddleware)

    @a.get("/things/{thing_id}")
    def thing(thing_id: str) -> dict:
        return {"id": thing_id, "correlationId": correlation_id()}

    @a.get("/clash")
    def clash() -> dict:
        raise Problem(409, "conflict", "Conflict", "no")

    @a.get("/crash")
    def crash() -> dict:
        raise RuntimeError("internal for someone@example.com")

    return TestClient(a, raise_server_exceptions=False)


class Capture(logging.Handler):
    def __init__(self) -> None:
        super().__init__()
        self.setFormatter(JsonFormatter())
        self.lines: list[dict] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.lines.append(json.loads(self.format(record)))


def capture() -> Capture:
    h = Capture()
    root = logging.getLogger()
    root.addHandler(h)
    root.setLevel(logging.INFO)
    return h


def test_correlation_id_in_and_out_and_in_logs():
    c, h = app(), capture()
    try:
        r = c.get("/things/1", headers={"x-correlation-id": "abc-123"})
        assert r.headers["x-correlation-id"] == "abc-123" and r.json()["correlationId"] == "abc-123"
        line = next(l for l in h.lines if l["msg"] == "request")
        assert line == {**line, "service": "ai-svc", "correlationId": "abc-123", "url": "/things/{thing_id}", "status": 200, "level": "info"}
        bad = c.get("/things/2", headers={"x-correlation-id": "not valid!"})
        assert bad.headers["x-correlation-id"] != "not valid!" and len(bad.headers["x-correlation-id"]) == 36
    finally:
        logging.getLogger().removeHandler(h)


def test_red_metrics_by_route_template():
    c = app()
    before = sample("hv_http_requests_total", method="GET", route="/things/{thing_id}", status="200")
    c.get("/things/a"); c.get("/things/b")
    c.get("/clash"); c.get("/nowhere")
    assert sample("hv_http_requests_total", method="GET", route="/things/{thing_id}", status="200") == before + 2
    assert sample("hv_http_requests_total", method="GET", route="/clash", status="409") >= 1
    assert sample("hv_http_requests_total", method="GET", route="unmatched", status="404") >= 1
    assert sample("hv_http_request_duration_seconds_count", method="GET", route="/things/{thing_id}") >= 2


def test_problem_bodies_carry_the_correlation_id():
    r = app().get("/clash", headers={"x-correlation-id": "c-409"})
    assert r.status_code == 409 and r.json()["correlationId"] == "c-409"


def test_crash_is_logged_once_with_stack_and_fingerprint_and_masked():
    c, h = app(), capture()
    try:
        before = sample("hv_errors_total", type="RuntimeError", where="http")
        r = c.get("/crash", headers={"x-correlation-id": "c-500"})
        assert r.status_code == 500 and r.json()["correlationId"] == "c-500" and r.headers["x-correlation-id"] == "c-500"
        errors = [l for l in h.lines if l["level"] == "error"]
        assert len(errors) == 1
        e = errors[0]
        assert e["msg"] == "unexpected error" and e["route"] == "/crash" and e["correlationId"] == "c-500"
        assert len(e["fingerprint"]) == 12 and e["err"]["type"] == "RuntimeError" and "Traceback" in e["err"]["stack"]
        assert "someone@example.com" not in json.dumps(e) and "s***@example.com" in e["err"]["message"]
        assert sample("hv_errors_total", type="RuntimeError", where="http") == before + 1
        assert next(l for l in h.lines if l["msg"] == "request")["status"] == 500
    finally:
        logging.getLogger().removeHandler(h)


def test_fingerprint_groups_by_type_and_place_not_message():
    def boom(msg: str) -> BaseException:
        try:
            raise KeyError(msg)
        except KeyError as e:
            return e
    assert fingerprint(boom("a")) == fingerprint(boom("b"))
    assert fingerprint(boom("a")) != fingerprint(ValueError("a"))


def test_mask_matches_the_node_logger():
    assert mask("mail ravi.kumar@example.in or call +91 98765 43210") == "mail r***@example.in or call ***3210"


def test_cost_in_millionths_of_a_dollar():
    # claude-opus-5-5: $4 / $20 / $0.20 per million input / output / cache-read tokens; cache writes 1.25x input
    assert cost_usd_micros("claude-opus-5-5", 1000, 500, 0, 0) == 14000         # $0.004 + $0.010
    assert cost_usd_micros("claude-opus-5-5", 0, 0, 10000, 1000) == 2000 + 5000
    assert cost_usd_micros("claude-sonnet-5-5", 1_000_000, 0, 0, 0) == 2_000_000
    assert cost_usd_micros("some-new-model", 1, 1, 0, 0) is None


def test_every_ai_call_is_logged_with_model_tokens_cost_and_latency_but_no_content():
    usage = NS(input_tokens=1200, output_tokens=300, cache_read_input_tokens=0, cache_creation_input_tokens=0)
    reply = NS(content=[NS(type="text", text="secret answer")], stop_reason="end_turn", parsed_output=None,
               model="claude-opus-5-5", usage=usage, _request_id="req_1")
    refusal = NS(content=[], stop_reason="refusal", parsed_output=None, model="claude-opus-5-5",
                 usage=NS(input_tokens=50, output_tokens=0, cache_read_input_tokens=None, cache_creation_input_tokens=None))
    replies = [reply, refusal]
    messages = NS(create=lambda **kw: replies.pop(0))
    p = ClaudeProvider("claude-opus-5-5", client=NS(beta=NS(messages=messages)))  # type: ignore[arg-type]
    h = capture()
    try:
        before = sample("hv_ai_tokens_total", kind="answer", model="claude-opus-5-5", direction="input")
        cost_before = sample("hv_ai_cost_usd_micros_total", kind="answer", model="claude-opus-5-5")
        p.answer("what is the setback for ravi@example.com?", [])
        try:
            p.answer("again", [])
            raise AssertionError("expected a refusal")
        except ProviderDeclined:
            pass
        calls = [l for l in h.lines if l["msg"] == "ai call"]
        assert len(calls) == 2
        ok, declined = calls
        assert ok == {**ok, "kind": "answer", "model": "claude-opus-5-5", "outcome": "ok",
                      "usage": {"input": 1200, "output": 300, "cacheRead": 0, "cacheWrite": 0}, "costUsdMicros": 10800, "requestId": "req_1"}
        assert isinstance(ok["ms"], int) and declined["outcome"] == "declined" and declined["usage"]["input"] == 50
        text = json.dumps(calls)
        assert "setback" not in text and "ravi" not in text and "secret answer" not in text and "userId" not in text
        assert sample("hv_ai_tokens_total", kind="answer", model="claude-opus-5-5", direction="input") == before + 1250
        assert sample("hv_ai_cost_usd_micros_total", kind="answer", model="claude-opus-5-5") == cost_before + 10800 + 200
        assert sample("hv_ai_calls_total", kind="answer", model="claude-opus-5-5", outcome="declined") >= 1
        assert sample("hv_ai_call_duration_seconds_count", kind="answer") >= 2
    finally:
        logging.getLogger().removeHandler(h)
