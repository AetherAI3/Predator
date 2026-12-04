# BLU4 purple range scoreboard: format

The purple range runs R4D attack chains against a guest that BLU4 watches in observe mode. Each run ends with one of
three labels: the receiver caught the attack, it missed it, or it raised a hold while only ordinary use was happening.
This page explains what the published scoreboard will contain and how to check it.

**Status: no scoreboard yet.** The range harness and its preregistration are built. No run has happened on an owned
guest, because the sensor and receiver contract it measures (BLU4 Lane 23) has not landed. Every number on this page
is a field name, not a result. `docs/research/blu4-range-scoreboard.json` and its page appear after the first
development and held-out runs.

## What a reader gets

| Field | Meaning |
| --- | --- |
| `development`, `held_out` | Two sets, reported separately. Held-out chains run once, for the final scoreboard, and are never used to write or tune a rule. |
| `buckets` | Per public bucket (`web`, `credential`, `execution`): chains, detected, missed, disagree, median time to detect, false holds per benign hour. |
| `chains` | Per chain: its public label (for example `web-3`), the three repeat verdicts, the chain verdict and the receiver rules that fired. |
| `totals` | Benign milliseconds observed, false holds, unattributed holds, and each per benign hour. |
| `hill_climb` | Development chains detected at zero false holds. Any false or unattributed hold makes it 0, with the raw count beside it. |
| `runs` | The digest of every signed run result behind the numbers. |
| `evidence_label` | `OBSERVED+PROVISIONAL` until Lane 23's record replaces the stand-in, then `OBSERVED`. |

What it never contains: chain names, attack steps, payloads, guest addresses or anything that would reproduce an
attack. Public labels map to catalog chains in the private preregistration.

## How a result is labelled

- **Detected**: a `WOULD_HOLD` decided between the attack's first action and two minutes after it ends, with a
  verifying signature, citing only observations from inside the attack window.
- **False hold**: a `WOULD_HOLD` decided during benign-only time, or citing only benign-time observations.
- **Unattributed**: any other hold, including mixed evidence or an unverifiable record. It counts against the
  zero-false-hold metric.

Each chain runs three times. Three detections is `DETECTED`, none is `MISSED`, anything else is `DISAGREE`.
Disagreement has its own column and is never averaged into a rate.

## Check it yourself

The scoreboard JSON is not signed directly. Its canonical SHA-256 is the `payload_digest` of a signed
`predator.chain-link/v1` statement, the last link in the run's chain.

```sh
predator-verify chain <run links, oldest first> blu4-range-scoreboard.link.json --trusted-key range-pub.pem
python - <<'PY'
import hashlib, json
board = json.load(open("blu4-range-scoreboard.json"))
link = json.load(open("blu4-range-scoreboard.link.json"))
canon = json.dumps(board, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode()
print("bound" if link["statement"]["payload_digest"] == "sha256:" + hashlib.sha256(canon).hexdigest() else "NOT bound")
PY
```

A PASS means the signatures and links verify under the range key. It does not say how good the detections are; the
labels above do that.

AI assistance: Claude (Anthropic) drafted this page.
