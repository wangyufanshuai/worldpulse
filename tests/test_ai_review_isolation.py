from __future__ import annotations

import base64
from copy import deepcopy
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.core.evaluation_models import LabelPackImportRequest
from app.core.review_provenance import AI_DEVELOPMENT_REJECTION, reject_ai_development_payload
from app.services.consistency.hashing import stable_hash
from app.services.evaluation import benchmark
from app.services.evaluation.benchmark_acquisition import fetch_sources
from app.services.evaluation.benchmark_contracts import validate_label, validate_source_case
from app.services.evaluation.benchmark_labels import pack_labels, validate_label_payload
from app.services.evaluation.benchmark_manifests import (
    build_manifest_from_lock,
    preflight_manifest,
    validate_source_plan,
)
from app.services.evaluation.benchmark_rights import validate_rights_review
from app.services.evaluation.pilot_curation import prepare_pilot_dossier, validate_pilot_dossier
from app.services.evaluation.pilot_review import validate_pilot_review


@pytest.fixture
def pilot_inputs():
    work = Path("benchmarks/historical-benchmark.v1/work")
    dossier = json.loads((work / "pilot-curation-dossier.json").read_text(encoding="utf-8"))
    worksheet = json.loads((work / "pilot-review.pilot.json").read_text(encoding="utf-8"))
    return dossier, worksheet


@pytest.mark.parametrize(
    "marker",
    [
        {"version": "ai-development-review.v1"},
        {"version": "ai-development-review-bundle.v1"},
        {"review_mode": "ai_development"},
        {"source_type": "LLM_JUDGE"},
        {"source_type": "AI_JUDGE"},
        {"human_verified": False},
        {"release_eligible": False},
        {"purpose": "development_only"},
        {"archive_authorized": False},
    ],
)
def test_structured_ai_markers_are_rejected_at_every_depth(marker):
    for payload in (marker, {"extra": [{"locator": marker}]}):
        before = deepcopy(payload)
        with pytest.raises(ValueError, match="AI-development") as exc:
            reject_ai_development_payload(payload)
        assert str(exc.value) == AI_DEVELOPMENT_REJECTION
        assert payload == before


def test_development_split_and_ai_mentions_are_not_provenance():
    reject_ai_development_payload({
        "split": "development",
        "purpose": "AI-assisted reading with an independent human decision",
        "decision_basis": "The article discusses ai-development-review.v1 as ordinary text.",
        "source_type": "human",
        "human_verified": True,
        "release_eligible": True,
    })


def test_original_human_inputs_still_validate_without_modification(pilot_inputs):
    dossier, worksheet = pilot_inputs
    before = deepcopy(pilot_inputs)
    verified = validate_pilot_dossier(dossier, require_review=False, verify_hash=True)
    review = validate_pilot_review(worksheet, verified, require_complete=False, verify_hash=True)
    assert len(verified["cases"]) == 12
    assert len(review["evidence_reviews"]) == 24
    assert review["validation"]["missing_decisions"] == 36
    assert pilot_inputs == before


@pytest.mark.parametrize(
    "path",
    [
        (),
        ("cases", 0),
        ("cases", 0, "evidence", 0),
        ("cases", 0, "evidence", 0, "locator"),
        ("cases", 0, "evidence", 0, "rights_decision"),
        ("cases", 0, "label_review"),
    ],
)
def test_dossier_markers_cannot_be_normalized_into_human_artifacts(pilot_inputs, path):
    dossier, _worksheet = deepcopy(pilot_inputs)
    _add_marker(dossier, path)
    for operation in (
        prepare_pilot_dossier,
        lambda payload: validate_pilot_dossier(payload, verify_hash=True),
    ):
        with pytest.raises(HTTPException, match="AI-development") as exc:
            operation(dossier)
        assert exc.value.status_code == 409


@pytest.mark.parametrize(
    "path",
    [
        (),
        ("evidence_reviews", 0),
        ("evidence_reviews", 0, "locator"),
        ("case_reviews", 0),
        ("case_reviews", 0, "assumption_reasons"),
        ("case_reviews", 0, "development_labels"),
    ],
)
def test_worksheet_markers_are_rejected_before_hash_or_normalization(pilot_inputs, path):
    dossier, worksheet = deepcopy(pilot_inputs)
    _add_marker(worksheet, path)
    for verify_hash in (False, True):
        with pytest.raises(HTTPException, match="AI-development") as exc:
            validate_pilot_review(worksheet, dossier, verify_hash=verify_hash)
        assert exc.value.status_code == 409


