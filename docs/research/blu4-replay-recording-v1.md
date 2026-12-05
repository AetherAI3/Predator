# BLU4 replay recording v1

Status: **draft**. A replay recording holds the [BLU4 contract v1](blu4-contract-v1.md) observations one run
delivered to its receiver, so the same stream can be replayed offline as many times as needed. This page fixes the
file format. The recorder, the replayer and the first recordings live in AETHER-PREDATOR-M (Lane 46). Every claim
carries one label: **measured**, **built-not-run** or **design**.

## Rules that never bend

- A recording holds only what a sensor really emitted. Each observation is kept byte for byte as the receiver got
  it. Nothing synthetic or generated goes in.
- Replaying a recording twice gives byte-identical receiver decisions.
- A replay opens no network socket.

## File

JSON Lines. Every line is canonical JSON under the contract v1 byte rules (members sorted, no insignificant
whitespace, ASCII only, integers only), followed by one line feed. The file has three parts:

| Line | Schema | Holds |
| --- | --- | --- |
| first | `blu4.replay-recording/v1` | what the run was and how to check it |
| one per observation | `blu4.replay-entry/v1` | one observation envelope, in arrival order |
| last | `blu4.replay-end/v1` | the entry count and the chain head |

The **recording digest** is `sha256:` and lowercase hex SHA-256 of the whole file. A corpus index pins each file by
this digest.

### Header — `blu4.replay-recording/v1`

| Member | Value |
| --- | --- |
| `recording_id` | identifier (contract v1 grammar) |
| `seed` | the run's integer seed, or `null` when the run has none |
| `scope_receipt` | digest of the `engagement.scope/v1` receipt that authorised the run, or `null` |
| `label` | `{"kind": "attack", "chain_id": <id>}`, `{"kind": "clean"}` or `{"kind": "synthetic-trigger", "trigger_id": <id>}` |
| `source` | exactly `run` (identifier), `evidence` (`OBSERVED`, `REHEARSAL` or `CONTROLLED`) and `tap` (`sensor-output`) |
| `trust` | a `blu4.trust/v1` document enrolling the run's sensors and, when there is a capability, its owner. No receiver key. |
| `receiver` | exactly `receiver_id`, `host_id`, `rule_id`, `freshness_ms`, `profile_digest`, `host_generation`: the live receiver's configuration |
| `capability` | the `blu4.capability/v1` envelope the live receiver held, or `null`. It must verify under the owner in `trust`. |
| `started_wall_ms` | receiver-clock time the recording started |

An `attack` label requires both `seed` and `scope_receipt`. This is the R4D rule: every R4D run names the scope
receipt that authorises it.

### Entry — `blu4.replay-entry/v1`

| Member | Value |
| --- | --- |
| `seq` | 0, 1, 2, … with no gap |
| `prev` | `sha256:` of the previous line's bytes (the header for `seq` 0) |
| `at_wall_ms` | receiver-clock time the observation arrived. The replay uses this as `now`. |
| `at_mono_ms` | monotonic milliseconds since the recording started; never decreases |
| `observation` | the `blu4.observation/v1` envelope, verbatim |
| `observation_digest` | its contract v1 envelope digest |
| `verified_at_capture` | whether its signature verified under `trust` when it was recorded |

### End — `blu4.replay-end/v1`

`count` (number of entries), `head` (`sha256:` of the last entry line, or of the header when there are none) and
`span_mono_ms` (the last entry's `at_mono_ms`, or 0). A file without its end line is refused: a recorder that crashed
leaves no half-trusted recording.

## Refusal

A reader refuses the whole recording, never a single entry, when any of these fails:

1. any line is not canonical, has an unknown or missing member, a float or a duplicate member;
2. the header breaks a rule above, or its capability does not verify;
3. `seq` skips or repeats, `prev` does not match, or `at_mono_ms` goes backwards;
4. an observation does not match its `observation_digest`;
5. an observation's signature result under `trust` differs from `verified_at_capture`;
6. the end line does not match the entries;
7. the file does not match the digest the corpus index pins for it.

So one changed byte in one observation is caught by rule 4. Rewriting that digest breaks rule 3 at the next line.
Rewriting the whole hash chain still breaks the sensor signature, rule 5. Rule 7 catches the rest. **measured** in
AETHER-PREDATOR-M's tests

## Replay

A replay hands each observation to the receiver in `seq` order with `now` set to `at_wall_ms`, and does not wait.
The receiver's would-holds are signed by a replay key: Ed25519 from the seed
`SHA-256("blu4.replay-receiver-key/v1" || 0x00 || recording digest)`, under the signer id `replay/<receiver_id>`.
Anyone can derive that key. That is intended: a replay record is for offline evaluation and never verifies as the
live receiver. **design**

## Status

| Part | Label |
| --- | --- |
| Recorder, reader, replayer and the three acceptance checks | **measured** in AETHER-PREDATOR-M tests, in a development container |
| Two recordings from Lane 28 rehearsals | **measured** in a development container, labelled `REHEARSAL` |
| Recordings from a guest or a purple range run | **built-not-run** for Lane 28 on a guest; **design** for the range |

AI assistance: Claude (Anthropic) drafted this format from the Lane 46 brief and the contract v1 page.
