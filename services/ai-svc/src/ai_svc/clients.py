"""
Calls to other services, always with the user's own token, so they answer with the user's own permissions
(no cross-service database reads). Their problem responses pass through unchanged.
"""
from __future__ import annotations

from typing import Any, Protocol

import httpx

from .observability import CORRELATION_HEADER, correlation_id
from .problems import BASE, Problem


class Upstreams(Protocol):
    def membership(self, project_id: str, token: str) -> dict[str, Any]: ...
    def design(self, design_id: str, token: str) -> dict[str, Any]: ...


class HttpUpstreams:
    def __init__(self, project_url: str, design_url: str, timeout: float = 5.0):
        self.project_url, self.design_url = project_url.rstrip("/"), design_url.rstrip("/")
        self.http = httpx.Client(timeout=timeout)

    def _get(self, url: str, token: str) -> dict[str, Any]:
        try:
            cid = correlation_id()
            r = self.http.get(url, headers={"authorization": f"Bearer {token}", **({CORRELATION_HEADER: cid} if cid else {})})
        except httpx.HTTPError as e:
            raise Problem(503, "dependency-unavailable", "Service unavailable", "a service this needs is not answering") from e
        if r.status_code >= 400:
            try:
                b = r.json()
                code = str(b.get("type", "")).removeprefix(BASE) or "upstream"
                raise Problem(r.status_code, code, b.get("title", "Error"), b.get("detail"))
            except ValueError:
                raise Problem(502 if r.status_code >= 500 else r.status_code, "upstream", "Upstream error") from None
        return r.json()

    def membership(self, project_id: str, token: str) -> dict[str, Any]:
        return self._get(f"{self.project_url}/v1/projects/{project_id}/membership", token)

    def design(self, design_id: str, token: str) -> dict[str, Any]:
        return self._get(f"{self.design_url}/v1/designs/{design_id}", token)
