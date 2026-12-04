# Time to PASS, per runner

Cold install to a PASS on the published ATL4S apply receipt. Floor: under 60 s on every runner. Newest first.

| Date | Commit | Shell | Source | Runner | Seconds | Note |
| :--- | :--- | :--- | :--- | :--- | ---: | :--- |
| 2026-12-04 | 7aecea3 | js | tarball | linux-x64, node 22.23.5 | 0.55 | best of 3 (0.55–0.60); install 0.33, download 0.14, verify 0.04 |
| 2026-12-04 | 7aecea3 | js | tarball | linux-x64, node 24.23.0 | 0.61 | best of 3 (0.61–0.76) |
| 2026-12-04 | 7aecea3 | py | wheel | linux-x86_64, python 3.13.18 | 1.82 | best of 3 (1.82–2.25); pipx venv + install is ~90% of it |
| 2026-12-04 | 7aecea3 | py | wheel | linux-x86_64, python 3.10.20 | 1.76 | best of 3 (1.76–2.48) |

These four are from a Linux cloud workspace, not GitHub runners. The six-runner matrix in `.github/workflows/predator-verify.yml` (Linux, macOS, Windows) did not start on PR #78: GitHub reported the AetherAi4 account locked for billing. macOS and Windows numbers are still owed.

## Install from this repository (December 4, 2026)

Measured on one Linux workspace, local path standing in for the Git subdirectory install, so download time is not included.

| Path | Seconds to a PASS on the published apply receipt |
| :--- | ---: |
| Python 3.13: new venv, `pip install packages/predator-verify-py`, verify | 4.45 |
| Node 22: `node packages/predator-verify.mjs receipt ...` (file already downloaded) | 0.05 |
