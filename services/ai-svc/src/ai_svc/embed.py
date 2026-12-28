"""
Text embeddings for retrieval (ADR-032).

A hashed bag of words and character trigrams, 384 dimensions, L2-normalised: deterministic, free, offline, and good at
"same words, different forms" (setback / setbacks, Vastu / vaastu). It does not know synonyms it has never seen; a
learned embedding model can replace it behind `embed()` (re-embed the passages when it does: the vectors change).
"""
from __future__ import annotations

import math
import re
from hashlib import blake2b

DIM = 384
_WORD = re.compile(r"\w+", re.UNICODE)
STOP = frozenset(
    "a an the of to in on at for and or is are be by with what which how do does can i my we our it this that as from "
    "should must any there their its me you your if when than then".split()
)


def _stem(w: str) -> str:
    for suf in ("ings", "ing", "ies", "es", "s"):
        if len(w) > len(suf) + 2 and w.endswith(suf):
            return w[: -len(suf)] + ("y" if suf == "ies" else "")
    return w


def words(text: str) -> list[str]:
    return [_stem(w) for w in _WORD.findall(text.lower()) if w not in STOP]


def _add(v: list[float], feature: str, weight: float) -> None:
    h = blake2b(feature.encode("utf-8"), digest_size=8).digest()
    v[int.from_bytes(h[:4], "little") % DIM] += weight if h[4] & 1 else -weight


def embed(text: str) -> list[float]:
    v = [0.0] * DIM
    for w in words(text):
        _add(v, "w:" + w, 1.0)
        padded = f"^{w}$"
        for i in range(len(padded) - 2):
            _add(v, "t:" + padded[i : i + 3], 0.35)
    n = math.sqrt(sum(x * x for x in v))
    return [x / n for x in v] if n else v


def literal(v: list[float]) -> str:
    """pgvector text form."""
    return "[" + ",".join(f"{x:.6f}" for x in v) + "]"
