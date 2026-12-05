# BLU4 contract v1

Status: **draft**. This page freezes the wire format for five BLU4 objects so that the edge, the receiver, the Scrambler and the public verifier all read and write the same bytes. Every claim below carries one label: **measured** (seen in a recorded run), **built-not-run** (the code exists and its tests pass, but it has not run in the setting named), or **design** (specified only).

| Object | Schema | Signed by | Signatures |
| --- | --- | --- | --- |
| Observation | `blu4.observation/v1` | an enrolled sensor | Ed25519 |
| Hold | `blu4.hold/v1` | the receiver | Ed25519 |
| Would-hold | `blu4.would-hold/v1` | the receiver | Ed25519 |
| Capability | `blu4.capability/v1` | the owner | Ed25519 and ML-DSA-65, both required |
| Action | `blu4.action/v1` | the receiver | Ed25519 |
| Recovery | `blu4.recovery/v1` | the receiver | Ed25519 |

A would-hold is the shadow form of a hold. It has the same members and means "the receiver would have held here". Nothing may act on it.

## What is reused from ATL4S v2

The byte rules come from the merged [ATL4S client receipt v2](atlas-receipt-v2.md) contract, unchanged. This page adds member tables, domain strings and the chain rule, and nothing else. **design**

- **Canonical JSON.** Exactly the ATL4S v2 rule: members sorted by code point, array order kept, no insignificant whitespace, integers only, every character outside U+0020–U+007E escaped as lowercase `\u` (short escapes for backspace, tab, line feed, form feed and carriage return), no BOM, no trailing newline. A verifier re-encodes what it parsed and refuses unless the bytes are identical, which also refuses duplicate keys and their escaped aliases. Each envelope is at most 32,768 bytes.
- **Signed message.** The ASCII schema string, one NUL byte, then the canonical statement bytes. Ed25519 is pure Ed25519 with no context. ML-DSA-65 is pure FIPS 204 with the ASCII schema string as its context.
- **Encodings.** Signatures and public keys are RFC 4648 base64url without padding, and the spelling must equal the re-encoding of the decoded bytes. Public keys are canonical DER SubjectPublicKeyInfo with the same prefixes and lengths as ATL4S v2 (Ed25519: 44 bytes; ML-DSA-65: 1,974 bytes). Signatures are 64 and 3,309 bytes.
- **Key fingerprint.** The ATL4S v2 pair-fingerprint construction with a BLU4 domain: `sha256:` and lowercase hex SHA-256 of the ASCII bytes `blu4.key-pair/v1`, one NUL byte, then for each key in order (Ed25519 first, then ML-DSA-65 when present) a four-byte unsigned big-endian DER length followed by the DER. A signer with one key hashes one length-prefixed key. A signer has one fingerprint for every kind it signs.

Because the schema string is both the message prefix and the ML-DSA context, a signature made for one kind never verifies as another. A hold signature presented as a would-hold fails, and so does any ATL4S receipt signature.

## Envelope

Every object is a JSON object with exactly two members.

| Member | Value |
| --- | --- |
| `statement` | The object's statement, from the tables below. |
| `signatures` | `{"Ed25519": …}` for the four Ed25519 kinds. `{"Ed25519": …, "ML-DSA-65": …}` for a capability. No other member is allowed in either. |

The **envelope digest** is `sha256:` and lowercase hex SHA-256 of the canonical bytes of the whole envelope, signatures included. That digest is what `parent`, `evidence` and `capability` point at, so a parent cannot be swapped for a re-signed copy of itself.

## Common types

| Name | Rule |
| --- | --- |
| identifier | 1–128 ASCII characters; first alphanumeric; the rest may also use `.`, `_`, `:`, `/`, `@`, `-` (the ATL4S v2 grammar). Case-sensitive. A `sha256:` digest fits this grammar. |
| digest | `sha256:` followed by 64 lowercase hexadecimal digits. |
| time | Integer milliseconds since the Unix epoch, 0 through 2^53 − 1. |
| generation | Integer 1 through 2^53 − 1. |
| digest set | Array of 1–16 unique digests in ascending code-point order. |
| plane | One of `edge`, `host`, `route`, `app`. |

## The chain rule

One rule for all five objects. **design**

1. `parent` is `null` or the envelope digest of the previous object.
2. A root has `parent: null`. Its `generation` may be any valid generation.
3. A child's `generation` is strictly greater than its parent's.
4. The parent must be one of the kinds allowed below, and must already be known to the verifier.

