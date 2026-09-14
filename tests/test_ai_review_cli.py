from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

import pytest

from app import manage


@pytest.fixture
def ai_cli_workspace(tmp_path, monkeypatch):
    original = Path(__file__).resolve().parents[1] / "benchmarks/historical-benchmark.v1/work"
    work = tmp_path / "benchmarks/historical-benchmark.v1/work"
    work.mkdir(parents=True)
    for name in ("pilot-curation-dossier.json", "pilot-review.pilot.json"):
        (work / name).write_bytes((original / name).read_bytes())
    monkeypatch.setattr(manage, "__file__", str(tmp_path / "app/manage.py"))
    monkeypatch.setenv("WORLDPULSE_ENV", "development")
    monkeypatch.chdir(tmp_path)

    def forbidden(*args, **kwargs):
        raise AssertionError("AI development review must not authenticate or write a database")

    monkeypatch.setattr(manage, "getpass", forbidden)
    from app.services import auth, project_store
    monkeypatch.setattr(auth, "ensure_system_user", forbidden)
    monkeypatch.setattr(auth, "authenticate_local_user", forbidden)
    monkeypatch.setattr(auth, "record_security_event", forbidden)
    monkeypatch.setattr(project_store, "connect", forbidden)
    return work


def _call(monkeypatch, *args):
    monkeypatch.setattr(sys, "argv", ["manage", "ai-review", *map(str, args)])
    return manage.main()


def _create(monkeypatch, path):
    return _call(
        monkeypatch, "create", "--source-id", "test-assessor", "--provider", "synthetic-test",
        "--model", "fixture-model", "--rubric-version", "fixture-v1", "--output", path,
    )


def test_ai_cli_create_validate_refresh_without_authority_or_input_changes(ai_cli_workspace, monkeypatch, capsys):
    work = ai_cli_workspace
    inputs = [work / "pilot-curation-dossier.json", work / "pilot-review.pilot.json"]
    before = {str(path): hashlib.sha256(path.read_bytes()).hexdigest() for path in inputs}
    draft = work / "ai-development/draft.json"
    assert _create(monkeypatch, draft) == 0
    summary = json.loads(capsys.readouterr().out)
    assert summary["human_verified"] is False
    assert summary["release_eligible"] is False
    assert summary["archive_authorized"] is False
    assert "evidence_reviews" not in summary and "case_reviews" not in summary
    payload = json.loads(draft.read_text(encoding="utf-8"))
    assert len(payload["evidence_reviews"]) == 24 and len(payload["case_reviews"]) == 12
    assert all(item["status"] == "unreviewed" for item in payload["evidence_reviews"] + payload["case_reviews"])
    bytes_before = draft.read_bytes()
    assert _call(monkeypatch, "validate", "--file", draft) == 0
    capsys.readouterr()
    assert draft.read_bytes() == bytes_before

    payload["assessment_source"]["rubric_version"] = "fixture-v2"
    edited = work / "ai-development/edited.json"
    edited.write_text(json.dumps(payload), encoding="utf-8")
    with pytest.raises(SystemExit) as error:
        _call(monkeypatch, "validate", "--file", edited)
    assert error.value.code == 2
    capsys.readouterr()
    refreshed = work / "ai-development/refreshed.json"
    assert _call(monkeypatch, "refresh", "--file", edited, "--output", refreshed) == 0
    capsys.readouterr()
    assert _call(monkeypatch, "validate", "--file", refreshed) == 0
    capsys.readouterr()
    assert {str(path): hashlib.sha256(path.read_bytes()).hexdigest() for path in inputs} == before


def test_ai_cli_cannot_seal_unreviewed_draft(ai_cli_workspace, monkeypatch, capsys):
    draft = ai_cli_workspace / "ai-development/draft.json"
    _create(monkeypatch, draft)
    capsys.readouterr()
    bundle = ai_cli_workspace / "ai-development/bundle.json"
    with pytest.raises(SystemExit) as error:
        _call(monkeypatch, "seal", "--file", draft, "--output", bundle)
    assert error.value.code == 2
    assert not bundle.exists()


@pytest.mark.parametrize("environment", ["production", "staging", "developmnt", ""])
def test_ai_cli_rejects_non_development(ai_cli_workspace, monkeypatch, environment):
    monkeypatch.setenv("WORLDPULSE_ENV", environment)
    output = ai_cli_workspace / "ai-development/draft.json"
    with pytest.raises(SystemExit) as error:
        _create(monkeypatch, output)
    assert error.value.code == 2
    assert not output.exists()


