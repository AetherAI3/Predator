# ATL4S client receipt v2

This profile defines an offline verifier for a client-reported apply or rollback. The reviewer supplies an independent record of the issuer, its enrolled public-key pair, the intended audience, and the challenge. Distribute that record through the reviewer's authenticated channel before importing the receipt.

## Wire format

The receipt is a JSON object with exactly two members, "signatures" and "statement". A statement has exactly these members.

| Member | Value |
| --- | --- |
| schema | Literal "atlas.delivery-client-receipt/v2". |
| issuer, audience | Case-sensitive identifiers of 1–128 ASCII characters. The first character is alphanumeric. The rest may also use ".", "_", ":", "/", "@", and "-". |
| issuer_key_pair_fingerprint | SHA-256 fingerprint of the enrolled pair, as defined below. |
| challenge | Exactly 32 bytes, encoded as 64 lowercase hexadecimal digits. The reviewer generates an unpredictable challenge for each fresh request and tracks its use. |
| operation | Nonempty Unicode scalar string. |
| plan_digest, package_digest | "sha256:" followed by 64 lowercase hexadecimal digits. |
| apply_generation | Integer in the range 1 through 2^53 − 1. |
| rollback_generation | null for APPLIED, or a safe integer greater than apply_generation for ROLLED_BACK. |
| offline_trust | Object with exactly "sequence" (integer from 0 to 2^53 − 1) and "snapshot_digest" (SHA-256 digest string). |
| verified_checks | Ordered array of nonempty Unicode scalar strings. |

The signatures object has exactly "Ed25519" (64 bytes) and "ML-DSA-65" (3,309 bytes). Encode each byte string as RFC 4648 base64url without padding. Its spelling must match the encoding of the decoded bytes, including unused final bits.

Use canonical JSON for both the receipt and review record. Sort member names by Unicode code point and preserve array order. Use the literal spellings true, false, and null, and decimal integers without a leading zero, exponent, fractional part, or negative zero. Escape quotes and backslashes. Use the short JSON escapes for backspace, tab, line feed, form feed, and carriage return. Escape all other characters outside U+0020 through U+007E with lowercase "\u" escapes, using surrogate pairs for supplementary scalar values. Emit no insignificant whitespace, BOM, or trailing newline. These are ASCII bytes, also valid UTF-8. Validate the closed shape and compare the received bytes to canonical re-encoding. Duplicate keys, escaped aliases of duplicate keys, lone surrogates, and invalid UTF-8 are rejected. Each input is limited to 32,768 bytes.

The signed message is the ASCII bytes "atlas.delivery-client-receipt/v2", one NUL byte, then the canonical statement bytes. Sign that same message with pure Ed25519 and pure FIPS 204 ML-DSA-65. Ed25519 uses no context parameter. ML-DSA-65 uses the ASCII bytes "atlas.delivery-client-receipt/v2" as its FIPS 204 context, without a NUL terminator. Both signatures must verify. Signers should generate and manage the two private keys independently.

## Reviewer record and key encoding

The review record has exactly "schema", "issuer", "issuer_key_pair_fingerprint", "public_keys", "audience", "challenge", "operation", "plan_digest", "package_digest", and "outcome". Its schema is "atlas.delivery-client-receipt-review/v2". The matching statement fields use the same types. Outcome is "APPLIED" or "ROLLED_BACK". The "public_keys" object has exactly "Ed25519" and "ML-DSA-65", each a base64url string containing canonical DER SubjectPublicKeyInfo.

| Algorithm | OID | Raw public key bytes | DER bytes | DER prefix before raw key |
| --- | --- | ---: | ---: | --- |
| Ed25519 | 1.3.101.112 | 32 | 44 | 302a300506032b6570032100 |
| ML-DSA-65 | 2.16.840.1.101.3.4.3.18 | 1952 | 1974 | 308207b2300b0609608648016503040312038207a100 |

