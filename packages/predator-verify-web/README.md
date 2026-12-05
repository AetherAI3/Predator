# predator-verify in a browser

One HTML file. Open it, drop a receipt or a chain on it, and it tells you PASS or FAIL and why. No install, no server, and no network: the page cannot make a single request.

## Use it

1. Download [`predator-verify.html`](predator-verify.html) and [`../SHA256SUMS.txt`](../SHA256SUMS.txt).
2. Check the file before you trust a PASS from it:

   ```sh
   sha256sum -c SHA256SUMS.txt --ignore-missing
   ```

3. Open it in Chrome 137, Firefox 129, Safari 17 or newer, straight from disk.
4. Drop what you want checked, with the public key you trust.

| Drop this | The page runs |
| :--- | :--- |
| a receipt and a `.pem` (or a `predator.trusted-keys/v1` file) | `predator-verify receipt` |
| a receipt with no key | the same, trusting the key in `docs/research/trusted-keys.json` that is built into the page |
| several chain links | `predator-verify chain`, in `seq` order |
| BLU4 objects and their `blu4.trust/v1` file | `predator-verify blu4`, parent first |
| a folder that holds `docs/research/` | `predator-verify repo` |
| an ATL4S catalog | nothing: it is refused, with the `predator-verify catalog` command to run instead |

Every verdict shows the same lines the command-line verifier prints, and the command that would give the same result, so you can check it again in Node or Python.

The two published ATL4S receipts are older Ed25519 receipts with no algorithm label. The command line only accepts those with `--legacy-ed25519`, and so does the page: the first verdict is a FAIL that says this, with one button to allow it and check again.

A PASS means the signatures and chain links verify under the keys you trust. It says nothing about what the receipt describes: not severity, not exploitability, not an advantage.

Every PASS names the key it rests on, so a pass under the page's key is never mistaken for a pass under yours:

| You dropped | The verdict reads |
| :--- | :--- |
| no key | **PASS** under the key published in this page: `atl4s-demo-client sha256:b678ab41…7cf9` |
| a `.pem` | **PASS** under your key `client-public.pem sha256:…` |
| a `predator.trusted-keys/v1` file | **PASS** under your key `<name> sha256:…` from `<file>` |
| a folder | **PASS** under `<name> sha256:…` from `<folder>/docs/research/trusted-keys.json` in your folder |
| BLU4 objects | **PASS** under the signers named in your `<trust file>` |

The key built into the page is for receipts and chain links only. A BLU4 object dropped without its `blu4.trust/v1` file is refused, and so is an ATL4S catalog; neither is ever checked against the built-in key.

## What it is

A port of [`tools/verify-core/predator-verify.mjs`](../../tools/verify-core/predator-verify.mjs) to the browser, under the rules in [`SPEC.md`](../../tools/verify-core/SPEC.md). Nothing about the rules changed.

- **Ed25519** is your browser's own WebCrypto. Before it is asked, the page does the checks the shells do: S below the group order, the public key canonical.
- **ML-DSA-65**, used only by BLU4 capabilities, is [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum) 0.7.1, vendored into the file. **This is a third implementation of ML-DSA-65, beside Node's and Python cryptography's, and we have not audited it.** Upstream says it has not been independently audited either; its authors self-audited 0.6.1 in April 2026. [`vendor/VENDOR.json`](vendor/VENDOR.json) pins the exact packages by npm integrity and the bundle by SHA-256 (`d25e8a02db41c03f1c457aaa6ee27d6c4ede471aef34d8d09ddb4d7df6437be3`), and [`vendor/rebundle.mjs`](vendor/rebundle.mjs) rebuilds it byte for byte from those tarballs.
- **No network.** The file's Content-Security-Policy is `default-src 'none'`, plus its own script and style allowed by hash only. Fetch, images, fonts, frames, forms, workers and sockets are all refused.
- **Unknown means refused.** A receipt of a type the verifier does not know fails with the verifier's reason, even when its signature is good. A file that is not a receipt, chain link, BLU4 object or key is listed as not checked, and a drop with nothing to check is a FAIL. A private key is refused unread.
- **The self-test** ("Can I trust this page?") runs the 56 fixture cases and 17 BLU4 runs the shells are held to, inside the page.

`repo --staged` reads git, so the page refuses it.

## How it is checked

| Check | Where | Status |
| :--- | :--- | :--- |
| All 56 cases in `tools/verify-fixtures/set/cases.json` print the recorded lines and exit code | Chromium 158, headless | **measured**, 56/56 |
| All 17 BLU4 runs print exactly what the Python shell prints | Chromium 158, headless | **measured**, 17/17 |
| Served over HTTP, a local server sees one request (the page) while it opens, checks a receipt, and a script inside it tries fetch, image, script, iframe, WebSocket, EventSource and beacon | Chromium 158, headless | **measured**: 1 request, every attempt blocked |
| Eleven unknown or hostile drops are FAIL, never PASS, including BLU4 objects and ATL4S catalogs with no trust file, none of which reach the built-in key | Chromium 158, headless | **measured**, 11/11 |
| A PASS names the key it rests on: the built-in wording, a dropped `.pem`, a dropped trusted-keys file, a folder, a BLU4 trust file | Chromium 158, headless | **measured**, 5/5 |
| The same in Firefox | CI job `browser page firefox` | **built-not-run**: Firefox could not be downloaded in the workspace that built this |
| The page rebuilds byte for byte and matches `SHA256SUMS.txt` | `tools/verify-release/check-packages.test.mjs` | **measured** |

Run them yourself from the repository root:

```sh
cd packages/predator-verify-web && npm install --no-save playwright@1.63.0 && npx playwright install chromium firefox && cd ../..
python3 -m pip install "cryptography>=50"
node packages/predator-verify-web/test/browser.test.mjs --browsers chromium,firefox
node packages/predator-verify-web/build.mjs --check
```

A negative control was run once by hand: with the CSP line removed, the same page's fetch and image reached the local server. With it, nothing does.

Edge cases the fixtures do not cover are decided by each browser's Ed25519. On three hand-made small-order cases, Chromium agreed with both shells (including accepting an all-zero signature under the identity point as a trusted key, which the shells also accept). Firefox has not been compared.

## Time to a verdict

The page prints, under every verdict, the seconds since it was opened. That number stays in the page.

| Run | Seconds from opening to PASS on the published ATL4S apply receipt | Status |
| :--- | ---: | :--- |
| Scripted first-time flow: open, drop `apply.json` and `client-public.pem`, read the FAIL, press "Accept legacy Ed25519 and check again" | 0.17 (best of 3, 0.17–0.23; the page's own clock says 0.2) | **measured**, Chromium 158, Linux |
| A person who has never seen the page | not yet | owed |

The floor in the [preregistration](../../docs/research/preregistrations/PREDATOR_VERIFY_WEB_V1/PREREG.md) is under 60 s for both.

## Build

```sh
node packages/predator-verify-web/build.mjs           # writes predator-verify.html and its SHA256SUMS.txt line
node packages/predator-verify-web/build.mjs --check   # rebuilds and fails on any byte difference
```

The page records the Predator commit it was built from (`+dirty` if its inputs were uncommitted). Change a rule in `tools/verify-core/` and `tools/verify_core/` first, then in `src/core.mjs`, rebuild, and rerun the tests.

Out of scope: hosting the page anywhere, signing anything, accepting private keys.
