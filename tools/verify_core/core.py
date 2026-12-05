# SPDX-License-Identifier: MIT
"""predator-verify core (Python shell).

Must produce byte-identical output to tools/verify-core/predator-verify.mjs
on the shared fixture set in tools/verify-fixtures/. Change both together;
see tools/verify-core/SPEC.md. Standard library only, and no network code:
nothing in this package opens a socket or fetches anything.
"""
import base64
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import tempfile
import time

from . import ed25519

CORE_VERSION = "0.1.0"
MAX_DEPTH = 64
MAX_SAFE = 2**53 - 1
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
SIG_HEX = re.compile(r"[0-9a-fA-F]{128}")
SPKI_PREFIX = bytes.fromhex("302a300506032b6570032100")
LEGACY = "legacy-ed25519"
ALG = "ed25519"
ATLAS_SCHEMA = "atlas.delivery-client-receipt/v1"
LINK_SCHEMA = "predator.chain-link/v1"
TRUST_SCHEMA = "predator.trusted-keys/v1"
PASS_NOTE = "Verdict PASS (integrity only: signatures and chain links verify under the trusted keys)"
_MISSING = object()

USAGE = [
    "predator-verify " + CORE_VERSION,
    "Usage:",
    "  predator-verify receipt <file> (--trusted-key PEM | --trusted JSON) [--legacy-ed25519]",
    "  predator-verify chain <files...> (--trusted-key PEM | --trusted JSON) [--legacy-ed25519]",
    "  predator-verify repo [path] [--staged] [--trusted-key PEM | --trusted JSON] [--legacy-ed25519]",
    "  predator-verify fixtures",
    "  predator-verify blu4 <files...> --trust JSON   (BLU4 contract v1 objects, oldest first)",
    "  predator-verify blu4-why <files...> --trust JSON   (explain each hold and would-hold in those objects)",
    "  predator-verify catalog <file> --trust JSON [--at MS] [--min-generation N]   (ATL4S catalog v1)",
    "Every command also accepts --offline, which asserts what is always true: no network access.",
    "Exit 0 only when every check passes. 1 means a check failed. 2 means the command was malformed.",
    "PASS means signature and chain integrity under the keys you trust.",
    "It is not a claim about severity, exploitability or advantage.",
]


class Refusal(Exception):
    pass


def refuse(reason):
    raise Refusal(reason)


def is_object(v):
    return isinstance(v, dict)


def is_nonempty(v):
    return isinstance(v, str) and len(v) > 0


def is_digest(v):
    return isinstance(v, str) and DIGEST.fullmatch(v) is not None


def is_safe_int(v):
    return type(v) is int and -MAX_SAFE <= v <= MAX_SAFE


def sha256hex(data):
    return hashlib.sha256(data).hexdigest()


def quote(value):
    return json.dumps(value, ensure_ascii=True)


def canonical_json(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


# ---------- strict JSON ----------

def decode_utf8(data):
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        refuse("file is not valid UTF-8")


def check_depth(text):
    depth = 0
    in_string = False
    escaped = False
    for ch in text:
        if in_string:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_string = False
        elif ch == '"':
            in_string = True
        elif ch in "{[":
            depth += 1
            if depth > MAX_DEPTH:
                refuse("JSON nesting too deep")
        elif ch in "}]":
            depth -= 1


def _bad_constant(_):
    raise ValueError("not JSON")


def parse_loose(text):
    check_depth(text)
    try:
        return json.loads(text, parse_constant=_bad_constant)
    except (ValueError, RecursionError):
        refuse("invalid JSON")


TOKEN = re.compile(r'"(?:[^"\\\n]|\\.)*"|[{}\[\]]|-?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?')
MEMBER_SEP = re.compile(r"[ \t\r\n]*:")
INTEGER = re.compile(r"-?[0-9]+")


def parse_strict(text):
    value = parse_loose(text)
    containers = []
    for token in TOKEN.finditer(text):
        raw = token.group(0)
        c = raw[0]
        if c == "{":
            containers.append(set())
        elif c == "[":
            containers.append(None)
        elif c in "}]":
            containers.pop()
        elif c == '"':
            if MEMBER_SEP.match(text, token.end()) is None:
                continue
            members = containers[-1]
            key = json.loads(raw)
            if key in members:
                refuse("duplicate JSON object key")
            members.add(key)
        else:
            if INTEGER.fullmatch(raw) is None or abs(int(raw)) > MAX_SAFE:
                refuse("JSON numbers must be safe integers")
    return value


# ---------- keys ----------

PEM = re.compile(r"-----BEGIN PUBLIC KEY-----\r?\n([0-9A-Za-z+/=\r\n]+?)\r?\n-----END PUBLIC KEY-----[\r\n]*")
B64 = re.compile(r"[A-Za-z0-9+/]+={0,2}")


def key_from_pem(text):
    m = PEM.fullmatch(text)
    if m is None:
        refuse("trusted key is not an Ed25519 public key PEM")
    b64 = m.group(1).replace("\r", "").replace("\n", "")
    if len(b64) % 4 != 0 or B64.fullmatch(b64) is None:
        refuse("trusted key is not an Ed25519 public key PEM")
    der = base64.b64decode(b64)
    if len(der) != 44 or der[:12] != SPKI_PREFIX:
        refuse("trusted key is not an Ed25519 public key PEM")
    raw = der[12:]
    if not ed25519.is_canonical_point(raw):
        refuse("trusted key is not a canonical Ed25519 point")
    if ed25519.is_small_order(raw):
        refuse("trusted key is a small-order Ed25519 point")
    return {"der": der, "raw": raw, "fingerprint": "sha256:" + sha256hex(der)}


def read_bytes(path, what):
    try:
        with open(path, "rb") as fh:
            return fh.read()
    except OSError:
        refuse("cannot read " + what)


def load_trust(opts, cwd):
    if opts.get("trusted_key") is not None:
        text = decode_utf8(read_bytes(os.path.join(cwd, opts["trusted_key"]), "trusted key file"))
        key = key_from_pem(text)
        key["name"] = "trusted-key"
        return {"source": "key " + opts["trusted_key"], "keys": [key]}
    doc = parse_strict(decode_utf8(read_bytes(os.path.join(cwd, opts["trusted"]), "trusted keys file")))
    if (not is_object(doc) or doc.get("schema") != TRUST_SCHEMA or not isinstance(doc.get("keys"), list)
            or len(doc["keys"]) == 0):
        refuse("trusted keys file must have schema " + TRUST_SCHEMA + " and a nonempty keys array")
    names = set()
    keys = []
    for entry in doc["keys"]:
        if not is_object(entry) or not is_nonempty(entry.get("name")) or not isinstance(entry.get("public_key_pem"), str):
            refuse("each trusted key needs a nonempty name and a public_key_pem")
        if entry["name"] in names:
            refuse("duplicate trusted key name " + quote(entry["name"]))
        names.add(entry["name"])
        k = key_from_pem(entry["public_key_pem"])
        if "fingerprint" in entry and entry["fingerprint"] != k["fingerprint"]:
            refuse("fingerprint mismatch for trusted key " + quote(entry["name"]))
        k["name"] = entry["name"]
        keys.append(k)
    return {"source": "file " + opts["trusted"], "keys": keys}


# ---------- receipts ----------

def check_atlas(s):
    if not is_nonempty(s.get("operation")) or not is_nonempty(s.get("challenge")):
        refuse("expected a nonempty operation and challenge")
    if not is_digest(s.get("plan_digest")) or not is_digest(s.get("package_digest")):
        refuse("expected SHA-256 plan and package digests")
    apply = s.get("apply_generation", _MISSING)
    rollback = s.get("rollback_generation", _MISSING)
    if (not is_safe_int(apply) or apply < 1
            or (rollback is not None and (not is_safe_int(rollback) or rollback <= apply))):
        refuse("invalid apply or rollback generation")
    t = s.get("offline_trust")
    if (not is_object(t) or not is_safe_int(t.get("sequence", _MISSING)) or t["sequence"] < 0
            or not is_digest(t.get("snapshot_digest"))):
        refuse("invalid offline trust snapshot")
    checks = s.get("verified_checks")
    if not isinstance(checks, list) or not all(is_nonempty(c) for c in checks):
        refuse("verified_checks must be an array of nonempty strings")


def check_link(s):
    if not is_nonempty(s.get("chain_id")) or not is_nonempty(s.get("subject")):
        refuse("expected a nonempty chain_id and subject")
    seq = s.get("seq", _MISSING)
    if not is_safe_int(seq) or seq < 0:
        refuse("seq must be a nonnegative safe integer")
    prev = s.get("prev", _MISSING)
    if prev is _MISSING or (prev is not None and not is_digest(prev)):
        refuse("prev must be null or a SHA-256 digest")
    if not is_digest(s.get("payload_digest")):
        refuse("expected a SHA-256 payload_digest")


SCHEMAS = {ATLAS_SCHEMA: check_atlas, LINK_SCHEMA: check_link}


def looks_like_envelope(value):
    if not is_object(value):
        return False
    keys = sorted(value.keys())
    return keys == ["signature", "statement"] or keys == ["alg", "signature", "statement"]


def verify_receipt_bytes(data, trust, legacy=False):
    try:
        envelope = parse_strict(decode_utf8(data))
        if (is_object(envelope) and is_object(envelope.get("statement"))
                and isinstance(envelope["statement"].get("schema"), str)
                and envelope["statement"]["schema"].startswith("blu4.")):
            refuse("BLU4 object: use predator-verify blu4 --trust JSON")
        if (is_object(envelope) and is_object(envelope.get("signatures"))
                and is_object(envelope.get("statement"))):
            refuse("hybrid receipt (Ed25519 + ML-DSA): use the strict v2 verifier, node tools/verify-atlas-receipt.mjs --strict")
        if not looks_like_envelope(envelope) or not is_object(envelope["statement"]):
            refuse("expected a receipt envelope with a statement object and a signature")
        alg = LEGACY
        if "alg" in envelope:
            if envelope["alg"] != ALG:
                refuse("unsupported signature algorithm " + quote(envelope["alg"]))
            alg = ALG
        elif not legacy:
            refuse("legacy Ed25519 receipt without an alg label; pass --legacy-ed25519 to accept it")
        sig_hex = envelope["signature"]
        if not isinstance(sig_hex, str) or SIG_HEX.fullmatch(sig_hex) is None:
            refuse("signature must be 64 bytes in hex")
        s = envelope["statement"]
        schema = s.get("schema")
        if not isinstance(schema, str) or schema not in SCHEMAS:
            refuse("unsupported statement schema")
        SCHEMAS[schema](s)
        message = canonical_json(s).encode("utf-8")
        sig = bytes.fromhex(sig_hex)
        digest = "sha256:" + sha256hex(canonical_json(envelope).encode("utf-8"))
        if ed25519.scalar_below_order(sig[32:]):
            for k in trust["keys"]:
                if ed25519.verify(k["raw"], message, sig):
                    return {"ok": True, "schema": schema, "alg": alg, "fingerprint": k["fingerprint"],
                            "key_name": k["name"], "statement": s, "digest": digest}
        refuse("signature does not verify under any trusted key")
    except Refusal as error:
        return {"ok": False, "reason": str(error)}


def pass_line(name, r):
    return name + " PASS | " + r["schema"] + " | " + r["alg"] + " | key " + r["key_name"] + " " + r["fingerprint"]


def trust_line(source, trust):
    n = len(trust["keys"])
    return "Trusted " + source + " (" + str(n) + (" key)" if n == 1 else " keys)")


# ---------- BLU4 contract v1 ----------
# docs/research/blu4-contract-v1.md. Mirrors the Node shell check for check, so both
# print the same bytes. Byte rules reused from ATL4S v2.

BLU4_TRUST = "blu4.trust/v1"
OBS = "blu4.observation/v1"
HOLD = "blu4.hold/v1"
WOULD = "blu4.would-hold/v1"
CAP = "blu4.capability/v1"
ACT = "blu4.action/v1"
REC = "blu4.recovery/v1"
ANS = "blu4.answer/v1"
# Promotion ladder (docs/research/blu4-promotion-ladder-v1.md). Additive: the six objects above are unchanged.
POLICY = "blu4.promotion-policy/v1"
PROMO = "blu4.promotion/v1"
DEMO = "blu4.demotion/v1"
RUNGS = ["observe", "would-hold", "hold"]
DAY_MS = 86400000
PPM = 1000000
BLU4_HYBRID = (CAP, POLICY, PROMO)
BLU4_LIMIT = 32768
BLU4_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/@-]{0,127}")
BLU4_PAIR_DOMAIN = b"blu4.key-pair/v1\x00"
BLU4_PLANES = ["edge", "host", "route", "app"]
ED = "Ed25519"
ML = "ML-DSA-65"
BLU4_ALG = {
    ED: {"der": 44, "sig": 64, "prefix": bytes.fromhex("302a300506032b6570032100")},
    ML: {"der": 1974, "sig": 3309, "prefix": bytes.fromhex("308207b2300b0609608648016503040312038207a100")},
}
ACTION_KIND = {"hold": "operation", "alert": "destination", "revoke_token": "token",
               "isolate_host": "host", "rotate_route": "route_profile"}
