"""Regenerate tests/vectors/scope-v1.json (deterministic: fixed seeds, Ed25519 is deterministic)."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
)

from predator_scope import core

CLIENT = Ed25519PrivateKey.from_private_bytes(bytes(range(32)))
AETHER = Ed25519PrivateKey.from_private_bytes(bytes(range(32, 64)))
SUBJECT = {
    "client": "Vector Client — café", "engagement_id": "eng-vector-001",
    "repos": [{"repo": "acme/widgets", "refs": ["main"]}], "hosts": ["10.0.0.0/8"],
    "windows": [{"start": "2026-12-07T09:00", "end": "2026-12-07T17:00", "timezone": "America/New_York"}],
    "actions": ["analyze", "verify"], "exclusions": [{"path": "secrets/*"}],
    "contact": "sec@acme.test", "not_before": "2026-12-01T00:00:00Z", "expires_at": "2027-02-01T00:00:00Z",
}


def build():
    receipt = core.sign_statement(CLIENT, {
        "kind": core.KIND_SCOPE, "audience": core.fingerprint(AETHER.public_key()),
        "issued_at": "2026-12-04T00:00:00Z", "generation": 1, "parent": None, "subject": SUBJECT})
    return {"receipt": receipt, "digest": core.receipt_digest(receipt),
            "issuer": core.fingerprint(CLIENT.public_key()),
            "audience": core.fingerprint(AETHER.public_key()),
            "signing_input_sha256": core.sha256_digest(core.signing_input(core.KIND_SCOPE, receipt["statement"]))}


if __name__ == "__main__":
    out = Path(__file__).parent / "vectors" / "scope-v1.json"
    out.write_text(json.dumps(build(), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(out)
