# Verify an ATL4S receipt offline

For Ed25519 and ML-DSA-65 receipts, use the [strict v2 verifier](atlas-receipt-v2.md).

Run from the root of a Predator checkout with Node.js 22 LTS or a newer LTS release. The verifier uses Node’s built-in Ed25519 support and runs without network access or package installation.

## One command

`predator-verify` checks the same signatures and also receipt chains and a whole `docs/research/` tree, in Node or Python, with no network access. A PASS covers signature and chain integrity only. From a Predator checkout:

```sh
node tools/verify-core/predator-verify.mjs receipt docs/research/atlas-delivery-evidence/apply.json --trusted-key docs/research/atlas-delivery-evidence/client-public.pem --legacy-ed25519
```

The two receipts below predate the labeled envelope, so they need `--legacy-ed25519`. See the [verifier rules](../../tools/verify-core/SPEC.md).

## Published apply and rollback

```sh
node tools/verify-atlas-receipt.mjs --demo
```

The demo checks the Ed25519 signatures over the two published statements using the enrolled demo key. It displays the operation, generation, key fingerprint, and plan and package digests signed by that key. This authenticates what the client recorded during Aether’s earlier [offline qualification](atlas-delivery-qualification.md). Reproducing the repair requires a fresh run on an ATL4S client.

## Fresh receipt

Use the PEM Ed25519 public key you enrolled with the reviewer before the run. Get the expected SHA-256 plan and package digests and the intended outcome from the review record. Use the exact challenge the reviewer issued for this receipt. Replace the placeholders with those independently obtained values.

```text
node tools/verify-atlas-receipt.mjs --receipt receipt.json --trusted-key client-public.pem --expected-plan sha256:<plan-hex> --expected-package sha256:<package-hex> --expected-outcome APPLIED --challenge <reviewer-challenge>
```

For rollback, use the rollback receipt, `--expected-outcome ROLLED_BACK`, and its separate challenge. The signed rollback generation is `null` for `APPLIED` and higher than the apply generation for `ROLLED_BACK`.

The verifier reports the signature status and each match individually. All four expectations must match a valid signature for exit status `0`. A failed check or unreadable input returns `1`. Challenge issuance and tracking belong to the reviewer. The fingerprint is SHA-256 over the public key’s DER SubjectPublicKeyInfo.

## Review an apply and rollback together

Use the original `expectations.json` and `client-public.pem` obtained from the reviewer before the run. Keep those files in your reviewer directory and put the client exports in the received directory. From the repository root, run:

```sh
node tools/verify-atlas-receipt.mjs --expectations reviewer/expectations.json --trusted-key reviewer/client-public.pem --apply-receipt received/apply.json --rollback-receipt received/rollback.json
```

The verifier checks the enrolled PEM hash, requires separate challenges, and confirms both signatures, the approved operation, plan, package, and each outcome. The rollback must refer to the same apply generation. Exit status `0` means the pair passed. A failed check returns `1`. Keep the verifier output with the operator's reboot and recovery evidence.

## Signed encoding and tests

Ed25519 signs the UTF-8 bytes of the `statement` object alone. Canonical JSON sorts all object keys by Unicode code point, preserves array order, uses compact separators and escapes non-ASCII characters as in Python’s `json.dumps(..., sort_keys=True, separators=(",", ":"))`. This verifier accepts unique object keys and safe integer numbers in the receipt.

```sh
node --test tools/verify-atlas-receipt.test.mjs
```

The verifier and its tests are available under the [MIT license](../../tools/LICENSE.atlas-receipt).
