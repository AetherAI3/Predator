# Lane 34 — verify in a browser: preregistration

Committed before any page, port or vendored code on `feat/predator-verify-web`. Nothing below changes after the first
code commit except by an appended, dated amendment that says what changed and why.

## 1. Question

Can one self-contained HTML file, opened from disk with no network, no install and no server, give the same verdict as
the Node and Python `predator-verify` shells on every existing fixture, and get a first-time reader from opening the
file to a verdict fast enough that it beats installing anything?

## 2. What exists on 2026-12-04

| Thing | Pin | What it is |
| --- | --- | --- |
| `tools/verify-core/predator-verify.mjs` | `main` @ `4cfcdae` | Node shell: `receipt`, `chain`, `repo`, `blu4`, `fixtures`. |
| `tools/verify_core/` | `main` @ `4cfcdae` | Python shell, same rules, byte-identical output. |
| `tools/verify-fixtures/set/cases.json` | `main` @ `4cfcdae` | 55 cases with exact expected output and exit code. |
| `tools/blu4-vectors/` | `main` @ `4cfcdae` | BLU4 contract v1 vectors: one incident chain, three standalone runs, 13 refusals. |
| `packages/SHA256SUMS.txt` | `main` @ `4cfcdae` | Checksum of the single-file Node verifier. |

No browser path exists. A reader without Node 22 or Python 3.10 cannot check a receipt today.

## 3. Decisions fixed before code

1. **A port, not a new verifier.** The page runs the same rules as `SPEC.md`, written for the browser, and must print the
   same lines the shells print for the same inputs. Rules are not changed in this lane.
2. **Ed25519 through WebCrypto.** The page uses the browser's own `crypto.subtle` Ed25519. The S-below-order and
   canonical-key checks the shells do before verifying are done in the page too.
3. **ML-DSA-65 through one vendored pure-JavaScript implementation**, pinned to an exact version, with the SHA-256 of
   the vendored bytes recorded and checked by the build. The README says it is a third implementation and that we have
   not audited it.
4. **No network by construction.** A Content-Security-Policy in the file forbids every fetch, connection, frame, form,
   worker and external script, style, font or image. Inline script and style are allowed only by their SHA-256.
5. **One file, published by checksum.** The built page's SHA-256 goes in `packages/SHA256SUMS.txt` beside the Node file.
6. **Unknown means refused.** Anything the page does not recognise is shown as a failure with a reason, never as a pass.

## 4. Hill-climb metric

Seconds from opening the file to a verdict, for someone who has never used it.

**How it is read:** the page shows, next to every verdict, the seconds since it was opened (`performance.now()`, kept in
the page, sent nowhere). A scripted first-time run (open, drop the published ATL4S apply receipt with its key, follow
whatever the page asks) gives the machine floor. A timed run by a person who has never seen the page gives the number
that counts.

**Baseline:** no browser path, so for a reader without Node or Python the baseline is an install. The measured install
paths are 0.55 s (Node 22, tarball) and 1.82 s (Python wheel) on a machine that already has the runtime, and 4.45 s for
a fresh Python venv (`tools/verify-release/METRIC.md`). Human time has never been measured.

**Floor to ship:** under 60 s for the scripted run and for the first human run, the same floor as time-to-PASS.

## 5. Acceptance

1. All 55 cases in `tools/verify-fixtures/set/cases.json` give the same output lines and exit code in the page as the
   expected record, which both shells already match in CI, run headless in Chromium and in Firefox.
2. Every BLU4 vector run in `tools/blu4-vectors/crosscheck.mjs` gives the same output in the page as the Python shell.
3. A test proves the page makes zero network requests: while opening, dropping files and running the self-test.
4. A test proves an unknown receipt type is refused and never shown as a pass.

## 6. Out of scope

Hosting the page on a website, signing anything, accepting private keys.

## 7. Labels and rules

Claims carry **measured**, **built-not-run** or **design**. DCO sign-off as Brandon Barrante
<aetherai@aethersystems.net>. AI assistance disclosed in commits and PRs. Draft PR, no merge.

AI assistance: Claude (Anthropic) drafted this preregistration from the owner's lane brief.
