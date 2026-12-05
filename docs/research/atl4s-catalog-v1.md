# ATL4S catalog v1

Status: **draft**. This page fixes the bytes of the catalog an ATL4S receiver polls over HTTPS to learn which Protocol-Q sealed packages it may pull. Every claim carries one label: **measured** (seen in a recorded run), **built-not-run** (the code exists and its tests pass, but it has not run in the setting named), or **design** (specified only).

A catalog is a signed list. It names packages by digest and size, and says which suite sealed them, who sent them and who they are for. It does not carry the packages. A receiver fetches each one separately and refuses it unless its bytes hash to the listed digest. The receiver only ever makes outbound requests. Nothing is pushed to it, and nothing is applied automatically. **design**

## What is reused from ATL4S v2

The byte rules are the merged [ATL4S client receipt v2](atlas-receipt-v2.md) rules, unchanged, as in the [BLU4 contract](blu4-contract-v1.md). This page adds a member table, a domain string and the receiver rules. **design**

- **Canonical JSON.** Members sorted by code point, array order kept, no insignificant whitespace, integers only, no BOM, no trailing newline. A verifier re-encodes what it parsed and refuses unless the bytes are identical, which also refuses duplicate keys and their escaped aliases. Every string this format admits is printable ASCII. A catalog is at most 32,768 bytes.
- **Signed message.** The ASCII bytes `atlas.delivery-catalog/v1`, one NUL byte, then the canonical statement bytes. Ed25519 is pure Ed25519 with no context. ML-DSA-65 is pure FIPS 204 with the ASCII bytes `atlas.delivery-catalog/v1` as its context. **Both must verify.**
- **Encodings.** Signatures and public keys are RFC 4648 base64url without padding, and the spelling must equal the re-encoding of the decoded bytes. Public keys are canonical DER SubjectPublicKeyInfo: Ed25519 44 bytes, ML-DSA-65 1,974 bytes, with the ATL4S v2 prefixes. Signatures are 64 and 3,309 bytes.
- **Key-pair fingerprint.** `sha256:` and lowercase hex SHA-256 of the ASCII bytes `atlas.delivery-catalog/v1/key-pair`, one NUL byte, then the Ed25519 DER and the ML-DSA-65 DER, each preceded by its length as a four-byte unsigned big-endian integer. This is the ATL4S v2 construction with the catalog schema in place of the receipt schema.

Because the schema string is the message prefix, the ML-DSA context and the fingerprint domain, a signature made for a receipt, a BLU4 object or any other kind never verifies as a catalog, and a catalog signature never verifies as anything else.

## Envelope

A JSON object with exactly two members.

| Member | Value |
| --- | --- |
| `statement` | The table below. |
| `signatures` | Exactly `{"Ed25519": …, "ML-DSA-65": …}`. |

The **snapshot digest** of a catalog is `sha256:` and lowercase hex SHA-256 of its exact bytes, signatures included.

## Statement — `atlas.delivery-catalog/v1`

| Member | Type and bound |
| --- | --- |
| `schema` | `"atlas.delivery-catalog/v1"` |
| `issuer` | identifier: the publisher |
| `issuer_key_fingerprint` | digest: the publisher's key-pair fingerprint |
| `audience` | identifier: the tenant every receiver of this catalog belongs to |
| `generation` | generation: rises with every catalog the issuer publishes for this audience |
| `issued_at_ms`, `expires_at_ms` | times; valid on `[issued_at_ms, expires_at_ms)`; length above zero and at most 604,800,000 (seven days) |
| `packages` | array of 1–32 package entries, names unique |

Each package entry has exactly these members.

