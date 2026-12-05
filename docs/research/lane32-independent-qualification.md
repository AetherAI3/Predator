# Lane 32: independent qualification of predator-verify

Preregistration: [LANE32_INDEPENDENT_QUALIFICATION/PREREG.md](preregistrations/LANE32_INDEPENDENT_QUALIFICATION/PREREG.md). Every claim below carries one label: **MEASURED** (in a signed evidence file), **BUILT, NOT RUN**, or **DESIGN**.

## Run it

One script per host. It needs Python 3.10 or newer with `cryptography` 50 or newer (to sign the evidence), plus every Node and Python you want counted.

```sh
python tools/qualify/qualify_lane32.py --node node --python python
```

Pass `--node` and `--python` more than once to cover several runtimes. Pass `--signing-keys DIR` to sign with a key set you keep (`python tools/qualify/evidence_sig.py keygen DIR` makes one). Without it, the script makes a key set for the run and throws it away. Then the signature proves the file hasn't changed since the run, but not who ran it. The file says which kind of key signed it.

It writes `evidence/lane32/predator-verify.<os>-<arch>.json` and a `.sig.json` beside it. Check a file with:

```sh
python tools/qualify/evidence_sig.py verify evidence/lane32/predator-verify.linux-x86_64.json
```

## Results

| Host | Runtimes | Cells passing | Label |
| --- | --- | ---: | --- |
| Linux x86_64 (cloud workspace) | Node 22.23.5, Node 24.22.3, Python 3.11.18 + cryptography 41.0.7, Python 3.13.18 + cryptography 50.0.1 | 613 / 653 | MEASURED |
| Linux x86_64, checkout made with `core.autocrlf=true` | Node 24.22.3, Python 3.13.18 + cryptography 50.0.1 | 324 / 327 | MEASURED (stand-in for a Windows checkout, not Windows) |
| macOS | — | 0 | BUILT, NOT RUN: no macOS host reachable from this lane |
| Windows | — | 0 | BUILT, NOT RUN |

Every cell on Node 24 and Python 3.13 passes on a normal Linux checkout. All 40 failing cells on the first row belong to Node 22 or `cryptography` 41. Neither runtime has ML-DSA-65, so they cannot check the hybrid BLU4 capability. All 40 fail closed: `fail_open` is 0, so no runtime accepted anything the pinned answer refuses. Section 4 of the preregistration counts these as not passing.

## Findings

Each finding below is recorded and left unfixed, as the preregistration requires.

1. **Packaged self-test fails on a CRLF checkout.** MEASURED in the autocrlf simulation. Git for Windows defaults to `core.autocrlf=true`. With that setting, `predator-verify fixtures` from `packages/` prints `Core digest MISMATCH` and `Verdict FAIL` in both the Node and Python copies, and `sha256sum -c packages/SHA256SUMS.txt` fails. The cause: `.gitattributes` marks `tools/verify-core/**` and `tools/verify-release/**` `-text`, but not `packages/**`.
2. **BLU4 manifest pins break on a CRLF checkout.** MEASURED in the same simulation. `tools/blu4-vectors/cases.json`, `chain.txt` and `keys.json` are rewritten to CRLF, so three of the pinned SHA-256 values in `manifest.json` no longer match. The `windows-latest` leg of `predator-verify.yml` would fail its BLU4 step on this alone. `tools/blu4-vectors/**` is not in the `-text` list either.
3. **Two current runtimes cannot check a hybrid capability.** MEASURED, by design. Node 22 and `cryptography` before 50 have no ML-DSA-65. Both refuse closed, with their own message. `packages/README.md` says "Node 22 or newer". That's true for v1 receipts, but a BLU4 capability needs Node 24.18 or newer.

Findings 1 and 2 were simulated on Linux. A real Windows run either confirms them or shows something else.
