"""Offline AI assessment envelopes, deliberately separate from human governance.

Hashes bind content and declared provenance; they are not proof of model execution,
material access, correctness, human approval, or permission to archive a source.
"""
from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
import math
import os
import re
from typing import Any, NoReturn

from fastapi import HTTPException

from app.services.consistency.hashing import stable_hash

from .benchmark_contracts import evidence_coverage, validate_label
from .pilot_curation import validate_pilot_dossier
from .pilot_review import validate_pilot_review


REVIEW_VERSION = "ai-development-review.v1"
BUNDLE_VERSION = "ai-development-review-bundle.v1"
DEVELOPMENT_WARNING = (
    "AI 复核，仅开发使用；未经真人验证，不具备发布或材料归档授权。"
    " AI-reviewed, development only; not human-verified, release-eligible, or archive-authorized."
)
_MARKERS = {
    "review_mode": "ai_development", "purpose": "development_only",
    "human_verified": False, "release_eligible": False, "archive_authorized": False,
    "warning": DEVELOPMENT_WARNING,
}
_SOURCE_KEYS = {"source_type", "source_id", "provider", "model", "rubric_version"}
_COMMON_KEYS = {"status", "review_basis", "basis", "references"}
_EVIDENCE_KEYS = {"evidence_id", "evidence_contract_hash", "source_url_hash"} | _COMMON_KEYS
_ASSUMPTIONS = {"duration_days", "intensity", "propagation"}
_CASE_KEYS = {"case_id", "scenario_hash", "assumption_reasons", "proposed_labels", "label_confidence"} | _COMMON_KEYS
_SUMMARY_KEYS = {"structural_validity", "evidence_total", "case_total", "reviewed", "missing_reviews", "revision_requested"}
_REVIEW_KEYS = set(_MARKERS) | {
    "version", "assessment_source", "dossier_hash", "worksheet_hash", "generated_at",
    "review_status", "evidence_reviews", "case_reviews", "validation", "review_hash",
}
_BUNDLE_KEYS = set(_MARKERS) | {"version", "status", "sealed_at", "review", "bundle_hash"}
_LABEL_KEYS = {
    "risk_ranking", "top3_countries", "top3_deviation_reason", "supply_chain_directions",
    "turning_points", "agent_outcome_expectations", "coverage_countries", "coverage_supply_chains",
}


def _fail(message: str, code: int = 422) -> NoReturn:
    raise HTTPException(status_code=code, detail=f"AI development review: {message}")


def _environment() -> None:
    if os.getenv("WORLDPULSE_ENV", "development").strip().lower() != "development":
        _fail("only available in the development environment", 403)


def _keys(value: Any, required: set[str], optional: set[str] | None = None) -> None:
    if not isinstance(value, dict) or not required.issubset(value) or set(value) - required - (optional or set()):
        _fail("object has missing or unknown fields")


def _text(value: Any, name: str, minimum: int = 1, maximum: int = 10000) -> str:
    if not isinstance(value, str) or not minimum <= len(value.strip()) <= maximum:
        _fail(f"{name} must be a string of {minimum}-{maximum} characters")
    return value.strip()


def _timestamp(value: Any) -> str:
    text = _text(value, "timestamp", maximum=64)
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        _fail("timestamp must be timezone-aware ISO-8601")
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        _fail("timestamp must be timezone-aware ISO-8601")
    if parsed > datetime.now(timezone.utc):
        _fail("timestamp cannot be in the future")
    return text


def _markers(payload: dict[str, Any], version: str) -> None:
    if payload.get("version") != version:
        _fail("version is invalid")
    for key, expected in _MARKERS.items():
        if type(payload.get(key)) is not type(expected) or payload[key] != expected:
            _fail(f"immutable {key} marker is invalid")


def _source(value: Any) -> dict[str, str]:
    _keys(value, _SOURCE_KEYS)
    result = {key: _text(value[key], key, maximum=200) for key in sorted(_SOURCE_KEYS)}
    if result["source_type"] != "LLM_JUDGE":
        _fail("assessment source_type must be LLM_JUDGE")
    unsafe = re.compile(
        r"[a-zA-Z][a-zA-Z0-9+.-]*://|[\r\n\t]|\bsk-[a-zA-Z0-9_-]{10,}"
        r"|(?i:bearer\s+\S+|(?:api[_-]?key|password|token|secret)\s*[:=])"
    )
    if any(unsafe.search(text) for text in result.values()):
        _fail("assessment source contains a URL or credential-like value")
    return result


