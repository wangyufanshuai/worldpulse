from __future__ import annotations

from copy import deepcopy

import pytest
from fastapi import HTTPException

from app.services.consistency.hashing import stable_hash
from app.services.evaluation.ai_development_review import (
    create_ai_development_review,
    seal_ai_development_review,
    validate_ai_development_bundle,
    validate_ai_development_review,
)
from app.services.evaluation.pilot_curation import prepare_pilot_dossier
from app.services.evaluation.pilot_review import export_pilot_review
from test_pilot_curation_v112 import _candidate_payload


SOURCE = {
    "source_type": "LLM_JUDGE",
    "source_id": "synthetic-test-assessor",
    "provider": "test-only",
    "model": "synthetic-fixture",
    "rubric_version": "fixture.v1",
}
BASIS = "Synthetic test evidence only; not a historical or human assessment."


@pytest.fixture
def draft(monkeypatch):
    monkeypatch.setenv("WORLDPULSE_ENV", "development")
    dossier = prepare_pilot_dossier(_candidate_payload())
    worksheet = export_pilot_review(dossier)
    review = create_ai_development_review(dossier, worksheet, SOURCE)
    return dossier, worksheet, review


def _reference(evidence):
    return {
        "evidence_id": evidence["evidence_id"],
        "source_url": evidence["source_url"],
        "locator": "Synthetic fixture, table 1",
        "accessed_at": "2026-09-10T00:00:00+00:00",
    }


def _completed(draft):
    dossier, worksheet, review = deepcopy(draft)
    evidence = {item["evidence_id"]: item for case in dossier["cases"] for item in case["evidence"]}
    cases = {case["case_id"]: case for case in dossier["cases"]}
    for item in review["evidence_reviews"]:
        item.update(status="reviewed", review_basis="source_content", basis=BASIS,
                    references=[_reference(evidence[item["evidence_id"]])])
    for item in review["case_reviews"]:
        item.update(
            status="reviewed", review_basis="source_content", basis=BASIS,
            references=[_reference(evidence) for evidence in cases[item["case_id"]]["evidence"]],
            assumption_reasons={key: BASIS for key in ("duration_days", "intensity", "propagation")},
            proposed_labels={
                "risk_ranking": ["USA", "CHN", "JPN", "KOR", "TWN"],
                "top3_countries": ["USA", "CHN", "JPN"],
                "supply_chain_directions": {"energy": "up"},
                "turning_points": [30],
            },
            label_confidence=0.7,
        )
    return dossier, worksheet, review


def _validate(draft, *, verify_hash=False):
    dossier, worksheet, review = draft
    return validate_ai_development_review(review, dossier, worksheet, verify_hash=verify_hash)


def test_create_is_offline_unreviewed_and_does_not_mutate_inputs(draft, monkeypatch):
    dossier, worksheet, review = draft
    original = deepcopy((dossier, worksheet, SOURCE))
    monkeypatch.setattr("socket.getaddrinfo", lambda *_a, **_k: pytest.fail("network access"))
    created = create_ai_development_review(dossier, worksheet, SOURCE)
    assert (dossier, worksheet, SOURCE) == original
    assert created["review_status"] == "draft"
    assert created["validation"]["structural_validity"] == "valid"
    assert created["validation"]["missing_reviews"] == 36
    assert len(created["evidence_reviews"]) == 24
    assert len(created["case_reviews"]) == 12
    assert all(item["proposed_labels"] is None for item in created["case_reviews"])
    assert all(created[key] is False for key in ("human_verified", "release_eligible", "archive_authorized"))
    assert "reviewer" not in created and "cases" not in created and "suite_id" not in created
    assert _validate(draft, verify_hash=True) == review
    created["assessment_source"]["model"] = "changed"
    assert SOURCE == original[2]


