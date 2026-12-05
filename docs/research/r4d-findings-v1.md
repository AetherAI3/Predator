# R4D findings, regression checks and the pre-deploy gate (v1)

Status: **draft**. These are the formats R4D uses on the everyday path: a finding a person can act on, a
regression set that keeps every fixed finding checked, a signed pass or refuse for a release, and a waiver a
person signs to let a release ship with a known open finding. The code lives in AETHER-PREDATOR-M (Lane 50 and
Lane 61, `predator/gen4_defense/purple_range`). Every claim carries one label:
**measured**, **built-not-run** or **design**.

## Rules that never bend

- Every run names the `engagement.scope/v1` receipt that authorises it, targets only hosts that receipt lists,
  and only inside its window. Outside that, nothing starts.
- A check is a preregistered development chain of the purple range, run unchanged. No attack technique is
  added. Held-out chains are never checks: they run only in the scoreboard run.
- A check is judged from the **target's own access log** for the attack window, never from the attack script's
  opinion of its success.
- A run that can't say (script failed, void step records, no target traffic, guest-only evidence) is
  `UNDETERMINED`. It is never read as a pass.
- Nothing here runs against production.
- A release ships with a known open finding only when a person signed a waiver for it, with an owner, a reason
  and an expiry. No waiver refuses. An expired waiver refuses. A returned finding is never waivable in the
  release it returned in.

## Byte rules

All the records below use the purple range rules: canonical JSON (members sorted, no insignificant whitespace,
ASCII only, integers only), digests are `sha256:` and lowercase hex of the canonical bytes. None is signed
directly. Its digest goes into a `predator.chain-link/v1` statement signed with Ed25519, exactly as for range
results, so `predator-verify chain` (and `receipt`) checks every signature offline. predator-verify checks the
signature and the chain; it does not know these schemas. The record rules below are checked by AETHER-PREDATOR-M
(`finding-verify`, `gate-verify`, and the regression set loader).

## `r4d.check-evidence/v1`

One check run. Linked last in the run's own chain `r4d-check/<run_id>`, after the Lane 45 step records and the
range result.

| Member | Value |
| --- | --- |
| `check_id`, `chain_id` | the check and the preregistered chain it runs |
| `run_id` | `check-` and 12 hex |
| `target` | `range_id`, `address`, `guest_id` |
| `range_digest`, `service_digest`, `attack_script_digest` | what ran, against which build of the target |
| `scope_receipt_digest` | the receipt that admitted the run |
| `evidence_label` | `CONTROLLED` (loopback) or `OBSERVED` (guest) |
| `result_digest`, `step_record_digests` | the range result and its Lane 45 step records |
| `window_ms` | end of the first benign phase to start of the second, on the run clock |
| `target_log_digest`, `target_log_lines`, `matched` | the target's log for the window, and the lines that prove the exposure |
| `outcome`, `reasons` | `CONFIRMED`, `NOT_CONFIRMED` or `UNDETERMINED`, and why when undetermined |
| `command` | the exact command line that produced this run |

## `r4d.finding/v1`

What a person acts on. Its own one-link chain `r4d-finding/<finding_id>` (`seq` 0, `prev` null).

| Member | Value |
| --- | --- |
| `finding_id` | `f-` and the first 16 hex of the digest of `[type, target, evidence_digest]` |
| `type`, `exposed` | the check id and what it shows is exposed |
| `target` | `range_id`, `address`, `guest_id` |
| `confirmed_by` | `check_id`, `chain_id`, `run_id`, `evidence_digest`, `evidence_label`, `service_digest`, `scope_receipt_digest` |
| `fix` | the exact change that closes it |
| `retest_command` | the `command` of the cited evidence, character for character |
| `issued_at` | UTC, `YYYY-MM-DDTHH:MM:SSZ` |
| `returned_from` | `null`, or `{finding_id, finding_digest}` of the fixed finding this is a return of |

A finding is rendered only from `CONFIRMED` evidence. **A finding with no re-test command cannot be issued.**
Because the re-test command is the command that produced the evidence, running it unchanged repeats the
confirmation.

## `r4d.regression-event/v1`

One set per target, one chain per set: `r4d-regression/<range_id>@<address>`, subjects `event/<seq>`. Every event
carries `set`, `seq`, `at` and `kind`:

| `kind` | Adds |
| --- | --- |
| `open` | `target`, `signer` (raw Ed25519 public key, hex), `standing_scope` (`receipt_digest`, `engagement_id`, `expires_at`) |
| `add` | `check_id`, `finding_id`, `finding_digest`, `fix_evidence_digest`, `retest_command` |
| `returned` | `check_id`, `finding_id`, `finding_digest`, `original_finding_id`, `evidence_digest` |
| `returned` (optional) | `release`: the release name, when the gate found the return |
| `retire` | `check_id`, `reason` (non-empty) |
| `rescope` | `standing_scope`, `replaces` (the `receipt_digest` of the scope standing until now) |

