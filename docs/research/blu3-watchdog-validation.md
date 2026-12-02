# BLU3 watchdog validation

These two demonstrations record the defensive implementation used in the original tests. BLU4 is the Gen4 name for defense and incident response.

## BLU3 watchdog terminal demo

The left terminal sends a signed AntiFlock test event that reports a route change. The right terminal shows the enrolled BLU3 receiver handling it on the same Windows machine.

![Two terminals showing a signed route change, Nano pausing, Atlas QOTC coordinating three workers, and a single owner alert](../media/predator-blu3-canary-demo.gif)

Nano returned `PAUSE`. Atlas QOTC ran on the receiver's CPU and ordered checks for three sources. AgentPool read the signed route, endpoint, and identity evidence in parallel. The receiver requested review until independent evidence supported the change. CircuitPool then admitted the owner-authorized `ALERT_OWNER` action.

The receiver reopened its inbox and processed the same signed event again. The inbox still held one alert. Removing the owner's grant sent the case back to `REQUEST_REVIEW`.

This recording uses synthetic evidence sent over Windows loopback. The watchdog, QOTC planner, worker dispatch, policy checks, and inbox writes ran live in the local development build.

## Live Scrambler rotation in P-BOX

In an owned P-BOX guest, Scrambler completed three live NGINX cutovers between two canary backends. Each cutover began with a signed intent. AntiFlock signed the kernel route it observed, and a separate HTTPS probe checked the application through the selected backend. Predator made the protection decision locally.

![Live BLU3 pilot showing a Scrambler cutover, a watchdog hold that survives restart, verified recovery, and Atlas reporting missing evidence](../media/predator-blu3-live-scrambler.gif)

| Step | Observed result |
| :--- | :--- |
| **Healthy cutover** | The signed route matched the approved path and the HTTPS probe passed. Predator allowed the protected operation. |
| **Route mismatch and restart** | The HTTPS probe passed. The signed route differed from the approved path, so Nano triggered a hold. The hold and redacted incident survived a receiver restart with the evidence source absent. |
| **Verified recovery** | Fresh route and application evidence verified the last good path. Predator allowed the protected operation again. |
| **Report removal** | Atlas showed missing coverage when the receiver report disappeared. |

CircuitPool rechecked a separately signed historical review after reopening and marked it stale at expiry. The GIF includes seven native status captures from the disposable Debian guest. Atlas read the live receiver report over loopback, and Chrome rendered the recorded states in a replay test.