MAX_LIFETIME_MS = 604800000
_COMMON = ["schema", "signer", "signer_key_fingerprint", "parent", "generation"]
BLU4_FIELDS = {
    OBS: _COMMON + ["observation_id", "host_id", "plane", "rule_id", "state", "at_ms", "facts_digest"],
    HOLD: _COMMON + ["incident_id", "host_id", "rule_id", "evidence", "at_ms"],
    WOULD: _COMMON + ["incident_id", "host_id", "rule_id", "evidence", "at_ms"],
    CAP: ["schema", "issuer", "issuer_key_fingerprint", "audience", "revocation_id", "not_before_ms",
          "expires_at_ms", "max_distinct_hosts", "max_distinct_tokens", "minimum_independent_planes", "scope",
          "parent", "generation"],
    ACT: _COMMON + ["incident_id", "action", "target", "trigger", "capability", "operator_command",
                    "effect_id", "from_state", "to_state", "at_ms"],
    REC: _COMMON + ["incident_id", "action", "target", "trigger", "capability", "operator_command",
                    "evidence", "effect_id", "from_state", "to_state", "at_ms"],
    ANS: _COMMON + ["incident_id", "host_id", "rule_id", "answer", "at_ms"],
    POLICY: ["schema", "issuer", "issuer_key_fingerprint", "audience", "policy_id", "written_at_ms",
             "min_would_hold_days", "min_operator_decided", "min_agreement_ppm", "parent", "generation"],
    PROMO: ["schema", "issuer", "issuer_key_fingerprint", "audience", "rule_id", "rule_digest", "from_rung",
            "to_rung", "policy", "replay_report", "would_hold_report", "would_hold_days", "operator_agreed",
            "operator_disagreed", "parent", "generation", "at_ms"],
    DEMO: _COMMON + ["rule_id", "rule_digest", "from_rung", "to_rung", "reason", "false_hold", "verdict", "at_ms"],
}
BLU4_ROLE = {OBS: "sensor", HOLD: "receiver", WOULD: "receiver", CAP: "owner", ACT: "receiver", REC: "receiver",
             ANS: "operator", POLICY: "owner", PROMO: "owner", DEMO: "receiver"}
BLU4_PARENTS = {OBS: [OBS], HOLD: [OBS], WOULD: [OBS], CAP: [CAP], ACT: [HOLD, REC], REC: [ACT],
                ANS: [HOLD, WOULD], POLICY: [POLICY], PROMO: [PROMO, DEMO], DEMO: [PROMO]}
BLU4_ROLES = ("owner", "receiver", "sensor", "operator")
BLU4_PASS = "Verdict PASS (BLU4: signatures, parents, generations and capability scope verify under the trusted keys)"


def _is_id(v):
    return isinstance(v, str) and BLU4_ID.fullmatch(v) is not None


def _is_time(v):
    return type(v) is int and 0 <= v <= MAX_SAFE


def _is_generation(v):
    return type(v) is int and 1 <= v <= MAX_SAFE


def _is_digest_or_null(v):
    return v is None or is_digest(v)


def _same_members(value, fields):
    return is_object(value) and len(value) == len(fields) and all(f in value for f in fields)


def _is_digest_set(v, minimum):
    if not isinstance(v, list) or len(v) < minimum or len(v) > 16 or not all(is_digest(d) for d in v):
        return False
    return all(i == 0 or v[i - 1] < d for i, d in enumerate(v))


def _is_target(t):
    return (_same_members(t, ["host_id", "resource_kind", "resource_id", "resource_generation"])
            and _is_id(t["host_id"]) and _is_id(t["resource_kind"]) and _is_id(t["resource_id"])
            and _is_generation(t["resource_generation"]))


