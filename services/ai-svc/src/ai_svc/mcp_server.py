"""
MCP adapter (ADR-032): HouseVision's AI features as tools for an MCP client such as Claude Desktop or Claude Code.

It is a thin client of the public API through the api-gateway, with the user's own access token, so an agent can do
no more than the user can (user permission ∩ token scope ∩ tools offered). It only reads and proposes: design changes
come back as proposals the user applies in the editor; nothing here changes a design or a requirement.

    HV_API_URL=http://localhost:18080 HV_ACCESS_TOKEN=<token> python -m ai_svc.mcp_server
"""
from __future__ import annotations

import os
from typing import Any

import httpx
from mcp.server.mcpserver import MCPServer

server = MCPServer(
    name="housevision",
    instructions="Tools for HouseVision house designs. Answers about building rules come only from HouseVision's "
                 "knowledge base, with citations. Design changes are proposals: tell the user to review and apply "
                 "them in the HouseVision editor.",
)


def _api(method: str, path: str, body: dict[str, Any] | None = None) -> Any:
    base = os.environ.get("HV_API_URL", "http://localhost:8080").rstrip("/")
    token = os.environ.get("HV_ACCESS_TOKEN")
    if not token:
        return {"error": "HV_ACCESS_TOKEN is not set"}
    r = httpx.request(method, base + path, json=body, headers={"authorization": f"Bearer {token}"}, timeout=90.0)
    if r.status_code >= 400:
        try:
            p = r.json()
            return {"error": p.get("detail") or p.get("title"), "status": r.status_code}
        except ValueError:
            return {"error": f"HTTP {r.status_code}"}
    return r.json()


@server.tool(description="Answer a question about building rules, Vastu or materials from the HouseVision knowledge "
                         "base, with citations. Says it does not know when the knowledge base does not cover it.")
def ask_knowledge_base(question: str) -> Any:
    return _api("POST", "/v1/ai/ask", {"question": question})


@server.tool(description="Turn a description of a house into requirement form values for a project. Returns the "
                         "values and what is missing; the user confirms them in HouseVision before they are saved.")
def parse_requirements(project_id: str, description: str) -> Any:
    return _api("POST", f"/v1/ai/projects/{project_id}/requirements/parse", {"text": description})


@server.tool(description="Propose editor commands for a design from an instruction such as 'make the kitchen 2 ft "
                         "wider'. Returns a proposal the user reviews and applies in the HouseVision editor.")
def propose_design_change(design_id: str, instruction: str) -> Any:
    return _api("POST", f"/v1/ai/designs/{design_id}/assistant", {"message": instruction})


@server.tool(description="The user's HouseVision projects (id, name, status).")
def list_projects() -> Any:
    return _api("GET", "/v1/projects")


if __name__ == "__main__":
    server.run("stdio")
