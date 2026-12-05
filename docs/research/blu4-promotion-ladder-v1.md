# BLU4 promotion ladder v1

Status: **draft**. A rule on a BLU4 receiver sits on one of three rungs: **observe**, **would-hold** or **hold**. This page fixes the three records that move a rule between them, so the receiver and the public verifier agree on when a rule may enforce. The receiver side lives in AETHER-PREDATOR-M (Lane 47). Every claim carries one label: **measured** (seen in a recorded run), **built-not-run** (the code exists and its tests pass, but it has not run in the setting named) or **design** (specified only).

## Rules that never bend

- A rule moves up one rung at a time, and only on a record the owner signed with both Ed25519 and ML-DSA-65. Nothing promotes itself.
- The thresholds a promotion is judged against are signed before the promotion is made. A promotion whose policy is dated at or after the promotion is refused.
- One false hold while a rule is at **hold** moves it back to **would-hold**. The receiver signs that demotion on its own, straight away, and the record names the hold and the operator verdict that found it false.
- No code path enforces a rule whose newest ladder record is anything other than a valid promotion to **hold**.

## Relation to contract v1

These are three new kinds added beside the six in [BLU4 contract v1](blu4-contract-v1.md). The six are unchanged, byte for byte, and so are their vectors. The new kinds reuse every v1 byte rule as written there: canonical JSON, the 32,768-byte envelope bound, the schema + NUL + statement signed message, the schema string as the ML-DSA-65 context, base64url spelling, the `blu4.key-pair/v1` fingerprint, and the `blu4.trust/v1` trust record. **design**

| Record | Schema | Signed by | Signatures |
| --- | --- | --- | --- |
| Promotion policy | `blu4.promotion-policy/v1` | the owner | Ed25519 and ML-DSA-65, both required |
| Promotion | `blu4.promotion/v1` | the owner | Ed25519 and ML-DSA-65, both required |
| Demotion | `blu4.demotion/v1` | the receiver | Ed25519 |

Promotions are owner authority, like a capability, so they are hybrid. A demotion only ever takes authority away, so the receiver signs it alone and needs no human in the loop. That is the point: falling back must not wait for anyone.

A promotion to **hold** does not replace the capability. A hold-triggered action still needs a valid `blu4.capability/v1`, exactly as in v1. The ladder says whether the rule may enforce at all; the capability says what it may touch.

## Promotion policy — `blu4.promotion-policy/v1`

The thresholds, written down and signed before any rule is promoted under them.

| Member | Type and bound |
| --- | --- |
| `schema` | `"blu4.promotion-policy/v1"` |
| `issuer`, `issuer_key_fingerprint` | the owner |
| `audience` | identifier: the receiver this policy is for |
| `policy_id` | identifier |
| `written_at_ms` | time the owner wrote the thresholds |
| `min_would_hold_days` | integer, 1 or more: whole days the rule must have spent at would-hold |
| `min_operator_decided` | integer, 1 or more: operator decisions on its would-holds, agreed plus disagreed |
| `min_agreement_ppm` | integer, 0 through 1,000,000: least share of those decisions that agreed, in parts per million |
| `parent` | `null`, or an earlier policy from the same issuer for the same audience |
| `generation` | generation |

The thresholds apply to the step from would-hold to hold. The step from observe to would-hold needs only a replay report, because nothing can have been observed at would-hold yet. Shares are in parts per million because contract integers only: 95% is `950000`.

## Promotion — `blu4.promotion/v1`

| Member | Type and bound |
| --- | --- |
| `schema` | `"blu4.promotion/v1"` |
| `issuer`, `issuer_key_fingerprint` | the owner |
| `audience` | identifier: the receiver |
| `rule_id` | identifier |
| `rule_digest` | digest of the exact rule definition. An edited rule is a new rule and starts at observe. |
| `from_rung`, `to_rung` | `"observe"` → `"would-hold"`, or `"would-hold"` → `"hold"`. Nothing else. |
| `policy` | digest of the policy envelope it is judged against |
| `replay_report` | digest of the offline replay report the step rests on ([replay recording v1](blu4-replay-recording-v1.md)) |
| `would_hold_report` | `null` for a step to would-hold; for a step to hold, digest of the receiver's would-hold report |
| `would_hold_days` | integer; 0 for a step to would-hold |
| `operator_agreed`, `operator_disagreed` | integers; 0 for a step to would-hold |
| `parent` | `null` for the first step (from observe), otherwise the rule's previous promotion or demotion |
| `generation` | generation |
| `at_ms` | time signed |

A verifier refuses a promotion to hold unless all of these hold:

