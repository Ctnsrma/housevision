"""
Requirement parsing (FR-AI-01..05): the shape a provider returns, room synonyms, the offline rule-based parser, and the
step that turns a parse into form fields. Every value is range-checked against site-svc's requirement document before
it is returned (FR-AI-26); out-of-range values are dropped, not clamped. Nothing here saves anything (FR-AI-05).
"""
from __future__ import annotations

import re
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

EXTRA_ROOMS = ("puja", "study", "store", "balcony", "utility", "guest")
STYLES = ("modern", "contemporary", "traditional", "minimalist", "indo_contemporary", "colonial")
CONSTRUCTION_TYPES = ("rcc_frame", "load_bearing", "steel_frame", "prefab")

# FR-AI-03, 04: names people use for the same room, English, Hindi and Hinglish. Longest first when matching.
ROOM_SYNONYMS: dict[str, tuple[str, ...]] = {
    "puja": ("pooja room", "puja room", "prayer room", "pooja ghar", "puja ghar", "mandir", "temple", "pooja", "puja",
             "पूजा घर", "पूजा कक्ष", "पूजा", "मंदिर"),
    "study": ("home office", "study room", "office room", "library", "study", "office", "padhai ka kamra", "अध्ययन कक्ष"),
    "store": ("store room", "storeroom", "storage room", "storage", "store", "bhandar", "भंडार"),
    "balcony": ("balcony", "balconies", "balkani", "बालकनी"),
    "utility": ("utility room", "utility area", "wash area", "laundry", "utility", "dhulai"),
    "guest": ("guest bedroom", "guest room", "mehman kamra", "मेहमान कक्ष"),
}

# Required fields the user must give; anything else has a form default (FR-AI-02).
REQUIRED = ("/plot/width", "/plot/depth", "/builtUpArea", "/floors", "/budgetPaise", "/rooms/bedrooms", "/rooms/bathrooms")


class Evidence(BaseModel):
    field: str = Field(description="Name of the field in this object the quote supports, e.g. bedrooms")
    quote: str = Field(description="The exact words from the description")


class ParsedRequirement(BaseModel):
    """What a provider extracts. Every field is optional: leave out what the description does not say."""
    unit: Optional[Literal["ft", "m"]] = None
    plot_width: Optional[float] = Field(None, description="Plot frontage, in unit")
    plot_depth: Optional[float] = Field(None, description="Plot depth, in unit")
    built_up_area: Optional[float] = Field(None, description="Total built-up area over all floors, in unit squared")
    floors: Optional[int] = Field(None, description="Number of floors including ground: G+1 is 2")
    budget_rupees: Optional[float] = Field(None, description="Budget in rupees: 50 lakh is 5000000, 1.2 crore is 12000000")
    budget_includes_interiors: Optional[bool] = None
    construction_type: Optional[Literal["rcc_frame", "load_bearing", "steel_frame", "prefab"]] = None
    bedrooms: Optional[int] = None
    bathrooms: Optional[int] = None
    kitchens: Optional[int] = None
    attached_bathrooms: Optional[int] = None
    living_dining: Optional[Literal["combined", "separate"]] = None
    parking_slots: Optional[int] = Field(None, description="Car parking spaces")
    extra_rooms: list[str] = Field(default_factory=list, description="Other rooms by the user's own words, e.g. pooja room, study")
    style: Optional[Literal["modern", "contemporary", "traditional", "minimalist", "indo_contemporary", "colonial"]] = None
    vastu: Optional[bool] = Field(None, description="True when the user wants a Vastu-compliant design")
    evidence: list[Evidence] = Field(default_factory=list)


def canonical_room(name: str) -> str | None:
    n = " ".join(name.lower().split())
    for room, names in ROOM_SYNONYMS.items():
        if n == room or n in names:
            return room
    for room, names in ROOM_SYNONYMS.items():  # "a small pooja room near the kitchen"
        if any(re.search(rf"(?<!\w){re.escape(s)}(?!\w)", n) for s in names):
            return room
    return None


# ------------------------------------------------------------------ offline parser (no model)

_NUM_WORDS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "ek": 1, "do": 2, "teen": 3, "char": 4,
              "chaar": 4, "paanch": 5, "single": 1, "double": 2, "एक": 1, "दो": 2, "तीन": 3, "चार": 4}
_N = r"(\d+(?:\.\d+)?|" + "|".join(sorted(_NUM_WORDS, key=len, reverse=True)) + r")"


def _num(s: str) -> float:
    return float(_NUM_WORDS.get(s.lower(), s) if not s.replace(".", "", 1).isdigit() else s)


