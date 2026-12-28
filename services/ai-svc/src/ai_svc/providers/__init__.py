"""Model providers (ADR-032). One interface; `offline` needs no model, `claude` calls the Claude API."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Protocol

from ..kb import Passage
from ..requirements import ParsedRequirement


class ProviderUnavailable(Exception):
    """The model could not be reached or gave no usable answer: the endpoint answers 503 ai-unavailable (FR-AI-24)."""


class ProviderDeclined(Exception):
    """The model declined the request (refusal stop reason)."""


@dataclass
class AnswerResult:
    text: str
    # (index into the passages given, quoted text)
    citations: list[tuple[int, str]] = field(default_factory=list)


@dataclass
class AssistResult:
    reply: str
    summary: str | None = None
    commands: list[dict[str, Any]] | None = None


Checker = Callable[[Any], list[str]]


class Provider(Protocol):
    name: str

    def parse(self, text: str) -> ParsedRequirement: ...

    def answer(self, question: str, passages: list[Passage]) -> AnswerResult: ...

    def assist(self, message: str, layout: dict[str, Any], allowed: tuple[str, ...], check: Checker) -> AssistResult: ...


def create(name: str, model: str) -> Provider:
    if name == "claude":
        from .claude import ClaudeProvider
        return ClaudeProvider(model)
    from .offline import OfflineProvider
    return OfflineProvider()
