"""
Guardrails (FR-AI-23, 25, 26, 28).

- Output is checked against the contract before anything uses it: commands against command.v1.json, and only the
  command types the caller's role is offered (design-svc checks again when the user applies them).
- Personal details are removed from text before it leaves for an external model.
- Content the model reads (knowledge-base passages, the design, the user's own text) is data. Prompts say so, and the
  delimiters it is wrapped in cannot be closed from inside it.
"""
from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator
from referencing import Registry, Resource

# ------------------------------------------------------------------ FR-AI-23: tools offered by project role

ROOM_COMMANDS = ("addRoom", "removeRoom", "moveRoom", "resizeRoom", "updateRoom", "addFloor", "removeFloor")
OPENING_COMMANDS = ("addOpening", "updateOpening", "removeOpening", "setEntrance")
FINISH_COMMANDS = ("setFinish",)
ITEM_COMMANDS = ("addItem", "updateItem", "removeItem")
NOTE_COMMANDS = ("addNote", "updateNote", "removeNote")

# ROLES.md Matrix 2 by command type. Items carry their own layer (furniture, electrical, plumbing): design-svc decides
# per item when the commands are applied.
ROLE_COMMANDS: dict[str, tuple[str, ...]] = {
    "owner": ROOM_COMMANDS + OPENING_COMMANDS + FINISH_COMMANDS + ITEM_COMMANDS + NOTE_COMMANDS,
    "architect": ROOM_COMMANDS + OPENING_COMMANDS + FINISH_COMMANDS + NOTE_COMMANDS,
    "designer": FINISH_COMMANDS + ITEM_COMMANDS + NOTE_COMMANDS,
    "technician": ITEM_COMMANDS + NOTE_COMMANDS,
    "viewer": (),
}
MAX_COMMANDS = 20


@lru_cache(maxsize=4)
def _validators(contracts_dir: str) -> dict[str, list[Draft202012Validator]]:
    """One validator per command branch, by type, so an error names the field instead of "not valid under oneOf"."""
    schemas = Path(contracts_dir) / "schemas"
    layout = json.loads((schemas / "layout.v1.json").read_text(encoding="utf-8"))
    command = json.loads((schemas / "command.v1.json").read_text(encoding="utf-8"))
    registry = Registry().with_resource(layout["$id"], Resource.from_contents(layout))
    out: dict[str, list[Draft202012Validator]] = {}
    for branch in command["$defs"]["command"]["oneOf"]:
        t = branch["properties"]["type"]["const"]
        # Same directory as command.v1.json, so its "layout.v1.json#..." references resolve; its $defs come along.
        schema = {**branch, "$id": command["$id"].replace("command.v1.json", f"command-{t}.json"), "$defs": command["$defs"]}
        out.setdefault(t, []).append(Draft202012Validator(schema, registry=registry))
    return out


def check_commands(commands: Any, allowed: tuple[str, ...], contracts_dir: Path) -> list[str]:
    """Problems with a proposed command list; empty when it may be shown to the user."""
    if not isinstance(commands, list) or not commands:
        return ["commands must be a non-empty list"]
    if len(commands) > MAX_COMMANDS:
        return [f"at most {MAX_COMMANDS} commands in one proposal"]
    validators = _validators(str(contracts_dir))
    errors: list[str] = []
    for i, c in enumerate(commands):
        if not isinstance(c, dict):
            errors.append(f"commands[{i}] is not an object")
            continue
        t = c.get("type")
        if t == "batch":
            errors.append(f"commands[{i}]: list the commands directly, not as a batch")
            continue
        if t not in allowed or t not in validators:
            errors.append(f"commands[{i}]: {t!r} is not a change this user may make"
                          + (f"; allowed: {', '.join(allowed)}" if allowed else ""))
            continue
        found = [list(v.iter_errors(c)) for v in validators[t]]
        if any(not f for f in found):
            continue
        e = min(found, key=len)[0]
        path = "/".join(str(p) for p in e.absolute_path)
        errors.append(f"commands[{i}]{('/' + path) if path else ''}: {e.message[:200]}")
    return errors


# ------------------------------------------------------------------ FR-AI-28: data minimisation

_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_PHONE = re.compile(r"(?<!\w)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\w)")
_PAN = re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")
_AADHAAR = re.compile(r"\b\d{4}\s?\d{4}\s?\d{4}\b")


def redact(text: str) -> str:
    text = _EMAIL.sub("[email removed]", text)
    text = _AADHAAR.sub("[id removed]", text)
    text = _PHONE.sub("[phone removed]", text)
    return _PAN.sub("[id removed]", text)


# ------------------------------------------------------------------ FR-AI-25: data, never instructions

def fence(tag: str, text: str) -> str:
    """Wrap untrusted text in <tag>...</tag>; a closing tag inside the text cannot end the block early."""
    safe = re.sub(rf"</?\s*{tag}\b[^>]*>", "", text, flags=re.IGNORECASE)
    return f"<{tag}>\n{safe}\n</{tag}>"


def layout_summary(layout: dict[str, Any]) -> str:
    """The design as compact JSON for the model: plot, rooms with ids and rectangles, openings, entrance."""
    floors = []
    for f in layout.get("floors", []):
        floors.append({
            "level": f.get("level"),
            "rooms": [{k: r[k] for k in ("id", "type", "name", "x", "y", "w", "d") if k in r} for r in f.get("rooms", [])],
            "openings": [{k: o[k] for k in ("id", "kind", "room", "side", "offset", "width") if k in o} for o in f.get("openings", [])],
        })
    return json.dumps({"plot": layout.get("plot"), "entranceRoomId": layout.get("entranceRoomId"), "floors": floors},
                      separators=(",", ":"))