def _find(pattern: str, text: str) -> re.Match[str] | None:
    return re.search(pattern, text, re.IGNORECASE)


def parse_offline(text: str) -> ParsedRequirement:
    """Deterministic parse of common phrasings (used when no model is configured, and in tests)."""
    t = " ".join(text.split())
    p = ParsedRequirement()
    ev: list[Evidence] = []

    def note(field: str, m: re.Match[str]) -> None:
        ev.append(Evidence(field=field, quote=m.group(0).strip()))

    if m := _find(r"(\d+(?:\.\d+)?)\s*(?:ft|feet|')?\s*(?:x|×|by|\*)\s*(\d+(?:\.\d+)?)\s*(ft|feet|foot|m|metres?|meters?|mtr)?", t):
        p.plot_width, p.plot_depth = float(m.group(1)), float(m.group(2))
        p.unit = "m" if (m.group(3) or "").lower().startswith("m") else "ft"
        note("plot_width", m)
    if m := _find(r"(\d[\d,]*(?:\.\d+)?)\s*(sq\.?\s*ft|sqft|square feet|sq\.?\s*m|sqm|square met(?:re|er)s?|m²|ft²)", t):
        p.built_up_area = float(m.group(1).replace(",", ""))
        if p.unit is None:
            p.unit = "m" if "m" in m.group(2).lower().replace("ft", "") else "ft"
        note("built_up_area", m)
    if m := _find(r"\bG\s*\+\s*(\d)\b", t):
        p.floors = int(m.group(1)) + 1
        note("floors", m)
    elif m := _find(rf"\b{_N}[\s-]*(?:floors?|stor(?:e)?y|stories|storeys|manzil[a]?)\b", t):
        p.floors = int(_num(m.group(1)))
        note("floors", m)
    elif m := _find(r"\b(duplex|bungalow with first floor)\b", t):
        p.floors = 2
        note("floors", m)
    if m := _find(r"(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*(lakhs?|lacs?|l\b|crores?|cr\b)", t):
        mult = 10_000_000 if m.group(2).lower().startswith("c") else 100_000
        p.budget_rupees = float(m.group(1)) * mult
        note("budget_rupees", m)
    elif m := _find(r"(?:₹|rs\.?|inr)\s*(\d[\d,]{4,})", t):
        p.budget_rupees = float(m.group(1).replace(",", ""))
        note("budget_rupees", m)
    if _find(r"(includ\w*|with)\s+(the\s+)?interiors?", t):
        p.budget_includes_interiors = True
    elif _find(r"(without|excluding|excl\.?)\s+interiors?", t):
        p.budget_includes_interiors = False
    if m := _find(r"\b(\d)\s*bhk\b", t):
        p.bedrooms, p.kitchens = int(m.group(1)), 1
        note("bedrooms", m)
    if m := _find(rf"\b{_N}\s*(?:bed\s?rooms?|beds?|शयनकक्ष|kamre|bedroom)\b", t):
        p.bedrooms = int(_num(m.group(1)))
        note("bedrooms", m)
    if m := _find(rf"\b{_N}\s*(?:bath\s?rooms?|baths|toilets?|washrooms?|बाथरूम|शौचालय)\b", t):
        p.bathrooms = int(_num(m.group(1)))
        note("bathrooms", m)
    if m := _find(rf"\b{_N}\s*(?:attached\s+(?:bath\s?rooms?|baths|toilets?))\b", t):
        p.attached_bathrooms = int(_num(m.group(1)))
        note("attached_bathrooms", m)
    elif _find(r"\ball\s+(?:bed\s?rooms?\s+)?(?:with\s+)?attached\b|\battached\s+bath\w*\s+(?:in|for)\s+(?:all|every)", t) and p.bedrooms:
        p.attached_bathrooms = p.bedrooms
    if m := _find(rf"\b{_N}\s*kitchens?\b", t):
        p.kitchens = int(_num(m.group(1)))
    elif _find(r"\b(kitchen|rasoi|रसोई)\b", t) and p.kitchens is None:
        p.kitchens = 1
    if m := _find(rf"\b(?:parking\s+for\s+{_N}\s*cars?|{_N}\s*cars?\s*parking|{_N}\s*parking)\b", t):
        p.parking_slots = int(_num(next(g for g in m.groups() if g)))
        note("parking_slots", m)
    elif _find(r"\b(car parking|parking|garage)\b", t):
        p.parking_slots = 1
    if _find(r"\bseparate\s+(?:living\s+and\s+)?dining\b", t):
        p.living_dining = "separate"
    elif _find(r"\b(living[\s-]+(?:cum|and|\+|&)[\s-]+dining|combined\s+living|open\s+(?:plan|living))\b", t):
        p.living_dining = "combined"
    for style in sorted(STYLES, key=len, reverse=True):
        if _find(rf"\b{style.replace('_', '[- ]')}\b", t):
            p.style = style  # type: ignore[assignment]
            break
    if _find(r"\b(vastu|vaastu|वास्तु)\b", t):
        p.vastu = not _find(r"\b(no|without|don'?t (?:need|want)|not)\s+(?:\w+\s+){0,2}(vastu|vaastu)\b", t)
    if _find(r"\bload[\s-]bearing\b", t):
        p.construction_type = "load_bearing"
    elif _find(r"\b(rcc|concrete frame)\b", t):
        p.construction_type = "rcc_frame"
    elif _find(r"\bsteel\b", t):
        p.construction_type = "steel_frame"
    elif _find(r"\bprefab\w*\b", t):
        p.construction_type = "prefab"
    low = t.lower()
    for room, names in ROOM_SYNONYMS.items():
        for s in names:
            if re.search(rf"(?<!\w){re.escape(s)}(?!\w)", low):
                p.extra_rooms.append(s)
                break
    p.evidence = ev
    return p


