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

COMMANDS = ["receipt", "chain", "repo", "fixtures"]


def usage_error(message):
    return 2, [], ["Usage error: " + message] + USAGE


def parse_argv(argv):
    command, rest = argv[0], argv[1:]
    opts = {"command": command, "positional": [], "legacy": False, "offline": False, "staged": False,
            "trusted": None, "trusted_key": None}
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
        if flag in ("--trusted-key", "--trusted"):
            if inline is None:
                i += 1
                value = rest[i] if i < len(rest) else None
            else:
                value = inline
            if not is_nonempty(value):
                return None, flag + " needs a value"
            opts["trusted" if flag == "--trusted" else "trusted_key"] = value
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
    try:
        if c == "receipt":
            code, out = cmd_receipt(opts, cwd)
        elif c == "chain":
            code, out = cmd_chain(opts, cwd)
        elif c == "repo":
            code, out = cmd_repo(opts, cwd)
        else:
            code, out = cmd_fixtures()
    except Refusal as error:
        return 1, ["Verdict FAIL (" + str(error) + ")"], []
    return code, out, []
