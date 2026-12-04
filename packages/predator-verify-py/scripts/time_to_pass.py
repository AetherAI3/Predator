# SPDX-License-Identifier: MIT
"""Hill-climb metric: seconds from a fresh machine to a PASS on the published
ATL4S apply receipt. Times a cold pipx install (empty pipx home, pip cache
off), the download of the receipt and its key, and the verify run. This
script uses the network; the verifier it installs never does.

    python scripts/time_to_pass.py --install dist/aether_predator_verify-0.1.0rc1-py3-none-any.whl
    python scripts/time_to_pass.py --install aether-predator-verify==0.1.0rc1
"""
import argparse
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

ap = argparse.ArgumentParser()
ap.add_argument("--install", required=True)
ap.add_argument("--ref", default="main")
ap.add_argument("--floor", type=float, default=60.0)
ap.add_argument("--label", default="")
args = ap.parse_args()

spec = args.install
if os.path.exists(spec):
    spec = os.path.abspath(spec)
win = sys.platform == "win32"
base = tempfile.mkdtemp(prefix="ttp-py-")
env = dict(os.environ, PIPX_HOME=os.path.join(base, "pipx"), PIPX_BIN_DIR=os.path.join(base, "bin"),
           PIP_NO_CACHE_DIR="1", PIP_DISABLE_PIP_VERSION_CHECK="1")
pipx = shutil.which("pipx")
if pipx is None:
    sys.exit("pipx not found on PATH")

t0 = time.perf_counter()
r = subprocess.run([pipx, "install", "--python", sys.executable, spec], env=env, capture_output=True, text=True)
if r.returncode != 0:
    sys.exit("install failed:\n" + r.stdout + r.stderr)
t1 = time.perf_counter()
raw = "https://raw.githubusercontent.com/AetherAi4/Predator/" + args.ref + "/docs/research/atlas-delivery-evidence/"
for name in ("apply.json", "client-public.pem"):
    with urllib.request.urlopen(raw + name, timeout=30) as resp, open(os.path.join(base, name), "wb") as fh:
        fh.write(resp.read())
t2 = time.perf_counter()
exe = os.path.join(base, "bin", "predator-verify" + (".exe" if win else ""))
v = subprocess.run([exe, "receipt", "apply.json", "--trusted-key", "client-public.pem", "--legacy-ed25519", "--offline"],
                   cwd=base, env=env, capture_output=True, text=True)
t3 = time.perf_counter()
shutil.rmtree(base, ignore_errors=True)

passed = v.returncode == 0 and re.search(r"apply\.json PASS \|", v.stdout) is not None
result = {
    "shell": "py", "label": args.label, "runtime": "python " + platform.python_version(),
    "os": sys.platform + "-" + platform.machine().lower(), "source": spec,
    "seconds": round(t3 - t0, 2), "install_seconds": round(t1 - t0, 2),
    "download_seconds": round(t2 - t1, 2), "verify_seconds": round(t3 - t2, 2), "passed": passed,
    "commit": os.environ.get("GITHUB_SHA"),
}
print(v.stdout.strip())
print(json.dumps(result))
summary = os.environ.get("GITHUB_STEP_SUMMARY")
if summary:
    with open(summary, "a", encoding="utf-8") as fh:
        fh.write("| py | %s | %s | %s s | install %s s, download %s s, verify %s s | %s |\n" % (
            result["runtime"], result["os"], result["seconds"], result["install_seconds"],
            result["download_seconds"], result["verify_seconds"], "PASS" if passed else "FAIL"))
if not passed:
    sys.exit("verify did not PASS:\n" + v.stdout + v.stderr)
if result["seconds"] >= args.floor:
    sys.exit("time to PASS %.2f s is over the %.0f s floor" % (result["seconds"], args.floor))
