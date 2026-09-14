"""Keep explicitly machine-reviewed development artifacts out of human gates.

These checks preserve declared provenance before normalizers discard extra keys.
They do not authenticate a reviewer or detect deliberately removed provenance.
"""

from __future__ import annotations

from typing import Any


AI_DEVELOPMENT_REJECTION = "AI-development review artifacts cannot enter human-reviewed benchmark workflows"
_AI_VERSIONS = {"ai-development-review.v1", "ai-development-review-bundle.v1"}
_AI_SOURCE_TYPES = {"llm_judge", "ai_judge"}


def reject_ai_development_payload(payload: Any) -> None:
    """Raise ValueError for structured AI/development-only provenance anywhere.

    Walk only mappings and sequences, never free-form text. The iterative walk
    also handles nested or shared Python containers without recursion limits.
    """

    pending = [payload]
    seen: set[int] = set()
    while pending:
        value = pending.pop()
        if not isinstance(value, (dict, list, tuple)) or id(value) in seen:
            continue
        seen.add(id(value))
        if isinstance(value, dict):
            version = str(value.get("version") or "").strip().lower()
            mode = str(value.get("review_mode") or "").strip().lower()
            source_type = str(value.get("source_type") or "").strip().lower()
            purpose = str(value.get("purpose") or "").strip().lower()
            if (
                version in _AI_VERSIONS
                or mode == "ai_development"
                or source_type in _AI_SOURCE_TYPES
                or purpose == "development_only"
                or value.get("human_verified") is False
                or value.get("release_eligible") is False
                or value.get("archive_authorized") is False
            ):
                raise ValueError(AI_DEVELOPMENT_REJECTION)
            pending.extend(value.values())
        else:
            pending.extend(value)


def require_human_review_payload(payload: Any) -> None:
    """Service-boundary adapter; model validators use the ValueError form."""

    from fastapi import HTTPException

    try:
        reject_ai_development_payload(payload)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
