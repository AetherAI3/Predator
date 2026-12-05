# Lane 32 — independent qualification of predator-verify: preregistration

Committed before any Lane 32 code on `lane32/independent-qualification`, base `main` @ `4cfcdae`. Nothing below changes after the first code commit except by an appended, dated amendment that says what changed and why.

## 1. Question

Do this week's `predator-verify` results (the cross-shell fixture set and the BLU4 contract v1 vectors) give the same bytes away from the one Linux workspace that produced them: on macOS and Windows, on more than one Node and Python release, and through the copies people actually install (`packages/`), not only the source in `tools/`?

## 2. What exists on 2026-12-04

- `tools/verify-release/crosscheck.mjs`: 55 fixture cases, 8 usage cases and one tamper case, Node shell against Python shell.
- `tools/blu4-vectors/crosscheck.mjs`: 4 valid runs and 13 refusal runs, both shells.
- `packages/predator-verify.mjs` and `packages/predator-verify-py/`: vendored copies, checked against the source by `tools/verify-release/check-packages.test.mjs`.
- `METRIC.md` records time to PASS on Linux only. The six-runner CI matrix in `.github/workflows/predator-verify.yml` never started: GitHub reported the account locked for billing. No macOS or Windows result exists.

## 3. Evidence labels

**MEASURED** (run by `tools/qualify/qualify_lane32.py` on the named host, signed evidence file is the record), **BUILT, NOT RUN**, **DESIGN**.

## 4. Matrix

One cell is one (case, implementation, runtime) on one operating system.

| Axis | Values |
| --- | --- |
| Suite | taken from each case's own output: `legacy-ed25519`, `ed25519`, `ed25519+ml-dsa-65`, or `none` for usage and structural refusals |
| Layout | the case group: `receipt`, `chain`, `repo`, `selftest`, `usage`, `blu4` |
| Engine | the runtime: each Node and each Python found on the host and passed to the script |
| Implementation | `core-js` (`tools/verify-core`), `core-py` (`tools/verify_core`), `pkg-js` (`packages/predator-verify.mjs`), `pkg-py` (`packages/predator-verify-py`) |
| Operating system | Linux, macOS, Windows |

JS implementations pair with each Node runtime; Python implementations with each Python runtime.

**Pass rule.** A cell passes when its exit code and stdout are byte-identical to the expected answer. For fixture cases the expected answer is the exit code and lines pinned in `tools/verify-fixtures/set/cases.json`. For the usage, tamper and BLU4 runs, which have no pinned stdout, it is the exit code and verdict or reason the existing cross-checks require, **and** stdout byte-identical to every other implementation on the same host. Output differing only by line ending is a failure: the shells promise identical bytes.

**ML-DSA-65.** Node needs 24.18 or newer and Python needs `cryptography` 50 or newer (or `dilithium-py`) to check a hybrid capability. A runtime without it is still run. Its hybrid cells are expected to fail closed with the runtime's own message, and they count as not passing. They are not dropped.

**Findings rule.** A failing cell is recorded and filed as a finding. No verifier code changes in this lane to turn a cell green.

## 5. Metric

Cells passing per operating system and in total. The denominator is every cell the matrix defines for the runtimes given, not the number that ran.

**Baseline before this lane:** Linux only, from `crosscheck.mjs` (64 checks) and `blu4-vectors/crosscheck.mjs` (17 runs), source shells only. macOS 0. Windows 0. Packaged copies are checked for drift from the source, but never run against the cases.

## 6. Evidence file

`evidence/lane32/predator-verify.<os>-<arch>.json` plus a detached hybrid signature (Ed25519 and ML-DSA-65, both required). It records the host, every runtime version, the commit, the SHA-256 of each implementation entry point, and every cell. A key generated on the spot proves the file has not changed since. It does not prove who ran it, and the file says which kind of key signed it.

## 7. Acceptance

1. Evidence files for Linux, macOS and Windows.
2. Every mismatch filed as a finding, not patched around.

## Amendments

**2026-12-05, self-test cells added on the packaged copies only.** Section 4 lists a `selftest` layout, but the first version of the script ran no self-test, because `cases.json` has none. The script now runs `predator-verify fixtures` through `pkg-js` and `pkg-py`. Pass = exit 0 and stdout ending in `Core digest MATCH` then `Verdict PASS (fixture self-test)`. The source shells are left out of these cells: by design they print `Core digest NOT VENDORED`, so they can never agree with the packaged copies. This adds cells. It removes none and loosens no pass rule.