def _originals(dossier_payload: dict[str, Any], worksheet_payload: dict[str, Any]) -> tuple[dict, dict]:
    dossier = validate_pilot_dossier(dossier_payload, require_review=False, verify_hash=True)
    worksheet = validate_pilot_review(worksheet_payload, dossier, require_complete=False, verify_hash=True)
    if dossier["status"] != "draft" or dossier.get("reviewer") or dossier.get("review_worksheet_hash"):
        _fail("requires the original human draft dossier", 409)
    return dossier, worksheet


def _indexed(items: Any, identity: str, expected: dict[str, Any]) -> dict[str, dict[str, Any]]:
    if not isinstance(items, list):
        _fail(f"{identity} reviews must be a list")
    result = {}
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get(identity), str):
            _fail(f"{identity} is invalid")
        key = item[identity]
        if key in result:
            _fail(f"duplicate {identity}", 409)
        result[key] = item
    if set(result) != set(expected):
        _fail(f"{identity} set must match the complete original matrix", 409)
    return result


def _references(value: Any, evidence: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    if not isinstance(value, list) or len(value) > 100:
        _fail("references must be a list of at most 100 entries")
    references = []
    for item in value:
        _keys(item, {"evidence_id", "source_url", "locator", "accessed_at"}, {"content_sha256"})
        evidence_id = _text(item["evidence_id"], "reference Evidence ID", maximum=200)
        if evidence_id not in evidence or item["source_url"] != evidence[evidence_id]["source_url"]:
            _fail("reference must use a known same-case Evidence ID and unchanged source URL", 409)
        normalized = {
            "evidence_id": evidence_id, "source_url": evidence[evidence_id]["source_url"],
            "locator": _text(item["locator"], "reference locator", maximum=2000),
            "accessed_at": _timestamp(item["accessed_at"]),
        }
        if "content_sha256" in item:
            if not isinstance(item["content_sha256"], str) or not re.fullmatch(r"[0-9a-f]{64}", item["content_sha256"]):
                _fail("content_sha256 must be a lowercase SHA-256 digest")
            normalized["content_sha256"] = item["content_sha256"]
        references.append(normalized)
    return references


def _common(item: dict[str, Any], evidence: dict[str, dict[str, Any]]) -> dict[str, Any]:
    status = item["status"]
    if not isinstance(status, str) or status not in {"unreviewed", "reviewed", "needs_revision", "unresolved"}:
        _fail("review status is invalid")
    review_basis = item["review_basis"]
    if not isinstance(review_basis, str) or review_basis not in {"metadata_only", "source_content"}:
        _fail("review_basis is invalid")
    basis = _text(item["basis"], "basis", minimum=0 if status == "unreviewed" else 20)
    references = _references(item["references"], evidence)
    if status == "reviewed" and review_basis != "source_content":
        _fail("reviewed entries require source_content review, not metadata-only analysis")
    if review_basis == "source_content" and not references:
        _fail("source_content review requires source references")
    return {"status": status, "review_basis": review_basis, "basis": basis, "references": references}


def _labels(value: Any, confidence: Any, case: dict[str, Any]) -> dict[str, Any]:
    _keys(value, {"risk_ranking", "top3_countries", "supply_chain_directions", "turning_points"}, _LABEL_KEYS)
    if type(confidence) not in {int, float} or not math.isfinite(confidence) or not 0.5 <= confidence <= 1:
        _fail("label confidence must be a finite number between 0.5 and 1")
    for key in ("risk_ranking", "top3_countries", "coverage_countries", "coverage_supply_chains"):
        if key in value and (not isinstance(value[key], list) or any(not isinstance(item, str) for item in value[key])):
            _fail(f"{key} must be a list of strings")
    points = value["turning_points"]
    if not isinstance(points, list) or any(type(point) is not int for point in points):
        _fail("turning_points must contain exact integers")
    if "top3_deviation_reason" in value:
        _text(value["top3_deviation_reason"], "Top-3 deviation reason", minimum=0)
    directions = value["supply_chain_directions"]
    if not isinstance(directions, dict) or any(not isinstance(item, str) for item in directions.values()):
        _fail("supply chain directions are invalid")
    coverage = evidence_coverage(case["evidence"])
    if not set(value["risk_ranking"]).issubset(coverage["countries"]) or not set(directions).issubset(coverage["supply_chains"]):
        _fail("all proposed countries and supply chains must be covered by the same-case Evidence")
    if "agent_outcome_expectations" in value:
        expectations = value["agent_outcome_expectations"]
        _keys(expectations, set(), {"allowed_action_types", "forbidden_action_types", "expected_commitment_patterns"})
        if any(not isinstance(items, list) or any(not isinstance(item, str) for item in items) for items in expectations.values()):
            _fail("agent outcome expectations must be lists of strings")
    normalized = validate_label(
        {**value, "label_confidence": confidence},
        observation_window_days=case["observation_window_days"], evidence_coverage=coverage,
    )
    normalized.pop("label_confidence")
    return normalized


def create_ai_development_review(
    dossier_payload: dict[str, Any], worksheet_payload: dict[str, Any], assessment_source: dict[str, Any],
) -> dict[str, Any]:
    _environment()
    dossier, worksheet = _originals(dossier_payload, worksheet_payload)
    common = {"status": "unreviewed", "review_basis": "metadata_only", "basis": "", "references": []}
    payload = {
        "version": REVIEW_VERSION, **_MARKERS, "assessment_source": _source(assessment_source),
        "dossier_hash": dossier["dossier_hash"], "worksheet_hash": worksheet["worksheet_hash"],
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="milliseconds"), "review_status": "draft",
        "evidence_reviews": [
            {**{key: item[key] for key in _EVIDENCE_KEYS - _COMMON_KEYS}, **deepcopy(common)}
            for item in worksheet["evidence_reviews"]
        ],
        "case_reviews": [
            {"case_id": item["case_id"], "scenario_hash": item["scenario_hash"], **deepcopy(common),
             "assumption_reasons": {key: "" for key in sorted(_ASSUMPTIONS)},
             "proposed_labels": None, "label_confidence": None}
            for item in worksheet["case_reviews"]
        ],
        "validation": {key: None for key in _SUMMARY_KEYS}, "review_hash": "",
    }
    return validate_ai_development_review(payload, dossier, worksheet, verify_hash=False)