| Object | Allowed parent |
| --- | --- |
| observation | `null`, or an observation from the same signer (the sensor's own stream) |
| hold, would-hold | an observation |
| action | a hold, or a recovery; `null` only when `trigger` is `operator` |
| recovery | an action |
| capability | `null`, or a capability from the same issuer (a renewal) |

An action may not have a would-hold as its parent. Holds, actions and recoveries linked to each other must share the same signer and `incident_id`.

## Observation — `blu4.observation/v1`

Signed by a sensor enrolled for exactly one plane. The statement names that plane and a verifier refuses it if it differs from the enrolled one, so a record cannot choose its own plane.

| Member | Type and bound |
| --- | --- |
| `schema` | `"blu4.observation/v1"` |
| `signer` | identifier: the capture origin |
| `signer_key_fingerprint` | digest of the signer's key |
| `parent` | `null` or digest (chain rule) |
| `generation` | generation; the sensor's own counter |
| `observation_id` | identifier |
| `host_id` | identifier |
| `plane` | plane |
| `rule_id` | identifier |
| `state` | `"firing"`, `"quiet"` or `"healthy"` |
| `at_ms` | time observed |
| `facts_digest` | digest of the producer's private fact bytes (for AntiFlock L0, the exact `antiflock.l0-observation/v1` payload). The facts stay with the producer; only their digest is public. |

Planes agree only about the same `host_id` and `rule_id`, so producers that should corroborate each other must report one rule. AntiFlock's L0 sources all report `l0.health`: a route is `healthy` when its path is complete, a host when osquery is ready, an app probe on HTTP 200–399, and `firing` otherwise. **built-not-run** on an enrolled host

## Hold and would-hold — `blu4.hold/v1`, `blu4.would-hold/v1`

Signed by the receiver when the evidence for a rule agrees.

| Member | Type and bound |
| --- | --- |
| `schema` | `"blu4.hold/v1"` or `"blu4.would-hold/v1"` |
| `signer`, `signer_key_fingerprint` | the receiver |
| `parent` | digest of the observation that triggered the hold |
| `generation` | generation |
| `incident_id` | identifier |
| `host_id`, `rule_id` | identifiers |
| `evidence` | digest set of observation envelopes, including `parent` |
| `at_ms` | time decided |

Every evidence observation must carry the hold's `host_id` and `rule_id`, and none may be dated after `at_ms`.

## Capability — `blu4.capability/v1`

Signed by the owner, hybrid. The fields are PREDATOR-M PR #549's Lane 8 statement plus the identity and chain members every BLU4 object has.

| Member | Type and bound |
| --- | --- |
| `schema` | `"blu4.capability/v1"` |
| `issuer`, `issuer_key_fingerprint` | the owner and the fingerprint of the owner's key pair |
| `audience` | identifier: the one receiver this capability is for |
| `revocation_id` | identifier |
| `not_before_ms`, `expires_at_ms` | times; valid on `[not_before_ms, expires_at_ms)`; length above zero and at most 604,800,000 (seven days) |
| `max_distinct_hosts` | integer, 1 through the number of distinct scope hosts |
| `max_distinct_tokens` | integer, 0 through the number of `revoke_token` entries (1 at least when there is one) |
| `minimum_independent_planes` | integer, 2 through 4 |
| `scope` | 1–64 entries, each exactly `action`, `host_id`, `resource_kind`, `resource_id`, `resource_generation` |
| `parent` | `null` or a previous capability from the same issuer |
| `generation` | generation |

| `action` | Required `resource_kind` | Target |
| --- | --- | --- |
| `hold` | `operation` | a host-bound operation ID |
| `alert` | `destination` | an owner destination ID |
| `revoke_token` | `token` | one token ID; one owning host per token |
| `isolate_host` | `host` | `resource_id` equals `host_id`; at most one per capability |
| `rotate_route` | `route_profile` | the safe-mode profile, named by its digest |

`resource_generation` is a generation. No two entries may share `host_id`, `resource_kind` and `resource_id`. Wildcards do not exist. Revocation in v1 is enforced by the receiver from its own record of `revocation_id`; a signed revocation statement is not part of this contract.

## Action — `blu4.action/v1`

Signed by the receiver when it applies an effect.

| Member | Type and bound |
| --- | --- |
| `schema` | `"blu4.action/v1"` |
| `signer`, `signer_key_fingerprint` | the receiver |
| `parent`, `generation` | chain rule |
| `incident_id` | identifier |
| `action` | one of the five actions above |
| `target` | object with exactly `host_id`, `resource_kind`, `resource_id`, `resource_generation` |
| `trigger` | `"hold"` or `"operator"` |
| `capability` | digest of the authorizing capability envelope, or `null` when `trigger` is `"operator"` |
| `operator_command` | digest of the signed operator command when `trigger` is `"operator"`, otherwise `null` |
| `effect_id` | digest; the receiver's durable effect ID |
| `from_state`, `to_state` | identifiers, different from each other (for `rotate_route`, backend names such as `primary-a` and `safe-mode`) |
| `at_ms` | time applied |

With `trigger: "hold"`, the parent is a hold, and the cited capability must: be known to the verifier and verify under the owner's keys; name this action's signer as `audience`; be valid at `at_ms`; list this exact `action` and `target` in its scope; have `target.host_id` equal to the hold's `host_id`; and be satisfied by the hold's evidence, counted as distinct planes, at its `minimum_independent_planes`.

## Recovery — `blu4.recovery/v1`

Signed by the receiver when it undoes an effect.

| Member | Type and bound |
| --- | --- |
| `schema` | `"blu4.recovery/v1"` |
| `signer`, `signer_key_fingerprint` | the receiver |
| `parent` | the action being undone |
| `generation` | generation |
| `incident_id` | identifier, equal to the parent's |
| `action`, `target` | equal to the parent's |
| `trigger` | `"recovery"` or `"operator"` |
| `capability` | with `"recovery"`, the parent's capability, still valid at `at_ms`; with `"operator"`, `null` |
| `operator_command` | as for an action |
| `evidence` | with `"recovery"`, a digest set (probe results, fresh host observations, the quiet observation); with `"operator"`, an empty array |
| `effect_id` | digest |
| `from_state`, `to_state` | the parent's `to_state` and `from_state`, swapped |
| `at_ms` | time applied |

Recovery evidence may name digests that are not BLU4 objects, such as a signed HTTPS probe, so a public verifier checks its shape and not its targets.

## Why only the capability is hybrid

A capability is the owner's authority. It is rare, lives up to seven days, and is the one object whose forgery lets someone else switch traffic, so it gets both signatures and both must hold, as in ATL4S v2. Observations, holds, actions and recoveries are frequent machine records with short lives. Their worst forgery produces a misleading record, not a new authority, because no action verifies without a capability. Their signers include the Go agent, which has no ML-DSA today. They are Ed25519 in v1, and moving one of them to hybrid is a new schema version, not a change to this one. **design**

## Trust record

A verifier needs the keys from the owner's own channel, never from the objects. `blu4.trust/v1` is a JSON object with exactly `schema` and `keys`. Each key entry has exactly `id`, `role` (`owner`, `receiver` or `sensor`), `plane` (a plane for a sensor, `null` otherwise), `public_keys` (`Ed25519`, plus `ML-DSA-65` for the owner and for no one else), and `key_fingerprint`. IDs are unique, and the verifier recomputes each fingerprint.

## Additions

- [BLU4 why view and operator answers](blu4-why-v1.md) (Lane 55): the `blu4.answer/v1` kind, the `operator` trust role, and `predator-verify blu4-why`. Additive; nothing on this page changes.

## Vectors and verifier

[`tools/blu4-vectors/`](../../tools/blu4-vectors/) holds one valid example of each object, one complete incident chain (observation → hold → action → recovery, with a second-plane observation and the capability), and one refusal case per rule. [`manifest.json`](../../tools/blu4-vectors/manifest.json) pins every file by SHA-256. The fixture keys are disposable and published with the vectors so other repositories can reproduce the Ed25519 objects byte for byte. Never enroll them.

`predator-verify blu4 --trust TRUST FILE…` checks objects oldest first, in both shells, with identical output. The Python shell stays standard-library only for the Ed25519 kinds and needs `cryptography` 50 or newer (or `dilithium-py` 1.5.1) for a capability. The Node shell needs Node.js 24.18 or newer for a capability.

~~~sh
node tools/verify-core/predator-verify.mjs blu4 --trust tools/blu4-vectors/trust.json $(cat tools/blu4-vectors/chain.txt)
python -m tools.verify_core blu4 --trust tools/blu4-vectors/trust.json $(cat tools/blu4-vectors/chain.txt)
node tools/blu4-vectors/crosscheck.mjs --python python3
~~~

A PASS means every signature verified under the trusted keys, every parent and generation follows the chain rule, and each action sits inside a capability that was valid for it. It says nothing about whether the observed traffic was an attack.

## Where it is used

| Repository | Role | Status |
| --- | --- | --- |
| Predator | contract, vectors, `predator-verify` | **built-not-run** outside this branch's CI |
| AETHER-PREDATOR-M | receiver: capability check, holds, actions, recoveries | **built-not-run** on an enrolled receiver |
| AETHER-SCRAMBLER | cutover request cites the capability digest | **built-not-run** on a live proxy |
| AntiFlock | L0 agent emits observations | **built-not-run** on an enrolled host |
| AETHER-PREDATOR-M local pack | host-plane observations from one laptop or workstation: `local.listener`, `local.startup`, `local.outbound` (Lane 55) | **measured** on one Linux container: six observations, both shells PASS; not yet on an enrolled laptop |

Each repository has a conformance test that loads these vectors at a recorded Predator commit and fails on any byte difference.

One [end-to-end run](blu4-contract-v1-e2e/README.md) took observations from AntiFlock's L0 producer code through the PREDATOR-M receiver to a chain both shells accept. **measured**, without an edge plane, a live traceroute or a Scrambler cutover; the page says exactly what it covered.

AI assistance: Claude (Anthropic) drafted this contract from the owner's lane brief, the merged ATL4S v2 contract and PREDATOR-M PR #549.