# ------------------------------------------------------------------ parse -> form fields (both providers)

def _int_in(v: Any, lo: int, hi: int) -> int | None:
    return int(v) if isinstance(v, (int, float)) and float(v).is_integer() and lo <= v <= hi else None


def _pos(v: Any, hi: float) -> float | None:
    return float(v) if isinstance(v, (int, float)) and 0 < v <= hi else None


def to_fields(p: ParsedRequirement) -> dict[str, Any]:
    """Form fields (JSON pointers into site-svc's requirement document), what is missing, and what has no field."""
    fields: list[dict[str, Any]] = []
    quotes = {e.field: e.quote for e in p.evidence}

    def put(path: str, value: Any, field: str | None = None) -> None:
        if value is None:
            return
        f: dict[str, Any] = {"path": path, "value": value}
        if field and field in quotes:
            f["quote"] = quotes[field][:200]
        fields.append(f)

    has_lengths = any(v is not None for v in (p.plot_width, p.plot_depth, p.built_up_area))
    if has_lengths:
        put("/unit", p.unit or "ft")
    put("/plot/width", _pos(p.plot_width, 5000), "plot_width")
    put("/plot/depth", _pos(p.plot_depth, 5000), "plot_width")
    put("/builtUpArea", _pos(p.built_up_area, 1_000_000), "built_up_area")
    put("/floors", _int_in(p.floors, 1, 4), "floors")  # TBD-4: 1-4 assumed
    if p.budget_rupees is not None and 0 <= p.budget_rupees <= 1e12:
        put("/budgetPaise", int(round(p.budget_rupees * 100)), "budget_rupees")  # money is integer paise
    if isinstance(p.budget_includes_interiors, bool):
        put("/budgetIncludesInteriors", p.budget_includes_interiors)
    if p.construction_type in CONSTRUCTION_TYPES:
        put("/constructionType", p.construction_type)
    put("/rooms/bedrooms", _int_in(p.bedrooms, 0, 12), "bedrooms")
    put("/rooms/bathrooms", _int_in(p.bathrooms, 0, 12), "bathrooms")
    put("/rooms/kitchens", _int_in(p.kitchens, 0, 4), "kitchens")
    att = _int_in(p.attached_bathrooms, 0, 12)
    if att is not None and att <= min(p.bedrooms or 0, p.bathrooms or 0):
        put("/rooms/attachedBathrooms", att, "attached_bathrooms")
    if p.living_dining in ("combined", "separate"):
        put("/rooms/livingDining", p.living_dining)
    put("/rooms/parkingSlots", _int_in(p.parking_slots, 0, 6), "parking_slots")
    extras: list[str] = []
    unrecognized: list[str] = []
    for name in p.extra_rooms[:20]:
        room = canonical_room(name)
        if room and room not in extras:
            extras.append(room)
        elif not room and name.strip():
            unrecognized.append(name.strip()[:80])
    if extras:
        put("/rooms/extras", extras)
    if p.style in STYLES:
        put("/style", p.style)
    if isinstance(p.vastu, bool):
        put("/vastu", p.vastu)
    given = {f["path"] for f in fields}
    return {"fields": fields, "missing": [r for r in REQUIRED if r not in given], "unrecognized": unrecognized}
