"""predator-scope and predator-scope-verify: the client side of engagement.scope/v1."""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

pytest.importorskip("cryptography")
pytest.importorskip("yaml")

from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
)

from predator_scope import cli, core

HERE = Path(__file__).parent
AETHER = Ed25519PrivateKey.from_private_bytes(bytes(range(32, 64)))
AETHER_FP = core.fingerprint(AETHER.public_key())

SCOPE_YAML = f"""\
audience: {AETHER_FP}
client: Owned Test Client
engagement_id: eng-cli-001
contact: security@acme.test
not_before: 2026-12-01T00:00:00Z
expires_at: 2027-02-01T00:00:00Z
repos:
  - repo: acme/widgets
    refs: [main]
hosts: []
windows:
  - start: 2026-12-07T09:00
    end: 2026-12-07T17:00
    timezone: America/New_York
actions: [analyze, verify]
exclusions:
  - path: secrets/*
"""


@pytest.fixture
def client_dir(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    assert cli.scope_main(["keygen"]) == 0
    Path("scope.yaml").write_text(SCOPE_YAML, encoding="utf-8")
    return tmp_path


def client_fp():
    return core.fingerprint(core.load_public_key(Path("scope-key.pub.pem").read_bytes()))


def test_keygen_refuses_to_overwrite_and_keeps_the_key_private(client_dir, capsys):
    assert cli.scope_main(["keygen"]) == 1
    assert "already exists" in capsys.readouterr().err
    if sys.platform != "win32":  # POSIX permission bits only
        assert (Path("scope-key.pem").stat().st_mode & 0o077) == 0


def test_sign_show_verify(client_dir, capsys):
    assert cli.scope_main(["sign", "scope.yaml"]) == 0
    receipt = json.loads(Path("scope.receipt.json").read_text())
    st = receipt["statement"]
    assert st["kind"] == "engagement.scope/v1" and st["generation"] == 1 and st["parent"] is None
    assert st["subject"]["not_before"] == "2026-12-01T00:00:00Z"  # YAML did not reinterpret it
    capsys.readouterr()
    assert cli.scope_main(["show", "scope.receipt.json"]) == 0
    shown = capsys.readouterr().out
    assert len(shown.splitlines()) <= 24 and "secrets/*" in shown
    assert cli.verify_main(["receipt", "scope.receipt.json", "--trusted-key", "scope-key.pub.pem",
                            "--audience", AETHER_FP]) == 0
    stranger = core.fingerprint(Ed25519PrivateKey.generate().public_key())
    assert cli.verify_main(["receipt", "scope.receipt.json", "--issuer", stranger]) == 1
    assert cli.verify_main(["receipt", "scope.receipt.json"]) == 1  # no pin, no verdict


def test_amendment_names_parent_and_raises_generation(client_dir):
    cli.scope_main(["sign", "scope.yaml"])
    first = core.receipt_digest(json.loads(Path("scope.receipt.json").read_text()))
    Path("scope2.yaml").write_text(SCOPE_YAML.replace("[analyze, verify]", "[analyze]"))
    assert cli.scope_main(["sign", "scope2.yaml", "--amends", "scope.receipt.json"]) == 0
    st = json.loads(Path("scope2.receipt.json").read_text())["statement"]
    assert (st["generation"], st["parent"]) == (2, first)


def test_sign_refuses_an_invalid_scope(client_dir, capsys):
    Path("bad.yaml").write_text(SCOPE_YAML.replace("2027-02-01", "2027-06-01"))
    assert cli.scope_main(["sign", "bad.yaml"]) == 1
    assert "90 days" in capsys.readouterr().err
    Path("bad.yaml").write_text(SCOPE_YAML.replace("[analyze, verify]", "[analyze, root_shell]"))
    assert cli.scope_main(["sign", "bad.yaml"]) == 1


def test_chain_walks_from_result_to_root(client_dir, capsys):
    Path("receipts").mkdir()
    cli.scope_main(["sign", "scope.yaml", "--out", "receipts/g1.json"])
    Path("scope2.yaml").write_text(SCOPE_YAML.replace("[analyze, verify]", "[analyze]"))
    cli.scope_main(["sign", "scope2.yaml", "--amends", "receipts/g1.json", "--out", "receipts/g2.json"])
    g2 = core.receipt_digest(json.loads(Path("receipts/g2.json").read_text()))
    result = core.sign_statement(AETHER, {
        "kind": core.KIND_RESULT, "audience": client_fp(), "issued_at": "2026-12-07T15:00:00Z",
        "subject": {"engagement_id": "eng-cli-001", "scope_digest": g2, "run_id": "run-1",
                    "action": "analyze", "target": {"repo": "acme/widgets", "ref": "main"},
                    "stage": "final", "outcome": "PASS", "findings": []}})
    Path("result.json").write_text(json.dumps(result))
    capsys.readouterr()
    assert cli.verify_main(["chain", "result.json", "receipts", "--client-key", "scope-key.pub.pem",
                            "--aether", AETHER_FP]) == 0
    out = capsys.readouterr().out
    assert "generation 2" in out and "generation 1" in out and "chain OK" in out
    Path("receipts/g1.json").unlink()
    assert cli.verify_main(["chain", "result.json", "receipts", "--client-key", "scope-key.pub.pem",
                            "--aether", AETHER_FP]) == 1


def test_revoke_signs_a_revocation(client_dir):
    assert cli.scope_main(["revoke", "eng-cli-001", "--reason", "stop", "--audience", AETHER_FP]) == 0
    v = core.verify_receipt(json.loads(Path("revocation.receipt.json").read_text()))
    assert v.kind == core.KIND_REVOCATION and v.issuer == client_fp()


def test_wire_vector_is_stable():
    """Pins the bytes AETHER-CLOUD's vendored copy verifies. Regenerate only on a deliberate change."""
    import importlib.util
    spec = importlib.util.spec_from_file_location("make_vector", HERE / "make_vector.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert module.build() == json.loads((HERE / "vectors" / "scope-v1.json").read_text(encoding="utf-8"))


def test_canonical_bytes_refuse_ambiguity():
    with pytest.raises(core.ReceiptError):
        core.loads_strict('{"a":1,"a":2}')
    with pytest.raises(core.ReceiptError):
        core.loads_strict('{"a":1.0}')
    with pytest.raises(core.ReceiptError):
        core.canonical({"a": float("nan")})
