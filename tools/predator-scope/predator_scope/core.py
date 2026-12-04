"""Engagement scope receipts: the one wire definition.

THIS FILE IS VENDORED BYTE-FOR-BYTE into AETHER-CLOUD as
``lib/engagement_scope/core.py``. Both copies are pinned by the golden vector in
``tests/scope/vectors/`` (Protocol-Q) and ``tests/engagement_scope/vectors/``
(AETHER-CLOUD). Change it in one place, copy it, and regenerate the vector.

A receipt is ``{"statement": {...}, "signature": "<128 hex>"}``. Ed25519 signs
``b"aether-receipt/v1\\0" + kind + b"\\0" + canonical(statement)``. Canonical
JSON sorts keys, uses compact separators, emits UTF-8 and refuses NaN, floats
and duplicate keys. A key fingerprint is ``sha256:`` over the DER
SubjectPublicKeyInfo, the same rule the ATL4S receipt verifier uses. A receipt
digest is ``sha256:`` over the canonical bytes of the whole receipt.

The issuer block is built and checked in exactly two functions
(``issuer_block`` and ``_check_issuer``). When the Lane 1 issuer shape lands,
those two functions are the only edit.
"""
from __future__ import annotations

import base64
import fnmatch
import hashlib
import ipaddress
import json
import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)

KIND_SCOPE = "engagement.scope/v1"
KIND_REVOCATION = "engagement.revocation/v1"
KIND_RESULT = "engagement.result/v1"
KINDS = (KIND_SCOPE, KIND_REVOCATION, KIND_RESULT)

#: Client-issued kinds. Aether's key must never sign these.
CLIENT_KINDS = frozenset({KIND_SCOPE, KIND_REVOCATION})

ACTIONS = ("analyze", "verify", "propose_fix", "open_pr", "execute_bounded", "deliver_offline")
MAX_SCOPE_DAYS = 90
DIGEST_RE = re.compile(r"^sha256:[0-9a-f]{64}$")
_REPO_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
_HOST_RE = re.compile(r"^(\*\.)?(?=.{1,253}$)[A-Za-z0-9-]{1,63}(\.[A-Za-z0-9-]{1,63})*$")
_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{2,127}$")
_DOMAIN = b"aether-receipt/v1\x00"


class ReceiptError(ValueError):
    """The input is not a valid receipt. The message names the one reason."""


# --------------------------------------------------------------------------- bytes

def _check_json(value: Any, depth: int = 0) -> None:
    if depth > 16:
        raise ReceiptError("receipt nests too deeply")
    if isinstance(value, bool) or value is None or isinstance(value, str):
        return
    if isinstance(value, int):
        if abs(value) > 2**53 - 1:
            raise ReceiptError("integers must be safe integers")
        return
    if isinstance(value, float):
        raise ReceiptError("receipts carry no floating point numbers")
    if isinstance(value, list):
        for item in value:
            _check_json(item, depth + 1)
        return
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise ReceiptError("object keys must be strings")
            _check_json(item, depth + 1)
        return
    raise ReceiptError(f"unsupported JSON value {type(value).__name__}")


def canonical(value: Any) -> bytes:
    _check_json(value)
    return json.dumps(
        value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False,
    ).encode("utf-8")


def loads_strict(text: str | bytes) -> Any:
    """Parse JSON, refusing duplicate keys, NaN and floats."""
    def pairs(items):
        out = {}
        for key, value in items:
            if key in out:
                raise ReceiptError("duplicate JSON object key")
            out[key] = value
        return out

    def no_float(_text):
        raise ReceiptError("receipts carry no floating point numbers")

    def no_constant(name):
        raise ReceiptError(f"{name} is not valid in a receipt")

    if isinstance(text, bytes):
        try:
            text = text.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise ReceiptError("receipt is not UTF-8") from exc
    try:
        return json.loads(text, object_pairs_hook=pairs, parse_float=no_float,
                          parse_constant=no_constant)
    except json.JSONDecodeError as exc:
        raise ReceiptError("receipt is not valid JSON") from exc


