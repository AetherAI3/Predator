# SPDX-License-Identifier: MIT
"""Lane 32: run the whole predator-verify matrix on this host and write a signed evidence file.

    python tools/qualify/qualify_lane32.py [--node PATH ...] [--python PATH ...] [--signing-keys DIR]

Run from anywhere; paths are taken from this file's location. Every cell is one fixture or BLU4
case, through one implementation (core-js, core-py, pkg-js, pkg-py), on one runtime. Expected
answers come from the repository's own pinned cases; see
docs/research/preregistrations/LANE32_INDEPENDENT_QUALIFICATION/PREREG.md.

Exit status 0 means every defined cell passed. The evidence file is written either way.
"""
import argparse
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
import evidence_sig  # noqa: E402

FIXTURES = ROOT / "tools" / "verify-fixtures" / "set"
BLU4 = ROOT / "tools" / "blu4-vectors"
IMPLEMENTATIONS = {
    "core-js": ("node", ROOT / "tools" / "verify-core" / "predator-verify.mjs"),
    "pkg-js": ("node", ROOT / "packages" / "predator-verify.mjs"),
    "core-py": ("python", ROOT / "tools"),
    "pkg-py": ("python", ROOT / "packages" / "predator-verify-py"),
}
PY_ENTRY = {"core-py": "verify_core.cli", "pkg-py": "predator_verify.verify_core.cli"}
# The usage cases crosscheck.mjs runs without pinned output.
EXTRA = [
    ("usage-no-args", []),
    ("usage-unknown-command", ["inspect"]),
    ("usage-receipt-no-trust", ["receipt", "good/atlas-labeled.json"]),
    ("usage-both-trust-flags", ["receipt", "x", "--trusted", "a", "--trusted-key", "b"]),
    ("usage-repeated-flag", ["receipt", "x", "--trusted-key", "a", "--trusted-key", "b"]),
    ("usage-unknown-flag", ["receipt", "x", "--network"]),
    ("help", ["--help"]),
    ("version", ["--version"]),
]
TAMPER_REASON = "good/atlas-labeled.json FAIL | signature does not verify under any trusted key"
SUITE_TAGS = ("ed25519+ml-dsa-65", "legacy-ed25519", "ed25519")