@pytest.mark.parametrize(
    "operation",
    [
        lambda payload: validate_source_plan(payload, "pilot"),
        lambda payload: build_manifest_from_lock(payload, {}, "pilot"),
        lambda payload: build_manifest_from_lock({}, payload, "pilot"),
        lambda payload: validate_source_case(payload, set()),
        validate_label,
        lambda payload: validate_rights_review(
            payload, publisher="FAO", source_url="https://example.org/source",
            license_name="CC BY 4.0", license_url="https://example.org/license",
        ),
        lambda payload: validate_label_payload(payload, set()),
        lambda payload: benchmark._validate_case(payload, "historical-benchmark.v1"),
        lambda payload: benchmark.ingest_manifest(payload, SimpleNamespace(role="admin")),
        lambda payload: fetch_sources(payload, "pilot"),
        lambda payload: pack_labels(
            payload, set(), evidence_coverage_by_case={}, aes_key_b64="", signer_private_key_b64="",
            signer_key_id="test", encryption_key_id="test", evidence_hash="0" * 64,
        ),
    ],
    ids=["source-plan", "lock", "manifest-source-plan", "source-case", "label", "rights",
         "label-payload", "manifest-case", "ingest", "fetch", "pack-labels"],
)
def test_formal_ingress_rejects_nested_markers_before_other_work(operation, monkeypatch):
    def forbidden(*_args, **_kwargs):
        pytest.fail("AI provenance must be rejected before database or network access")

    monkeypatch.setattr(benchmark, "connect", forbidden)
    monkeypatch.setattr("app.services.evaluation.benchmark_acquisition.requests.Session", forbidden)
    with pytest.raises(HTTPException, match="AI-development") as exc:
        operation({"extra": [{"locator": {"source_type": "LLM_JUDGE"}}]})
    assert exc.value.status_code == 409


def test_preflight_reports_failed_provenance_without_raising():
    payload = {"suite_id": "historical-benchmark.v1", "version": "1", "cases": [],
               "extra": {"human_verified": False}}
    before = deepcopy(payload)
    report = preflight_manifest(payload, "release")
    assert report["status"] == "failed"
    assert report["checks"]["human_review_provenance"] is False
    assert AI_DEVELOPMENT_REJECTION in report["errors"]
    assert report["report_hash"] == stable_hash({key: value for key, value in report.items() if key != "report_hash"})
    assert payload == before


@pytest.mark.parametrize("nested", [False, True])
def test_label_pack_model_checks_raw_provenance_before_discarding_extras(nested):
    payload = _import_payload()
    if nested:
        payload["ignored_extra"] = {"rights_review": {"source_type": "LLM_JUDGE"}}
    else:
        payload["review_mode"] = "ai_development"
    with pytest.raises(ValidationError, match="AI-development"):
        LabelPackImportRequest.model_validate(payload)


def test_label_pack_model_keeps_existing_unmarked_extra_field_compatibility():
    payload = _import_payload()
    payload["ciphertext_sha256"] = "f" * 64
    parsed = LabelPackImportRequest.model_validate(payload)
    assert parsed.suite_id == "historical-benchmark.v1"
    assert "ciphertext_sha256" not in parsed.model_dump()


@pytest.mark.parametrize("ai_marked", [False, True])
def test_decrypted_content_checks_ai_provenance_after_signature_and_authentication(tmp_path, monkeypatch, ai_marked):
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    payload = {"suite_id": "historical-benchmark.v1", "labels": {}}
    if ai_marked:
        payload["labels"] = {"case": {"provenance": {"release_eligible": False}}}
    key = b"k" * 32
    nonce = b"n" * 12
    manifest_hash = stable_hash(payload)
    ciphertext = AESGCM(key).encrypt(nonce, json.dumps(payload).encode("utf-8"), manifest_hash.encode("ascii"))
    digest = hashlib.sha256(ciphertext).hexdigest()
    nonce_b64 = base64.b64encode(nonce).decode("ascii")
    signer = Ed25519PrivateKey.generate()
    monkeypatch.setenv("WORLDPULSE_BLIND_SIGNER_PUBLIC_KEYS", json.dumps({
        "test": base64.b64encode(signer.public_key().public_bytes_raw()).decode("ascii"),
    }))
    signature_payload = benchmark._signature_payload(manifest_hash, "e" * 64, digest, nonce_b64, "test")
    benchmark._verify_signature("test", signature_payload, signer.sign(signature_payload))
    blob = tmp_path / digest
    blob.write_bytes(ciphertext)
    monkeypatch.setattr(benchmark, "_blob_path", lambda _digest: blob)
    monkeypatch.setattr(benchmark, "_nonce_for_pack", lambda _pack_id: nonce_b64)
    monkeypatch.setenv("WORLDPULSE_BLIND_LABEL_KEYS", json.dumps({"test": base64.b64encode(key).decode("ascii")}))
    pack = SimpleNamespace(status="active", encryption_key_id="test", blob_sha256=digest,
                           label_pack_id="pack_test", manifest_hash=manifest_hash)
    if ai_marked:
        with pytest.raises(HTTPException, match="AI-development") as exc:
            benchmark.decrypt_labels(pack)
        assert exc.value.status_code == 409
    else:
        assert benchmark.decrypt_labels(pack) == payload


def _add_marker(payload, path):
    target = payload
    for component in path:
        if target[component] is None:
            target[component] = {}
        target = target[component]
    target["review_mode"] = "ai_development"


def _import_payload():
    return {
        "suite_id": "historical-benchmark.v1", "ciphertext_b64": "c" * 20,
        "nonce_b64": "n" * 8, "manifest_hash": "a" * 64, "signature": "s" * 20,
        "signer_key_id": "test", "encryption_key_id": "test", "evidence_hash": "e" * 64,
        "case_count": 30,
    }