def _action_kind(action):
    return ACTION_KIND.get(action) if isinstance(action, str) else None


def _decode_b64url(text, length, label):
    if not isinstance(text, str) or re.fullmatch(r"[A-Za-z0-9_-]*", text) is None:
        refuse("invalid base64url or length for " + label)
    try:
        data = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
    except ValueError:
        refuse("invalid base64url or length for " + label)
    if len(data) != length or base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii") != text:
        refuse("invalid base64url or length for " + label)
    return data


def blu4_key_fingerprint(ders):
    h = hashlib.sha256(BLU4_PAIR_DOMAIN)
    for der in ders:
        h.update(len(der).to_bytes(4, "big"))
        h.update(der)
    return "sha256:" + h.hexdigest()


def load_blu4_trust(path, cwd):
    doc = parse_strict(decode_utf8(read_bytes(os.path.join(cwd, path), "trust file")))
    if (not _same_members(doc, ["schema", "keys"]) or doc["schema"] != BLU4_TRUST
            or not isinstance(doc["keys"], list) or len(doc["keys"]) == 0):
        refuse("trust file must have exactly schema " + BLU4_TRUST + " and a nonempty keys array")
    by_id = {}
    for entry in doc["keys"]:
        if (not _same_members(entry, ["id", "role", "plane", "public_keys", "key_fingerprint"])
                or not _is_id(entry["id"]) or entry["role"] not in BLU4_ROLES
                or (entry["plane"] not in BLU4_PLANES if entry["role"] == "sensor" else entry["plane"] is not None)):
            refuse("invalid trust key entry")
        if entry["id"] in by_id:
            refuse("duplicate trust key id " + quote(entry["id"]))
        algs = [ED, ML] if entry["role"] == "owner" else [ED]
        if not _same_members(entry["public_keys"], algs):
            refuse("invalid public keys for " + quote(entry["id"]))
        ders = []
        for alg in algs:
            der = _decode_b64url(entry["public_keys"][alg], BLU4_ALG[alg]["der"], alg + " public key")
            if der[:len(BLU4_ALG[alg]["prefix"])] != BLU4_ALG[alg]["prefix"]:
                refuse("invalid public keys for " + quote(entry["id"]))
            ders.append(der)
        if not ed25519.is_canonical_point(ders[0][12:]) or ed25519.is_small_order(ders[0][12:]):
            refuse("invalid public keys for " + quote(entry["id"]))
        fingerprint = blu4_key_fingerprint(ders)
        if entry["key_fingerprint"] != fingerprint:
            refuse("trust key fingerprint mismatch for " + quote(entry["id"]))
        by_id[entry["id"]] = {"id": entry["id"], "role": entry["role"], "plane": entry["plane"], "ders": ders,
                              "fingerprint": fingerprint}
    return {"source": path, "by_id": by_id}


def _check_blu4_statement(s):
    def bad(member):
        refuse("invalid " + member)

    schema = s["schema"]
    signer_key = "issuer" if schema in BLU4_HYBRID else "signer"
    if not _is_id(s[signer_key]):
        bad(signer_key)
    if not is_digest(s[signer_key + "_key_fingerprint"]):
        bad(signer_key + "_key_fingerprint")
    if not _is_digest_or_null(s["parent"]):
        bad("parent")
    if not _is_generation(s["generation"]):
        bad("generation")
    if schema == OBS:
        for m in ("observation_id", "host_id", "rule_id"):
            if not _is_id(s[m]):
                bad(m)
        if not isinstance(s["plane"], str) or s["plane"] not in BLU4_PLANES:
            bad("plane")
        if not isinstance(s["state"], str) or s["state"] not in ("firing", "quiet", "healthy"):
            bad("state")
        if not _is_time(s["at_ms"]):
            bad("at_ms")
        if not is_digest(s["facts_digest"]):
            bad("facts_digest")
    elif schema in (HOLD, WOULD):
        for m in ("incident_id", "host_id", "rule_id"):
            if not _is_id(s[m]):
                bad(m)
        if not _is_digest_set(s["evidence"], 1):
            bad("evidence")
        if not _is_time(s["at_ms"]):
            bad("at_ms")
    elif schema == ANS:
        for m in ("incident_id", "host_id", "rule_id"):
            if not _is_id(s[m]):
                bad(m)
        if not isinstance(s["answer"], str) or s["answer"] not in ("agree", "disagree"):
            bad("answer")
        if not _is_time(s["at_ms"]):
            bad("at_ms")
    elif schema == CAP:
        for m in ("audience", "revocation_id"):
            if not _is_id(s[m]):
                bad(m)
        nbf, exp = s["not_before_ms"], s["expires_at_ms"]
        if (not _is_time(nbf) or not _is_time(exp) or exp <= nbf or exp - nbf > MAX_LIFETIME_MS):
            refuse("invalid capability validity window")
        scope = s["scope"]
        if not isinstance(scope, list) or len(scope) < 1 or len(scope) > 64:
            bad("scope")
        seen = set()
        for e in scope:
            if (not _same_members(e, ["action", "host_id", "resource_kind", "resource_id", "resource_generation"])
                    or _action_kind(e["action"]) is None or _action_kind(e["action"]) != e["resource_kind"]
                    or not _is_id(e["host_id"]) or not _is_id(e["resource_id"])
                    or not _is_generation(e["resource_generation"])
                    or (e["action"] == "isolate_host" and e["resource_id"] != e["host_id"])):
                bad("scope")
            identity = (e["host_id"], e["resource_kind"], e["resource_id"])
            if identity in seen:
                bad("scope")
            seen.add(identity)
        if sum(1 for e in scope if e["action"] == "isolate_host") > 1:
            bad("scope")
        hosts = len({e["host_id"] for e in scope})
        tokens = sum(1 for e in scope if e["action"] == "revoke_token")
        limits = [("max_distinct_hosts", 1, hosts), ("max_distinct_tokens", 1 if tokens else 0, tokens),
                  ("minimum_independent_planes", 2, len(BLU4_PLANES))]
        for m, lo, hi in limits:
            if not is_safe_int(s[m]) or s[m] < lo or s[m] > hi:
                refuse("invalid capability limit " + m)
    elif schema == POLICY:
        for m in ("audience", "policy_id"):
            if not _is_id(s[m]):
                bad(m)
        if not _is_time(s["written_at_ms"]):
            bad("written_at_ms")
        # Promotion to hold always rests on time in would-hold and on operator decisions.
        if not _is_generation(s["min_would_hold_days"]):
            bad("min_would_hold_days")
        if not _is_generation(s["min_operator_decided"]):
            bad("min_operator_decided")
        if not is_safe_int(s["min_agreement_ppm"]) or not 0 <= s["min_agreement_ppm"] <= PPM:
            bad("min_agreement_ppm")
    elif schema == PROMO:
        for m in ("audience", "rule_id"):
            if not _is_id(s[m]):
                bad(m)
        if not is_digest(s["rule_digest"]):
            bad("rule_digest")
        step = RUNGS.index(s["from_rung"]) if isinstance(s["from_rung"], str) and s["from_rung"] in RUNGS else -1
        if step < 0 or step > 1:
            bad("from_rung")
        if s["to_rung"] != RUNGS[step + 1]:
            bad("to_rung")
        if not is_digest(s["policy"]):
            bad("policy")
        if not is_digest(s["replay_report"]):
            bad("replay_report")
        for m in ("would_hold_days", "operator_agreed", "operator_disagreed"):
            if not _is_time(s[m]):
                bad(m)
        if s["to_rung"] == "would-hold":
            # A rule entering would-hold has no would-hold record yet.
            if s["would_hold_report"] is not None:
                bad("would_hold_report")
            for m in ("would_hold_days", "operator_agreed", "operator_disagreed"):
                if s[m] != 0:
                    bad(m)
        elif not is_digest(s["would_hold_report"]):
            bad("would_hold_report")
        if not _is_time(s["at_ms"]):
            bad("at_ms")
    elif schema == DEMO:
        if not _is_id(s["rule_id"]):
            bad("rule_id")
        if not is_digest(s["rule_digest"]):
            bad("rule_digest")
        if s["from_rung"] != "hold":
            bad("from_rung")
        if s["to_rung"] != "would-hold":
            bad("to_rung")
        if s["reason"] != "FALSE_HOLD":
            bad("reason")
        if not is_digest(s["false_hold"]):
            bad("false_hold")
        if not is_digest(s["verdict"]):
            bad("verdict")
        if not _is_time(s["at_ms"]):
            bad("at_ms")
    else:
        if not _is_id(s["incident_id"]):
            bad("incident_id")
        if _action_kind(s["action"]) is None:
            bad("action")
        if not _is_target(s["target"]) or _action_kind(s["action"]) != s["target"]["resource_kind"]:
            bad("target")
        triggers = ("hold", "operator") if schema == ACT else ("recovery", "operator")
        if not isinstance(s["trigger"], str) or s["trigger"] not in triggers:
            bad("trigger")
        operator = s["trigger"] == "operator"
        if (s["capability"] is not None) if operator else not is_digest(s["capability"]):
            bad("capability")
        if (not is_digest(s["operator_command"])) if operator else s["operator_command"] is not None:
            bad("operator_command")
        if schema == REC and ((not (isinstance(s["evidence"], list) and len(s["evidence"]) == 0)) if operator
                              else not _is_digest_set(s["evidence"], 1)):
            bad("evidence")
        if not is_digest(s["effect_id"]):
            bad("effect_id")
        if not _is_id(s["from_state"]):
            bad("from_state")
        if not _is_id(s["to_state"]) or s["to_state"] == s["from_state"]:
            bad("to_state")
        if not _is_time(s["at_ms"]):
            bad("at_ms")