A reader refuses the whole set when any event is out of sequence, not signed by the `open` signer, not bound
into the chain, or breaks its kind's rules. A finding is `add`ed only after its check comes back
`NOT_CONFIRMED`. A set runs only under its standing scope, against its own target, while that scope admits it.
A `rescope` whose `replaces` is not the scope standing at that point breaks the set. `regress-rescope` writes one
only when the new receipt verifies under the pinned scope key and admits the set's target now.

A returned finding can be marked fixed again (`finding-fixed` on the returned record) once its check stops
confirming; that appends a new `add` naming it.

## `r4d.waiver/v1`

A person accepting one known open finding for a while. Its own one-link chain `r4d-waiver/<waiver_id>`, signed by
the owner's key. The gate takes that key pinned on its command line (`--waiver-key`), as it takes the scope key.

| Member | Value |
| --- | --- |
| `waiver_id` | `w-` and the first 16 hex of the digest of `[finding_id, owner, issued_at, expires_at, signer]` |
| `finding_id`, `finding_digest` | the issued `r4d.finding/v1` it covers |
| `check_id`, `target` | the finding's check, and `range_id` and `address` of its target |
| `owner` | who accepts the risk (non-empty) |
| `reason` | why (non-empty) |
| `issued_at`, `expires_at` | UTC instants; `expires_at` is after `issued_at` |
| `signer` | raw Ed25519 public key of the owner, hex |

`waiver-sign` signs one only for a finding that verifies under the range key, and **refuses when the owner key is
the range key**: the automation that found it cannot accept it.

## `r4d.gate-verdict/v2`

The answer to a release pipeline. Its own one-link chain `r4d-gate/<gate_id>`. v2 is v1 plus waivers; a v1
verdict still verifies under the v1 rules below.

| Member | Value |
| --- | --- |
| `gate_id`, `started_at`, `duration_ms` | which gate, when, how long |
| `verdict` | `PASS` or `REFUSE` |
| `changed` | the components the pipeline named, sorted |
| `target`, `scope_receipt_digest` | the staging target and the receipt that admitted it |
| `regression_set` | `null` or `{chain_id, head}` of the set it used |
| `release` | the release name the pipeline gave, or `null` (v2) |
| `checks` | every selected check: `check_id`, `source` (`regression` or `preregistered`), `outcome` (or `NOT_RUN`), `run_id`, `evidence_digest`, `returned_finding`, and in v2 `waiver` (`null` or a `waiver_id`) |
| `waived` | v2: one entry per applied waiver: `check_id`, `waiver_id`, `waiver_digest`, `finding_id`, `owner`, `reason`, `expires_at` |
| `reasons` | why it refused; empty on a pass |
| `uncovered_components` | changed components no check touches |

`checks` must be exactly the checks the changed components select. `PASS` needs every one `NOT_CONFIRMED`, or
`CONFIRMED` under a named waiver, with its evidence digest and no reasons. `REFUSE` needs at least one reason. When the gate can't run (no staging
target in scope, closed window, wrong standing scope, set bound to another target, unknown component) it still
signs a `REFUSE`, with the checks it would have run as `NOT_RUN`. **The gate never skips.**

A confirmed check is waived only when all of these hold, and otherwise the verdict refuses and says which failed:

- the source is `preregistered`. A `regression` check that confirms is a returned finding and is never waived;
- a waiver signed by the pinned key names this check on this target and is live at `started_at`
  (`issued_at <= started_at < expires_at`);
- the regression set records no `returned` event for this check under this `release`;
- if the check ever returned after a fix, the waiver names that returned finding, not the original;
- the gate was given the regression set and a release name, and the waiver key is not the range key.

A waiver file in the folder that does not verify refuses the gate rather than being skipped. `gate-verify` with
`--waivers` and `--waiver-key` re-checks each applied waiver: signature, digest, coverage and liveness at
`started_at`. A verdict that applied waivers does not verify without them.

## Metric

`findings-open` reads issued findings, the regression set and the waivers, and counts findings on the set's
target with **no fix and no live waiver** (target 0). It exits 1 while any is open.

## Status

| Part | Label |
| --- | --- |
| Formats, writers and readers | **measured** in AETHER-PREDATOR-M tests, in a development container |
| Re-test command reproduces a confirmation on a fixture copy of the range | **measured**, CONTROLLED, loopback |
| Fix, reintroduce, reported as returned citing the original | **measured**, CONTROLLED, loopback |
| Gate refuses a reintroduced fix and runs only the checks a change touches | **measured**, CONTROLLED, loopback |
| Gate passes a known finding under a live waiver and names it; refuses with no waiver, an expired waiver, an unpinned or range-key signer, and a returned finding in its own release | **measured**, CONTROLLED, loopback |
| `regress-rescope` and the `replaces` rule | **measured**, CONTROLLED, loopback |
| Waiver links verify with `predator-verify chain` | **measured**, Python shell in tests |
| Every link above verifies with `predator-verify chain` | **measured**, Python shell in tests, Node shell by hand |
| Checks, sets and gates on a P-BOX guest | **built-not-run** until P-BOX has a range transport |
| Guest evidence for the two guest-only checks | **design** |

AI assistance: Claude (Anthropic) drafted this format from the Lane 50 and Lane 61 briefs and the code it
describes.