Both algorithm identifiers have absent parameters. BIT STRINGs have zero unused bits. The pair fingerprint is "sha256:" followed by lowercase hex SHA-256 of this concatenation in order.

1. ASCII "atlas.delivery-client-receipt/v2/key-pair" followed by one NUL byte.
2. Four-byte unsigned big-endian Ed25519 DER length followed by Ed25519 DER.
3. Four-byte unsigned big-endian ML-DSA-65 DER length followed by ML-DSA-65 DER.

The verifier recomputes the pair fingerprint, compares it with the reviewer's pin and the signed statement, uses only the reviewer's public keys, and compares issuer, audience, challenge, operation, plan, package and outcome with the review record. The signed trust snapshot and generation fields are client assertions. Freshness and challenge consumption remain the responsibility of the reviewer.

References [RFC 8410](https://www.rfc-editor.org/rfc/rfc8410), [RFC 9881](https://www.rfc-editor.org/rfc/rfc9881), and [FIPS 204](https://doi.org/10.6028/NIST.FIPS.204).

## Offline replay

Run from the repository root with Node.js 24.18.0 or newer. The verifier uses only built-in modules.

~~~sh
node tools/verify-atlas-receipt.mjs --strict --receipt tools/atlas-receipt-v2-vectors/python.receipt.json --expectations tools/atlas-receipt-v2-vectors/python.review.json
node tools/verify-atlas-receipt.mjs --strict --receipt tools/atlas-receipt-v2-vectors/node.receipt.json --expectations tools/atlas-receipt-v2-vectors/node.review.json
node --test tools/verify-atlas-receipt.test.mjs tools/verify-atlas-receipt-v2.test.mjs
node tools/verify-atlas-receipt.mjs --demo
~~~

The first command returns "verdict":"PASS" with outcome "APPLIED". The second returns "ROLLED_BACK". Both list the two verified signatures. Replace the two file arguments with the receipt and independently obtained review record for a real review. A refusal exits with status 1. Strict verification has no automatic legacy fallback. For an intentional v1 review, use "--strict --legacy-v1" followed by the existing [v1 options](atlas-receipt-verification.md). That mode prints "LEGACY_V1" and verifies Ed25519 only. The v1 receipt format has no signed audience field or key-pair pin.

The [SHA-256 manifest](../../tools/atlas-receipt-v2-vectors/manifest.json) pins the exact public fixture bytes. The two issuers are synthetic and use disposable keys. The qualification scripts retain public keys and signed receipts. Python independently encodes and checks the wire bytes, uses PyNaCl for Ed25519, and uses dilithium-py for ML-DSA-65.

For the independent replay, stage the pinned Python wheels and their dependencies in a local directory called "wheelhouse" before disconnecting. In a clean Python environment, run the following.

~~~sh
python -m pip install --no-index --find-links wheelhouse PyNaCl==1.6.2 dilithium-py==1.5.1
python tools/test-atlas-receipt-v2-interop.py
~~~

The Python command verifies the pinned fixtures in both directions, then repeats them with fresh disposable keys. It emits one JSON result per fixture set. To create a new disposable vector set, pass "--write-vectors NEW_DIRECTORY". The generated bytes will differ from the pinned set.

The v1 demo replays historical public evidence. The v2 vectors and interoperability runs are fixture evidence from source execution.

Qualification ran on Windows x64 with Node.js 24.18.0 (OpenSSL 3.5.7), Python 3.13.5, PyNaCl 1.6.2, and dilithium-py 1.5.1 source at [23cb5ee](https://github.com/GiacomoPope/dilithium-py/tree/23cb5ee9dd7fa15d9e3c17527e7964c58f3cc549). Python-to-Node verified APPLIED and Node-to-Python verified ROLLED_BACK against both pinned and fresh fixtures. The combined Node suites passed 56 tests, including 24 historical verifier tests and 32 v2 tests.