def sha256_digest(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def receipt_digest(receipt: Mapping[str, Any]) -> str:
    return sha256_digest(canonical(dict(receipt)))


def signing_input(kind: str, statement: Mapping[str, Any]) -> bytes:
    return _DOMAIN + kind.encode("ascii") + b"\x00" + canonical(dict(statement))


# --------------------------------------------------------------------------- keys

def public_der(key: Ed25519PublicKey) -> bytes:
    return key.public_bytes(serialization.Encoding.DER,
                            serialization.PublicFormat.SubjectPublicKeyInfo)


def fingerprint(key: Ed25519PublicKey) -> str:
    return sha256_digest(public_der(key))


def human_fingerprint(fp: str) -> str:
    """Group a fingerprint for reading aloud: 16 groups of 4 hex characters."""
    hexpart = fp.split(":", 1)[1]
    groups = [hexpart[i:i + 4] for i in range(0, len(hexpart), 4)]
    return " ".join(groups[:8]) + "\n" + " ".join(groups[8:])


def normalize_fingerprint(text: str) -> str:
    """Accept a fingerprint as printed (spaces, newlines, case) and canonicalize it."""
    raw = re.sub(r"\s+", "", text or "").lower()
    raw = raw.removeprefix("sha256:")
    if not re.fullmatch(r"[0-9a-f]{64}", raw):
        raise ReceiptError("a fingerprint is 64 hex characters")
    return "sha256:" + raw


def load_public_key(data: bytes) -> Ed25519PublicKey:
    try:
        key = (serialization.load_pem_public_key(data) if data.lstrip().startswith(b"-----")
               else serialization.load_der_public_key(data))
    except (ValueError, TypeError) as exc:
        raise ReceiptError("not an Ed25519 public key") from exc
    if not isinstance(key, Ed25519PublicKey):
        raise ReceiptError("not an Ed25519 public key")
    return key


def issuer_block(key: Ed25519PublicKey) -> dict[str, str]:
    return {
        "alg": "ed25519",
        "fingerprint": fingerprint(key),
        "public_key": base64.b64encode(public_der(key)).decode("ascii"),
    }


def _check_issuer(issuer: Any) -> tuple[Ed25519PublicKey, str]:
    if not isinstance(issuer, dict) or set(issuer) != {"alg", "fingerprint", "public_key"}:
        raise ReceiptError("issuer must carry alg, fingerprint and public_key")
    if issuer["alg"] != "ed25519":
        raise ReceiptError("issuer algorithm is not ed25519")
    try:
        der = base64.b64decode(issuer["public_key"], validate=True)
    except (ValueError, TypeError) as exc:
        raise ReceiptError("issuer public key is not base64") from exc
    key = load_public_key(der)
    if fingerprint(key) != issuer["fingerprint"]:
        raise ReceiptError("issuer fingerprint does not match its public key")
    return key, issuer["fingerprint"]


# --------------------------------------------------------------------------- time

def parse_instant(value: Any, label: str) -> datetime:
    if not isinstance(value, str):
        raise ReceiptError(f"{label} must be an RFC 3339 timestamp")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ReceiptError(f"{label} is not an RFC 3339 timestamp") from exc
    if parsed.tzinfo is None:
        raise ReceiptError(f"{label} must carry a UTC offset")
    return parsed.astimezone(timezone.utc)


def format_instant(value: datetime) -> str:
    return value.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _window_bounds(window: Mapping[str, Any]) -> tuple[datetime, datetime]:
    try:
        zone = ZoneInfo(window["timezone"])
    except (ZoneInfoNotFoundError, ValueError, TypeError, KeyError) as exc:
        raise ReceiptError("window timezone must be an IANA name like America/New_York") from exc
    bounds = []
    for field in ("start", "end"):
        text = window.get(field)
        try:
            local = datetime.fromisoformat(text) if isinstance(text, str) else None
        except ValueError:
            local = None
        if local is None or local.tzinfo is not None:
            raise ReceiptError(f"window {field} must be a local ISO time without an offset")
        bounds.append(local.replace(tzinfo=zone).astimezone(timezone.utc))
    if bounds[1] <= bounds[0]:
        raise ReceiptError("window end must be after its start")
    return bounds[0], bounds[1]


# --------------------------------------------------------------------------- subject

def _closed(value: Any, required: set[str], optional: set[str], label: str) -> dict:
    if not isinstance(value, dict):
        raise ReceiptError(f"{label} must be an object")
    missing = required - set(value)
    unknown = set(value) - required - optional
    if missing:
        raise ReceiptError(f"{label} is missing {', '.join(sorted(missing))}")
    if unknown:
        raise ReceiptError(f"{label} has unknown field {', '.join(sorted(unknown))}")
    return value


def _text(value: Any, label: str, limit: int = 256) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ReceiptError(f"{label} must be nonempty text")
    return value


def _host_ok(value: str) -> bool:
    try:
        ipaddress.ip_network(value, strict=False)
        return True
    except ValueError:
        return bool(_HOST_RE.fullmatch(value))


SUBJECT_FIELDS = {"client", "engagement_id", "repos", "hosts", "windows", "actions",
                  "exclusions", "contact", "not_before", "expires_at"}


def validate_subject(subject: Any) -> dict:
    """Check a scope subject. Returns it unchanged; raises ReceiptError on any defect."""
    _closed(subject, SUBJECT_FIELDS, set(), "scope")
    _text(subject["client"], "client")
    _text(subject["contact"], "contact")
    if not isinstance(subject["engagement_id"], str) or not _ID_RE.fullmatch(subject["engagement_id"]):
        raise ReceiptError("engagement_id must be 3-128 letters, digits, dot, dash or underscore")
    for name in ("repos", "hosts", "windows", "actions", "exclusions"):
        if not isinstance(subject[name], list):
            raise ReceiptError(f"{name} must be a list")
    if not subject["repos"] and not subject["hosts"]:
        raise ReceiptError("a scope must name at least one repo or host")
    for repo in subject["repos"]:
        _closed(repo, {"repo", "refs"}, set(), "repos entry")
        if not isinstance(repo["repo"], str) or not _REPO_RE.fullmatch(repo["repo"]):
            raise ReceiptError("repos entry must name owner/name")
        if not isinstance(repo["refs"], list) or not repo["refs"]:
            raise ReceiptError(f"{repo['repo']} must list its allowed refs")
        for ref in repo["refs"]:
            _text(ref, "allowed ref")
    for host in subject["hosts"]:
        if not isinstance(host, str) or not _host_ok(host):
            raise ReceiptError(f"host {host!r} is neither a CIDR nor a hostname")
    if not subject["windows"]:
        raise ReceiptError("a scope must name at least one window")
    for window in subject["windows"]:
        _closed(window, {"start", "end", "timezone"}, set(), "window")
        _window_bounds(window)
    if not subject["actions"]:
        raise ReceiptError("a scope must permit at least one action")
    for action in subject["actions"]:
        if action not in ACTIONS:
            raise ReceiptError(f"action {action!r} is not one of {', '.join(ACTIONS)}")
    if len(set(subject["actions"])) != len(subject["actions"]):
        raise ReceiptError("actions are listed twice")
    for exclusion in subject["exclusions"]:
        _closed(exclusion, set(), {"repo", "path", "host", "action"}, "exclusion")
        if not exclusion:
            raise ReceiptError("an exclusion must name a repo, path, host or action")
        if "action" in exclusion and exclusion["action"] not in ACTIONS:
            raise ReceiptError(f"excluded action {exclusion['action']!r} is unknown")
        for key in ("repo", "path", "host"):
            if key in exclusion:
                _text(exclusion[key], f"exclusion {key}")
    start = parse_instant(subject["not_before"], "not_before")
    end = parse_instant(subject["expires_at"], "expires_at")
    if end <= start:
        raise ReceiptError("expires_at must be after not_before")
    if end - start > timedelta(days=MAX_SCOPE_DAYS):
        raise ReceiptError(f"a v1 scope may last at most {MAX_SCOPE_DAYS} days")
    return subject


# --------------------------------------------------------------------------- statements

def _check_statement(statement: Any) -> str:
    if not isinstance(statement, dict) or statement.get("kind") not in KINDS:
        raise ReceiptError("unsupported receipt kind")
    kind = statement["kind"]
    common = {"kind", "issuer", "audience", "issued_at", "subject"}
    if kind == KIND_SCOPE:
        _closed(statement, common | {"generation", "parent"}, set(), "scope statement")
        gen = statement["generation"]
        if isinstance(gen, bool) or not isinstance(gen, int) or gen < 1:
            raise ReceiptError("generation must be a positive integer")
        parent = statement["parent"]
        if (gen == 1) != (parent is None):
            raise ReceiptError("generation 1 has no parent; every amendment names its parent")
        if parent is not None and not (isinstance(parent, str) and DIGEST_RE.fullmatch(parent)):
            raise ReceiptError("parent must be a sha256 digest")
        validate_subject(statement["subject"])
    elif kind == KIND_REVOCATION:
        _closed(statement, common, set(), "revocation statement")
        subject = _closed(statement["subject"], {"engagement_id", "reason"}, set(), "revocation")
        _text(subject["engagement_id"], "engagement_id")
        _text(subject["reason"], "reason", 1024)
    else:
        _closed(statement, common, set(), "result statement")
        subject = _closed(statement["subject"],
                          {"engagement_id", "scope_digest", "run_id", "action", "target",
                           "stage", "outcome", "findings"}, set(), "result")
        if not DIGEST_RE.fullmatch(str(subject["scope_digest"])):
            raise ReceiptError("result must cite the scope digest it ran under")
        if not isinstance(subject["findings"], list):
            raise ReceiptError("findings must be a list")
    if not (isinstance(statement["audience"], str) and DIGEST_RE.fullmatch(statement["audience"])):
        raise ReceiptError("audience must be the recipient key fingerprint")
    parse_instant(statement["issued_at"], "issued_at")
    return kind


def sign_statement(private_key: Ed25519PrivateKey, statement: Mapping[str, Any]) -> dict:
    statement = dict(statement)
    statement["issuer"] = issuer_block(private_key.public_key())
    kind = _check_statement(statement)
    signature = private_key.sign(signing_input(kind, statement)).hex()
    return {"statement": statement, "signature": signature}


@dataclass(frozen=True)
class Verified:
    kind: str
    statement: dict
    issuer: str
    digest: str


def verify_receipt(receipt: Any, *, kind: str | None = None) -> Verified:
    """Verify shape and signature. Trust (which issuer is acceptable) is the caller's."""
    if not isinstance(receipt, dict) or set(receipt) != {"statement", "signature"}:
        raise ReceiptError("expected exactly a statement and a signature")
    signature = receipt["signature"]
    if not isinstance(signature, str) or not re.fullmatch(r"[0-9a-f]{128}", signature):
        raise ReceiptError("signature must be 64 bytes of lowercase hex")
    statement = receipt["statement"]
    found = _check_statement(statement)
    if kind is not None and found != kind:
        raise ReceiptError(f"expected a {kind} receipt, found {found}")
    key, issuer = _check_issuer(statement["issuer"])
    try:
        key.verify(bytes.fromhex(signature), signing_input(found, statement))
    except InvalidSignature as exc:
        raise ReceiptError("signature does not verify") from exc
    return Verified(found, statement, issuer, receipt_digest(receipt))


# --------------------------------------------------------------------------- evaluation

@dataclass(frozen=True)
class Request:
    action: str
    repo: str | None = None
    ref: str | None = None
    path: str | None = None
    host: str | None = None


def _host_in(host: str, allowed: str) -> bool:
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        address = None
    if address is not None:
        try:
            return address in ipaddress.ip_network(allowed, strict=False)
        except ValueError:
            return False
    host = host.lower().rstrip(".")
    allowed = allowed.lower().rstrip(".")
    if allowed.startswith("*."):
        return host.endswith(allowed[1:]) and host != allowed[2:]
    return host == allowed


def _ref_in(ref: str, patterns: list[str]) -> bool:
    candidates = {ref, ref.removeprefix("refs/heads/"), "refs/heads/" + ref.removeprefix("refs/heads/")}
    return any(fnmatch.fnmatchcase(c, p) for c in candidates for p in patterns)


def _excluded(subject: Mapping[str, Any], request: Request) -> bool:
    for ex in subject["exclusions"]:
        if "repo" in ex and (request.repo is None or ex["repo"].casefold() != request.repo.casefold()):
            continue
        if "host" in ex and (request.host is None or not _host_in(request.host, ex["host"])):
            continue
        if "action" in ex and ex["action"] != request.action:
            continue
        if "path" in ex and (request.path is None or not fnmatch.fnmatchcase(request.path, ex["path"])):
            continue
        return True
    return False


def evaluate(subject: Mapping[str, Any], request: Request, now: datetime) -> str | None:
    """Return None when admitted, otherwise the name of the one failed condition.

    Checked in a fixed order so the same request always names the same reason.
    Exclusions are checked last but override everything: an excluded request is
    refused even when every other condition holds.
    """
    if now < parse_instant(subject["not_before"], "not_before"):
        return "scope_not_yet_valid"
    if now >= parse_instant(subject["expires_at"], "expires_at"):
        return "scope_expired"
    if request.repo is None and request.host is None:
        return "target_missing"
    if request.repo is not None:
        entry = next((r for r in subject["repos"]
                      if r["repo"].casefold() == request.repo.casefold()), None)
        if entry is None:
            return "repo_outside_scope"
        if request.ref is None or not _ref_in(request.ref, entry["refs"]):
            return "ref_outside_scope"
    if request.host is not None and not any(_host_in(request.host, h) for h in subject["hosts"]):
        return "host_outside_scope"
    if not any(start <= now < end for start, end in map(_window_bounds, subject["windows"])):
        return "outside_window"
    if request.action not in subject["actions"]:
        return "action_not_permitted"
    if _excluded(subject, request):
        return "excluded"
    return None


def is_narrowing(old: Mapping[str, Any], new: Mapping[str, Any]) -> bool:
    """True only when ``new`` provably permits nothing ``old`` did not.

    Conservative by design: anything not shown to be narrower counts as a
    widening and waits for Aether's re-read.
    """
    if old["engagement_id"] != new["engagement_id"]:
        return False
    if parse_instant(new["not_before"], "not_before") < parse_instant(old["not_before"], "not_before"):
        return False
    if parse_instant(new["expires_at"], "expires_at") > parse_instant(old["expires_at"], "expires_at"):
        return False
    if not set(new["actions"]) <= set(old["actions"]):
        return False
    old_repos = {r["repo"].casefold(): set(r["refs"]) for r in old["repos"]}
    for repo in new["repos"]:
        refs = old_repos.get(repo["repo"].casefold())
        if refs is None or not set(repo["refs"]) <= refs:
            return False
    for host in new["hosts"]:
        if not any(host == h or _host_in(host, h) or _network_within(host, h) for h in old["hosts"]):
            return False
    old_windows = [_window_bounds(w) for w in old["windows"]]
    for start, end in map(_window_bounds, new["windows"]):
        if not any(o_start <= start and end <= o_end for o_start, o_end in old_windows):
            return False
    new_exclusions = [canonical(e) for e in new["exclusions"]]
    return all(canonical(e) in new_exclusions for e in old["exclusions"])


def _network_within(inner: str, outer: str) -> bool:
    try:
        a = ipaddress.ip_network(inner, strict=False)
        b = ipaddress.ip_network(outer, strict=False)
    except ValueError:
        return False
    return a.version == b.version and a.subnet_of(b)