1. Its `policy` is an earlier policy in the run, from the same owner, for the same receiver, with `written_at_ms` strictly before `at_ms`.
2. `would_hold_days` is no more than the whole days between the parent's `at_ms` (when the rule last entered would-hold) and this `at_ms`. A promotion cannot claim more time than passed.
3. `would_hold_days` ≥ `min_would_hold_days`.
4. `operator_agreed + operator_disagreed` ≥ `min_operator_decided`.
5. `operator_agreed × 1,000,000` ≥ `min_agreement_ppm × (operator_agreed + operator_disagreed)`.

The public verifier can check rule 2 from the records alone. It cannot open the replay or would-hold reports, which stay with the receiver, so it checks the numbers the owner signed against the thresholds the owner signed. The receiver recomputes those numbers from its own would-hold records before it accepts a promotion (see below).

## Demotion — `blu4.demotion/v1`

| Member | Type and bound |
| --- | --- |
| `schema` | `"blu4.demotion/v1"` |
| `signer`, `signer_key_fingerprint` | the receiver |
| `parent` | the promotion to hold that it reverses |
| `generation` | generation |
| `rule_id`, `rule_digest` | equal to the parent's |
| `from_rung`, `to_rung` | `"hold"` and `"would-hold"` |
| `reason` | `"FALSE_HOLD"` |
| `false_hold` | digest of the `blu4.hold/v1` envelope that was false |
| `verdict` | digest of the operator's verdict record that found it false |
| `at_ms` | time signed |

A verifier refuses a demotion unless its parent is a promotion to hold for the same rule and for this receiver, and `false_hold` is an earlier `blu4.hold/v1` in the run, signed by the same receiver, for the same `rule_id`, dated no earlier than the promotion and no later than the demotion. The verdict stays with the receiver; only its digest is public.

After a demotion the rule is back at would-hold. Going up again needs a new promotion whose parent is the demotion, so its `would_hold_days` count from the demotion, not from the first time round.

## The ladder rule

| Record | Allowed parent |
| --- | --- |
| promotion policy | `null`, or a policy from the same issuer and audience |
| promotion | `null` only when `from_rung` is `"observe"`; otherwise a promotion or demotion |
| demotion | a promotion to hold |

Along one rule's ladder, `rule_id`, `rule_digest` and the receiver stay the same, `generation` rises, `at_ms` never goes back, and each record's `from_rung` is the rung its parent left the rule on.

## Vectors and verifier

[`tools/blu4-promotion-vectors/`](../../tools/blu4-promotion-vectors/) holds one full ladder (policy → would-hold → hold → the v1 hold → demotion → hold again) and one refusal per rule, 14 in all. [`manifest.json`](../../tools/blu4-promotion-vectors/manifest.json) pins every file. They use the contract v1 fixture keys and trust file, and reuse the v1 hold and its two observations byte for byte, so the demotion names a hold other repositories already hold. Never enroll the fixture keys.

`predator-verify blu4 --trust TRUST FILE…` checks the new kinds with the same command and trust file as v1, oldest first. To run every vector through both shells:

~~~sh
node tools/blu4-promotion-vectors/crosscheck.mjs --python python3
~~~

A PASS on ladder records means every signature verified under the trusted keys, every step followed the ladder rule, and every promotion to hold met the thresholds its owner signed earlier. The verdict line still reads "capability scope" because it is shared with v1. A PASS says nothing about whether the thresholds were wise.

| Where | What ran | Label |
| --- | --- | --- |
| Python shell, Linux, Python 3.13, cryptography 50.0.1 | full ladder PASS and all 14 refusals as expected | **measured** in this branch's sandbox |
| Node shell, Linux, Node.js 22 | all 15 runs give output identical to Python with only the ML-DSA-65 check stubbed out, because Node 22 has no ML-DSA-65 | **measured**, with that stub |
| Node shell with real ML-DSA-65 (Node.js 24.18+) | the CI step above | **built-not-run** until the Node 24 leg runs |
| Browser page | does not know these kinds yet and refuses them as unknown | **design** |

## Where it is used

| Repository | Role | Status |
| --- | --- | --- |
| Predator | this page, vectors, `predator-verify` | **built-not-run** outside this branch |
| AETHER-PREDATOR-M | receiver: ladder ledger, enforcement gate, automatic demotion, metric report | **built-not-run** on an enrolled receiver |

One [end-to-end rehearsal](blu4-promotion-ladder-e2e/README.md) took records written by the PREDATOR-M ledger (policy, two promotions, a two-plane hold, the demotion) through the Python shell to a PASS. **measured**, with fixture would-hold records rather than a guest run.

AI assistance: Claude (Anthropic) drafted this page, the vectors and the verifier changes from the owner's Lane 47 brief.
