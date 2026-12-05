#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Reference producer for the ATL4S catalog v1 vector set.

docs/research/atl4s-catalog-v1.md is the format; this file only writes bytes that follow it.

    python tools/atl4s-catalog-vectors/generate.py          regenerate (cryptography 50+)
    python tools/atl4s-catalog-vectors/generate.py --check  verify files against manifest.json

The catalog keys come from fixed public seeds, so trust.json reproduces byte for byte. ML-DSA-65
signing is randomized, so regenerated catalogs have new bytes; the committed set and manifest.json
are the pin. package/ holds a real Protocol-Q v1 envelope sealed with the native engine by two
disposable identities whose private keys were discarded. Never enroll any key in this directory.

This producer is independent of both predator-verify shells: it encodes and signs with its own
code so a shared bug cannot make a bad catalog look good to the verifier.
"""
import argparse
import base64
import hashlib
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCHEMA = "atlas.delivery-catalog/v1"
TRUST_SCHEMA = "atlas.delivery-catalog-trust/v1"
ISSUER = "fixture-atl4s-publisher"
AUDIENCE = "fixture-tenant"
DAY = 86_400_000
ISSUED = 1_796_342_400_000           # 2026-12-04T00:00:00Z
EXPIRES = ISSUED + 6 * DAY
AT = ISSUED + 3_600_000              # one hour in: inside every valid window below


def b64url(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("ascii")


def sha(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def keys(label):
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from cryptography.hazmat.primitives.asymmetric.mldsa import MLDSA65PrivateKey
    from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

    def seed(alg):
        return hashlib.sha256(("atl4s-catalog-v1 fixture seed/" + label + "/" + alg).encode()).digest()

    ed = Ed25519PrivateKey.from_private_bytes(seed("ed25519"))
    ml = MLDSA65PrivateKey.from_seed_bytes(seed("ml-dsa-65"))
    ders = [k.public_key().public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo) for k in (ed, ml)]
    h = hashlib.sha256((SCHEMA + "/key-pair\0").encode("ascii"))
    for der in ders:
        h.update(len(der).to_bytes(4, "big") + der)
    return {"ed": ed, "ml": ml, "ders": ders, "fingerprint": "sha256:" + h.hexdigest()}


def signing_cert_pin(pem_path):
    """Protocol-Q identity fingerprint: SHA-256 of the first (signing) certificate's DER."""
    blocks = re.findall(rb"-----BEGIN CERTIFICATE-----\r?\n(.+?)-----END CERTIFICATE-----", pem_path.read_bytes(), re.S)
    return sha(base64.b64decode(b"".join(blocks[0].split())))


def sign(statement, signer, *, domain=SCHEMA, ml_signer=None, drop_ml=False, ml_context=None):
    message = (domain + "\0").encode("ascii") + canonical(statement)
    sigs = {"Ed25519": b64url(signer["ed"].sign(message))}
    if not drop_ml:
        context = (ml_context or domain).encode("ascii")
        sigs["ML-DSA-65"] = b64url((ml_signer or signer)["ml"].sign(message, context))
    return canonical({"signatures": sigs, "statement": statement})


def statement(publisher, packages, **over):
    s = {"schema": SCHEMA, "issuer": ISSUER, "issuer_key_fingerprint": publisher["fingerprint"],
         "audience": AUDIENCE, "generation": 2, "issued_at_ms": ISSUED, "expires_at_ms": EXPIRES,
         "packages": packages}
    s.update(over)
    return s


