# Lane 23 — one BLU4 contract, stand-ins removed: preregistration

Committed before any contract, vector or verifier code on `feat/blu4-contract-v1`. Nothing below changes after the
first code commit except by an appended, dated amendment that says what changed and why.

## 1. Question

Can five BLU4 objects (`blu4.observation/v1`, `blu4.would-hold/v1` with `blu4.hold/v1`, `blu4.capability/v1`,
`blu4.action/v1`, `blu4.recovery/v1`) share one written byte contract and one pinned vector set that every producer
and consumer uses unchanged, with no stand-in left in any of the four repositories?

## 2. What exists on 2026-12-04

| Repository | Pin | What it holds |
| --- | --- | --- |
| `AetherAi4/Predator` | `main` @ `ff6ac8c` | Merged ATL4S v2 hybrid receipt contract; `predator-verify` in Node and Python. |
| `AetherAi4/AETHER-PREDATOR-M` | `feat/blu4-safe-mode` @ `fb6c5b63` (PR #550) | Receiver safe mode with capability, observation and receipt-chain stand-ins, each marked in capitals as a stand-in. |
| `AetherAi4/AETHER-PREDATOR-M` | `feat/blu4-capability-envelope` @ `ce68bbc5` (PR #549) | Lane 8 capability statement candidate, unsigned, waiting on a hybrid envelope. |
| `AetherAi4/AETHER-SCRAMBLER` | `feat/blu4-safe-mode` @ `818a2cf` (PR #3) | Safe-mode cutover handler; its preregistration marks the same stand-ins. |
| `AetherAi4/AntiFlock` | `feat/blu4-real-telemetry-l0` @ `3b39cb5` (PR #138) | Enrolled L0 route/host/app observations, the only real signed observation producer. |

The brief names an edge sensor branch with `edge/observation.py` and `edge/holdpath.py`. Those files exist on no branch
of the four repositories. The owner chose (2026-12-04) to make the AntiFlock L0 producer emit `blu4.observation/v1`.

## 3. Decisions fixed before code

1. **Reuse, do not invent.** Canonical JSON, input limit, signed message (`schema`, NUL, canonical statement), the
   base64url rule, the ML-DSA-65 context and the key-pair fingerprint construction are taken from the merged ATL4S v2
   contract (`docs/research/atlas-receipt-v2.md`). Only the domain strings and member tables are new.
2. **Capability base.** The owner chose PR #549's statement fields (issuer, audience, exact action/target scope,
   host and token budgets, independent-plane floor, revocation ID). The safe-mode stand-in becomes an adapter.
   A `rotate_route` target names the safe-mode profile by its digest.
3. **Signature profile.** The owner chose: `blu4.capability/v1` is hybrid (Ed25519 and ML-DSA-65, both required).
   The other four objects are Ed25519 only in v1.
4. **One chain rule for all five.** `parent` is the SHA-256 of the previous canonical signed envelope, `generation`
   strictly rises along parent links, a root has `parent: null`.
5. **One verifier.** `predator-verify` gains the BLU4 kinds in both shells. No third verifier.
6. **No new receipt families.** Review and alert stay receiver-local journal events, not wire objects. Revocation
   stays receiver-local by `revocation_id` in v1; a signed revocation statement is out of scope for this lane.

## 4. Hill-climb metric

Stand-in markers remaining across the four repositories, counted by `tools/blu4-vectors/count_provisional.py`
(the capitalised stand-in label standing alone as a word; the script holds the exact pattern).

**Baseline, counted before any change:** 16 (Predator `main` 0; PREDATOR-M `feat/blu4-safe-mode` 13;
Scrambler `feat/blu4-safe-mode` 3; AntiFlock `feat/blu4-real-telemetry-l0` 0).

**Floor to ship:** 0.

## 5. Acceptance

1. `docs/research/blu4-contract-v1.md` opened as a draft PR.
2. `tools/blu4-vectors/` verifies in both `predator-verify` shells with byte-identical output and exit code, for the
   valid set, the incident chain and every refusal file.
3. Zero stand-in markers by the script above.
4. PREDATOR-M safe-mode, Scrambler safe-mode and AntiFlock L0 suites green against the contract, with test intent
   unchanged (the ten safe-mode tests keep their assertions about effects, refusals and receipts).
5. A conformance test in each repository loads the vectors pinned to a recorded Predator commit and fails on any
   byte difference in what that repository produces or accepts.
6. One end-to-end run: a real AntiFlock L0 observation produced by the agent code, admitted by the receiver, driving a
   hold, a safe-mode action and a recovery, and the resulting chain accepted by the public verifier.

## 6. Labels

Every claim in the contract and lane documents carries one of: **measured** (observed in a recorded run),
**built-not-run** (code exists and its tests pass, but it has not run in the setting the claim names), or
**design** (specified, not implemented).

## 7. Rules

DCO sign-off as Brandon Barrante <aetherai@aethersystems.net>. AI assistance disclosed in commits and PRs. Draft PRs,
no merge. The merged ATL4S v2 contract is not changed.

AI assistance: Claude (Anthropic) drafted this preregistration from the owner's lane brief and answers.

## Amendment, 2026-12-04

The metric's own documents used the counted word, so the counter counted them. Sections 2, 4 and 5 were reworded in
place to name the label without spelling it, and the script splits its pattern. The metric, baseline (16) and floor (0)
are unchanged. The original wording is in this file's history at `366d5c5`.
