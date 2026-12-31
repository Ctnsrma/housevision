"""The RAG evaluation's scoring rules (ADR-038): a correct answer cites the expected section and states the fact."""
from __future__ import annotations

import json
import sys
from types import SimpleNamespace

from conftest import ROOT

sys.path.insert(0, str(ROOT / "eval"))
from rag_eval import score  # noqa: E402

QUESTIONS = {"in_scope": [{"q": "front setback?", "section": "Setbacks", "fact": "5 ft"},
                          {"q": "riser?", "section": "Riser and tread", "fact": "7 inches"},
                          {"q": "tread?", "section": "Riser and tread", "fact": "10 inches"}],
             "out_of_scope": [{"q": "cricket?"}, {"q": "gold price?"}]}
ANSWERS = {
    "front setback?": {"known": True, "answer": "A front setback of 5 ft.", "citations": [{"section": "Setbacks"}]},
    "riser?": {"known": True, "answer": "At most 7 inches.", "citations": [{"section": "Handrails"}]},  # wrong source
    "tread?": {"known": True, "answer": "Treads are wide.", "citations": [{"section": "Riser and tread"}]},  # no fact
    "cricket?": {"known": False, "answer": "I don't know", "citations": []},
    "gold price?": {"known": True, "answer": "Rs 1", "citations": [{"section": "Setbacks"}]},
}


def test_scoring_needs_the_right_citation_and_the_fact():
    out = score(QUESTIONS, lambda q: ANSWERS[q], lambda q: [SimpleNamespace(heading="Setbacks"), SimpleNamespace(heading="Riser and tread")])
    s = out["summary"]
    assert s["correct_with_citation_pct"] == 33.3 and s["cited_expected_section_pct"] == 66.7
    assert s["retrieval_hit_pct"] == 100.0 and s["correct_declines_pct"] == 50.0


def test_the_evaluation_set_is_the_size_nfr_aiq_02_asks_for_and_names_real_sections():
    q = json.loads((ROOT / "eval" / "questions.json").read_text(encoding="utf-8"))
    assert len(q["in_scope"]) + len(q["out_of_scope"]) == 100
    corpus = json.loads((ROOT / "eval" / "kb_eval.json").read_text(encoding="utf-8")) + json.loads((ROOT / "seed" / "kb.json").read_text(encoding="utf-8"))
    headings = {s["heading"] for d in corpus for s in d["sections"]}
    assert {i["section"] for i in q["in_scope"]} <= headings
    assert all(d["title"].startswith("SAMPLE (placeholder)") for d in corpus)  # never mistaken for real rules
    texts = {s["heading"]: s["text"] for d in corpus for s in d["sections"]}
    assert [i["q"] for i in q["in_scope"] if i["fact"].lower() not in texts[i["section"]].lower()] == []
