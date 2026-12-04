# Authorize an Aether engagement with a signed scope

Aether only works inside a scope you sign with your own key. Your key stays on your machine. Aether can't sign a scope for you, and nothing runs until a scope you signed admits it.

**Status, December 4, 2026.** The client tools here work and are tested. The service side is built but not switched on: no Aether API route accepts an engagement yet, so today you can sign, show, revoke and verify scopes, and nothing is admitted against them in production. Two limits to know before relying on it. Scope receipts are signed with Ed25519 only for now. And Aether cannot yet filter individual paths out of a whole-repository run, so if your scope excludes a path in a repository, whole-repository runs on that repository are refused outright; that is the safe reading of your exclusion until path filtering exists. Each engagement is also tied to one Aether account when your key is enrolled, and no other account can run under it.

You need Python 3.10 or newer. It takes about ten minutes, and most of that is the phone call in step 2.

## 1. Install the tools

```sh
python -m pip install "git+https://github.com/AetherAi4/Predator#subdirectory=tools/predator-scope"
```

## 2. Make your key and confirm it with Aether

```sh
predator-scope keygen
```

This creates `scope-key.pem`, which stays with you, and `scope-key.pub.pem`, which you send to Aether. It also prints your fingerprint.

Next, call your Aether contact. Don't use email or chat for this step. Read your fingerprint aloud and have them read back what they received. If any group differs, stop and start over. While you're on the call, write down the fingerprint they read you for Aether's engagement key. It goes into your scope as `audience`.

This is the same ceremony Protocol-Q uses for sealed delivery, so you only need one enrollment for both.

## 3. Write your scope

Save this as `scope.yaml` and change it to fit your engagement:

```yaml
audience: sha256:<Aether's engagement key fingerprint from the call>
client: Your Company
engagement_id: eng-yourco-2026-01
contact: security@yourco.example
not_before: 2026-12-07T00:00:00Z
expires_at: 2027-01-31T00:00:00Z     # required; 90 days at most
repos:
  - repo: yourco/api
    refs: [main, release/*]
hosts: [10.20.0.0/16, staging.yourco.example]
windows:
  - start: 2026-12-07T09:00          # your local time
    end: 2026-12-07T17:00
    timezone: America/New_York
actions: [analyze, verify, propose_fix]
exclusions:
  - repo: yourco/api
    path: secrets/*
```

The `actions` field can list any of `analyze`, `verify`, `propose_fix`, `open_pr`, `execute_bounded` and `deliver_offline`. Exclusions always win, even over everything you allowed above them. Window times are local to the timezone you name. Each window includes its start minute and stops just before its end minute.

## 4. Check it, sign it, send it

```sh
predator-scope show scope.yaml
predator-scope sign scope.yaml
```

The `show` command fits your whole scope on one screen. Read it once before you sign. Then send `scope.receipt.json` to Aether. It's safe to send over any channel, because any change to it breaks the signature.

## Changing or stopping the engagement

Edit your YAML, then sign an amendment that names the receipt it replaces:

```sh
predator-scope sign scope.yaml --amends scope.receipt.json --out scope-2.receipt.json
```

If an amendment only narrows the scope, it takes effect as soon as Aether receives it. If it widens anything, Aether keeps the old scope until it has re-read the new one.

To stop all work on the engagement:

```sh
predator-scope revoke eng-yourco-2026-01 --reason "pause" --audience sha256:<Aether fingerprint>
```

Work stops at the next stage boundary. A stage that's already running finishes first.

## Check what Aether did

Every result Aether sends you cites the scope it ran under. To walk a result back to the scope you signed, run:

```sh
predator-scope-verify chain result.json scope.receipt.json scope-2.receipt.json --client-key scope-key.pub.pem --aether sha256:<Aether fingerprint>
```

To check one receipt on its own, run `predator-scope-verify receipt FILE --trusted-key KEY.pem`.

<details>
<summary>What gets signed</summary>

A receipt is `{"statement": …, "signature": …}`. Ed25519 signs `aether-receipt/v1`, a zero byte, the kind, another zero byte, and then the statement as canonical JSON. Canonical JSON here means sorted keys, compact separators and UTF-8, with no floats and no duplicate keys. A fingerprint is SHA-256 over the key's DER SubjectPublicKeyInfo. A receipt's digest is SHA-256 over the canonical bytes of the whole receipt. [Test vector](tests/vectors/scope-v1.json)

</details>