def _verify_ml_dsa(der, message, context, signature):
    try:
        from cryptography.exceptions import InvalidSignature
        from cryptography.hazmat.primitives.asymmetric.mldsa import MLDSA65PublicKey
        from cryptography.hazmat.primitives.serialization import load_der_public_key
    except ImportError:
        MLDSA65PublicKey = None
    if MLDSA65PublicKey is not None:
        key = load_der_public_key(der)
        if not isinstance(key, MLDSA65PublicKey):
            refuse("ML-DSA-65 verification is not available in this runtime")
        try:
            key.verify(signature, message, context)
            return True
        except InvalidSignature:
            return False
    try:
        from dilithium_py.ml_dsa import ML_DSA_65
    except ImportError:
        refuse("ML-DSA-65 verification is not available in this runtime")
    return bool(ML_DSA_65.verify(der[22:], message, signature, ctx=context))


def verify_blu4_bytes(data, trust):
    """Verify one envelope on its own: bytes, shape, signer role, key, signatures."""
    if len(data) > BLU4_LIMIT:
        refuse("object exceeds 32768 bytes")
    envelope = parse_strict(decode_utf8(data))
    if (not _same_members(envelope, ["signatures", "statement"]) or not is_object(envelope["signatures"])
            or not is_object(envelope["statement"])):
        refuse("not a BLU4 envelope (expected exactly signatures and statement)")
    s = envelope["statement"]
    if not isinstance(s.get("schema"), str) or s["schema"] not in BLU4_FIELDS:
        refuse("unsupported BLU4 schema")
    if not _same_members(s, BLU4_FIELDS[s["schema"]]):
        refuse("unexpected or missing statement members")
    _check_blu4_statement(s)
    if data != canonical_json(envelope).encode("ascii"):
        refuse("noncanonical JSON")
    hybrid = s["schema"] in BLU4_HYBRID
    algs = [ED, ML] if hybrid else [ED]
    if not _same_members(envelope["signatures"], algs):
        refuse("signatures must be exactly Ed25519 and ML-DSA-65" if hybrid else "signatures must be exactly Ed25519")
    signer_id = s["issuer"] if hybrid else s["signer"]
    key = trust["by_id"].get(signer_id)
    if key is None:
        refuse("unknown signer " + quote(signer_id))
    if key["role"] != BLU4_ROLE[s["schema"]]:
        refuse("signer role " + key["role"] + " may not sign " + s["schema"])
    claimed = s["issuer_key_fingerprint"] if hybrid else s["signer_key_fingerprint"]
    if claimed != key["fingerprint"]:
        refuse("signer key fingerprint does not match the trusted key")
    if s["schema"] == OBS and s["plane"] != key["plane"]:
        refuse("observation plane does not match the enrolled plane")
    message = (s["schema"] + "\x00").encode("ascii") + canonical_json(s).encode("ascii")
    ed_sig = _decode_b64url(envelope["signatures"][ED], 64, "Ed25519 signature")
    if not ed25519.verify(key["ders"][0][12:], message, ed_sig):
        refuse("Ed25519 signature does not verify")
    if hybrid:
        ml_sig = _decode_b64url(envelope["signatures"][ML], 3309, "ML-DSA-65 signature")
        if not _verify_ml_dsa(key["ders"][1], message, s["schema"].encode("ascii"), ml_sig):
            refuse("ML-DSA-65 signature does not verify")
    return {"statement": s, "schema": s["schema"], "role": key["role"], "signer": signer_id,
            "profile": "ed25519+ml-dsa-65" if hybrid else "ed25519",
            "digest": "sha256:" + sha256hex(data)}


def _capability_at(cap, at, label):
    if at < cap["not_before_ms"]:
        refuse("capability is not yet valid at the " + label + " time")
    if at >= cap["expires_at_ms"]:
        refuse("capability expired before the " + label + " time")


def check_blu4_links(r, seen):
    """Check one verified object against the objects already accepted in this run."""
    s = r["statement"]
    schema = s["schema"]
    if r["digest"] in seen:
        refuse("object appears twice in this run")
    if s["parent"] is None:
        if (schema in (HOLD, WOULD, REC, ANS, DEMO) or (schema == ACT and s["trigger"] != "operator")
                or (schema == PROMO and s["from_rung"] != "observe")):
            refuse("a root is not allowed for " + schema)
    else:
        parent = seen.get(s["parent"])
        if parent is None:
            refuse("parent is not an earlier object in this run")
        p = parent["statement"]
        if p["schema"] not in BLU4_PARENTS[schema]:
            refuse("parent kind " + p["schema"] + " is not allowed for " + schema)
        if s["generation"] <= p["generation"]:
            refuse("generation does not rise above the parent")
        if schema in (OBS, CAP, POLICY) and parent["signer"] != r["signer"]:
            refuse("parent has a different signer")
        if schema == POLICY and p["audience"] != s["audience"]:
            refuse("parent has a different audience")
        if schema in (ACT, REC):
            if parent["signer"] != r["signer"]:
                refuse("parent has a different signer")
            if p["incident_id"] != s["incident_id"]:
                refuse("parent has a different incident_id")
        if schema == ANS:
            if (p["incident_id"] != s["incident_id"] or p["host_id"] != s["host_id"]
                    or p["rule_id"] != s["rule_id"]):
                refuse("answer names another incident, host or rule than its decision")
            if s["at_ms"] < p["at_ms"]:
                refuse("answer is dated before its decision")
    if schema in (HOLD, WOULD):
        if s["parent"] not in s["evidence"]:
            refuse("evidence must include the parent")
        for d in s["evidence"]:
            e = seen.get(d)
            if e is None or e["schema"] != OBS:
                refuse("evidence names an object that is not an earlier observation")
            if e["statement"]["host_id"] != s["host_id"] or e["statement"]["rule_id"] != s["rule_id"]:
                refuse("evidence observation is for another host or rule")
            if e["statement"]["at_ms"] > s["at_ms"]:
                refuse("evidence observation is dated after the hold")
    if schema == ACT and s["trigger"] == "hold":
        hold = seen[s["parent"]]
        if hold["schema"] != HOLD:
            refuse("a hold-triggered action needs a hold as its parent")
        capability = seen.get(s["capability"])
        if capability is None or capability["schema"] != CAP:
            refuse("capability is not an earlier capability in this run")
        c = capability["statement"]
        if c["audience"] != r["signer"]:
            refuse("capability is for another receiver")
        _capability_at(c, s["at_ms"], "action")
        t = s["target"]
        in_scope = any(e["action"] == s["action"] and e["host_id"] == t["host_id"]
                       and e["resource_kind"] == t["resource_kind"] and e["resource_id"] == t["resource_id"]
                       and e["resource_generation"] == t["resource_generation"] for e in c["scope"])
        if not in_scope:
            refuse("action and target are outside the capability scope")
        if t["host_id"] != hold["statement"]["host_id"]:
            refuse("target host differs from the hold")
        planes = len({seen[d]["statement"]["plane"] for d in hold["statement"]["evidence"]})
        if planes < c["minimum_independent_planes"]:
            refuse("independent plane count is " + str(planes) + "; the capability requires "
                   + str(c["minimum_independent_planes"]))
    if schema in (PROMO, DEMO):
        _check_ladder_links(r, seen)
    if schema == REC:
        p = seen[s["parent"]]["statement"]
        if s["action"] != p["action"] or canonical_json(s["target"]) != canonical_json(p["target"]):
            refuse("recovery action or target differs from its parent")
        if s["from_state"] != p["to_state"] or s["to_state"] != p["from_state"]:
            refuse("recovery states are not the parent states swapped")
        if s["trigger"] == "recovery":
            if s["capability"] != p["capability"]:
                refuse("recovery capability differs from its parent")
            capability = seen.get(s["capability"])
            if capability is None:
                refuse("capability is not an earlier capability in this run")
            _capability_at(capability["statement"], s["at_ms"], "recovery")