@pytest.mark.parametrize("environment", ["production", "staging", "dev", "", "develpoment"])
def test_every_operation_rejects_non_development(draft, monkeypatch, environment):
    dossier, worksheet, review = draft
    monkeypatch.setenv("WORLDPULSE_ENV", environment)
    operations = [
        lambda: create_ai_development_review(dossier, worksheet, SOURCE),
        lambda: _validate(draft),
        lambda: seal_ai_development_review(review, dossier, worksheet),
        lambda: validate_ai_development_bundle({}, dossier, worksheet),
    ]
    for operation in operations:
        with pytest.raises(HTTPException) as exc:
            operation()
        assert exc.value.status_code == 403


def test_unset_environment_defaults_to_development(draft, monkeypatch):
    monkeypatch.delenv("WORLDPULSE_ENV")
    assert _validate(draft, verify_hash=True)["purpose"] == "development_only"


def test_environment_case_and_whitespace_normalization_matches_cli(draft, monkeypatch):
    monkeypatch.setenv("WORLDPULSE_ENV", " Development ")
    assert _validate(draft, verify_hash=True)["purpose"] == "development_only"


@pytest.mark.parametrize("field,value", [
    ("human_verified", True), ("human_verified", 0), ("release_eligible", True),
    ("archive_authorized", True), ("review_mode", "human"), ("purpose", "release"),
    ("version", "pilot-review-worksheet.v1"), ("warning", ""),
])
def test_immutable_markers_fail_even_during_refresh(draft, field, value):
    draft[2][field] = value
    with pytest.raises(HTTPException):
        _validate(draft)


@pytest.mark.parametrize("changes", [
    {"source_type": "HUMAN"}, {"model": ""}, {"provider": "https://example.org"},
    {"api_key": "not-a-real-key"}, {"source_id": "x" * 201}, {"model": None},
    {"source_id": "sk-synthetic-not-real-secret"}, {"provider": "Bearer synthetic-token"},
    {"model": "password=synthetic"}, {"model": "token:synthetic"}, {"provider": "ftp://example.org"},
])
def test_assessor_source_is_explicit_bounded_and_secret_fields_are_rejected(draft, changes):
    draft[2]["assessment_source"].update(changes)
    with pytest.raises(HTTPException):
        _validate(draft)


@pytest.mark.parametrize("collection,id_key", [("case_reviews", "case_id"), ("evidence_reviews", "evidence_id")])
@pytest.mark.parametrize("mutation", ["missing", "duplicate", "unknown"])
def test_review_matrix_requires_exact_unique_id_sets(draft, collection, id_key, mutation):
    items = draft[2][collection]
    if mutation == "missing":
        items.pop()
    elif mutation == "duplicate":
        items.append(deepcopy(items[0]))
    else:
        items[0][id_key] = "unknown"
    with pytest.raises(HTTPException):
        _validate(draft)


@pytest.mark.parametrize("collection,field", [
    ("case_reviews", "scenario_hash"), ("evidence_reviews", "source_url_hash"),
    ("evidence_reviews", "evidence_contract_hash"),
])
def test_bound_identity_cannot_be_rewritten(draft, collection, field):
    draft[2][collection][0][field] = "0" * 64
    with pytest.raises(HTTPException):
        _validate(draft)


def test_edited_review_needs_explicit_refresh_and_stale_bindings_never_refresh(draft):
    draft[2]["evidence_reviews"][0].update(status="needs_revision", basis=BASIS)
    with pytest.raises(HTTPException, match="hash mismatch"):
        _validate(draft, verify_hash=True)
    refreshed = _validate(draft)
    assert refreshed["review_status"] == "draft"
    assert refreshed["validation"]["revision_requested"] == 1
    assert refreshed["review_hash"] != draft[2]["review_hash"]
    draft[2]["worksheet_hash"] = "0" * 64
    with pytest.raises(HTTPException, match="binding"):
        _validate(draft)


def test_original_source_hashes_are_always_verified(draft):
    draft[0]["cases"][0]["title"] = "tampered original"
    with pytest.raises(HTTPException, match="hash mismatch"):
        _validate(draft)


