# predator-verify

Check a Predator receipt on your own machine. It never touches the network.

```sh
npm i -g @aetherai4/predator-verify
```

```sh
predator-verify receipt apply.json --trusted-key client-public.pem --legacy-ed25519
```

A PASS means the signature is good for the key you trust, and for a chain, that each link points at the one before it. It doesn't tell you how serious a finding is or whether a result shows an advantage.

`predator-verify --help` lists the other commands: `chain`, `repo` and `fixtures`. The verifier core lives in [AetherAi4/Predator](https://github.com/AetherAi4/Predator/tree/main/tools/verify-core); `vendor.json` records the exact commit this copy came from. No install? Download `predator-verify.mjs` from the [latest release](https://github.com/AetherAi4/predator-verify-js/releases), check it against `SHA256SUMS.txt`, and run `node predator-verify.mjs`.
