# SPDX-License-Identifier: MIT
"""Offline cross-check of two independent ATL4S v2 implementations."""

import argparse
import base64
import hashlib
import json
import secrets
import subprocess
import tempfile
from pathlib import Path

import nacl
from dilithium_py.ml_dsa import ML_DSA_65
from nacl.exceptions import BadSignatureError
from nacl.signing import SigningKey, VerifyKey


TOOLS = Path(__file__).resolve().parent
VECTORS = TOOLS / "atlas-receipt-v2-vectors"
SCHEMA = "atlas.delivery-client-receipt/v2"
REVIEW_SCHEMA = "atlas.delivery-client-receipt-review/v2"
CONTEXT = SCHEMA.encode("ascii")
ED_PREFIX = bytes.fromhex("302a300506032b6570032100")
ML_PREFIX = bytes.fromhex("308207b2300b0609608648016503040312038207a100")
BINDINGS = ("issuer", "issuer_key_pair_fingerprint", "audience", "challenge",
            "operation", "plan_digest", "package_digest")
FILES = tuple(f"{peer}.{kind}.json" for peer in ("node", "python") for kind in ("receipt", "review"))


def require(condition, label):
    if not condition:
        raise ValueError(label)


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=True, separators=(",", ":")).encode("ascii")


def distinct_members(items):
    members = dict(items)
    require(len(items) == len(members), "Duplicate JSON key")
    return members


def read_canonical(path):
    raw = path.read_bytes()
    value = json.loads(raw, object_pairs_hook=distinct_members)
    require(canonical(value) == raw, f"Noncanonical JSON in {path.name}")
    return value