| Member | Type and bound |
| --- | --- |
| `name` | identifier, unique in the catalog |
| `path` | 1–8 segments joined by `/`; each segment 1–64 characters, the first alphanumeric, the rest alphanumeric or `.`, `_`, `-`. Resolved against the catalog URL. No scheme, host, query, `..` or leading `/` can be written. |
| `package_digest` | digest of the exact sealed bytes |
| `size` | integer, 1 through 16,777,216 (Protocol-Q's envelope limit) |
| `suite` | `"v1"`, `"cnsa2"` or `"slh192"`, the Protocol-Q suite that sealed it |
| `generation` | generation of this package |
| `sender_sha256` | digest: SHA-256 of the sender's signing certificate DER, the value `protocol-q fingerprint` reads aloud |
| `recipient_sha256` | digest: the same for the one recipient the package is sealed to |

Common types are the BLU4 ones: an **identifier** is 1–128 ASCII characters, the first alphanumeric, the rest alphanumeric or `.`, `_`, `:`, `/`, `@`, `-`; a **digest** is `sha256:` and 64 lowercase hex digits; a **time** is integer milliseconds since the Unix epoch, 0 through 2^53 − 1; a **generation** is an integer 1 through 2^53 − 1.

The suite is what the publisher says sealed the package. Protocol-Q itself decides when the package is opened, and a receiver that insists on a suite says so with `--min-suite` at that point. The catalog field lets a receiver see a downgrade before it downloads anything. **design**

## Trust record

A receiver gets the publisher's keys from the operator's own channel, never from a catalog. `atlas.delivery-catalog-trust/v1` is a canonical JSON object with exactly `schema`, `issuer`, `audience`, `public_keys` (exactly `Ed25519` and `ML-DSA-65`) and `key_pair_fingerprint`, which a verifier recomputes.

## Receiver rules

A catalog is accepted only when all of these hold, checked in this order. Each refusal writes nothing: no staged file, no output, no change to recorded state. **design**; the ATLAS receiver implements them (see the last section).

1. At most 32,768 bytes, strict JSON, the closed members and bounds above, canonical bytes.
2. `issuer` and `issuer_key_fingerprint` match the trust record, and both signatures verify under its two keys.
3. `audience` matches the trust record.
4. The receiver's clock is inside `[issued_at_ms, expires_at_ms)`.
5. `generation` is not lower than the last accepted one. If it is equal, the bytes must be the same catalog (same snapshot digest). A replayed older catalog fails here even though its signatures are still good and it has not expired.

Then, for the package it chooses:

6. Every entry whose `recipient_sha256` is this receiver's pin must name the pinned sender in `sender_sha256`. One that does not refuses the whole catalog.
7. The package's `generation` is not lower than the last staged one.
8. The downloaded bytes are exactly `size` long and hash to `package_digest`. Only then are they moved into staging under their digest.

Recorded state moves forward only after a pull succeeds. Polling the same catalog again is accepted and changes nothing.

## Vectors and verifier

[`tools/atl4s-catalog-vectors/`](../../tools/atl4s-catalog-vectors/) holds valid catalogs, one refusal per rule, a real Protocol-Q v1 sealed package made with disposable identities, and [`cases.json`](../../tools/atl4s-catalog-vectors/cases.json), which records for each case what `predator-verify` prints and what a receiver must do. [`manifest.json`](../../tools/atl4s-catalog-vectors/manifest.json) pins every file by SHA-256. The catalog keys are derived from fixed public seeds so the trust record reproduces byte for byte; ML-DSA-65 signing is randomized, so the committed catalogs and the manifest are the pin. Never enroll these keys. The private keys of the two Protocol-Q identities were discarded after sealing.

`predator-verify catalog` checks rules 1–5 for one catalog: everything that needs only the catalog, the trust record and a time. Rules 6–8 need the receiver's own pins and downloads, so `cases.json` marks those cases as a verifier PASS and a receiver refusal.

~~~sh
python -m tools.verify_core catalog --trust tools/atl4s-catalog-vectors/trust.json --at 1796346000000 tools/atl4s-catalog-vectors/valid/catalog-g2.json
node tools/verify-core/predator-verify.mjs catalog --trust tools/atl4s-catalog-vectors/trust.json --at 1796346000000 tools/atl4s-catalog-vectors/valid/catalog-g2.json
python tools/atl4s-catalog-vectors/crosscheck.py --node node
~~~

`--at MS` is the time to check validity at; without it the current time is used. `--min-generation N` refuses a catalog whose generation is below `N`, which is how a reviewer checks a replay. A PASS line names the issuer, generation, package count and snapshot digest, followed by one line per package. A PASS means both signatures verified under the trusted pair and the catalog was valid at that time. It says nothing about what is inside the packages.

The Python shell needs `cryptography` 50 or newer (or `dilithium-py` 1.5.1) and the Node shell needs Node.js 24.18 or newer, both for ML-DSA-65. Without them both shells print the same refusal: `ML-DSA-65 verification is not available in this runtime`.

## Where it is used

| Repository | Role | Status |
| --- | --- | --- |
| Predator | format, vectors, `predator-verify catalog` | Python shell **measured** on Linux (Python 3.13, cryptography 50.0.1); Node shell **measured** on Linux (Node 24.23.0): all 23 vectors, and the cross-shell check agrees with Python |
| AETHER-ATLAS | pull receiver (`atlas-delivery pull` / `watch`) | **measured** on loopback in one Linux container; not run on a reference guest |

Out of scope for v1: TUF-style delegation and key rotation, push delivery and automatic apply. **design**

AI assistance: Claude (Anthropic) drafted this format from the owner's Lane 31 brief, the merged ATL4S v2 contract and the BLU4 contract.
