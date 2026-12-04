# BLU4 contract v1: end-to-end run

One run, December 4, 2026, from AntiFlock's L0 producer code to a chain that both `predator-verify` shells accept. **measured** for what it covers, listed below.

1. **AntiFlock** (`feat/blu4-contract-v1`): `TestBLU4EndToEndProducer` built two route and two host L0 payloads with `model.NewL0Payload` and sealed them through `collectors.BLU4Spool`, the same path the agent loop uses. Two fresh sensor keys, `e2e-route` (route plane) and `e2e-osquery` (host plane). Each sensor's two observations chain to each other. [`producer.json`](producer.json)
2. **AETHER-PREDATOR-M** (`feat/blu4-contract-v1`): `scripts/blu4_e2e_from_l0.py` enrolled both sensors, admitted all four observations, checked a fresh hybrid owner capability, and had the receiver journal record a hold, a safe-mode action and a recovery.
3. **Predator**: both shells verified the exported [chain](chain/) under [`trust.json`](trust.json) with identical output. [`run.json`](run.json)

~~~sh
node tools/verify-core/predator-verify.mjs blu4 --trust docs/research/blu4-contract-v1-e2e/trust.json docs/research/blu4-contract-v1-e2e/chain/*.json
~~~

The Node command needs Node.js 24.18 or newer for the capability's ML-DSA-65 signature.

| Object | Signed by |
| --- | --- |
| 01 route observation, firing (path incomplete) | sensor `e2e-route` |
| 02 host observation, firing (osquery unavailable) | sensor `e2e-osquery` |
| 03 capability, `rotate_route` on the host's safe-mode profile | owner, Ed25519 and ML-DSA-65 |
| 04 hold citing 01 and 02 (two planes, floor two) | receiver |
| 05 action, `primary-a` to `safe-mode` | receiver |
| 06 route observation, healthy (path complete), child of 01 | sensor `e2e-route` |
| 07 host observation, healthy (osquery ready), child of 02 | sensor `e2e-osquery` |
| 08 recovery citing 06 and 07 | receiver |

What this run did not cover, stated plainly:

- **No edge plane.** No edge sensor exists yet. The owner chose AntiFlock L0 as the producer, so the evidence is route plus host. The safe-mode controller's own rule requires an edge observation, so the hold was composed from the receiver's components (`ObservationVerifier`, `ContractCapabilityVerifier`, `Journal`) rather than through `SafeModeController.on_hold`.
- **No live traceroute.** The route facts are a recorded path shape; this workspace has no ICMP path probe. The bytes are still produced by AntiFlock's own payload and spool code.
- **No Scrambler cutover and no enrolled host.** The action and recovery record what the receiver would apply.
- **AntiFlock ran under Go 1.24** in a scratch module holding only `internal/model` and the spool, because the Go 1.26 toolchain the repository requires could not be downloaded here. The full suite runs in AntiFlock CI.

AI assistance: Claude (Anthropic) ran this and wrote this page.
