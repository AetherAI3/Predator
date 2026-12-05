#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Reference producer for the BLU4 promotion ladder vectors.

docs/research/blu4-promotion-ladder-v1.md is the contract; this file only writes bytes that follow it.

    python3 tools/blu4-promotion-vectors/generate.py          regenerate the set (cryptography 50+)

The keys are the disposable fixture keys of tools/blu4-vectors/keys.json, published on purpose. Never
enroll one. ML-DSA-65 signing is randomized, so a regenerated owner object has new bytes; the committed
set and its manifest are the pin. The hold and its two observations are reused verbatim from the
contract v1 vectors, so the demotion names a hold other repositories already have byte for byte.
"""

import base64
import hashlib
import json
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)
sys.path.insert(0, TOOLS)

from verify_core.core import blu4_key_fingerprint, canonical_json  # noqa: E402

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey  # noqa: E402
from cryptography.hazmat.primitives.serialization import (  # noqa: E402
    Encoding, PublicFormat, load_der_private_key,
)

V1 = os.path.join(TOOLS, "blu4-vectors")
OWNER, RECEIVER = "fixture-blu4-owner-01", "fixture-blu4-l0-rx"
POLICY, PROMO, DEMO = "blu4.promotion-policy/v1", "blu4.promotion/v1", "blu4.demotion/v1"
DAY = 86400000
RULE_ID = "fixture-rule-01"
RULE_DIGEST = "sha256:" + hashlib.sha256(b"fixture-rule-01 definition").hexdigest()
OTHER_RULE_DIGEST = "sha256:" + hashlib.sha256(b"fixture-rule-01 definition, edited").hexdigest()
REPLAY = "sha256:" + hashlib.sha256(b"fixture replay report").hexdigest()
WOULD_HOLD_REPORT = "sha256:" + hashlib.sha256(b"fixture would-hold report").hexdigest()
VERDICT = "sha256:" + hashlib.sha256(b"fixture operator verdict: false hold").hexdigest()


def b64(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def sha(raw):
    return "sha256:" + hashlib.sha256(raw).hexdigest()


def load_keys():
    with open(os.path.join(V1, "keys.json"), encoding="utf-8") as fh:
        doc = json.load(fh)
    keys = {}
    for entry in doc["keys"]:
        ed = Ed25519PrivateKey.from_private_bytes(bytes.fromhex(entry["ed25519_seed_hex"]))
        ders = [ed.public_key().public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)]
        ml = None
        if entry.get("ml_dsa_65_pkcs8_b64url"):
            raw = entry["ml_dsa_65_pkcs8_b64url"]
            ml = load_der_private_key(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)), None)
            ders.append(ml.public_key().public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo))
        keys[entry["id"]] = {"ed": ed, "ml": ml, "fingerprint": blu4_key_fingerprint(ders)}
    return keys


KEYS = load_keys()


def seal(statement, *, signer, hybrid=None):
    schema = statement["schema"]
    hybrid = schema in (POLICY, PROMO) if hybrid is None else hybrid
    message = (schema + "\x00").encode("ascii") + canonical_json(statement).encode("ascii")
    key = KEYS[signer]
    signatures = {"Ed25519": b64(key["ed"].sign(message))}
    if hybrid:
        # A refusal case may name a signer with no ML-DSA key; it is refused before signatures are checked.
        ml = key["ml"] or KEYS[OWNER]["ml"]
        signatures["ML-DSA-65"] = b64(ml.sign(message, schema.encode("ascii")))
    return {"signatures": signatures, "statement": statement}


def raw(envelope):
    return canonical_json(envelope).encode("ascii")


def digest(envelope):
    return sha(raw(envelope))


def owner(schema, **members):
    return {"schema": schema, "issuer": OWNER, "issuer_key_fingerprint": KEYS[OWNER]["fingerprint"],
            "audience": RECEIVER, **members}


def policy(**changes):
    members = {"policy_id": "fixture-ladder-policy-01", "written_at_ms": HOLD_AT - 40 * DAY,
               "min_would_hold_days": 14, "min_operator_decided": 20, "min_agreement_ppm": 950000,
               "parent": None, "generation": 1}
    return seal(owner(POLICY, **{**members, **changes}), signer=OWNER)


def promotion(*, pol, parent, generation, at_ms, from_rung, to_rung, days=0, agreed=0, disagreed=0,
              report=None, rule_digest=RULE_DIGEST, hybrid=True):
    statement = owner(PROMO, rule_id=RULE_ID, rule_digest=rule_digest, from_rung=from_rung, to_rung=to_rung,
                      policy=digest(pol), replay_report=REPLAY, would_hold_report=report, would_hold_days=days,
                      operator_agreed=agreed, operator_disagreed=disagreed, parent=parent,
                      generation=generation, at_ms=at_ms)
    return seal(statement, signer=OWNER, hybrid=hybrid)


def demotion(*, parent, generation, at_ms, false_hold, signer=RECEIVER):
    return seal({"schema": DEMO, "signer": signer, "signer_key_fingerprint": KEYS[signer]["fingerprint"],
                 "parent": parent, "generation": generation, "rule_id": RULE_ID, "rule_digest": RULE_DIGEST,
                 "from_rung": "hold", "to_rung": "would-hold", "reason": "FALSE_HOLD",
                 "false_hold": false_hold, "verdict": VERDICT, "at_ms": at_ms}, signer=signer)


with open(os.path.join(V1, "valid", "hold.json"), "rb") as fh:
    HOLD_RAW = fh.read()
HOLD = json.loads(HOLD_RAW)
HOLD_AT = HOLD["statement"]["at_ms"]
HOLD_DIGEST = sha(HOLD_RAW)
V1_HOLD = ["../blu4-vectors/valid/observation-edge.json", "../blu4-vectors/valid/observation-host.json",
           "../blu4-vectors/valid/hold.json"]


def build():
    files = {}
    pol = policy()
    p1 = promotion(pol=pol, parent=None, generation=1, at_ms=HOLD_AT - 35 * DAY,
                   from_rung="observe", to_rung="would-hold")
    p2 = promotion(pol=pol, parent=digest(p1), generation=2, at_ms=HOLD_AT - 20 * DAY,
                   from_rung="would-hold", to_rung="hold", days=15, agreed=24, disagreed=1,
                   report=WOULD_HOLD_REPORT)
    d1 = demotion(parent=digest(p2), generation=3, at_ms=HOLD_AT + 60000, false_hold=HOLD_DIGEST)
    p3 = promotion(pol=pol, parent=digest(d1), generation=4, at_ms=HOLD_AT + 20 * DAY,
                   from_rung="would-hold", to_rung="hold", days=15, agreed=30, disagreed=0,
                   report=WOULD_HOLD_REPORT)
    valid = {"policy.json": pol, "promotion-would-hold.json": p1, "promotion-hold.json": p2,
             "demotion.json": d1, "repromotion-hold.json": p3}
    for name, env in valid.items():
        files["valid/" + name] = raw(env)
    chain = ["valid/policy.json", "valid/promotion-would-hold.json", "valid/promotion-hold.json", *V1_HOLD,
             "valid/demotion.json", "valid/repromotion-hold.json"]

    head = ["valid/policy.json", "valid/promotion-would-hold.json"]
    to_hold = head + ["valid/promotion-hold.json"]
    cases = []

    def case(name, reason, run, extra):
        for fname, env in extra.items():
            files["refusals/" + name + "/" + fname] = raw(env)
        cases.append({"name": name, "reason": reason,
                      "files": [f if f.startswith(("valid/", "../")) else "refusals/" + name + "/" + f
                                for f in run]})

    skip = promotion(pol=pol, parent=None, generation=1, at_ms=HOLD_AT - 35 * DAY,
                     from_rung="observe", to_rung="hold", report=WOULD_HOLD_REPORT)
    case("promotion-skips-a-rung", "invalid to_rung", ["valid/policy.json", "promotion.json"],
         {"promotion.json": skip})
    case("promotion-without-policy", "policy is not an earlier promotion policy in this run",
         ["valid/promotion-would-hold.json"], {})
    late = policy(written_at_ms=HOLD_AT - 35 * DAY)
    late_p1 = promotion(pol=late, parent=None, generation=1, at_ms=HOLD_AT - 35 * DAY,
                        from_rung="observe", to_rung="would-hold")
    case("policy-written-at-promotion-time", "promotion policy was not written before the promotion",
         ["policy.json", "promotion.json"], {"policy.json": late, "promotion.json": late_p1})
    low = promotion(pol=pol, parent=digest(p1), generation=2, at_ms=HOLD_AT - 20 * DAY,
                    from_rung="would-hold", to_rung="hold", days=15, agreed=18, disagreed=7,
                    report=WOULD_HOLD_REPORT)
    case("agreement-below-threshold", "operator agreement share is below the policy threshold",
         head + ["promotion.json"], {"promotion.json": low})
    few = promotion(pol=pol, parent=digest(p1), generation=2, at_ms=HOLD_AT - 20 * DAY,
                    from_rung="would-hold", to_rung="hold", days=15, agreed=19, disagreed=0,
                    report=WOULD_HOLD_REPORT)
    case("too-few-operator-decisions", "operator decisions are below the policy threshold",
         head + ["promotion.json"], {"promotion.json": few})
    early = promotion(pol=pol, parent=digest(p1), generation=2, at_ms=HOLD_AT - 25 * DAY,
                      from_rung="would-hold", to_rung="hold", days=10, agreed=24, disagreed=1,
                      report=WOULD_HOLD_REPORT)
    case("too-few-days-in-would-hold", "would_hold_days is below the policy threshold",
         head + ["promotion.json"], {"promotion.json": early})
    inflated = promotion(pol=pol, parent=digest(p1), generation=2, at_ms=HOLD_AT - 25 * DAY,
                         from_rung="would-hold", to_rung="hold", days=14, agreed=24, disagreed=1,
                         report=WOULD_HOLD_REPORT)
    case("days-claimed-exceed-elapsed", "would_hold_days exceeds the time since the rule entered would-hold",
         head + ["promotion.json"], {"promotion.json": inflated})
    ed_only = promotion(pol=pol, parent=digest(p1), generation=2, at_ms=HOLD_AT - 20 * DAY,
                        from_rung="would-hold", to_rung="hold", days=15, agreed=24, disagreed=1,
                        report=WOULD_HOLD_REPORT, hybrid=False)
    case("promotion-without-ml-dsa", "signatures must be exactly Ed25519 and ML-DSA-65",
         head + ["promotion.json"], {"promotion.json": ed_only})
    by_receiver = dict(p2["statement"], issuer=RECEIVER, issuer_key_fingerprint=KEYS[RECEIVER]["fingerprint"])
    case("promotion-signed-by-receiver", "signer role receiver may not sign blu4.promotion/v1",
         head + ["promotion.json"], {"promotion.json": seal(by_receiver, signer=RECEIVER)})
    case("demotion-signed-by-owner", "signer role owner may not sign blu4.demotion/v1",
         to_hold + V1_HOLD + ["demotion.json"],
         {"demotion.json": demotion(parent=digest(p2), generation=3, at_ms=HOLD_AT + 60000,
                                    false_hold=HOLD_DIGEST, signer=OWNER)})
    case("demotion-without-its-hold", "false_hold is not an earlier hold in this run",
         to_hold + ["valid/demotion.json"], {})
    case("demotion-of-a-would-hold-rule", "from_rung is not the rung the parent left the rule on",
         head + V1_HOLD + ["demotion.json"],
         {"demotion.json": demotion(parent=digest(p1), generation=2, at_ms=HOLD_AT + 60000,
                                    false_hold=HOLD_DIGEST)})
    after = promotion(pol=pol, parent=digest(p1), generation=2, at_ms=HOLD_AT + 1000,
                      from_rung="would-hold", to_rung="hold", days=35, agreed=24, disagreed=1,
                      report=WOULD_HOLD_REPORT)
    case("demotion-for-a-hold-made-before-promotion", "false_hold was not made while the rule was at hold",
         head + V1_HOLD + ["promotion.json", "demotion.json"],
         {"promotion.json": after,
          "demotion.json": demotion(parent=digest(after), generation=3, at_ms=HOLD_AT + 60000,
                                    false_hold=HOLD_DIGEST)})
    other = promotion(pol=pol, parent=digest(d1), generation=4, at_ms=HOLD_AT + 20 * DAY,
                      from_rung="would-hold", to_rung="hold", days=15, agreed=30, disagreed=0,
                      report=WOULD_HOLD_REPORT, rule_digest=OTHER_RULE_DIGEST)
    case("repromotion-of-an-edited-rule", "parent is for another rule",
         chain[:-1] + ["promotion.json"], {"promotion.json": other})
    return files, chain, cases


def main():
    files, chain, cases = build()
    for sub in ("valid", "refusals"):
        shutil.rmtree(os.path.join(HERE, sub), ignore_errors=True)
    for name, data in files.items():
        path = os.path.join(HERE, name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as fh:
            fh.write(data)
    with open(os.path.join(HERE, "cases.json"), "w", encoding="ascii", newline="\n") as fh:
        fh.write(json.dumps({"chain": chain, "cases": cases}, indent=2) + "\n")
    pinned = sorted(list(files) + ["cases.json"])
    manifest = {"schema": "blu4.vectors-manifest/v1", "contract": "docs/research/blu4-promotion-ladder-v1.md",
                "trust": "../blu4-vectors/trust.json",
                "files": {n: sha(open(os.path.join(HERE, n), "rb").read()) for n in pinned}}
    with open(os.path.join(HERE, "manifest.json"), "w", encoding="ascii", newline="\n") as fh:
        fh.write(json.dumps(manifest, indent=2) + "\n")
    print("wrote %d files, %d refusal cases" % (len(files), len(cases)))


if __name__ == "__main__":
    main()