def _check_ladder_links(r, seen):
    """Promotion ladder: one rule moves observe -> would-hold -> hold only on owner-signed evidence,
    and falls back to would-hold on a receiver-signed demotion that names the false hold."""
    s = r["statement"]
    receiver = s["audience"] if s["schema"] == PROMO else r["signer"]
    since = None
    if s["parent"] is not None:
        parent = seen[s["parent"]]
        p = parent["statement"]
        if p["rule_id"] != s["rule_id"] or p["rule_digest"] != s["rule_digest"]:
            refuse("parent is for another rule")
        if (p["audience"] if p["schema"] == PROMO else parent["signer"]) != receiver:
            refuse("parent is for another receiver")
        if p["to_rung"] != s["from_rung"]:
            refuse("from_rung is not the rung the parent left the rule on")
        if p["at_ms"] > s["at_ms"]:
            refuse("parent is dated after this record")
        since = p["at_ms"]
    if s["schema"] == PROMO:
        policy = seen.get(s["policy"])
        if policy is None or policy["schema"] != POLICY:
            refuse("policy is not an earlier promotion policy in this run")
        t = policy["statement"]
        if policy["signer"] != r["signer"] or t["audience"] != s["audience"]:
            refuse("policy is for another owner or receiver")
        if t["written_at_ms"] >= s["at_ms"]:
            refuse("promotion policy was not written before the promotion")
        if s["to_rung"] == "hold":
            decided = s["operator_agreed"] + s["operator_disagreed"]
            if s["would_hold_days"] > (s["at_ms"] - since) // DAY_MS:
                refuse("would_hold_days exceeds the time since the rule entered would-hold")
            if s["would_hold_days"] < t["min_would_hold_days"]:
                refuse("would_hold_days is below the policy threshold")
            if decided < t["min_operator_decided"]:
                refuse("operator decisions are below the policy threshold")
            if s["operator_agreed"] * PPM < t["min_agreement_ppm"] * decided:
                refuse("operator agreement share is below the policy threshold")
    else:
        p = seen[s["parent"]]["statement"]
        if p["schema"] != PROMO or p["to_rung"] != "hold":
            refuse("a demotion needs a promotion to hold as its parent")
        hold = seen.get(s["false_hold"])
        if hold is None or hold["schema"] != HOLD:
            refuse("false_hold is not an earlier hold in this run")
        if hold["signer"] != r["signer"] or hold["statement"]["rule_id"] != s["rule_id"]:
            refuse("false_hold is for another receiver or rule")
        if hold["statement"]["at_ms"] < p["at_ms"] or hold["statement"]["at_ms"] > s["at_ms"]:
            refuse("false_hold was not made while the rule was at hold")


def _blu4_run(opts, cwd):
    """Verify the files oldest first. Returns (ok, out, order, seen)."""
    trust = load_blu4_trust(opts["trust"], cwd)
    n = len(trust["by_id"])
    out = ["Trusted BLU4 file " + opts["trust"] + " (" + str(n) + (" key)" if n == 1 else " keys)")]
    seen = {}
    order = []
    for name in opts["positional"]:
        try:
            try:
                with open(os.path.join(cwd, name), "rb") as fh:
                    data = fh.read()
            except OSError:
                refuse("cannot read file")
            r = verify_blu4_bytes(data, trust)
            check_blu4_links(r, seen)
            r["name"] = name
            seen[r["digest"]] = r
            order.append(r)
            out.append(name + " PASS | " + r["schema"] + " | " + r["profile"] + " | " + r["role"] + " "
                       + r["signer"] + " | " + r["digest"])
        except Refusal as error:
            out.append(name + " FAIL | " + str(error))
            out.append("Verdict FAIL")
            return False, out, order, seen
    return True, out, order, seen


def cmd_blu4(opts, cwd):
    ok, out, order, _seen = _blu4_run(opts, cwd)
    if not ok:
        return 1, out
    parents = {r["statement"]["parent"] for r in order}
    out.append("Heads " + " ".join(r["digest"] for r in order if r["digest"] not in parents))
    out.append(BLU4_PASS)
    return 0, out


# ---------- BLU4 why view ----------
# docs/research/blu4-why-v1.md. Rebuilt from verified objects only: no receiver state,
# no clock, no network. Mirrors the Node shell line for line.

WHY_PASS = ("Verdict PASS (why view rebuilt from verified objects only; it explains the records, "
            "not whether the traffic was an attack)")
_ISO_LIMIT_MS = 253402300799999  # 9999-12-31T23:59:59.999Z