def validate_ai_development_review(
    payload: dict[str, Any], dossier_payload: dict[str, Any], worksheet_payload: dict[str, Any], *, verify_hash: bool = True,
) -> dict[str, Any]:
    _environment()
    _keys(payload, _REVIEW_KEYS)
    _markers(payload, REVIEW_VERSION)
    dossier, worksheet = _originals(dossier_payload, worksheet_payload)
    if payload["dossier_hash"] != dossier["dossier_hash"] or payload["worksheet_hash"] != worksheet["worksheet_hash"]:
        _fail("original Dossier/Worksheet binding mismatch", 409)
    cases = {case["case_id"]: case for case in dossier["cases"]}
    evidence = {item["evidence_id"]: item for case in cases.values() for item in case["evidence"]}
    expected_evidence = {item["evidence_id"]: item for item in worksheet["evidence_reviews"]}
    expected_cases = {item["case_id"]: item for item in worksheet["case_reviews"]}
    if len(cases) != 12 or len(evidence) != 24:
        _fail("original matrix must contain exactly 12 cases and 24 Evidence items", 409)
    evidence_items = _indexed(payload["evidence_reviews"], "evidence_id", expected_evidence)
    case_items = _indexed(payload["case_reviews"], "case_id", expected_cases)
    evidence_reviews, case_reviews = [], []
    for identity, expected in expected_evidence.items():
        item = evidence_items[identity]
        _keys(item, _EVIDENCE_KEYS)
        binding = {key: expected[key] for key in _EVIDENCE_KEYS - _COMMON_KEYS}
        if any(item[key] != value for key, value in binding.items()):
            _fail(f"Evidence identity binding changed: {identity}", 409)
        evidence_reviews.append({**binding, **_common(item, {identity: evidence[identity]})})
    for identity, expected in expected_cases.items():
        item = case_items[identity]
        _keys(item, _CASE_KEYS)
        if item["scenario_hash"] != expected["scenario_hash"]:
            _fail(f"scenario binding changed: {identity}", 409)
        case = cases[identity]
        case_evidence = {entry["evidence_id"]: entry for entry in case["evidence"]}
        common = _common(item, case_evidence)
        _keys(item["assumption_reasons"], _ASSUMPTIONS)
        reasons = {key: _text(item["assumption_reasons"][key], key, minimum=0) for key in sorted(_ASSUMPTIONS)}
        labels, confidence = item["proposed_labels"], item["label_confidence"]
        if common["status"] == "reviewed" and labels is None:
            _fail("reviewed cases require proposed labels; use unresolved when evidence is insufficient")
        if labels is not None:
            roles = {case_evidence[ref["evidence_id"]]["evidence_role"] for ref in common["references"]}
            if common["review_basis"] != "source_content" or roles != {"input", "outcome"}:
                _fail("proposed labels require source_content references to same-case input and outcome")
            if any(len(reason) < 20 for reason in reasons.values()):
                _fail("proposed labels require three assumption reasons of at least 20 characters")
            labels = _labels(labels, confidence, case)
            confidence = float(confidence)
        elif confidence is not None:
            _fail("label confidence must be null when proposed labels are absent")
        case_reviews.append({
            "case_id": identity, "scenario_hash": expected["scenario_hash"], **common,
            "assumption_reasons": reasons, "proposed_labels": labels, "label_confidence": confidence,
        })
    statuses = [item["status"] for item in evidence_reviews + case_reviews]
    missing = statuses.count("unreviewed")
    revision = statuses.count("needs_revision") + statuses.count("unresolved")
    _keys(payload["validation"], _SUMMARY_KEYS)
    normalized = {
        "version": REVIEW_VERSION, **_MARKERS, "assessment_source": _source(payload["assessment_source"]),
        "dossier_hash": dossier["dossier_hash"], "worksheet_hash": worksheet["worksheet_hash"],
        "generated_at": _timestamp(payload["generated_at"]),
        "review_status": "draft" if missing else "needs_revision" if revision else "reviewed",
        "evidence_reviews": evidence_reviews, "case_reviews": case_reviews,
        "validation": {"structural_validity": "valid", "evidence_total": 24, "case_total": 12,
                       "reviewed": statuses.count("reviewed"), "missing_reviews": missing, "revision_requested": revision},
    }
    expected_hash = stable_hash(normalized)
    if verify_hash and (
        payload["review_hash"] != expected_hash
        or payload["review_hash"] != stable_hash({key: value for key, value in payload.items() if key != "review_hash"})
    ):
        _fail("review hash mismatch; explicit refresh is required for edited drafts", 409)
    normalized["review_hash"] = expected_hash
    return deepcopy(normalized)