def test_ai_cli_rejects_output_escape_existing_file_and_input_overwrite(ai_cli_workspace, monkeypatch, capsys):
    work = ai_cli_workspace
    original = (work / "pilot-review.pilot.json").read_bytes()
    for output in (work / "pilot-review.pilot.json", work / "ai-development/../escape.json", work / "ai-development/file.md"):
        with pytest.raises(SystemExit):
            _create(monkeypatch, output)
        capsys.readouterr()
    assert (work / "pilot-review.pilot.json").read_bytes() == original
    draft = work / "ai-development/draft.json"
    _create(monkeypatch, draft)
    capsys.readouterr()
    expected = draft.read_bytes()
    with pytest.raises(SystemExit):
        _create(monkeypatch, draft)
    capsys.readouterr()
    with pytest.raises(SystemExit):
        _call(monkeypatch, "refresh", "--file", draft, "--output", draft)
    capsys.readouterr()
    with pytest.raises(SystemExit):
        _call(monkeypatch, "validate", "--file", draft, "--output", work / "ai-development/forbidden.json")
    assert draft.read_bytes() == expected
    assert not (work / "ai-development/forbidden.json").exists()


def test_ai_cli_rejects_duplicate_json_keys(ai_cli_workspace, monkeypatch):
    work = ai_cli_workspace
    duplicate = work / "duplicate.json"
    duplicate.write_text('{"version": "x", "version": "y"}', encoding="utf-8")
    with pytest.raises(SystemExit) as error:
        _call(monkeypatch, "validate", "--file", duplicate)
    assert error.value.code == 2


def test_ai_cli_requires_assessor_identity(ai_cli_workspace, monkeypatch):
    output = ai_cli_workspace / "ai-development/draft.json"
    with pytest.raises(SystemExit):
        _call(monkeypatch, "create", "--output", output)
    assert not output.exists()


def test_ai_exclusive_write_cannot_replace_existing_file(tmp_path):
    output = tmp_path / "existing.json"
    output.write_text("preserve existing content", encoding="utf-8")
    with pytest.raises(FileExistsError):
        manage._write_json_atomic(output, {"different": True}, exclusive=True)
    assert output.read_text(encoding="utf-8") == "preserve existing content"
    assert list(tmp_path.iterdir()) == [output]


def test_ai_cli_rejects_symlink_output_escape(ai_cli_workspace, monkeypatch, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    link = ai_cli_workspace / "ai-development"
    try:
        link.symlink_to(outside, target_is_directory=True)
    except OSError:
        pytest.skip("This Windows account cannot create symlinks")
    with pytest.raises(SystemExit) as error:
        _create(monkeypatch, link / "draft.json")
    assert error.value.code == 2
    assert not list(outside.iterdir())


def test_ai_cli_seals_and_validates_only_synthetic_development_bundle(ai_cli_workspace, monkeypatch, capsys):
    from app.services.evaluation.ai_development_review import create_ai_development_review
    from app.services.evaluation.pilot_curation import prepare_pilot_dossier
    from app.services.evaluation.pilot_review import export_pilot_review
    from test_ai_development_review import SOURCE, _completed
    from test_pilot_curation_v112 import _candidate_payload

    work = ai_cli_workspace
    dossier = prepare_pilot_dossier(_candidate_payload())
    worksheet = export_pilot_review(dossier)
    for name, value in (("pilot-curation-dossier.json", dossier), ("pilot-review.pilot.json", worksheet)):
        (work / name).write_text(json.dumps(value), encoding="utf-8")
    draft = create_ai_development_review(dossier, worksheet, SOURCE)
    _, _, completed = _completed((dossier, worksheet, draft))
    edited = work / "ai-development/edited.json"
    edited.parent.mkdir()
    edited.write_text(json.dumps(completed), encoding="utf-8")
    refreshed = work / "ai-development/refreshed.json"
    bundle = work / "ai-development/bundle.json"
    assert _call(monkeypatch, "refresh", "--file", edited, "--output", refreshed) == 0
    capsys.readouterr()
    assert _call(monkeypatch, "seal", "--file", refreshed, "--output", bundle) == 0
    summary = json.loads(capsys.readouterr().out)
    assert summary["status"] == "development_ready"
    assert summary["human_verified"] is False and summary["release_eligible"] is False
    before = bundle.read_bytes()
    assert _call(monkeypatch, "validate", "--file", bundle) == 0
    capsys.readouterr()
    assert bundle.read_bytes() == before
