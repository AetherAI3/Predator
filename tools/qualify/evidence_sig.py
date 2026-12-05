# SPDX-License-Identifier: MIT
"""Hybrid detached signatures for Lane 32 evidence files.

The signed message is the domain string, one NUL byte, then the evidence file's exact bytes.
Both halves are required: Ed25519 (RFC 8032) over that message, and ML-DSA-65 (FIPS 204) over the
same message with the domain string as its context. A verifier that can check only one half
refuses the file. The same file lives in AetherAi4/Protocol-Q and AetherAi4/Predator; keep them
byte-identical.

    python evidence_sig.py keygen KEYDIR            # writes ed25519.pem and ml-dsa-65.pem, 0600
    python evidence_sig.py verify FILE [--trusted-key-sha256 HEX]
"""
import argparse
import base64
import hashlib
import json
import os
import sys
from pathlib import Path

DOMAIN = b"aether.lane32-evidence/v1"
SCHEMA = "aether.lane32-evidence-signature/v1"


def _crypto():
    try:
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import ed25519, mldsa
    except ImportError as exc:  # pragma: no cover - depends on the host
        raise SystemExit("Signing needs the cryptography package, version 50 or newer, for ML-DSA-65") from exc
    return serialization, ed25519, mldsa


def _spki(public_key):
    serialization, _, _ = _crypto()
    return public_key.public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)


def key_set_sha256(ed_spki, ml_spki):
    """One fingerprint for the pair: SHA-256 over both SubjectPublicKeyInfo DER values, in order."""
    return hashlib.sha256(len(ed_spki).to_bytes(4, "big") + ed_spki + len(ml_spki).to_bytes(4, "big")
                          + ml_spki).hexdigest()


def keygen(folder):
    serialization, ed25519, mldsa = _crypto()
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    pairs = {"ed25519.pem": ed25519.Ed25519PrivateKey.generate(), "ml-dsa-65.pem": mldsa.MLDSA65PrivateKey.generate()}
    for name, key in pairs.items():
        pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                serialization.NoEncryption())
        path = folder / name
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as stream:
            stream.write(pem)
    return key_set_sha256(_spki(pairs["ed25519.pem"].public_key()), _spki(pairs["ml-dsa-65.pem"].public_key()))


def load_keys(folder):
    serialization, ed25519, mldsa = _crypto()
    folder = Path(folder)
    ed = serialization.load_pem_private_key((folder / "ed25519.pem").read_bytes(), None)
    ml = serialization.load_pem_private_key((folder / "ml-dsa-65.pem").read_bytes(), None)
    if not isinstance(ed, ed25519.Ed25519PrivateKey) or not isinstance(ml, mldsa.MLDSA65PrivateKey):
        raise SystemExit("Expected an Ed25519 key and an ML-DSA-65 key")
    return ed, ml


def ephemeral_keys():
    _, ed25519, mldsa = _crypto()
    return ed25519.Ed25519PrivateKey.generate(), mldsa.MLDSA65PrivateKey.generate()


def public_fingerprint(keys):
    ed, ml = keys
    return key_set_sha256(_spki(ed.public_key()), _spki(ml.public_key()))


def sign_file(path, keys, key_kind):
    """Write PATH.sig.json beside PATH. key_kind is 'provided' or 'ephemeral'."""
    path = Path(path)
    data = path.read_bytes()
    ed, ml = keys
    message = DOMAIN + b"\x00" + data
    ed_spki, ml_spki = _spki(ed.public_key()), _spki(ml.public_key())
    record = {
        "schema": SCHEMA,
        "file": path.name,
        "file_sha256": hashlib.sha256(data).hexdigest(),
        "key_kind": key_kind,
        "key_set_sha256": key_set_sha256(ed_spki, ml_spki),
        "ed25519": {"spki": base64.b64encode(ed_spki).decode(), "signature": base64.b64encode(ed.sign(message)).decode()},
        "ml-dsa-65": {"spki": base64.b64encode(ml_spki).decode(),
                      "signature": base64.b64encode(ml.sign(message, DOMAIN)).decode()},
    }
    out = path.with_name(path.name + ".sig.json")
    out.write_text(json.dumps(record, indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n")
    return out


def verify_file(path, trusted_key_sha256=None):
    """Return the signature record if both halves verify; raise ValueError otherwise."""
    serialization, ed25519, mldsa = _crypto()
    from cryptography.exceptions import InvalidSignature
    path = Path(path)
    record = json.loads(path.with_name(path.name + ".sig.json").read_text(encoding="utf-8"))
    if record.get("schema") != SCHEMA:
        raise ValueError("unknown signature schema")
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != record["file_sha256"]:
        raise ValueError("file digest does not match the signature record")
    ed_spki = base64.b64decode(record["ed25519"]["spki"], validate=True)
    ml_spki = base64.b64decode(record["ml-dsa-65"]["spki"], validate=True)
    if key_set_sha256(ed_spki, ml_spki) != record["key_set_sha256"]:
        raise ValueError("key-set fingerprint does not match the keys")
    if trusted_key_sha256 is not None and record["key_set_sha256"] != trusted_key_sha256.lower():
        raise ValueError("signed by a key set other than the trusted one")
    ed_pub = serialization.load_der_public_key(ed_spki)
    ml_pub = serialization.load_der_public_key(ml_spki)
    if not isinstance(ed_pub, ed25519.Ed25519PublicKey) or not isinstance(ml_pub, mldsa.MLDSA65PublicKey):
        raise ValueError("unexpected key types")
    message = DOMAIN + b"\x00" + data
    try:
        ed_pub.verify(base64.b64decode(record["ed25519"]["signature"], validate=True), message)
        ml_pub.verify(base64.b64decode(record["ml-dsa-65"]["signature"], validate=True), message, DOMAIN)
    except InvalidSignature:
        raise ValueError("signature does not verify") from None
    return record


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    k = sub.add_parser("keygen")
    k.add_argument("folder")
    v = sub.add_parser("verify")
    v.add_argument("file")
    v.add_argument("--trusted-key-sha256")
    args = parser.parse_args(argv)
    if args.command == "keygen":
        print(keygen(args.folder))
        return 0
    try:
        record = verify_file(args.file, args.trusted_key_sha256)
    except (ValueError, OSError, KeyError) as exc:
        print(f"{args.file} FAIL | {exc}")
        return 1
    trust = "trusted key set" if args.trusted_key_sha256 else (
        "integrity only: no trusted key given" if record["key_kind"] == "provided"
        else "integrity only: signed with a key made for this run")
    print(f"{args.file} PASS | ed25519+ml-dsa-65 | key set sha256:{record['key_set_sha256']} | {trust}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