def seal_ai_development_review(
    payload: dict[str, Any], dossier_payload: dict[str, Any], worksheet_payload: dict[str, Any],
) -> dict[str, Any]:
    _environment()
    review = validate_ai_development_review(payload, dossier_payload, worksheet_payload)
    if review["review_status"] != "reviewed":
        _fail("all 36 AI reviews must be reviewed before development sealing", 409)
    bundle = {
        "version": BUNDLE_VERSION, **_MARKERS, "status": "development_ready",
        "sealed_at": datetime.now(timezone.utc).isoformat(timespec="milliseconds"), "review": review,
    }
    return {**bundle, "bundle_hash": stable_hash(bundle)}


def validate_ai_development_bundle(
    payload: dict[str, Any], dossier_payload: dict[str, Any], worksheet_payload: dict[str, Any],
) -> dict[str, Any]:
    _environment()
    _keys(payload, _BUNDLE_KEYS)
    _markers(payload, BUNDLE_VERSION)
    review = validate_ai_development_review(payload["review"], dossier_payload, worksheet_payload)
    if payload["status"] != "development_ready" or review["review_status"] != "reviewed":
        _fail("development bundle requires all 36 reviewed entries", 409)
    bundle = {
        "version": BUNDLE_VERSION, **_MARKERS, "status": "development_ready",
        "sealed_at": _timestamp(payload["sealed_at"]), "review": review,
    }
    expected_hash = stable_hash(bundle)
    if (
        payload["bundle_hash"] != expected_hash
        or payload["bundle_hash"] != stable_hash({key: value for key, value in payload.items() if key != "bundle_hash"})
    ):
        _fail("bundle hash mismatch", 409)
    return {**bundle, "bundle_hash": expected_hash}