def wire64(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def decode64(value, length):
    raw = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    require(len(raw) == length and wire64(raw) == value, "Invalid wire base64url")
    return raw


def fingerprint(ed_der, ml_der):
    framed = b"".join(len(key).to_bytes(4, "big") + key for key in (ed_der, ml_der))
    return "sha256:" + hashlib.sha256(CONTEXT + b"/key-pair\0" + framed).hexdigest()


def message(statement):
    return CONTEXT + b"\0" + canonical(statement)


def write_python_vector(directory):
    ed_private = SigningKey.generate()
    ml_public, ml_secret = ML_DSA_65.keygen()
    ed_der = ED_PREFIX + bytes(ed_private.verify_key)
    ml_der = ML_PREFIX + ml_public
    bindings = {
        "issuer": "fixture:python-client",
        "issuer_key_pair_fingerprint": fingerprint(ed_der, ml_der),
        "audience": "fixture:atlas-reviewer",
        "challenge": secrets.token_hex(32),
        "operation": "audit-log/fixture-v2-é-🐈",
        "plan_digest": "sha256:" + "5" * 64,
        "package_digest": "sha256:" + "6" * 64,
    }
    statement = dict(
        bindings,
        schema=SCHEMA,
        apply_generation=8,
        rollback_generation=None,
        offline_trust={"sequence": 10, "snapshot_digest": "sha256:" + "7" * 64},
        verified_checks=["fixture-check", 'quote:" slash:\\ controls:\t\n\u007f'],
    )
    sign_bytes = message(statement)
    signatures = {
        "Ed25519": wire64(ed_private.sign(sign_bytes).signature),
        "ML-DSA-65": wire64(ML_DSA_65.sign(ml_secret, sign_bytes, ctx=CONTEXT)),
    }
    review = dict(bindings, schema=REVIEW_SCHEMA, outcome="APPLIED", public_keys={
        "Ed25519": wire64(ed_der), "ML-DSA-65": wire64(ml_der),
    })
    (directory / "python.receipt.json").write_bytes(canonical({"signatures": signatures, "statement": statement}))
    (directory / "python.review.json").write_bytes(canonical(review))


def verify_in_python(directory, peer):
    receipt = read_canonical(directory / f"{peer}.receipt.json")
    review = read_canonical(directory / f"{peer}.review.json")
    statement = receipt["statement"]
    require(statement["schema"] == SCHEMA and review["schema"] == REVIEW_SCHEMA, "Unexpected schema")
    require(all(statement[field] == review[field] for field in BINDINGS), "Review bindings differ")
    outcome = "APPLIED" if statement["rollback_generation"] is None else "ROLLED_BACK"
    require(outcome == review["outcome"], "Outcome differs")
    keys = review["public_keys"]
    ed_der, ml_der = decode64(keys["Ed25519"], 44), decode64(keys["ML-DSA-65"], 1974)
    require(ed_der.startswith(ED_PREFIX) and ml_der.startswith(ML_PREFIX), "Unexpected SPKI encoding")
    require(fingerprint(ed_der, ml_der) == review["issuer_key_pair_fingerprint"], "Pair fingerprint differs")
    signatures = receipt["signatures"]
    ed_signature = decode64(signatures["Ed25519"], 64)
    ml_signature = decode64(signatures["ML-DSA-65"], 3309)
    signed = message(statement)
    ed = VerifyKey(ed_der[len(ED_PREFIX):])
    ed.verify(signed, ed_signature)
    try:
        ed.verify(b"wrong-domain\0" + canonical(statement), ed_signature)
    except BadSignatureError:
        pass
    else:
        raise ValueError("Python accepted Ed25519 under a changed message domain")
    ml_key = ml_der[len(ML_PREFIX):]
    require(ML_DSA_65.verify(ml_key, signed, ml_signature, ctx=CONTEXT), "ML-DSA-65 signature refused")
    require(not ML_DSA_65.verify(ml_key, signed, ml_signature, ctx=b"wrong-context"),
            "Python accepted ML-DSA-65 under a changed context")
    return outcome


def verify_in_node(directory, peer):
    completed = subprocess.run(
        ["node", str(TOOLS / "verify-atlas-receipt.mjs"), "--strict",
         "--receipt", str(directory / f"{peer}.receipt.json"),
         "--expectations", str(directory / f"{peer}.review.json")],
        text=True, check=True, capture_output=True,
    )
    result = json.loads(completed.stdout)
    require(result["verdict"] == "PASS" and result["schema"] == SCHEMA and
            result["verified_signatures"] == ["Ed25519", "ML-DSA-65"], "Unexpected Node verdict")
    return result["outcome"]


def hashes(directory):
    return {name: hashlib.sha256((directory / name).read_bytes()).hexdigest() for name in FILES}


def qualify(directory, vector_set):
    require(verify_in_node(directory, "python") == "APPLIED", "Python-to-Node outcome differs")
    require(verify_in_python(directory, "node") == "ROLLED_BACK", "Node-to-Python outcome differs")
    print(json.dumps({
        "evidence": "fixture",
        "vectors": vector_set,
        "python_to_node": "PASS",
        "node_to_python": "PASS",
        "python_wrong_ml_context": "REFUSED",
        "python_wrong_ed_message_domain": "REFUSED",
        "ml_dsa_signature_bytes": 3309,
        "pynacl": nacl.__version__,
    }, sort_keys=True))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write-vectors", type=Path, help="Create a new directory of public synthetic vectors")
    args = parser.parse_args()
    if args.write_vectors is None:
        manifest = json.loads((VECTORS / "manifest.json").read_bytes())
        require(manifest["evidence"] == "fixture" and manifest["sha256"] == hashes(VECTORS), "Vector hashes differ")
        qualify(VECTORS, "pinned")
    with tempfile.TemporaryDirectory() as temp:
        directory = Path(temp)
        subprocess.run(["node", str(TOOLS / "atlas-receipt-v2-fixture-signer.mjs"), temp], check=True)
        write_python_vector(directory)
        qualify(directory, "fresh")
        if args.write_vectors is not None:
            args.write_vectors.mkdir()
            for name in FILES:
                (args.write_vectors / name).write_bytes((directory / name).read_bytes())
            manifest = {"evidence": "fixture", "sha256": hashes(directory)}
            (args.write_vectors / "manifest.json").write_bytes(
                (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode("ascii")
            )


if __name__ == "__main__":
    main()