def why_time(ms):
    if ms > _ISO_LIMIT_MS:
        return str(ms) + " ms"
    import datetime
    t = datetime.datetime.fromtimestamp(ms // 1000, datetime.timezone.utc)
    return t.strftime("%Y-%m-%dT%H:%M:%S") + "." + str(ms % 1000).zfill(3) + "Z"


def why_offset(ms, decided):
    d = ms - decided
    if d == 0:
        return "at the decision"
    a = -d if d < 0 else d
    return str(a // 1000) + "." + str(a % 1000).zfill(3) + " s " + ("before" if d < 0 else "after")


def _obs_line(r, decided, note):
    s = r["statement"]
    line = ("    " + s["plane"] + " | " + r["signer"] + " | " + s["state"] + " | " + why_time(s["at_ms"]) + " | "
            + why_offset(s["at_ms"], decided) + " | " + r["digest"])
    return line + (" | " + note if note else "")


def _answer_rank(a):
    return (a["statement"]["generation"], a["statement"]["at_ms"], a["digest"])


def _standing_answers(answers):
    """The latest answer per operator: highest generation, then latest at_ms, then highest digest."""
    standing = {}
    for a in answers:
        prev = standing.get(a["signer"])
        if prev is None or _answer_rank(a) > _answer_rank(prev):
            standing[a["signer"]] = a
    return [standing[k] for k in sorted(standing)]


def answer_verdict(answers):
    values = {a["statement"]["answer"] for a in _standing_answers(answers)}
    if not values:
        return "none"
    return values.pop() if len(values) == 1 else "split"


def why_lines(order):
    """Explain every hold and would-hold in a verified run. Returns (lines, totals)."""
    out = []
    decisions = [r for r in order if r["schema"] in (HOLD, WOULD)]
    totals = {"decisions": len(decisions), "answered": 0, "agree": 0, "disagree": 0, "split": 0}
    for number, d in enumerate(decisions, 1):
        s = d["statement"]
        decided = s["at_ms"]
        kind = "hold" if d["schema"] == HOLD else "would-hold"
        verb = "held" if d["schema"] == HOLD else "would have held"
        out.append("")
        out.append("Decision " + str(number) + " of " + str(len(decisions)) + " | " + kind + " | " + d["digest"])
        out.append("  Receiver " + d["signer"] + " " + verb + " host " + s["host_id"] + " for rule " + s["rule_id"]
                   + " (incident " + s["incident_id"] + ") at " + why_time(decided) + ".")
        evidence = [r for r in order if r["digest"] in s["evidence"]]
        planes = sorted({r["statement"]["plane"] for r in evidence})
        out.append("  Evidence: " + str(len(evidence)) + (" observation" if len(evidence) == 1 else " observations")
                   + " from " + str(len(planes)) + (" plane (" if len(planes) == 1 else " planes (")
                   + ", ".join(planes) + ")")
        for r in evidence:
            out.append(_obs_line(r, decided, "trigger" if r["digest"] == s["parent"] else ""))
        cited_signers = {r["signer"] for r in evidence}
        same = [r for r in order if r["schema"] == OBS and r["statement"]["host_id"] == s["host_id"]
                and r["statement"]["rule_id"] == s["rule_id"]]
        latest = {}
        for r in same:
            if (r["digest"] not in s["evidence"] and r["signer"] not in cited_signers
                    and r["statement"]["at_ms"] <= decided):
                prev = latest.get(r["signer"])
                if prev is None or r["statement"]["generation"] > prev["statement"]["generation"]:
                    latest[r["signer"]] = r
        uncited = [r for r in order if any(r is v for v in latest.values())]
        out.append("  Not cited, same host and rule, up to the decision: " + (str(len(uncited)) if uncited else "none"))
        for r in uncited:
            out.append(_obs_line(r, decided, ""))
        withdrawn = []
        for e in evidence:
            es = e["statement"]
            if es["state"] != "firing":
                continue
            later = [r for r in same if r["signer"] == e["signer"] and r["statement"]["state"] in ("quiet", "healthy")
                     and r["statement"]["generation"] > es["generation"] and r["statement"]["at_ms"] >= es["at_ms"]]
            if later:
                first = min(later, key=lambda r: r["statement"]["generation"])
                if not any(first is w for w in withdrawn):
                    withdrawn.append(first)
        withdrawn = [r for r in order if any(r is w for w in withdrawn)]
        out.append("  Withdrawn later by the same sensor: " + (str(len(withdrawn)) if withdrawn else "none"))
        for r in withdrawn:
            when = "before the decision" if r["statement"]["at_ms"] < decided else "after the decision"
            out.append(_obs_line(r, decided, "withdrew " + when))
        if d["schema"] == HOLD:
            effects = []
            frontier = {d["digest"]}
            for r in order:
                if r["schema"] in (ACT, REC) and r["statement"]["parent"] in frontier:
                    effects.append(r)
                    frontier.add(r["digest"])
            out.append("  Effects: " + (str(len(effects)) if effects else "none"))
            for r in effects:
                es = r["statement"]
                out.append("    " + ("action" if r["schema"] == ACT else "recovery") + " | " + es["action"] + " | "
                           + es["from_state"] + " -> " + es["to_state"] + " | " + why_time(es["at_ms"]) + " | "
                           + why_offset(es["at_ms"], decided) + " | " + r["digest"])
        answers = [r for r in order if r["schema"] == ANS and r["statement"]["parent"] == d["digest"]]
        out.append("  Operator answers: " + (str(len(answers)) if answers else "none"))
        standing = _standing_answers(answers)
        for r in answers:
            a = r["statement"]
            out.append("    " + a["answer"] + " | " + r["signer"] + " | " + why_time(a["at_ms"]) + " | "
                       + why_offset(a["at_ms"], decided) + " | " + r["digest"]
                       + (" | standing" if any(r is x for x in standing) else " | superseded"))
        verdict = answer_verdict(answers)
        out.append("  Operator verdict: " + verdict)
        if verdict != "none":
            totals["answered"] += 1
            totals[verdict] += 1
    return out, totals


def cmd_blu4_why(opts, cwd):
    ok, out, order, _seen = _blu4_run(opts, cwd)
    if not ok:
        return 1, out
    lines, t = why_lines(order)
    out += lines
    out.append("")
    out.append("Decisions " + str(t["decisions"]) + " | with an operator answer " + str(t["answered"])
               + " | agree " + str(t["agree"]) + " | disagree " + str(t["disagree"]) + " | split " + str(t["split"]))
    out.append(WHY_PASS)
    return 0, out


# ---------- ATL4S catalog v1 ----------
# docs/research/atl4s-catalog-v1.md. Mirrors the Node shell check for check. Byte rules reused
# from ATL4S v2; the BLU4 helpers above already implement them.

CATALOG = "atlas.delivery-catalog/v1"
CATALOG_TRUST = "atlas.delivery-catalog-trust/v1"
CATALOG_PAIR_DOMAIN = (CATALOG + "/key-pair\x00").encode("ascii")
CATALOG_FIELDS = ["schema", "issuer", "issuer_key_fingerprint", "audience", "generation", "issued_at_ms",
                  "expires_at_ms", "packages"]
CATALOG_PACKAGE = ["name", "path", "package_digest", "size", "suite", "generation", "sender_sha256",
                   "recipient_sha256"]
CATALOG_SUITES = ["v1", "cnsa2", "slh192"]
CATALOG_PATH = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}(?:/[A-Za-z0-9][A-Za-z0-9._-]{0,63}){0,7}")
CATALOG_MAX_SIZE = 16777216


def catalog_pair_fingerprint(ders):
    h = hashlib.sha256(CATALOG_PAIR_DOMAIN)
    for der in ders:
        h.update(len(der).to_bytes(4, "big"))
        h.update(der)
    return "sha256:" + h.hexdigest()


def load_catalog_trust(path, cwd):
    data = read_bytes(os.path.join(cwd, path), "trust file")
    doc = parse_strict(decode_utf8(data))
    if (not _same_members(doc, ["schema", "issuer", "audience", "public_keys", "key_pair_fingerprint"])
            or doc["schema"] != CATALOG_TRUST or not _is_id(doc["issuer"]) or not _is_id(doc["audience"])
            or not _same_members(doc["public_keys"], [ED, ML])):
        refuse("trust file must be exactly an " + CATALOG_TRUST + " record")
    if data != canonical_json(doc).encode("ascii"):
        refuse("trust file is not canonical JSON")
    ders = []
    for alg in (ED, ML):
        der = _decode_b64url(doc["public_keys"][alg], BLU4_ALG[alg]["der"], alg + " public key")
        if der[:len(BLU4_ALG[alg]["prefix"])] != BLU4_ALG[alg]["prefix"]:
            refuse("invalid " + alg + " public key")
        ders.append(der)
    if not ed25519.is_canonical_point(ders[0][12:]) or ed25519.is_small_order(ders[0][12:]):
        refuse("invalid Ed25519 public key")
    fingerprint = catalog_pair_fingerprint(ders)
    if doc["key_pair_fingerprint"] != fingerprint:
        refuse("trust key-pair fingerprint mismatch")
    return {"issuer": doc["issuer"], "audience": doc["audience"], "ders": ders, "fingerprint": fingerprint}


def _check_catalog_statement(s):
    for member in ("issuer", "audience"):
        if not _is_id(s[member]):
            refuse("invalid " + member)
    if not is_digest(s["issuer_key_fingerprint"]):
        refuse("invalid issuer_key_fingerprint")
    if not _is_generation(s["generation"]):
        refuse("invalid generation")
    if (not _is_time(s["issued_at_ms"]) or not _is_time(s["expires_at_ms"])
            or not 0 < s["expires_at_ms"] - s["issued_at_ms"] <= MAX_LIFETIME_MS):
        refuse("invalid validity window")
    packages = s["packages"]
    if not isinstance(packages, list) or not 1 <= len(packages) <= 32:
        refuse("invalid packages")
    names = set()
    for p in packages:
        if not _same_members(p, CATALOG_PACKAGE):
            refuse("invalid package members")
        if not _is_id(p["name"]):
            refuse("invalid package name")
        if p["name"] in names:
            refuse("duplicate package name " + quote(p["name"]))
        names.add(p["name"])
        if not isinstance(p["path"], str) or CATALOG_PATH.fullmatch(p["path"]) is None:
            refuse("invalid package path")
        if type(p["size"]) is not int or not 1 <= p["size"] <= CATALOG_MAX_SIZE:
            refuse("invalid package size")
        if not isinstance(p["suite"], str) or p["suite"] not in CATALOG_SUITES:
            refuse("invalid package suite")
        if not _is_generation(p["generation"]):
            refuse("invalid package generation")
        for member in ("package_digest", "sender_sha256", "recipient_sha256"):
            if not is_digest(p[member]):
                refuse("invalid package " + member)


def verify_catalog_bytes(data, trust, at, min_generation):
    """Rules 1-5 of the catalog contract: bytes, shape, keys, both signatures, audience, time."""
    if len(data) > BLU4_LIMIT:
        refuse("catalog exceeds 32768 bytes")
    envelope = parse_strict(decode_utf8(data))
    if (not _same_members(envelope, ["signatures", "statement"]) or not is_object(envelope["signatures"])
            or not is_object(envelope["statement"])):
        refuse("not a catalog envelope (expected exactly signatures and statement)")
    s = envelope["statement"]
    if s.get("schema") != CATALOG:
        refuse("unsupported catalog schema")
    if not _same_members(s, CATALOG_FIELDS):
        refuse("unexpected or missing statement members")
    _check_catalog_statement(s)
    if data != canonical_json(envelope).encode("ascii"):
        refuse("noncanonical JSON")
    if not _same_members(envelope["signatures"], [ED, ML]):
        refuse("signatures must be exactly Ed25519 and ML-DSA-65")
    if s["issuer"] != trust["issuer"]:
        refuse("catalog issuer does not match the trust record")
    if s["issuer_key_fingerprint"] != trust["fingerprint"]:
        refuse("issuer key fingerprint does not match the trusted pair")
    message = (CATALOG + "\x00").encode("ascii") + canonical_json(s).encode("ascii")
    ed_sig = _decode_b64url(envelope["signatures"][ED], 64, "Ed25519 signature")
    if not ed25519.verify(trust["ders"][0][12:], message, ed_sig):
        refuse("Ed25519 signature does not verify")
    ml_sig = _decode_b64url(envelope["signatures"][ML], 3309, "ML-DSA-65 signature")
    if not _verify_ml_dsa(trust["ders"][1], message, CATALOG.encode("ascii"), ml_sig):
        refuse("ML-DSA-65 signature does not verify")
    if s["audience"] != trust["audience"]:
        refuse("catalog audience does not match the trust record")
    if at < s["issued_at_ms"]:
        refuse("catalog is not yet valid at the given time")
    if at >= s["expires_at_ms"]:
        refuse("catalog expired before the given time")
    if min_generation is not None and s["generation"] < min_generation:
        refuse("generation " + str(s["generation"]) + " is lower than " + str(min_generation))
    return s, "sha256:" + sha256hex(data)


def cmd_catalog(opts, cwd, now_ms):
    trust = load_catalog_trust(opts["trust"], cwd)
    out = ["Trusted catalog issuer " + trust["issuer"] + " " + trust["fingerprint"] + " from " + opts["trust"]]
    name = opts["positional"][0]
    at = opts["at"] if opts["at"] is not None else now_ms
    try:
        try:
            with open(os.path.join(cwd, name), "rb") as fh:
                data = fh.read()
        except OSError:
            refuse("cannot read file")
        s, snapshot = verify_catalog_bytes(data, trust, at, opts["min_generation"])
    except Refusal as error:
        return 1, out + [name + " FAIL | " + str(error), "Verdict FAIL"]
    count = len(s["packages"])
    out.append(name + " PASS | " + CATALOG + " | ed25519+ml-dsa-65 | issuer " + s["issuer"] + " | generation "
               + str(s["generation"]) + " | " + str(count) + (" package" if count == 1 else " packages")
               + " | " + snapshot)
    for p in s["packages"]:
        out.append("Package " + p["name"] + " | " + p["suite"] + " | generation " + str(p["generation"]) + " | "
                   + str(p["size"]) + " bytes | " + p["package_digest"])
    when = "at " + str(opts["at"]) if opts["at"] is not None else "now"
    out.append("Verdict PASS (catalog: both signatures verify under the trusted pair and it is valid " + when + ")")
    return 0, out


# ---------- commands ----------

def cmd_receipt(opts, cwd):
    trust = load_trust(opts, cwd)
    out = [trust_line(trust["source"], trust)]
    name = opts["positional"][0]
    try:
        with open(os.path.join(cwd, name), "rb") as fh:
            data = fh.read()
    except OSError:
        out += [name + " FAIL | cannot read file", "Verdict FAIL"]
        return 1, out
    r = verify_receipt_bytes(data, trust, opts["legacy"])
    out.append(pass_line(name, r) if r["ok"] else name + " FAIL | " + r["reason"])
    out.append(PASS_NOTE if r["ok"] else "Verdict FAIL")
    return (0 if r["ok"] else 1), out


def cmd_chain(opts, cwd):
    trust = load_trust(opts, cwd)
    out = [trust_line(trust["source"], trust)]
    results = []
    ok = True
    for name in opts["positional"]:
        try:
            with open(os.path.join(cwd, name), "rb") as fh:
                r = verify_receipt_bytes(fh.read(), trust, opts["legacy"])
        except OSError:
            r = {"ok": False, "reason": "cannot read file"}
        if r["ok"] and r["schema"] != LINK_SCHEMA:
            r = {"ok": False, "reason": "not a chain link (schema " + r["schema"] + ")"}
        out.append(pass_line(name, r) if r["ok"] else name + " FAIL | " + r["reason"])
        ok = ok and r["ok"]
        results.append(r)
    if not ok:
        out += ["Chain FAIL | not every link verified", "Verdict FAIL"]
        return 1, out
    first = results[0]["statement"]
    problems = []
    for i, r in enumerate(results):
        s = r["statement"]
        if s["chain_id"] != first["chain_id"]:
            problems.append("link %d: chain_id differs from link 0" % i)
        if s["seq"] != i:
            problems.append("link %d: seq is %d, expected %d" % (i, s["seq"], i))
        if i == 0 and s["prev"] is not None:
            problems.append("link 0: prev must be null")
        if i > 0 and s["prev"] != results[i - 1]["digest"]:
            problems.append("link %d: prev does not match the digest of link %d" % (i, i - 1))
    out += ["Chain FAIL | " + p for p in problems]
    if problems:
        out.append("Verdict FAIL")
        return 1, out
    n = len(results)
    out.append("Chain PASS | " + quote(first["chain_id"]) + " | " + str(n) + (" link" if n == 1 else " links")
               + " | head " + results[-1]["digest"])
    out.append(PASS_NOTE)
    return 0, out


def walk_json(directory, rel, acc):
    try:
        names = os.listdir(directory)
    except OSError:
        return acc
    for name in names:
        full = os.path.join(directory, name)
        rel_path = rel + "/" + name if rel else name
        st = os.lstat(full)
        if stat.S_ISLNK(st.st_mode):
            continue
        if stat.S_ISDIR(st.st_mode):
            walk_json(full, rel_path, acc)
        elif stat.S_ISREG(st.st_mode) and name.endswith(".json"):
            acc.append(rel_path)
    return acc


def git(root, args):
    try:
        r = subprocess.run(["git", "-C", root] + args, capture_output=True)
    except OSError:
        refuse("git " + args[0] + " failed in " + root)
    if r.returncode != 0:
        refuse("git " + args[0] + " failed in " + root)
    return r.stdout


def cmd_repo(opts, cwd):
    root_arg = opts["positional"][0] if opts["positional"] else "."
    root = os.path.normpath(os.path.join(cwd, root_arg))
    research = "docs/research"
    default_trust = os.path.join(root, "docs", "research", "trusted-keys.json")
    if opts.get("trusted_key") is None and opts.get("trusted") is None:
        if not os.path.lexists(default_trust):
            refuse("no trusted keys: pass --trusted or --trusted-key, or add docs/research/trusted-keys.json")
        opts = dict(opts, trusted=default_trust)
    trust = load_trust(opts, cwd)
    source = "file docs/research/trusted-keys.json" if opts.get("trusted") == default_trust else trust["source"]
    out = [trust_line(source, trust)]

    if opts["staged"]:
        prefix = git(root, ["rev-parse", "--show-prefix"]).decode("utf-8").strip()
        want = prefix + research + "/"
        names = git(root, ["diff", "--cached", "--name-only", "-z", "--diff-filter=ACMR"]).decode("utf-8").split("\0")
        items = [(p[len(prefix):], (lambda p=p: git(root, ["show", ":" + p])))
                 for p in names if p.startswith(want) and p.endswith(".json")]
    else:
        research_dir = os.path.join(root, "docs", "research")
        try:
            is_dir = stat.S_ISDIR(os.lstat(research_dir).st_mode)
        except OSError:
            is_dir = False
        if not is_dir:
            refuse("no docs/research directory under " + root_arg)

        def reader(r):
            def read():
                with open(os.path.join(research_dir, *r.split("/")), "rb") as fh:
                    return fh.read()
            return read

        items = [(research + "/" + r, reader(r)) for r in walk_json(research_dir, "", [])]
    items.sort(key=lambda item: item[0])

    passed = skipped = failed = 0
    for rel, read in items:
        try:
            data = read()
        except OSError:
            out.append(rel + " FAIL | cannot read file")
            failed += 1
            continue
        try:
            value = parse_loose(decode_utf8(data))
        except Refusal as error:
            out.append(rel + " FAIL | " + str(error))
            failed += 1
            continue
        if not looks_like_envelope(value):
            out.append(rel + " SKIP | not a receipt")
            skipped += 1
            continue
        r = verify_receipt_bytes(data, trust, opts["legacy"])
        out.append(pass_line(rel, r) if r["ok"] else rel + " FAIL | " + r["reason"])
        if r["ok"]:
            passed += 1
        else:
            failed += 1
    summary = "%d verified, %d failed, %d skipped" % (passed, failed, skipped)
    if failed > 0 or (passed == 0 and not opts["staged"]):
        out += ["Repo FAIL | " + (summary if failed > 0 else "no receipts found"), "Verdict FAIL"]
        return 1, out
    out.append("Repo PASS | " + ("no staged receipts under docs/research" if passed == 0 else summary))
    out.append(PASS_NOTE)
    return 0, out


# ---------- vendoring and fixtures ----------

HERE = os.path.dirname(os.path.abspath(__file__))


def _first(candidates):
    for c in candidates:
        if os.path.lexists(c):
            return c
    return None


def vendor_status():
    vendor_path = _first([os.path.join(HERE, "..", "vendor.json"), os.path.join(HERE, "vendor.json")])
    if vendor_path is None:
        return "working tree (not vendored)", "NOT VENDORED"
    try:
        with open(vendor_path, "rb") as fh:
            record = json.loads(fh.read().decode("utf-8"))
    except (OSError, ValueError):
        return "unknown", "MISMATCH"
    base = os.path.dirname(vendor_path)
    files = record.get("files") if isinstance(record, dict) else None
    ok = isinstance(files, dict) and len(files) > 0
    for rel, digest in (files or {}).items():
        try:
            with open(os.path.join(base, *rel.split("/")), "rb") as fh:
                if sha256hex(fh.read()) != digest:
                    ok = False
        except OSError:
            ok = False
    return str(record.get("source_commit")), ("MATCH" if ok else "MISMATCH")


def fixture_dir():
    d = _first([os.path.join(HERE, "..", "fixtures"), os.path.join(HERE, "..", "verify-fixtures", "set")])
    if d is None:
        refuse("fixture set not found next to the core")
    return d


def cmd_fixtures():
    d = fixture_dir()
    with open(os.path.join(d, "cases.json"), "rb") as fh:
        cases = parse_strict(decode_utf8(fh.read()))["cases"]
    out = []
    passed = 0
    for c in cases:
        code, lines, _ = run(c["argv"], cwd=d)
        if code == c["exit"] and lines == c["out"]:
            passed += 1
            out.append("ok " + c["name"])
        else:
            out.append("MISMATCH %s (exit %d, expected %d)" % (c["name"], code, c["exit"]))
            at = next((i for i, (a, b) in enumerate(zip(lines, c["out"])) if a != b), min(len(lines), len(c["out"])))
            out.append("  expected: " + (c["out"][at] if at < len(c["out"]) else "<end>"))
            out.append("  actual:   " + (lines[at] if at < len(lines) else "<end>"))
    commit, state = vendor_status()
    out.append("Fixtures %d/%d" % (passed, len(cases)))
    out.append("Core source " + commit)
    out.append("Core digest " + state)
    ok = passed == len(cases) and state != "MISMATCH"
    out.append("Verdict PASS (fixture self-test)" if ok else "Verdict FAIL")
    return (0 if ok else 1), out


# ---------- argument parsing ----------

COMMANDS = ["receipt", "chain", "repo", "fixtures", "blu4", "blu4-why", "catalog"]


def usage_error(message):
    return 2, [], ["Usage error: " + message] + USAGE


def parse_argv(argv):
    command, rest = argv[0], argv[1:]
    opts = {"command": command, "positional": [], "legacy": False, "offline": False, "staged": False,
            "trusted": None, "trusted_key": None, "trust": None, "at": None, "min_generation": None}
    seen = set()
    i = 0
    while i < len(rest):
        a = rest[i]
        if a == "--":
            opts["positional"] += rest[i + 1:]
            break
        if not a.startswith("--"):
            opts["positional"].append(a)
            i += 1
            continue
        if "=" in a:
            flag, inline = a[:a.index("=")], a[a.index("=") + 1:]
        else:
            flag, inline = a, None
        if flag in seen:
            return None, flag + " given more than once"
        seen.add(flag)
        if flag in ("--trusted-key", "--trusted", "--trust"):
            if inline is None:
                i += 1
                value = rest[i] if i < len(rest) else None
            else:
                value = inline
            if not is_nonempty(value):
                return None, flag + " needs a value"
            opts[{"--trusted": "trusted", "--trusted-key": "trusted_key", "--trust": "trust"}[flag]] = value
        elif flag in ("--at", "--min-generation"):
            if inline is None:
                i += 1
                value = rest[i] if i < len(rest) else None
            else:
                value = inline
            if not isinstance(value, str) or re.fullmatch(r"0|[1-9][0-9]{0,15}", value) is None or int(value) > MAX_SAFE:
                return None, flag + " needs a whole number from 0 to 9007199254740991"
            opts["at" if flag == "--at" else "min_generation"] = int(value)
        elif flag in ("--legacy-ed25519", "--offline", "--staged"):
            if inline is not None:
                return None, flag + " takes no value"
            opts[{"--legacy-ed25519": "legacy", "--offline": "offline", "--staged": "staged"}[flag]] = True
        else:
            return None, "unknown option " + flag
        i += 1
    if opts["trusted"] is not None and opts["trusted_key"] is not None:
        return None, "use --trusted-key or --trusted, not both"
    return opts, None


def run(argv, cwd=None):
    """Return (exit_code, stdout_lines, stderr_lines)."""
    cwd = os.getcwd() if cwd is None else cwd
    if len(argv) == 0:
        return 2, [], list(USAGE)
    if argv[0] in ("--help", "-h", "help"):
        return (0, list(USAGE), []) if len(argv) == 1 else usage_error("help takes no arguments")
    if argv[0] == "--version":
        return (0, ["predator-verify " + CORE_VERSION], []) if len(argv) == 1 else usage_error("--version takes no arguments")
    if argv[0] not in COMMANDS:
        return usage_error("unknown command " + quote(argv[0]))
    opts, error = parse_argv(argv)
    if error:
        return usage_error(error)
    c = opts["command"]
    has_trust = opts["trusted"] is not None or opts["trusted_key"] is not None
    if opts["staged"] and c != "repo":
        return usage_error("--staged applies to repo only")
    if c == "receipt" and len(opts["positional"]) != 1:
        return usage_error("receipt takes exactly one file")
    if c == "chain" and len(opts["positional"]) < 1:
        return usage_error("chain takes one or more files, oldest first")
    if c == "repo" and len(opts["positional"]) > 1:
        return usage_error("repo takes at most one path")
    if c == "fixtures" and (opts["positional"] or has_trust or opts["legacy"] or opts["staged"]):
        return usage_error("fixtures takes no arguments")
    if c in ("receipt", "chain") and not has_trust:
        return usage_error(c + " needs --trusted-key or --trusted")
    if opts["trust"] is not None and c not in ("blu4", "blu4-why", "catalog"):
        return usage_error("--trust applies to blu4, blu4-why and catalog only")
    if (opts["at"] is not None or opts["min_generation"] is not None) and c != "catalog":
        return usage_error("--at and --min-generation apply to catalog only")
    if c == "catalog" and (has_trust or opts["legacy"] or opts["staged"]):
        return usage_error("catalog takes --trust, not --trusted-key, --trusted, --legacy-ed25519 or --staged")
    if c == "catalog" and (opts["trust"] is None or len(opts["positional"]) != 1):
        return usage_error("catalog needs --trust and exactly one file")
    if c in ("blu4", "blu4-why") and (has_trust or opts["legacy"] or opts["staged"]):
        return usage_error(c + " takes --trust, not --trusted-key, --trusted, --legacy-ed25519 or --staged")
    if c in ("blu4", "blu4-why") and (opts["trust"] is None or len(opts["positional"]) < 1):
        return usage_error(c + " needs --trust and one or more files, oldest first")
    try:
        if c == "receipt":
            code, out = cmd_receipt(opts, cwd)
        elif c == "chain":
            code, out = cmd_chain(opts, cwd)
        elif c == "repo":
            code, out = cmd_repo(opts, cwd)
        elif c == "blu4":
            code, out = cmd_blu4(opts, cwd)
        elif c == "blu4-why":
            code, out = cmd_blu4_why(opts, cwd)
        elif c == "catalog":
            code, out = cmd_catalog(opts, cwd, int(time.time() * 1000))
        else:
            code, out = cmd_fixtures()
    except Refusal as error:
        return 1, ["Verdict FAIL (" + str(error) + ")"], []
    return code, out, []
