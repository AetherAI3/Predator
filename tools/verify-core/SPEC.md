# predator-verify: what the verifier checks

One verifier, two shells. `predator-verify.mjs` (Node 22+) and `../verify_core/` (Python 3.10+, standard library only) implement the rules below and must print the same bytes and exit with the same code for every case in `../verify-fixtures/set/cases.json`. CI runs both shells on every case on Linux, macOS and Windows. If you change a rule, change both shells and regenerate the fixtures in the same commit.

Neither shell has network code. `--offline` is accepted on every command and changes nothing, because there is nothing to turn off.

## What a PASS means

A PASS means every signature verified under a key you chose to trust and, for a chain, that each link names the digest of the link before it. It says nothing about what the receipt describes: not severity, not exploitability, not a quantum or model advantage. A repository that verifies against its own `trusted-keys.json` proves its files match the keys it names, and no more.

## Receipt envelope

A receipt is a JSON object with exactly these members:

| Envelope | Members | Accepted |
| :--- | :--- | :--- |
| Labeled | `alg`, `statement`, `signature` | when `alg` is `"ed25519"` |
| Legacy | `statement`, `signature` | only with `--legacy-ed25519` |

The two published ATL4S receipts use the legacy envelope. Any other `alg` value is refused by name, including ML-DSA, until a release adds and fixture-tests it. A hybrid ATL4S v2 receipt (a `signatures` object carrying Ed25519 and ML-DSA-65) is refused with a pointer to the strict v2 verifier, `node tools/verify-atlas-receipt.mjs --strict`, which needs Node.js 24. The [v2 byte contract](../../docs/research/atlas-receipt-v2.md) is the reference for that format.

`signature` is 64 bytes in hex (either case). Ed25519 signs the UTF-8 bytes of the canonical JSON of `statement` alone. Both shells refuse a signature whose S is not below the group order, refuse a non-canonical public key, refuse a public key whose order divides 8 (the identity and the seven other torsion points, ten encodings in all), and then use the cofactorless check (encode `[S]B - [k]A`, compare with R), which is what OpenSSL does.

## Strict JSON

Applied to receipts and trusted-key files, in this order so both shells give the same first reason:

1. The bytes must be UTF-8. A byte-order mark is not stripped, so it fails as invalid JSON.
2. Nesting deeper than 64 levels is refused before parsing.
3. The text must parse as JSON (no `NaN`, `Infinity` or other extensions).
4. A source-token scan, in document order: no duplicate member names in one object, and every number must be an integer token within ±(2^53 − 1). `1.0` and `1e3` are refused.

Canonical JSON matches Python's `json.dumps(value, sort_keys=True, separators=(",", ":"))`: keys sorted by code point, compact separators, every character outside printable ASCII escaped as `\uXXXX`, including U+007F.

## Statement schemas

| `schema` | Required fields |
| :--- | :--- |
| `atlas.delivery-client-receipt/v1` | `operation`, `challenge` nonempty strings; `plan_digest`, `package_digest` as `sha256:` + 64 lowercase hex; `apply_generation` ≥ 1; `rollback_generation` null or greater than apply; `offline_trust.sequence` ≥ 0 with a `snapshot_digest`; `verified_checks` an array of nonempty strings |
| `predator.chain-link/v1` | `chain_id`, `subject` nonempty strings; `seq` ≥ 0; `prev` present, null or a digest; `payload_digest` a digest |

Any other schema is refused. Extra statement fields are allowed; they are covered by the signature.

`predator.chain-link/v1` was defined here so `chain` and `repo` have a real format to verify. The Gen4 chain format is now the [BLU4 contract v1](../../docs/research/blu4-contract-v1.md), checked by the `blu4` command below. `chain-link/v1` stays for the receipts already published with it.

## Chains

`chain <files...>` takes links oldest first. Each link must pass on its own and use the chain-link schema. Then: every `chain_id` equals link 0's, link *i* has `seq` *i*, link 0 has `prev: null`, and link *i* has `prev` equal to the envelope digest of link *i − 1*. The envelope digest is `sha256:` + hex SHA-256 of the canonical JSON of the whole envelope (`alg`, `signature`, `statement`). The head digest is printed on a PASS so a reviewer can pin it.

## Trusted keys

`--trusted-key FILE` is one PEM Ed25519 public key (SubjectPublicKeyInfo). `--trusted FILE` is:

```json
{"schema": "predator.trusted-keys/v1",
 "keys": [{"name": "atl4s-demo-client", "public_key_pem": "-----BEGIN PUBLIC KEY-----\n...", "fingerprint": "sha256:..."}]}
```

Names must be unique. `fingerprint` is optional; when present it must equal SHA-256 over the DER key. A receipt passes if any listed key verifies it; the line names that key.

## `repo [path]`

