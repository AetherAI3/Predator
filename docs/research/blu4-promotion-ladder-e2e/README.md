# Promotion ladder end-to-end rehearsal

Records written by the AETHER-PREDATOR-M receiver's promotion ledger (Lane 47), checked here by `predator-verify blu4`. [run.json](run.json) pins every file and says where it came from.

What happened, in order: the owner signed thresholds; the owner signed a promotion to would-hold; the receiver committed 25 would-hold decisions over 15 days, the operator agreed with 24; the receiver rebuilt that evidence and accepted the owner's promotion to hold; two sensors on different planes reported, and the receiver held; the operator marked that hold false; the receiver signed the demotion on its own.

~~~sh
python -m tools.verify_core blu4 --trust docs/research/blu4-promotion-ladder-e2e/trust.json $(cat docs/research/blu4-promotion-ladder-e2e/chain.txt)
node tools/verify-core/predator-verify.mjs blu4 --trust docs/research/blu4-promotion-ladder-e2e/trust.json $(cat docs/research/blu4-promotion-ladder-e2e/chain.txt)
~~~

| Shell | Result | Label |
| --- | --- | --- |
| Python 3.13, cryptography 50.0.1, Linux | PASS, all seven records | **measured** |
| Node.js 22, Linux, ML-DSA-65 check stubbed | byte-identical output to Python | **measured**, with that stub |
| Node.js 24.18+ | not run yet | **built-not-run** |

This is a rehearsal, not a guest run: the would-hold decisions and operator actions are fixture records, and the keys were made for this run and thrown away. The ids match the contract v1 fixture ids; the keys do not, so use this folder's `trust.json`.
