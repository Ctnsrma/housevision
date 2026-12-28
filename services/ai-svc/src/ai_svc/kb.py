"""Knowledge base: documents split into passages, embedded into pgvector, searched by cosine similarity (FR-AI-09, 31)."""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Any

from .db import Db
from .embed import embed, literal
from .problems import not_found

MAX_PASSAGE = 1200  # characters; longer sections are split on paragraph, then sentence boundaries
# Below this cosine similarity a passage is not about the question. With the hashing embedder an unrelated passage
# scores about 0-0.1 and one sharing the question's key words 0.25 or more (test/test_embed.py).
MIN_SCORE = 0.2


@dataclass(frozen=True)
class Passage:
    id: str
    document_id: str
    title: str
    heading: str
    body: str
    score: float


def split(text: str, limit: int = MAX_PASSAGE) -> list[str]:
    text = text.strip()
    if len(text) <= limit:
        return [text]
    out: list[str] = []
    cur = ""
    pieces = [p for p in text.split("\n\n") if p.strip()]
    if len(pieces) == 1:
        pieces = [s.strip() + " " for s in text.replace("\n", " ").split(". ") if s.strip()]
    for p in pieces:
        if cur and len(cur) + len(p) + 2 > limit:
            out.append(cur.strip())
            cur = ""
        while len(p) > limit:  # one huge sentence: hard split
            out.append(p[:limit].strip())
            p = p[limit:]
        cur += p + "\n\n"
    if cur.strip():
        out.append(cur.strip())
    return out


class KnowledgeBase:
    def __init__(self, db: Db):
        self.db = db

    def add(self, title: str, source: str | None, sections: list[dict[str, str]], created_by: str | None) -> dict[str, Any]:
        doc_id = str(uuid.uuid4())
        with self.db.tx() as c:
            row = c.execute("INSERT INTO kb_documents (id, title, source, created_by) VALUES (%s, %s, %s, %s) RETURNING created_at",
                            (doc_id, title, source, created_by)).fetchone()
            ord_ = 0
            for s in sections:
                for part in split(s["text"]):
                    # The heading is part of what is searched: "Setbacks" answers "how much setback".
                    c.execute("INSERT INTO kb_passages (id, document_id, ord, heading, body, embedding) VALUES (%s, %s, %s, %s, %s, %s::vector)",
                              (str(uuid.uuid4()), doc_id, ord_, s["heading"], part, literal(embed(f"{title} {s['heading']} {part}"))))
                    ord_ += 1
        return {"id": doc_id, "title": title, "source": source, "sections": [s["heading"] for s in sections],
                "createdAt": row["created_at"].isoformat().replace("+00:00", "Z")}

    def list(self) -> list[dict[str, Any]]:
        with self.db.tx() as c:
            rows = c.execute(
                """SELECT d.id, d.title, d.source, d.created_at,
                          COALESCE(array_agg(DISTINCT p.heading) FILTER (WHERE p.id IS NOT NULL), '{}') AS sections
                   FROM kb_documents d LEFT JOIN kb_passages p ON p.document_id = d.id
                   GROUP BY d.id ORDER BY d.created_at, d.id""").fetchall()
        return [{"id": str(r["id"]), "title": r["title"], "source": r["source"], "sections": list(r["sections"]),
                 "createdAt": r["created_at"].isoformat().replace("+00:00", "Z")} for r in rows]

    def delete(self, doc_id: str) -> None:
        with self.db.tx() as c:
            if not c.execute("DELETE FROM kb_documents WHERE id = %s", (doc_id,)).rowcount:
                raise not_found("no such document")

    def count(self) -> int:
        with self.db.tx() as c:
            return c.execute("SELECT count(*) AS n FROM kb_documents").fetchone()["n"]

    def search(self, query: str, k: int = 4, min_score: float = MIN_SCORE) -> list[Passage]:
        with self.db.tx() as c:
            rows = c.execute(
                """SELECT p.id, p.document_id, d.title, p.heading, p.body, 1 - (p.embedding <=> %s::vector) AS score
                   FROM kb_passages p JOIN kb_documents d ON d.id = p.document_id
                   ORDER BY p.embedding <=> %s::vector, p.id LIMIT %s""",
                (literal(embed(query)),) * 2 + (k,)).fetchall()
        return [Passage(str(r["id"]), str(r["document_id"]), r["title"], r["heading"], r["body"], float(r["score"]))
                for r in rows if float(r["score"]) >= min_score]
