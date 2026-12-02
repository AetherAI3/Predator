# Why Predator held the operation while HTTPS was healthy

The application returned **HTTPS 204** after a signed test observation reported gateway **`192.0.2.254`**. The owner had approved **`192.0.2.2`**. Predator's BLU3 receiver recorded a route mismatch and held the protected operation. BLU4 is Predator's Gen4 defensive subsystem. BLU3 is the historical receiver used in this run.

## Observed walkthrough

| Step | Evidence and policy | Observed outcome |
| --- | --- | --- |
| 1. Start healthy | Signed owner intent and route evidence agreed on `192.0.2.1`. A separate HTTPS probe returned 204. Policy requires both current proofs. | `VERIFIED`. The protected call returned 200. |
| 2. Observe drift | Approved `192.0.2.2`, observed `192.0.2.254`, HTTPS 204. The route must match even while the service is healthy. | `RECOVERY_REQUIRED` with `ROUTE_MISMATCH`. The server received zero protected requests for this step. |
| 3. Restart without route evidence | A new receiver opened the same journal after the snapshot was removed. A recorded hold requires fresh proof of recovery. | Snapshot `MISSING`. The operation stayed held with `NEW_RECOVERY_INTENT_REQUIRED`. |
| 4. Verify recovery | A fresh intent, a signed route back to `192.0.2.1` and a separately signed HTTPS 204 satisfied the operation policy. Two enrolled fixture sources also agreed on the recovered route. | `VERIFIED`, protected call 200. The inbox incident was `RECOVERED` and retained its original alert. |
| 5. Replay the drift alert | The inbox receiver had two corroborating signed fixture observations and a valid owner grant. After restart it received the same event bytes again. | `RECORDED`, then `ALREADY_RECORDED`. The durable inbox count went 0 → 1 → 1. |
| 6. Withdraw the grant | The same drift evidence entered a clean inbox. The owner grant was removed between assessment and the authority check at write time. | `REQUEST_REVIEW`. The durable inbox count stayed at 0. |

The inbox sequence in step 5 ran during the drift and restart in steps 2–3. Step 6 used a fresh journal to test withdrawal before delivery. The operation guard and inbox receiver ran as separate, installed local BLU3 paths and shared the same signed drift fixture.

The routes, signed owner intents, enrolled source identities, clock and grant timeline were synthetic. Both BLU3 paths, the Nano watchdog, the HTTPS probe and server, and local journal reads and writes executed on Windows. One loopback HTTPS server stayed up across the receiver restarts. The two fixture source identities model independent enrollment. Real routes were outside the run.

## Run the public components

**AntiFlock:** On Linux with Go 1.26, build the native route capture component and run the signed-capture tests from the pinned repository root. The `antiflock-agent capture-rotation` entry point accepts an enrolled Linux observer configuration and a signed owner intent. The Windows run used signed test inputs in its wire format. [Pinned AntiFlock tests](https://github.com/AetherAi4/AntiFlock/blob/db7a8f3423b64df4b70d17579920bd45d2155c21/cmd/antiflock-agent/rotation_capture_test.go)

```bash
git checkout --detach db7a8f3423b64df4b70d17579920bd45d2155c21
go test ./cmd/antiflock-agent -run '^TestRotation'
```

**Nano:** With Python 3.10+ and pytest, run the public watchdog admission, execution and receipt tests from the pinned repository root. [Pinned Nano tests](https://github.com/AetherAi4/Nano/blob/a1884e4fbbcb5bf6f4345e5856d0ce1348d8764d/tests/test_watchdog.py)

```bash
git checkout --detach a1884e4fbbcb5bf6f4345e5856d0ce1348d8764d
python -m pytest tests/test_watchdog.py -q
```

The full six-step replay requires the private BLU3 receiver and its fixture driver.