def sha256_file(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def version_of(argv):
    try:
        proc = subprocess.run(argv, capture_output=True, timeout=60, check=False)
        return (proc.stdout or proc.stderr).decode(errors="replace").strip().splitlines()[0]
    except (OSError, subprocess.TimeoutExpired, IndexError) as exc:
        return f"unavailable: {exc}"


def invoke(impl, runtime, argv, cwd):
    kind, entry = IMPLEMENTATIONS[impl]
    if kind == "node":
        cmd = [runtime, str(entry), *argv]
    else:
        code = (f"import sys; sys.path.insert(0, {str(entry)!r}); from {PY_ENTRY[impl]} import main; "
                "sys.exit(main(sys.argv[1:]))")
        cmd = [runtime, "-I", "-c", code, *argv]
    env = {k: v for k, v in os.environ.items() if k not in ("PYTHONPATH", "NODE_OPTIONS")}
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    proc = subprocess.run(cmd, cwd=cwd, capture_output=True, timeout=180, env=env, check=False)
    return proc.returncode, proc.stdout, proc.stderr


def suite_of(stdout):
    text = stdout.decode("utf-8", errors="replace")
    for tag in SUITE_TAGS:
        if f"| {tag} |" in text:
            return tag
    return "none"


def layout_of(name, argv):
    if name.startswith(("usage", "help", "version")):
        return "usage"
    if argv and argv[0] == "blu4":
        return "blu4"
    return {"receipt": "receipt", "chain": "chain", "repo": "repo", "fixtures": "selftest"}.get(
        argv[0] if argv else "", "other")


def blu4_runs():
    spec = json.loads((BLU4 / "cases.json").read_text(encoding="utf-8"))
    runs = [("incident-chain", spec["chain"], 0, None),
            ("would-hold", ["valid/observation-edge.json", "valid/would-hold.json"], 0, None),
            ("operator-action", ["valid/action-operator.json"], 0, None),
            ("l0-route-observation", ["valid/observation-l0-route.json"], 0, None)]
    runs += [(c["name"], c["files"], 1, c["reason"]) for c in spec["cases"]]
    return runs


def run_matrix(nodes, pythons):
    impl_runtimes = [(impl, rt) for impl, (kind, _) in IMPLEMENTATIONS.items()
                     for rt in (nodes if kind == "node" else pythons)]
    cells = []

    def record(case, layout, argv, cwd, check, expected=None, only=None):
        outputs = {}
        for impl, rt in impl_runtimes:
            if only and impl not in only:
                continue
            started = time.perf_counter()
            try:
                code, out, err = invoke(impl, rt, argv, cwd)
                outputs[(impl, rt)] = (code, out, err)
            except (OSError, subprocess.TimeoutExpired) as exc:
                outputs[(impl, rt)] = (None, b"", str(exc).encode())
            outputs[(impl, rt)] += (round(time.perf_counter() - started, 3),)
        verdicts = {key: check(value[0], value[1]) for key, value in outputs.items()}
        # Every output that meets the check must also be byte-identical to every other one that does.
        answers = {outputs[key][:2] for key, (ok, _) in verdicts.items() if ok}
        for (impl, rt), (code, out, err, secs) in outputs.items():
            ok, why = verdicts[(impl, rt)]
            if ok and len(answers) > 1:
                ok, why = False, f"{len(answers)} different passing answers across implementations on this host"
            cells.append({"case": case, "layout": layout, "suite": suite_of(out), "implementation": impl,
                          "runtime": rt_label[rt], "status": "pass" if ok else "FAIL", "exit": code,
                          "expected_exit": expected,
                          "seconds": secs, "stdout_sha256": hashlib.sha256(out).hexdigest(),
                          **({} if ok else {"detail": why, "stdout": out.decode(errors="replace")[-600:],
                                            "stderr": err.decode(errors="replace")[-600:]})})

    # 1. Pinned fixture cases.
    for case in json.loads((FIXTURES / "cases.json").read_text(encoding="utf-8"))["cases"]:
        want = "".join(line + "\n" for line in case["out"]).encode("utf-8") if "out" in case else None

        def check(code, out, case=case, want=want):
            if code != case["exit"]:
                return False, f"exit {code}, pinned {case['exit']}"
            if want is not None and out != want:
                return False, "stdout differs from cases.json"
            return True, ""
        record(case["name"], layout_of(case["name"], case["argv"]), case["argv"], FIXTURES, check, case["exit"])

    # 2. Usage cases: no pinned stdout, so agreement across implementations is the check.
    for name, argv in EXTRA:
        record(name, "usage", argv, FIXTURES, lambda code, out: (code is not None, "did not run"))

    # 2b. The installed copies' built-in self-test. It also checks the vendored core digest, so it
    # runs on the packaged implementations only: the source shells print "NOT VENDORED" by design.
    record("selftest", "selftest", ["fixtures"], ROOT,
           lambda code, out: (code == 0 and out.endswith(b"Core digest MATCH\nVerdict PASS (fixture self-test)\n"),
                              f"exit {code}, self-test did not end in a vendored PASS"), 0, only=("pkg-js", "pkg-py"))

    # 3. Tamper: both shells must refuse with the same reason.
    with tempfile.TemporaryDirectory(prefix="lane32-tamper-") as tmp:
        copy = Path(tmp) / "set"
        shutil.copytree(FIXTURES, copy)
        target = copy / "good" / "atlas-labeled.json"
        target.write_bytes(target.read_bytes().replace(b"enable-audit-log/v1", b"enable-audit-log/v2"))
        record("tampered-fixture", "receipt",
               ["receipt", "good/atlas-labeled.json", "--trusted-key", "keys/fixture-a.pem"], copy,
               lambda code, out: (code == 1 and TAMPER_REASON.encode() in out, f"exit {code}, reason missing"), 1)

    # 4. BLU4 contract v1 vectors.
    trust = os.path.relpath(BLU4 / "trust.json", ROOT)
    for name, files, want, reason in blu4_runs():
        argv = ["blu4", "--trust", trust, *[os.path.relpath(BLU4 / f, ROOT) for f in files]]

        def check(code, out, want=want, reason=reason):
            if code != want:
                return False, f"exit {code}, expected {want}"
            lines = out.decode("utf-8", errors="replace").rstrip("\n").split("\n")
            if reason and not (len(lines) >= 2 and lines[-2].endswith(" FAIL | " + reason)):
                return False, f"expected reason {reason!r}"
            return True, ""
        record("blu4:" + name, "blu4", argv, ROOT, check, want)
    return cells


def blu4_manifest_cell():
    manifest = json.loads((BLU4 / "manifest.json").read_text(encoding="utf-8"))
    bad = [name for name, digest in manifest["files"].items()
           if "sha256:" + sha256_file(BLU4 / name) != digest]
    return {"case": "blu4:manifest", "layout": "blu4", "suite": "none", "implementation": "files",
            "runtime": "-", "status": "FAIL" if bad else "pass", **({"detail": f"digest differs: {bad}"} if bad else {})}


def git(*args):
    try:
        return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, timeout=30,
                              check=True).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return None