def test_reprepared_source_requires_a_new_binding_not_refresh(draft):
    dossier, worksheet, review = draft
    changed = deepcopy(dossier)
    changed["cases"][0]["scenario"]["seed"] = 77
    changed = prepare_pilot_dossier(changed)
    replacement_worksheet = export_pilot_review(changed)
    with pytest.raises(HTTPException, match="binding"):
        validate_ai_development_review(review, changed, replacement_worksheet, verify_hash=False)
    with pytest.raises(HTTPException, match="hash mismatch"):
        validate_ai_development_review(review, changed, worksheet, verify_hash=False)


@pytest.mark.parametrize("collection", ["case_reviews", "evidence_reviews"])
def test_metadata_only_cannot_be_claimed_as_reviewed(draft, collection):
    draft[2][collection][0].update(status="reviewed", basis=BASIS)
    with pytest.raises(HTTPException, match="source_content"):
        _validate(draft)


@pytest.mark.parametrize("change", [
    {"source_url": "https://example.org/not-the-canonical-source"}, {"evidence_id": "unknown"},
    {"locator": ""}, {"accessed_at": "2026-09-10"}, {"content_sha256": "x" * 64},
    {"approved": True},
])
def test_references_are_bound_structured_source_locations(draft, change):
    completed = _completed(draft)
    completed[2]["evidence_reviews"][0]["references"][0].update(change)
    with pytest.raises(HTTPException):
        _validate(completed)


def test_case_references_cannot_leak_across_cases_or_omit_outcomes(draft):
    completed = _completed(draft)
    completed[2]["case_reviews"][0]["references"] = completed[2]["case_reviews"][1]["references"]
    with pytest.raises(HTTPException):
        _validate(completed)
    completed = _completed(draft)
    completed[2]["case_reviews"][0]["references"].pop()
    with pytest.raises(HTTPException, match="input and outcome"):
        _validate(completed)


@pytest.mark.parametrize("confidence", [True, False, float("nan"), float("inf"), -1, 0.49, 1.01, "0.7", None])
def test_label_confidence_is_finite_numeric_and_bounded(draft, confidence):
    completed = _completed(draft)
    completed[2]["case_reviews"][0]["label_confidence"] = confidence
    with pytest.raises(HTTPException):
        _validate(completed)


@pytest.mark.parametrize("point", [True, False, 1.5, "30", -1, 91])
def test_turning_points_are_exact_bounded_integers(draft, point):
    completed = _completed(draft)
    completed[2]["case_reviews"][0]["proposed_labels"]["turning_points"] = [point]
    with pytest.raises(HTTPException):
        _validate(completed)


@pytest.mark.parametrize("field,value", [
    ("proposed_labels", None), ("assumption_reasons", {"duration_days": "short", "intensity": "", "propagation": ""}),
])
def test_reviewed_case_requires_labels_and_three_explained_assumptions(draft, field, value):
    completed = _completed(draft)
    completed[2]["case_reviews"][0][field] = value
    with pytest.raises(HTTPException):
        _validate(completed)


def test_existing_top3_and_coverage_rules_are_preserved(draft):
    completed = _completed(draft)
    completed[2]["case_reviews"][0]["proposed_labels"]["top3_countries"] = ["JPN", "CHN", "USA"]
    with pytest.raises(HTTPException, match="top3"):
        _validate(completed)
    completed[2]["case_reviews"][0]["proposed_labels"]["top3_deviation_reason"] = BASIS
    assert _validate(completed)["review_status"] == "reviewed"


@pytest.mark.parametrize("coverage_mode", ["empty", "omitted", "partial"])
@pytest.mark.parametrize("unsupported", ["country", "chain"])
def test_all_proposed_labels_need_same_case_coverage_not_only_coverage_fields(draft, coverage_mode, unsupported):
    completed = _completed(draft)
    labels = completed[2]["case_reviews"][0]["proposed_labels"]
    if unsupported == "country":
        labels["risk_ranking"][-1] = "IND"
    else:
        labels["supply_chain_directions"]["food"] = "up"
    if coverage_mode != "omitted":
        labels["coverage_countries"] = [] if coverage_mode == "empty" else ["USA"]
        labels["coverage_supply_chains"] = [] if coverage_mode == "empty" else ["energy"]
    with pytest.raises(HTTPException) as exc:
        _validate(completed)
    assert exc.value.status_code == 422