Walks `docs/research/**/*.json` under `path` (default `.`), skipping symlinks, in code-point order of the relative path. Each file is parsed as plain JSON. An object whose members are exactly a receipt envelope is verified in full; anything else is a `SKIP`. A file that is not UTF-8 or not JSON is a `FAIL`. With no trust flag, `docs/research/trusted-keys.json` is used. The command fails when anything fails or when no receipt was found.

`repo --staged` reads the staged blobs (`git show :path`) of added, copied, modified or renamed JSON under `docs/research/`, not the working tree. Nothing staged is a PASS. This is the pre-commit hook.

## BLU4 objects: `blu4 --trust JSON <files...>`

Checks objects that follow the [BLU4 contract v1](../../docs/research/blu4-contract-v1.md), oldest first: an object's parent, cited evidence and cited capability must appear earlier in the argument list. `--trust` is a `blu4.trust/v1` record, which names each signer's role (owner, receiver, sensor or operator), a sensor's plane, and its public keys. The command stops at the first failure. The same command checks the [promotion ladder](../../docs/research/blu4-promotion-ladder-v1.md) records (`blu4.promotion-policy/v1`, `blu4.promotion/v1`, `blu4.demotion/v1`); `tools/blu4-promotion-vectors/crosscheck.mjs` runs their vectors.

For each object, in this order: the 32,768-byte limit, strict JSON, the envelope and statement members, every member's type and bound, canonical bytes, the signature set for its kind, the signer's role and key fingerprint, a sensor's enrolled plane, then each signature over the schema, a NUL byte and the canonical statement. Then the chain rule and, for an action triggered by a hold, the capability's audience, validity window, scope and independent-plane floor. A `receipt`, `chain` or `repo` run that meets a BLU4 object refuses it and points here.

Ed25519 needs nothing beyond each shell's standard library. A capability's ML-DSA-65 signature needs Node.js 24.18 or newer in the Node shell, and `cryptography` 50 or newer (or `dilithium-py` 1.5.1) in the Python shell; without them both shells print the same refusal. `tools/blu4-vectors/crosscheck.mjs` runs both shells on every BLU4 vector and requires identical bytes.

PASS lines read `<name> PASS | <schema> | <ed25519 or ed25519+ml-dsa-65> | <role> <signer> | <envelope digest>`. Before the verdict, `Heads` lists the digests no later object names as its parent.

## BLU4 why view: `blu4-why --trust JSON <files...>`

Runs every `blu4` check first and prints the same lines; on any failure it stops there. When everything verifies, it explains each hold and would-hold in file order: the cited evidence, other sensors' reports not cited, reports a cited sensor later withdrew, a hold's actions and recoveries, and operator answers (`blu4.answer/v1`, signed by the `operator` role). Format and rules: [BLU4 why view and operator answers](../../docs/research/blu4-why-v1.md). `tools/blu4-why-vectors/crosscheck.mjs` requires identical bytes from both shells.

## ATL4S catalogs: `catalog <file> --trust JSON [--at MS] [--min-generation N]`

Checks one [ATL4S catalog v1](../../docs/research/atl4s-catalog-v1.md), rules 1–5 of that page, in this order: the 32,768-byte limit, strict JSON, the envelope and statement members, every member's type and bound, canonical bytes, exactly the two signatures, the issuer and its key-pair fingerprint against `--trust`, the Ed25519 signature, the ML-DSA-65 signature, the audience against `--trust`, the validity window at `--at` (default: now), and `--min-generation` when given. `--trust` is an `atlas.delivery-catalog-trust/v1` record; its fingerprint is recomputed.

Rules 6–8 (sender pin, package generation, downloaded bytes) need a receiver's own pins and downloads, so they are not checked here. `tools/atl4s-catalog-vectors/cases.json` lists which cases a verifier passes and a receiver still refuses.

A PASS prints `<file> PASS | atlas.delivery-catalog/v1 | ed25519+ml-dsa-65 | issuer <issuer> | generation <n> | <k> packages | <snapshot digest>`, one `Package <name> | <suite> | generation <n> | <size> bytes | <digest>` line per package, then the verdict. ML-DSA-65 needs the same runtimes as a BLU4 capability, and without them both shells print the same refusal. `node tools/atl4s-catalog-vectors/crosscheck.mjs` runs both shells on every case.

## Output and exit codes

Every result is one line: `<name> PASS | <schema> | <alg> | key <name> <fingerprint>`, `<name> FAIL | <reason>` or `<name> SKIP | not a receipt`. The last line is `Verdict PASS (...)` or `Verdict FAIL`. Exit 0 only when everything passed, 1 when a check failed, 2 for a malformed command (usage goes to stderr, stdout stays empty).

## Vendoring

`tools/verify-release/vendor.mjs` copies this core and the fixture set into a package tree and writes `vendor.json` with the Predator commit and the SHA-256 of every vendored file. `predator-verify fixtures` re-hashes those files, runs every case, prints the source commit, and fails on any digest difference. The single-file build embeds the same record and fixtures. The check catches drift and corruption; release checksums and registry provenance are what protect against a deliberate swap.