def os_label():
    return {"Linux": "linux", "Darwin": "macos", "Windows": "windows"}.get(platform.system(), platform.system().lower())


rt_label = {}


def main(argv=None):
    parser = argparse.ArgumentParser(description="Lane 32 qualification for predator-verify")
    parser.add_argument("--node", action="append", help="Node executable; repeat for several (default: node on PATH)")
    parser.add_argument("--python", action="append", help="Python executable; repeat (default: this one)")
    parser.add_argument("--signing-keys", type=Path, help="Folder with ed25519.pem and ml-dsa-65.pem; "
                        "without it a key set is made for this run and discarded")
    parser.add_argument("--out", type=Path, help="Evidence path (default evidence/lane32/predator-verify.<os>-<arch>.json)")
    args = parser.parse_args(argv)

    nodes = [str(Path(shutil.which(n) or n).resolve()) for n in (args.node or ["node"])]
    pythons = [str(Path(p).resolve()) for p in (args.python or [sys.executable])]
    for rt in nodes:
        rt_label[rt] = "node " + version_of([rt, "--version"]).lstrip("v")
    for rt in pythons:
        rt_label[rt] = version_of([rt, "--version"]).lower() + " / " + version_of(
            [rt, "-I", "-c", "import importlib.metadata as m\ntry: print('cryptography', m.version('cryptography'))\n"
             "except Exception: print('cryptography absent')"])

    keys = evidence_sig.load_keys(args.signing_keys) if args.signing_keys else evidence_sig.ephemeral_keys()
    started = time.time()
    cells = run_matrix(nodes, pythons) + [blu4_manifest_cell()]
    passed = sum(c["status"] == "pass" for c in cells)

    host = os_label()
    arch = platform.machine().lower().replace("amd64", "x86_64").replace("x64", "x86_64")
    status = git("status", "--porcelain", "--untracked-files=no")
    evidence = {
        "schema": "aether.lane32-qualification/v1",
        "repository": "AetherAi4/Predator",
        "subject": "predator-verify",
        "label": "MEASURED",
        "commit": git("rev-parse", "HEAD"),
        "worktree_clean": status == "" if status is not None else None,
        "started_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(started)),
        "seconds": round(time.time() - started, 1),
        "host": {"os": host, "arch": arch, "platform": platform.platform(), "release": platform.release(),
                 "node": platform.node() and hashlib.sha256(platform.node().encode()).hexdigest()[:12]},
        "runtimes": sorted(rt_label[r] for r in nodes + pythons),
        "implementations": {name: {"entry": str(path.relative_to(ROOT)).replace("\\", "/"),
                                   "sha256": sha256_file(path) if path.is_file() else None}
                            for name, (_, path) in IMPLEMENTATIONS.items()},
        "signer": {"key_kind": "provided" if args.signing_keys else "ephemeral",
                   "key_set_sha256": evidence_sig.public_fingerprint(keys)},
        "metric": {"os": host, "cells_defined": len(cells), "cells_passed": passed,
                   # A failed cell that accepted (exit 0) where the pinned answer is a refusal.
                   "fail_open": sum(c["status"] != "pass" and c.get("exit") == 0 and c.get("expected_exit")
                                    not in (None, 0) for c in cells)},
        "failures": [c for c in cells if c["status"] != "pass"],
        "cells": cells,
    }
    out = args.out or ROOT / "evidence" / "lane32" / f"predator-verify.{host}-{arch}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(evidence, indent=1, sort_keys=False) + "\n", encoding="utf-8", newline="\n")
    sig = evidence_sig.sign_file(out, keys, evidence["signer"]["key_kind"])
    evidence_sig.verify_file(out)
    print(f"{host}-{arch}: {passed}/{len(cells)} cells pass | runtimes: {', '.join(evidence['runtimes'])}")
    for c in evidence["failures"][:40]:
        print(f"  FAIL {c['case']} [{c['implementation']} / {c['runtime']}] {c.get('detail', '')}")
    print(f"evidence {out}\nsignature {sig}")
    return 0 if passed == len(cells) else 1


if __name__ == "__main__":
    sys.exit(main())