def test_narrower_coverage_is_allowed_when_all_proposed_labels_are_supported(draft):
    completed = _completed(draft)
    completed[2]["case_reviews"][0]["proposed_labels"].update(
        coverage_countries=["USA"], coverage_supply_chains=[],
    )
    assert _validate(completed)["review_status"] == "reviewed"


@pytest.mark.parametrize("path", [(), ("evidence_reviews", 0), ("case_reviews", 0), ("validation",)])
def test_unknown_fields_cannot_silently_disappear(draft, path):
    item = draft[2]
    for key in path:
        item = item[key]
    item["human_approved"] = True
    with pytest.raises(HTTPException):
        _validate(draft)


def test_sealed_bundle_is_separate_hashed_and_never_release_or_archive_ready(draft):
    completed = _completed(draft)
    dossier, worksheet, _ = completed
    review = _validate(completed)
    original = deepcopy(review)
    bundle = seal_ai_development_review(review, dossier, worksheet)
    assert review == original
    assert bundle["version"] == "ai-development-review-bundle.v1"
    assert bundle["status"] == "development_ready"
    assert bundle["review"]["assessment_source"] == SOURCE
    assert all(bundle[key] is False for key in ("human_verified", "release_eligible", "archive_authorized"))
    assert "cases" not in bundle and "labels" not in bundle and "suite_id" not in bundle
    assert validate_ai_development_bundle(bundle, dossier, worksheet) == bundle
    bundle["review"]["case_reviews"][0]["basis"] += " tampered"
    with pytest.raises(HTTPException):
        validate_ai_development_bundle(bundle, dossier, worksheet)


def test_seal_rejects_unreviewed_and_revision_requested_even_with_valid_hashes(draft):
    dossier, worksheet, review = draft
    with pytest.raises(HTTPException, match="36"):
        seal_ai_development_review(review, dossier, worksheet)
    completed = _completed(draft)
    completed[2]["evidence_reviews"][0].update(status="unresolved")
    refreshed = _validate(completed)
    assert refreshed["review_status"] == "needs_revision"
    with pytest.raises(HTTPException, match="36"):
        seal_ai_development_review(refreshed, dossier, worksheet)


def test_recomputed_status_cannot_be_forged_by_rehashing(draft):
    draft[2]["review_status"] = "reviewed"
    draft[2]["review_hash"] = stable_hash({key: value for key, value in draft[2].items() if key != "review_hash"})
    with pytest.raises(HTTPException, match="hash mismatch"):
        _validate(draft, verify_hash=True)


@pytest.mark.parametrize("field", ["review_status", "validation"])
def test_stored_status_and_summary_tampering_is_detected_without_rehashing(draft, field):
    if field == "validation":
        draft[2]["validation"]["reviewed"] = 36
    else:
        draft[2][field] = "reviewed"
    with pytest.raises(HTTPException, match="hash mismatch"):
        _validate(draft, verify_hash=True)
    assert _validate(draft)["review_status"] == "draft"


@pytest.mark.parametrize("location", ["generated_at", "accessed_at", "sealed_at"])
def test_future_timestamps_cannot_claim_review_or_material_access(draft, location):
    completed = _completed(draft)
    future = "2999-01-01T00:00:00+00:00"
    if location == "sealed_at":
        dossier, worksheet, _ = completed
        bundle = seal_ai_development_review(_validate(completed), dossier, worksheet)
        bundle["sealed_at"] = future
        with pytest.raises(HTTPException, match="future"):
            validate_ai_development_bundle(bundle, dossier, worksheet)
    else:
        if location == "generated_at":
            completed[2][location] = future
        else:
            completed[2]["evidence_reviews"][0]["references"][0][location] = future
        with pytest.raises(HTTPException, match="future"):
            _validate(completed)