def build():
    publisher, stranger = keys("publisher"), keys("stranger")
    wire = (HERE / "package" / "package.pq").read_bytes()
    sender = signing_cert_pin(HERE / "package" / "fixture-sender.pem")
    recipient = signing_cert_pin(HERE / "package" / "fixture-recipient.pem")
    other_sender = sha(b"atl4s-catalog-v1 fixture: a sender the receiver never enrolled")

    def pkg(name="report", generation=2, **over):
        p = {"name": name, "path": "packages/package.pq", "package_digest": sha(wire), "size": len(wire),
             "suite": "v1", "generation": generation, "sender_sha256": sender, "recipient_sha256": recipient}
        p.update(over)
        return p

    files = {}
    trust = {"schema": TRUST_SCHEMA, "issuer": ISSUER, "audience": AUDIENCE,
             "public_keys": {"Ed25519": b64url(publisher["ders"][0]), "ML-DSA-65": b64url(publisher["ders"][1])},
             "key_pair_fingerprint": publisher["fingerprint"]}
    files["trust.json"] = canonical(trust)
    files["receiver/peers.json"] = canonical({"schema": "atlas.delivery-peers/v1", "audience": AUDIENCE,
                                              "expires_at": 4102444800, "sender_sha256": sender,
                                              "recipient_sha256": recipient})
    files["receiver/policy.json"] = canonical({
        "schema": "atlas.delivery-local-policy/v1", "audience": AUDIENCE, "evidence_kind": "synthetic",
        "expires_at": 4102444800, "max_archive_bytes": 4096, "revoked_revisions": []})

    g1 = sign(statement(publisher, [pkg(generation=1)], generation=1), publisher)
    g2 = sign(statement(publisher, [pkg()]), publisher)
    files["valid/catalog-g1.json"] = g1
    files["valid/catalog-g2.json"] = g2

    good = statement(publisher, [pkg()])
    tampered = json.loads(g2)
    tampered["statement"]["packages"][0]["size"] += 1
    noncanonical = json.dumps(json.loads(g2), sort_keys=True, indent=1).encode("ascii")
    refusals = {
        "replayed-older-generation": g1,
        "generation-reused": sign(statement(publisher, [pkg(), pkg("notes")]), publisher),
        "expired": g2,
        "not-yet-valid": g2,
        "digest-mismatch": g2,
        "sender-pin-differs": sign(statement(publisher, [pkg(sender_sha256=other_sender)], generation=3), publisher),
        "package-generation-lower": sign(statement(publisher, [pkg(generation=1)], generation=3), publisher),
        "ml-dsa-from-another-key": sign(good, publisher, ml_signer=stranger),
        "ml-dsa-missing": sign(good, publisher, drop_ml=True),
        "ml-dsa-other-context": sign(good, publisher, ml_context="atlas.delivery-client-receipt/v2"),
        "ed25519-from-another-key": sign(good, {**publisher, "ed": stranger["ed"]}),
        "receipt-domain": sign(good, publisher, domain="atlas.delivery-client-receipt/v2"),
        "issuer-key-not-trusted": sign(statement(stranger, [pkg()]), stranger),
        "tampered-after-signing": canonical(tampered),
        "noncanonical": noncanonical,
        "unknown-member": sign({**good, "note": "x"}, publisher),
        "path-escapes": sign(statement(publisher, [pkg(path="../package.pq")]), publisher),
        "unknown-suite": sign(statement(publisher, [pkg(suite="v0")]), publisher),
        "longer-than-seven-days": sign(statement(publisher, [pkg()], expires_at_ms=ISSUED + 8 * DAY), publisher),
        "other-audience": sign(statement(publisher, [pkg()], audience="another-tenant"), publisher),
    }
    for name, raw in refusals.items():
        files["refusals/" + name + "/catalog.json"] = raw
    files["refusals/digest-mismatch/package.pq"] = wire[:-1] + bytes([wire[-1] ^ 1])

    g2_state = {"catalog_generation": 2, "catalog_snapshot": "valid/catalog-g2.json", "package_generation": 2}
    v = lambda reason: {"exit": 1, "reason": reason}  # noqa: E731
    cases = [
        {"name": "valid-g1", "catalog": "valid/catalog-g1.json", "at_ms": AT, "min_generation": None,
         "verifier": {"exit": 0}, "receiver": {"state": None, "expect": "STAGED"}},
        {"name": "valid-g2", "catalog": "valid/catalog-g2.json", "at_ms": AT, "min_generation": None,
         "verifier": {"exit": 0}, "receiver": {"state": None, "expect": "STAGED"}},
        {"name": "same-catalog-polled-again", "catalog": "valid/catalog-g2.json", "at_ms": AT,
         "min_generation": 2, "verifier": {"exit": 0}, "receiver": {"state": g2_state, "expect": "STAGED"}},
        {"name": "replayed-older-generation", "at_ms": AT, "min_generation": 2,
         "verifier": v("generation 1 is lower than 2"),
         "receiver": {"state": g2_state, "expect": "CATALOG_GENERATION_ROLLBACK"}},
        {"name": "generation-reused", "at_ms": AT, "min_generation": 2, "verifier": {"exit": 0},
         "receiver": {"state": g2_state, "expect": "CATALOG_GENERATION_REUSED"}},
        {"name": "expired", "at_ms": EXPIRES, "min_generation": None,
         "verifier": v("catalog expired before the given time"),
         "receiver": {"state": None, "expect": "CATALOG_EXPIRED"}},
        {"name": "not-yet-valid", "at_ms": ISSUED - 1, "min_generation": None,
         "verifier": v("catalog is not yet valid at the given time"),
         "receiver": {"state": None, "expect": "CATALOG_NOT_YET_VALID"}},
        {"name": "digest-mismatch", "at_ms": AT, "min_generation": None, "verifier": {"exit": 0},
         "receiver": {"state": None, "serve": "refusals/digest-mismatch/package.pq",
                      "expect": "PACKAGE_DIGEST_MISMATCH"}},
        {"name": "sender-pin-differs", "at_ms": AT, "min_generation": None, "verifier": {"exit": 0},
         "receiver": {"state": None, "expect": "SENDER_PIN_MISMATCH"}},
        {"name": "package-generation-lower", "at_ms": AT, "min_generation": None, "verifier": {"exit": 0},
         "receiver": {"state": g2_state, "select": "report", "expect": "PACKAGE_GENERATION_ROLLBACK"}},
        {"name": "ml-dsa-from-another-key", "at_ms": AT, "min_generation": None,
         "verifier": v("ML-DSA-65 signature does not verify"),
         "receiver": {"state": None, "expect": "INVALID_CATALOG_SIGNATURE"}},
        {"name": "ml-dsa-other-context", "at_ms": AT, "min_generation": None,
         "verifier": v("ML-DSA-65 signature does not verify"),
         "receiver": {"state": None, "expect": "INVALID_CATALOG_SIGNATURE"}},
        {"name": "ml-dsa-missing", "at_ms": AT, "min_generation": None,
         "verifier": v("signatures must be exactly Ed25519 and ML-DSA-65"),
         "receiver": {"state": None, "expect": "INVALID_CATALOG_SIGNATURE"}},
        {"name": "ed25519-from-another-key", "at_ms": AT, "min_generation": None,
         "verifier": v("Ed25519 signature does not verify"),
         "receiver": {"state": None, "expect": "INVALID_CATALOG_SIGNATURE"}},
        {"name": "receipt-domain", "at_ms": AT, "min_generation": None,
         "verifier": v("Ed25519 signature does not verify"),
         "receiver": {"state": None, "expect": "INVALID_CATALOG_SIGNATURE"}},
        {"name": "issuer-key-not-trusted", "at_ms": AT, "min_generation": None,
         "verifier": v("issuer key fingerprint does not match the trusted pair"),
         "receiver": {"state": None, "expect": "INVALID_CATALOG_SIGNATURE"}},
        {"name": "tampered-after-signing", "at_ms": AT, "min_generation": None,
         "verifier": v("Ed25519 signature does not verify"),
         "receiver": {"state": None, "expect": "INVALID_CATALOG_SIGNATURE"}},
        {"name": "noncanonical", "at_ms": AT, "min_generation": None, "verifier": v("noncanonical JSON"),
         "receiver": {"state": None, "expect": "INVALID_CATALOG"}},
        {"name": "unknown-member", "at_ms": AT, "min_generation": None,
         "verifier": v("unexpected or missing statement members"),
         "receiver": {"state": None, "expect": "INVALID_CATALOG"}},
        {"name": "path-escapes", "at_ms": AT, "min_generation": None, "verifier": v("invalid package path"),
         "receiver": {"state": None, "expect": "INVALID_CATALOG"}},
        {"name": "unknown-suite", "at_ms": AT, "min_generation": None, "verifier": v("invalid package suite"),
         "receiver": {"state": None, "expect": "INVALID_CATALOG"}},
        {"name": "longer-than-seven-days", "at_ms": AT, "min_generation": None,
         "verifier": v("invalid validity window"), "receiver": {"state": None, "expect": "INVALID_CATALOG"}},
        {"name": "other-audience", "at_ms": AT, "min_generation": None,
         "verifier": v("catalog audience does not match the trust record"),
         "receiver": {"state": None, "expect": "CATALOG_AUDIENCE_MISMATCH"}},
    ]
    for case in cases:
        case.setdefault("catalog", "refusals/" + case["name"] + "/catalog.json")
    files["cases.json"] = (json.dumps({"schema": "atlas.delivery-catalog-vectors/v1",
                                       "contract": "docs/research/atl4s-catalog-v1.md",
                                       "package": {"path": "package/package.pq", "suite": "v1",
                                                   "payload_sha256": "sha256:d72c578a9a36030d90b2f1e824d001fa03c6563e8f137140402dc6bc11673321",
                                                   "sealed_by": "Protocol-Q 96e5b25 --backend native"},
                                       "cases": cases}, indent=2) + "\n").encode("ascii")
    return files


def manifest_bytes(digests):
    return (json.dumps({"schema": "atlas.delivery-catalog-vectors-manifest/v1",
                        "contract": "docs/research/atl4s-catalog-v1.md", "files": dict(sorted(digests.items()))},
                       indent=2) + "\n").encode("ascii")


def check():
    manifest = json.loads((HERE / "manifest.json").read_text())
    bad = [name for name, digest in manifest["files"].items() if sha((HERE / name).read_bytes()) != digest]
    for name in bad:
        print("MISMATCH " + name)
    print("manifest " + ("FAIL" if bad else "ok") + " (" + str(len(manifest["files"])) + " files)")
    return 1 if bad else 0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    if parser.parse_args().check:
        return check()
    files = build()
    for name, data in files.items():
        path = HERE / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    pinned = {name: sha(data) for name, data in files.items()}
    for name in ("package/package.pq", "package/fixture-sender.pem", "package/fixture-recipient.pem"):
        pinned[name] = sha((HERE / name).read_bytes())
    (HERE / "manifest.json").write_bytes(manifest_bytes(pinned))
    print("wrote " + str(len(files)) + " files and manifest.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
