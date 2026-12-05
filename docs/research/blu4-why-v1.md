# BLU4 why view and operator answers (Lane 55)

Status: **draft**. Two additions to [BLU4 contract v1](blu4-contract-v1.md), both additive: no existing object, vector or byte changes.

1. **Why.** `predator-verify blu4-why` takes the same files as `predator-verify blu4` and, once they verify, explains every hold and would-hold in them: which sensors said what and when, what was not cited, which sensor later took its report back, what the receiver did, and what operators answered.
2. **Answer.** `blu4.answer/v1` is a signed agree or disagree from an operator on one hold or would-hold. It is the record behind the would-hold agreement metric.

Each claim below has one label: **measured** (seen in a recorded run), **built-not-run** (the code exists and its tests pass, but it has not run in the setting named), or **design** (specified only).

## Answer — `blu4.answer/v1`

Signed by an operator. Ed25519, the same byte rules as every other contract v1 object: canonical JSON, the ASCII schema string, one NUL byte, the statement bytes, at most 32,768 bytes.

| Member | Type and bound |
| --- | --- |
| `schema` | `"blu4.answer/v1"` |
| `signer`, `signer_key_fingerprint` | the operator |
| `parent` | envelope digest of the hold or would-hold being answered; never `null` |
| `generation` | generation, strictly above the parent's |
| `incident_id`, `host_id`, `rule_id` | equal to the parent's |
| `answer` | `"agree"` or `"disagree"` |
| `at_ms` | time answered; not before the parent's `at_ms` |

`agree` means "this decision was right"; `disagree` means "it should not have held here". There is no free-text member, so an answer carries nothing an identifier cannot hold, and one tap is enough to make one.

An operator can change their mind by signing a new answer on the same decision with a higher generation. The **standing** answer per operator is the one with the highest generation; on a tie, the later `at_ms`; on a further tie, the higher envelope digest. The rule does not depend on file order, so every reader picks the same one. A decision's **operator verdict** is `agree` or `disagree` when every standing answer says so, `split` when they differ, and `none` when nobody has answered. **design**

### Chain rule addition

| Object | Allowed parent |
| --- | --- |
| answer | a hold or a would-hold |

An answer is never a parent. Nothing acts on an answer: no action, recovery or capability may cite one.

### Trust record addition

`blu4.trust/v1` gains a fourth role, `operator`: Ed25519 only, `plane` is `null`. An operator key may sign answers and nothing else, and no other role may sign an answer. Existing trust files stay valid; a verifier older than this page refuses a trust file that names an operator, rather than passing it. **design**

### Why a new kind and not a capability or an action

An answer is an opinion about a record, not an authority and not an effect. Making it a capability would put a two-signature, seven-day object behind a tap; making it an action would let it sit in the effect chain. A separate role keeps the person who judges decisions apart from the owner key that authorises them. If the owner prefers the opposite trade, this can move to contract v2 before anything depends on it. **design**

## The why view

```sh
node tools/verify-core/predator-verify.mjs blu4-why --trust tools/blu4-why-vectors/trust.json $(cat tools/blu4-why-vectors/chain.txt)
python -m tools.verify_core blu4-why --trust tools/blu4-why-vectors/trust.json $(cat tools/blu4-why-vectors/chain.txt)
```

It first runs exactly the `blu4` checks. If any object fails, it prints the same FAIL and explains nothing. A why view of an unverified chain would be a story, not a record.

It reads only the files it is given and the trust record. No receiver database, no clock, no network. Two people with the same files get the same bytes from either shell. **built-not-run** outside this branch's CI

For each hold and would-hold, in file order:

| Section | What it lists |
| --- | --- |
| Header | receiver, host, rule, incident and decision time |
| Evidence | every cited observation: plane, sensor, state, time, offset from the decision, digest; the parent is marked `trigger` |
| Not cited | for each sensor that reported on the same host and rule up to the decision and is not in the evidence, its latest such report |
| Withdrawn | for each cited `firing` observation, the first later `quiet` or `healthy` from the same sensor for the same host and rule, marked `withdrew before the decision` or `withdrew after the decision` |
| Effects | holds only: actions and recoveries that descend from it |
| Operator answers | every answer, marked `standing` or `superseded`, then the operator verdict |

A withdrawal is read from the chain, not declared: contract v1 has no retraction object, and a sensor takes a report back by reporting the opposite state on its own stream. A withdrawal before the decision means the receiver held on a report its sensor had already taken back, which is the case a person most needs to see.

The last lines give `Decisions N | with an operator answer N | agree N | disagree N | split N` and the verdict. A PASS says the records verify and the explanation follows from them. It says nothing about whether the traffic was an attack.

Times are UTC ISO 8601 with milliseconds. Offsets are whole milliseconds printed as seconds, so both shells print the same digits.

## Vectors

[`tools/blu4-why-vectors/`](../../tools/blu4-why-vectors/) holds a 14-object run with three decisions (a corroborated would-hold whose host sensor withdrew 40 s later and whose operator changed from agree to disagree; a single-plane would-hold whose only sensor had withdrawn 1 s before the decision; an unanswered hold), its golden why view, and one refusal per answer rule. `generate.mjs --check` rebuilds every file byte for byte, because Ed25519 is deterministic and every key is derived from its id. The keys are disposable fixtures. Never enroll them.

`crosscheck.mjs` runs both shells on every case and requires identical output. One more case explains the contract's own incident chain, including its action and recovery; its capability is ML-DSA-65, so it runs only where Node.js is 24.18 or newer.

Where it ran, for this branch: the Ed25519 cases in both shells on Linux, Node.js 22.23 and Python 3.13 (**measured**). The contract-incident golden came from the Python shell with `cryptography` 50; the Node shell has not produced it yet because ML-DSA-65 needs Node.js 24.18 (**built-not-run** until the CI Node 24 leg runs).

## Not covered yet

- The browser page (`packages/predator-verify-web`) is a separate port. It refuses `blu4.answer/v1` as an unsupported schema and has no why view yet.
- The PREDATOR-M receiver's would-holds still cite local observation records, not contract envelopes ([Lane 29 page, gap 3](https://github.com/AetherAi4/AETHER-PREDATOR-M/blob/main/docs/research/blu4-would-hold.md)), so a live why view needs observations arriving as envelopes first.

## Metric

Decisions with an operator answer, and time for a person to explain a decision from this view. **UNMEASURED.** The first comes straight from the summary line once real answers exist. The second needs people: hand someone one decision's why view and the question "why did it hold, and was it still true a minute later?", and time them to a correct answer. That protocol is a **design**; nobody has been timed.

AI assistance: Claude (Anthropic) wrote this page and the code behind it from the owner's Lane 55 brief, with Brandon Barrante as owner.
