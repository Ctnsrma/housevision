"""
The offline provider: deterministic rules, no model. Used in tests, CI and the demo when no Claude credentials are
configured, and a fair baseline for the evaluation runs. It understands common phrasings only and says so.
"""
from __future__ import annotations

import re
from typing import Any

from ..embed import words
from ..kb import Passage
from ..requirements import ParsedRequirement, canonical_room, parse_offline
from . import AnswerResult, AssistResult, Checker

_ROOM_WORDS = {
    "master bedroom": "bedroom", "bedroom": "bedroom", "bed room": "bedroom", "kitchen": "kitchen", "bathroom": "bathroom",
    "toilet": "bathroom", "washroom": "bathroom", "living room": "living", "living": "living", "hall": "living",
    "dining": "dining", "parking": "parking", "garage": "parking", "stair": "stair", "staircase": "stair",
}


_UNIT = r"(?:ft\b|feet|foot|'|m\b|metres?|meters?)"


def _sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", text) if len(s.strip()) > 3]


class OfflineProvider:
    name = "offline"

    def parse(self, text: str) -> ParsedRequirement:
        return parse_offline(text)

    def answer(self, question: str, passages: list[Passage]) -> AnswerResult:
        """Extractive: the sentences sharing most words with the question, quoted from the best passages."""
        q = set(words(question))
        scored: list[tuple[float, int, str]] = []
        for i, p in enumerate(passages[:2]):
            for s in _sentences(p.body):
                overlap = len(q & set(words(s)))
                if overlap:
                    scored.append((overlap + p.score, i, s))
        if not scored:
            return AnswerResult("I don't know: the knowledge base does not cover this.")
        scored.sort(key=lambda t: -t[0])
        best = scored[:2]
        return AnswerResult(" ".join(s for _, _, s in best), [(i, s) for _, i, s in best])

    # ---------------------------------------------------------------- design assistant

    def _rooms(self, layout: dict[str, Any]) -> list[dict[str, Any]]:
        return [r for f in layout.get("floors", []) for r in f.get("rooms", [])]

    def _find_room(self, text: str, layout: dict[str, Any]) -> dict[str, Any] | None:
        rooms = self._rooms(layout)
        low = text.lower()
        for r in sorted(rooms, key=lambda r: -len(r.get("name") or "")):  # a room's own name first
            if r.get("name") and r["name"].lower() in low:
                return r
        for phrase, rtype in sorted(_ROOM_WORDS.items(), key=lambda kv: -len(kv[0])):
            # "bedroom 2" is the second bedroom; "kitchen 2 ft" is an amount, not a room number
            if m := re.search(rf"\b{phrase}(?:\s*(\d+)(?!\.?\d*\s*{_UNIT}))?\b", low):
                same = [r for r in rooms if r.get("type") == rtype or (rtype == "living" and r.get("type") == "living_dining")]
                idx = int(m.group(1)) - 1 if m.group(1) else 0
                if 0 <= idx < len(same):
                    return same[idx]
        extra = canonical_room(low)
        return next((r for r in rooms if extra and r.get("type") == extra), None)

    def assist(self, message: str, layout: dict[str, Any], allowed: tuple[str, ...], check: Checker) -> AssistResult:
        low = message.lower()
        room = self._find_room(message, layout)
        amount = re.search(rf"(\d+(?:\.\d+)?)\s*{_UNIT}", low) or re.search(r"\bby\s+(\d+(?:\.\d+)?)", low)
        n = float(amount.group(1)) if amount else 1.0
        cmd: dict[str, Any] | None = None
        summary = ""
        if room is None:
            return AssistResult("I could not tell which room you mean. Name it as it appears on the plan, "
                                "for example \"make the kitchen 2 ft wider\".")
        label = room.get("name") or room["type"].replace("_", " ")
        if re.search(r"\b(remove|delete|drop)\b", low):
            cmd, summary = {"type": "removeRoom", "roomId": room["id"]}, f"Remove the {label}"
        elif m := re.search(r"\brename\b.*\bto\s+(.+)$", message, re.IGNORECASE):
            name = m.group(1).strip().strip('"').strip("'")[:80]
            cmd, summary = {"type": "updateRoom", "roomId": room["id"], "name": name}, f"Rename the {label} to {name}"
        elif d := re.search(r"\b(left|right|up|down|forward|back(?:ward)?)\b", low):
            dx, dy = {"left": (-n, 0), "right": (n, 0), "up": (0, -n), "forward": (0, -n), "down": (0, n)}.get(d.group(1), (0, n))
            cmd = {"type": "moveRoom", "roomId": room["id"], "x": room["x"] + dx, "y": room["y"] + dy}
            summary = f"Move the {label} {d.group(1)} by {n:g}"
        elif g := re.search(r"\b(bigger|larger|enlarge|increase|wider|widen|deeper|longer|smaller|reduce|shrink|narrower|shorter)\b", low):
            sign = -1 if g.group(1) in ("smaller", "reduce", "shrink", "narrower", "shorter") else 1
            widthwise = g.group(1) in ("wider", "widen", "narrower") or "width" in low
            depthwise = g.group(1) in ("deeper", "longer", "shorter") or "depth" in low or "length" in low
            if widthwise == depthwise:  # "bigger", or both named: both sides
                dw = dd = n
            else:
                dw, dd = (n, 0.0) if widthwise else (0.0, n)
            cmd = {"type": "resizeRoom", "roomId": room["id"], "x": room["x"], "y": room["y"],
                   "w": round(room["w"] + sign * dw, 2), "d": round(room["d"] + sign * dd, 2)}
            summary = f"{'Enlarge' if sign > 0 else 'Shrink'} the {label} to {cmd['w']:g} × {cmd['d']:g}"
        if cmd is None:
            return AssistResult("I can move, resize, rename or remove a room. Say what to change, for example "
                                "\"move bedroom 2 left by 3 ft\".")
        problems = check([cmd])
        if problems:
            return AssistResult("I can't propose that change: " + "; ".join(problems))
        return AssistResult(f"Here is the change for you to review: {summary.lower()}.", summary, [cmd])
