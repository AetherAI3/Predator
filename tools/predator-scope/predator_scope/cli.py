"""``predator-scope`` (client side) and ``predator-scope-verify`` (anyone).

Every command runs locally. The private key never leaves the client's machine
and nothing here talks to the network.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

try:
    from . import core
except ModuleNotFoundError as _missing:  # the [scope] extra is not installed
    core = None
    _MISSING = _missing.name

DEFAULT_KEY = Path("scope-key.pem")


def _fail(message: str) -> int:
    print(f"refused: {message}", file=sys.stderr)
    return 1


def _read_json(path: Path):
    return core.loads_strict(path.read_bytes())


def _load_private(path: Path):
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    key = serialization.load_pem_private_key(path.read_bytes(), password=None)
    if not isinstance(key, Ed25519PrivateKey):
        raise core.ReceiptError(f"{path} is not an Ed25519 private key")
    return key


def _load_yaml(path: Path) -> dict:
    import yaml
    # BaseLoader keeps every scalar a string, so timestamps reach the signer
    # exactly as the client typed them instead of being reparsed by YAML.
    data = yaml.load(path.read_text(encoding="utf-8"), Loader=yaml.BaseLoader)
    if not isinstance(data, dict):
        raise core.ReceiptError(f"{path} must be a YAML mapping")
    for name in ("repos", "hosts", "windows", "actions", "exclusions"):
        if data.get(name) in (None, ""):
            data[name] = []
    return data


# --------------------------------------------------------------------------- keygen

def cmd_keygen(args) -> int:
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    private_path = Path(args.out)
    public_path = private_path.with_suffix(".pub.pem")
    for path in (private_path, public_path):
        if path.exists():
            return _fail(f"{path} already exists; keep it, or choose another --out")
    key = Ed25519PrivateKey.generate()
    pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                            serialization.NoEncryption())
    fd = os.open(private_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as handle:
        handle.write(pem)
    public_path.write_bytes(key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo))
    fp = core.fingerprint(key.public_key())
    print(f"private key (stays here): {private_path}")
    print(f"public key  (send this):  {public_path}")
    print("fingerprint (read this to Aether on a call, not by email):")
    print(core.human_fingerprint(fp))
    return 0


def cmd_fingerprint(args) -> int:
    key = core.load_public_key(Path(args.public_key).read_bytes())
    print(core.human_fingerprint(core.fingerprint(key)))
    return 0


# --------------------------------------------------------------------------- sign

def _previous(path: str | None, key) -> tuple[int, str | None]:
    if not path:
        return 1, None
    prior = core.verify_receipt(_read_json(Path(path)), kind=core.KIND_SCOPE)
    if prior.issuer != core.fingerprint(key.public_key()):
        raise core.ReceiptError("the scope being amended was signed by a different key")
    return prior.statement["generation"] + 1, prior.digest


def cmd_sign(args) -> int:
    key = _load_private(Path(args.key))
    data = _load_yaml(Path(args.scope))
    audience = data.pop("audience", None) or args.audience
    if not audience:
        return _fail("scope.yaml needs `audience:` (Aether's engagement key fingerprint)")
    generation, parent = _previous(args.amends, key)
    statement = {
        "kind": core.KIND_SCOPE,
        "audience": core.normalize_fingerprint(audience),
        "issued_at": core.format_instant(datetime.now(timezone.utc)),
        "generation": generation,
        "parent": parent,
        "subject": core.validate_subject(data),
    }
    receipt = core.sign_statement(key, statement)
    out = Path(args.out or Path(args.scope).with_suffix("").name + ".receipt.json")
    if out.exists() and not args.force:
        return _fail(f"{out} already exists; pass --out or --force")
    out.write_text(json.dumps(receipt, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"signed {out}  generation {generation}  digest {core.receipt_digest(receipt)}")
    return 0


def cmd_revoke(args) -> int:
    key = _load_private(Path(args.key))
    statement = {
        "kind": core.KIND_REVOCATION,
        "audience": core.normalize_fingerprint(args.audience),
        "issued_at": core.format_instant(datetime.now(timezone.utc)),
        "subject": {"engagement_id": args.engagement_id, "reason": args.reason},
    }
    receipt = core.sign_statement(key, statement)
    Path(args.out).write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    print(f"revocation signed {args.out}  digest {core.receipt_digest(receipt)}")
    return 0


# --------------------------------------------------------------------------- show

def _render(subject: dict, header: list[str]) -> str:
    lines = header + [
        f"client       {subject['client']}   contact {subject['contact']}",
        f"engagement   {subject['engagement_id']}",
        f"valid        {subject['not_before']}  ->  {subject['expires_at']}",
        "repos        " + ("; ".join(f"{r['repo']} @ {', '.join(r['refs'])}" for r in subject["repos"]) or "none"),
        "hosts        " + (", ".join(subject["hosts"]) or "none"),
        "windows      " + "; ".join(f"{w['start']} -> {w['end']} {w['timezone']}" for w in subject["windows"]),
        "actions      " + ", ".join(subject["actions"]),
        "never        " + ("; ".join(", ".join(f"{k}={v}" for k, v in sorted(e.items()))
                                     for e in subject["exclusions"]) or "no exclusions"),
    ]
    return "\n".join(lines)


def cmd_show(args) -> int:
    path = Path(args.file)
    if path.suffix in (".yaml", ".yml"):
        data = _load_yaml(path)
        data.pop("audience", None)
        print(_render(core.validate_subject(data), ["UNSIGNED scope draft"]))
        return 0
    verified = core.verify_receipt(_read_json(path), kind=core.KIND_SCOPE)
    st = verified.statement
    print(_render(st["subject"], [
        f"scope receipt  generation {st['generation']}  signature OK",
        f"digest       {verified.digest}",
        f"signed by    {verified.issuer}",
        f"for          {st['audience']}",
    ]))
    return 0


# --------------------------------------------------------------------------- verify

def _pin(args, attr_key: str, attr_fp: str) -> str | None:
    if getattr(args, attr_key, None):
        return core.fingerprint(core.load_public_key(Path(getattr(args, attr_key)).read_bytes()))
    if getattr(args, attr_fp, None):
        return core.normalize_fingerprint(getattr(args, attr_fp))
    return None


def cmd_verify_receipt(args) -> int:
    trusted = _pin(args, "trusted_key", "issuer")
    if trusted is None:
        return _fail("pin the expected signer with --trusted-key PEM or --issuer FINGERPRINT")
    try:
        verified = core.verify_receipt(_read_json(Path(args.receipt)))
    except core.ReceiptError as exc:
        return _fail(str(exc))
    ok = True
    print(f"kind       {verified.kind}")
    print("signature  OK")
    print(f"digest     {verified.digest}")
    match = verified.issuer == trusted
    ok &= match
    print(f"issuer     {'matches pin' if match else 'DOES NOT MATCH pin'}  {verified.issuer}")
    if args.audience:
        aud = verified.statement["audience"] == core.normalize_fingerprint(args.audience)
        ok &= aud
        print(f"audience   {'matches' if aud else 'DOES NOT MATCH'}  {verified.statement['audience']}")
    if verified.kind == core.KIND_SCOPE:
        now = datetime.now(timezone.utc)
        expires = core.parse_instant(verified.statement["subject"]["expires_at"], "expires_at")
        live = now < expires
        ok &= live or args.allow_expired
        print(f"expiry     {'unexpired' if live else 'EXPIRED'}  {verified.statement['subject']['expires_at']}")
    return 0 if ok else 1


def _collect(paths: list[str]) -> list[dict]:
    files: list[Path] = []
    for raw in paths:
        p = Path(raw)
        files.extend(sorted(p.glob("*.json")) if p.is_dir() else [p])
    return [_read_json(f) for f in files]


def walk_chain(result: dict, scopes: list[dict], *, client: str, aether: str) -> list[core.Verified]:
    """Walk a result receipt back to generation 1 of the scope that authorized it."""
    head = core.verify_receipt(result, kind=core.KIND_RESULT)
    if head.issuer != aether:
        raise core.ReceiptError("result was not signed by the pinned Aether key")
    if head.statement["audience"] != client:
        raise core.ReceiptError("result was not addressed to the pinned client key")
    by_digest = {}
    for candidate in scopes:
        try:
            v = core.verify_receipt(candidate, kind=core.KIND_SCOPE)
        except core.ReceiptError:
            continue
        by_digest[v.digest] = v
    chain = [head]
    want = head.statement["subject"]["scope_digest"]
    engagement = head.statement["subject"]["engagement_id"]
    last_generation = None
    while want is not None:
        scope = by_digest.get(want)
        if scope is None:
            raise core.ReceiptError(f"no verifying scope receipt with digest {want}")
        if scope.issuer != client:
            raise core.ReceiptError(f"scope {want} was not signed by the pinned client key")
        if scope.statement["audience"] != aether:
            raise core.ReceiptError(f"scope {want} was not addressed to the pinned Aether key")
        if scope.statement["subject"]["engagement_id"] != engagement:
            raise core.ReceiptError(f"scope {want} belongs to another engagement")
        gen = scope.statement["generation"]
        if last_generation is not None and gen >= last_generation:
            raise core.ReceiptError("scope generations must strictly decrease toward the root")
        last_generation = gen
        chain.append(scope)
        want = scope.statement["parent"]
    return chain


def cmd_verify_chain(args) -> int:
    client = _pin(args, "client_key", "client")
    aether = _pin(args, "aether_key", "aether")
    if not client or not aether:
        return _fail("pin both keys: --client/--client-key and --aether/--aether-key")
    try:
        chain = walk_chain(_read_json(Path(args.result)), _collect(args.scopes),
                           client=client, aether=aether)
    except core.ReceiptError as exc:
        return _fail(str(exc))
    result = chain[0].statement["subject"]
    print(f"result   {chain[0].digest}  {result['action']} {result['outcome']} run {result['run_id']}")
    for link in chain[1:]:
        print(f"  <- scope generation {link.statement['generation']}  {link.digest}")
    print("chain OK: every link verifies and the root is generation 1")
    return 0


# --------------------------------------------------------------------------- entry points

def _guard(fn):
    def run(argv=None):
        if core is None:
            return _fail(f"missing dependency {_MISSING}; install with: "
                         "pip install cryptography PyYAML")
        try:
            return fn(argv)
        except ModuleNotFoundError as exc:
            return _fail(f"missing dependency {exc.name}; install with: pip install cryptography PyYAML")
        except (core.ReceiptError, OSError) as exc:
            return _fail(str(exc))
    return run


@_guard
def scope_main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="predator-scope",
                                     description="Sign the scope you authorize Aether to work inside.")
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("keygen", help="create your scope signing key")
    p.add_argument("--out", default=str(DEFAULT_KEY))
    p.set_defaults(fn=cmd_keygen)
    p = sub.add_parser("fingerprint", help="print a public key's fingerprint")
    p.add_argument("public_key")
    p.set_defaults(fn=cmd_fingerprint)
    p = sub.add_parser("sign", help="sign scope.yaml into a scope receipt")
    p.add_argument("scope")
    p.add_argument("--key", default=str(DEFAULT_KEY))
    p.add_argument("--audience", help="Aether's engagement key fingerprint (or set it in the YAML)")
    p.add_argument("--amends", help="the receipt this one amends")
    p.add_argument("--out")
    p.add_argument("--force", action="store_true")
    p.set_defaults(fn=cmd_sign)
    p = sub.add_parser("revoke", help="sign a revocation for an engagement")
    p.add_argument("engagement_id")
    p.add_argument("--reason", required=True)
    p.add_argument("--audience", required=True)
    p.add_argument("--key", default=str(DEFAULT_KEY))
    p.add_argument("--out", default="revocation.receipt.json")
    p.set_defaults(fn=cmd_revoke)
    p = sub.add_parser("show", help="print a scope (draft or receipt) on one screen")
    p.add_argument("file")
    p.set_defaults(fn=cmd_show)
    args = parser.parse_args(argv)
    return args.fn(args)


@_guard
def verify_main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="predator-scope-verify", description="Verify Aether receipts offline.")
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("receipt")
    p.add_argument("receipt")
    p.add_argument("--trusted-key")
    p.add_argument("--issuer")
    p.add_argument("--audience")
    p.add_argument("--allow-expired", action="store_true")
    p.set_defaults(fn=cmd_verify_receipt)
    p = sub.add_parser("chain")
    p.add_argument("result")
    p.add_argument("scopes", nargs="+", help="scope receipt files or directories")
    p.add_argument("--client")
    p.add_argument("--client-key")
    p.add_argument("--aether")
    p.add_argument("--aether-key")
    p.set_defaults(fn=cmd_verify_chain)
    args = parser.parse_args(argv)
    return args.fn(args)
