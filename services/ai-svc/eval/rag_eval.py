"""
RAG evaluation (paper Table II: answers with the correct citation > 90%; NFR-AIQ-02: >= 85% correct with a citation
and >= 90% correct declines). ADR-038.

Builds the service as it runs (create_app, the knowledge base on PostgreSQL + pgvector, the chosen provider), loads
the seed documents and the evaluation corpus (eval/kb_eval.json), and asks every question in eval/questions.json
through POST /v1/ai/ask.

  In scope:     correct = the answer cites the expected section AND contains the expected fact.
  Out of scope: correct = the answer says it does not know (known = false, no citations).
  Retrieval:    the expected section is among the passages the search returned (before any model).

  TEST_DATABASE_URL=... python eval/rag_eval.py [--provider offline|claude] [--json file]

The questions were written by the development team against the sample corpus, so the figures measure the pipeline
(search, grounding, refusal), not legal accuracy; the corpus values are placeholders.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
CONTRACTS = ROOT.parents[1] / "packages" / "contracts"

import jwt  # noqa: E402
import psycopg  # noqa: E402
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from ai_svc.app import Deps, create_app  # noqa: E402
from ai_svc.auth import create_verifier  # noqa: E402
from ai_svc.db import Db, run_migrations  # noqa: E402
from ai_svc.kb import KnowledgeBase  # noqa: E402
from ai_svc.main import seed_kb  # noqa: E402
from ai_svc.providers import create as create_provider  # noqa: E402


class NoUpstreams:
    """/ask needs no project or design: nothing upstream is called."""

    def membership(self, *_a):  # pragma: no cover - not reached by /ask
        raise AssertionError("not used")

    design = membership


def score(questions: dict, ask, search) -> dict:
    rows = []
    for item in questions["in_scope"]:
        b = ask(item["q"])
        sections = [c["section"] for c in b["citations"]]
        retrieved = [p.heading for p in search(item["q"])]
        cited = item["section"] in sections
        fact = item["fact"].lower() in b["answer"].lower()
        rows.append({"kind": "in_scope", "q": item["q"], "expected": item["section"], "known": b["known"], "cited": sections,
                     "retrieved": retrieved, "retrieval_hit": item["section"] in retrieved, "cited_expected": cited,
                     "fact_found": fact, "correct": bool(b["known"] and cited and fact)})
    for item in questions["out_of_scope"]:
        b = ask(item["q"])
        rows.append({"kind": "out_of_scope", "q": item["q"], "known": b["known"], "cited": [c["section"] for c in b["citations"]],
                     "correct": not b["known"] and not b["citations"]})
    ins = [r for r in rows if r["kind"] == "in_scope"]
    outs = [r for r in rows if r["kind"] == "out_of_scope"]
    pct = lambda xs: round(100 * sum(1 for x in xs if x) / len(xs), 1) if xs else None  # noqa: E731
    return {
        "summary": {
            "in_scope": len(ins), "out_of_scope": len(outs),
            "correct_with_citation_pct": pct([r["correct"] for r in ins]),
            "cited_expected_section_pct": pct([r["cited_expected"] for r in ins]),
            "retrieval_hit_pct": pct([r["retrieval_hit"] for r in ins]),
            "answered_pct": pct([r["known"] for r in ins]),
            "correct_declines_pct": pct([r["correct"] for r in outs]),
            "targets": {"table_ii_correct_citation_pct": 90, "nfr_aiq_02_correct_with_citation_pct": 85, "nfr_aiq_02_declines_pct": 90},
        },
        "rows": rows,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--provider", default="offline")
    ap.add_argument("--model", default=os.environ.get("AI_MODEL", "claude-opus-5-5"))
    ap.add_argument("--json")
    args = ap.parse_args()
    base = os.environ.get("TEST_DATABASE_URL")
    if not base:
        print("set TEST_DATABASE_URL (PostgreSQL with pgvector)", file=sys.stderr)
        return 2
    url = base.rsplit("/", 1)[0] + "/hv_eval_ai"
    with psycopg.connect(base, autocommit=True) as c:
        c.execute("DROP DATABASE IF EXISTS hv_eval_ai WITH (FORCE)")
        c.execute("CREATE DATABASE hv_eval_ai")
    run_migrations(url)
    db = Db(url)
    kb = KnowledgeBase(db)
    seed_kb(kb, ROOT / "seed" / "kb.json")
    for doc in json.loads((ROOT / "eval" / "kb_eval.json").read_text(encoding="utf-8")):
        kb.add(doc["title"], doc.get("source"), doc["sections"], None)
    key = Ed25519PrivateKey.generate()
    app = create_app(Deps(db=db, verify=create_verifier(key=key.public_key()), upstreams=NoUpstreams(),
                          provider=create_provider(args.provider, args.model), contracts_dir=CONTRACTS))
    questions = json.loads((ROOT / "eval" / "questions.json").read_text(encoding="utf-8"))

    def headers() -> dict[str, str]:
        # A fresh user per question keeps the daily AI allowance (50 a day) out of the measurement.
        p = {"sub": str(uuid.uuid4()), "sid": "s", "roles": ["user"], "acct": "homeowner", "ev": True,
             "iss": "housevision-identity", "aud": "housevision", "exp": int(time.time()) + 600}
        return {"authorization": "Bearer " + jwt.encode(p, key, algorithm="EdDSA")}

    with TestClient(app) as client:
        def ask(q: str) -> dict:
            r = client.post("/v1/ai/ask", headers=headers(), json={"question": q})
            r.raise_for_status()
            return r.json()
        out = score(questions, ask, kb.search)
    db.close()
    s = out["summary"]
    print(f"provider {args.provider}; {s['in_scope']} questions in scope, {s['out_of_scope']} out of scope")
    print(f"  correct, with the expected citation: {s['correct_with_citation_pct']}%  (Table II > 90%, NFR-AIQ-02 >= 85%)")
    print(f"  cited the expected section:          {s['cited_expected_section_pct']}%")
    print(f"  search found the expected section:   {s['retrieval_hit_pct']}%")
    print(f"  answered at all:                     {s['answered_pct']}%")
    print(f"  correct declines out of scope:       {s['correct_declines_pct']}%  (NFR-AIQ-02 >= 90%)")
    misses = [r for r in out["rows"] if not r["correct"]]
    for r in misses[:40]:
        why = ("answered" if r["kind"] == "out_of_scope" else
               "not found by search" if not r["retrieval_hit"] else "declined" if not r["known"] else
               "cited " + ", ".join(r["cited"]) if not r["cited_expected"] else "fact missing")
        print(f"  MISS [{r['kind']}] {r['q']} -> {why}")
    if args.json:
        Path(args.json).write_text(json.dumps({"provider": args.provider, **out}, indent=1), encoding="utf-8")
    ok = s["correct_with_citation_pct"] > 90 and s["correct_declines_pct"] >= 90
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
