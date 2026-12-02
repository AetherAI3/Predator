<h1><img src="docs/assets/predator-gen4-header.svg" width="840" alt="Predator Gen4 by Aether AI"></h1>

**Predator Gen4 is Aether AI’s cybersecurity platform for authorized security testing, incident response, and offline repair delivery.** This repository publishes selected test records, run conditions, and evidence for independent review. Aether maintains the operator software privately.

[Validation records](#read-the-evidence) · [Research and documentation](docs/README.md) · [Aether AI](https://aethersystems.net/)

## What has been validated

<a id="read-the-evidence"></a>
<a id="atlas-delivery"></a>

### ATL4S | Offline validation and delivery

A receiving operator reviewed and approved one synthetic audit-logging repair on a disconnected Linux guest. The change survived a reboot. Rollback restored the original settings, and a signed revocation blocked a fresh attempt to apply the repair. A separate reviewer checked the signed apply and rollback receipts. The run used zero model inference calls and zero QPU calls. [Atlas Delivery qualification record](docs/research/atlas-delivery-qualification.md)

<a id="blu3-watchdog-terminal-demo"></a>
<a id="defensive-swarm-and-watchdog"></a>

<a id="live-scrambler-rotation-in-p-box"></a><a id="predator-r3d-and-predator-blu3"></a>

### BLU4 | Autonomous defense and incident response

In an Aether-owned guest, the application still answered correctly after the network route diverged from the approved path. Predator held the protected operation across a restart and resumed it after fresh route and application checks passed. In a separate Windows test, replaying a signed event left a single owner alert. [BLU3 watchdog records and recordings](docs/research/blu3-watchdog-validation.md)

<a id="live-predator-red-team"></a>

<a id="p-box-htb-training"></a><a id="p-box"></a><a id="disposable-pwnbox-for-autonomous-missions"></a><a id="hack-the-box-modules-and-demos"></a>
<a id="network-enumeration-with-nmap"></a><a id="p-box--htb-training"></a><a id="p-box-predators-disposable-linux-vm"></a><a id="hack-the-box-training-and-evidence"></a>
<a id="vercel-ai-sdk-redacted-local-p-box-replay"></a>

### R4D | Authorized offensive security

In a Hack The Box Academy training environment, Predator ran the network checks and recorded its observations. The operator supplied the exercise questions and submitted the answers. The completion record covers all 12 sections of the module and identifies which actions the agent performed. [Lab record and execution roles](docs/research/htb-academy-nmap.md)

## Platform capabilities

| Capability | Operator workflow |
| --- | --- |
| **R4D** | Set an authorized scope, investigate a security question, and check a candidate finding against the target software. |
| **BLU4** | Compare observed conditions with owner policy, pause a sensitive operation when required, and check recovery before resuming. |
| **ATL4S** | Inspect a proposed repair, approve the exact change, verify the outcome offline, and retain signed evidence for review or rollback. |

<a id="attack-chain-coverage"></a>
<a id="cve-research-catalog"></a>

<a id="research-sources"></a><a id="mitre-attck-chain-library"></a><a id="research-mode-start-with-a-chain-follow-the-cves"></a><a id="cross-reference-in-research-mode-and-drive"></a>
<a id="cve-catalog-and-database"></a>

**Chain library and vulnerability data.** The V17 registry contains **426 cataloged research chains across 18 routing categories**. This count measures library coverage. Predator links relevant chain steps to CVE JSON 5.x records and affected products. Separate enrichment adds NVD data, CISA Known Exploited Vulnerabilities (KEV) listings, and FIRST EPSS scores. Applicability to an individual system requires evidence from that system. [Historical V16 snapshot and catalog methodology](https://github.com/AetherAi4/Predator/blob/e0ceff1026b29409602b1763b7cf98d22367324f/README.md#attack-chain-coverage)

<a id="self-improvement-loop"></a>

<a id="genpool"></a><a id="gen3-adaptive-training"></a><a id="replay-path"></a><a id="genpool-the-wakesleep-learning-controller"></a>
<a id="gen3--gen4-the-self-improvement-loop"></a><a id="two-doors-when-model-1-fails"></a><a id="model-1s-replay-path-measured"></a><a id="three-ways-the-system-learns"></a>
<a id="what-would-count-as-self-improvement"></a>

## Model 1 and self-improvement research

Aether is training Model 1 to use verified experience on new security cases. In one evaluation on 400 held-out synthetic cases, accuracy rose from 49% before training to 91% after training. In a later experiment on cases where Model 1 stalled, automated search performed within the range of random hints. Sustained improvement across successive model generations remains an open research question. [Model 1 experiments and results](docs/research/quantum-comm-ops.md#self-improvement-loop)

<a id="search-order"></a><a id="gen3-private-security"></a><a id="the-cli-crucible-and-the-research-loop"></a><a id="crucible-adaptive-modeling-and-quantum-depth"></a>
<a id="the-compounding-loop"></a><a id="the-compounding-loop-quantum-depth-over-ratchet-cycles"></a><a id="codepro-and-system-2"></a><a id="the-operator-workspace"></a>
<a id="predator-features"></a><a id="clean-worktrees-and-unlimited-context"></a><a id="predator-rc-browser-views-and-ctf-work"></a><a id="generations-in-plain-english"></a>
<a id="three-engines"></a><a id="status-november-8-2026"></a><a id="measured-on-fixtures-no-quantum-computer-time-what-the-agents-measured"></a><a id="first-compounding-mission"></a>
<a id="joint5-compiler-the-ibm-fez-hardware-result"></a><a id="gen3-oss"></a><a id="what-the-public-research-found"></a><a id="banked-scientific-results"></a>
<a id="join-the-early-gen3-and-predator-ci-conversation"></a><a id="how-predator-chooses-the-next-move"></a><a id="nano-language-and-its-search-mechanics"></a><a id="agentpool-circuitpool-and-protocol-1"></a>
<a id="ways-to-work-with-aether"></a><a id="gen3-quantum-comm-ops"></a><a id="how-to-read-our-numbers"></a><a id="measured-on-ibm-hardware-400-agents-400-messages-one-ibm-job-five-seconds"></a>
<a id="crucible-adaptive-quantum-threat-modeling"></a><a id="status-at-a-glance-november-2026"></a><a id="predator-subsystem-map"></a><a id="how-a-mission-becomes-reusable-evidence"></a>
<a id="start-here"></a><a id="where-predator-is-today-november-2026"></a><a id="gemini-cli-private-crucible-sprint"></a><a id="sanitized-research-energy"></a>
<a id="gitlab-duo-private-crucible-research"></a><a id="gitlab-for-vs-code-private-report-filed"></a><a id="anthropic-sdk-private-crucible-research"></a><a id="the-lock-part-by-part"></a>
<a id="what-happens-in-one-cycle"></a><a id="quantum-depth"></a><a id="where-the-pins-come-from-the-attck-chain-library"></a><a id="ax--anthropic-sdk"></a>
<a id="codepro-and-system-2-how-the-fanout-runs"></a><a id="the-private-cli-around-it"></a><a id="gen4-research-and-qualification"></a><a id="what-each-part-does"></a>
<a id="the-three-engines-in-plain-words"></a><a id="replay-at-0-inference-solve-once-run-again-without-the-model"></a><a id="what-we-have-measured-so-far"></a><a id="first-compounding-mission-november-34-2026"></a>
<a id="built-and-reviewed-offline-experiments-l-and-m-november-3-2026"></a><a id="joint5-compiler-and-the-ibm-fez-result"></a><a id="the-ibm-fez-hardware-pilot"></a><a id="how-the-search-and-compiler-scale"></a>
<a id="gen3-oss-banked-scientific-results"></a><a id="join-the-community"></a><a id="developers-join-the-research-program"></a><a id="glossary"></a>

## Documentation

- [Evidence index](docs/README.md) — qualification records, training replays, software repair studies, and quantum experiments.
- [Safety and scope](SAFETY.md) — operator permissions and implementation status.
- [Security reporting](SECURITY.md) — private reporting channel for sensitive findings.
- [Earlier platform overview](https://github.com/AetherAi4/Predator/blob/e0ceff1026b29409602b1763b7cf98d22367324f/README.md) — architecture, experiment history, and glossary at the previous revision.
