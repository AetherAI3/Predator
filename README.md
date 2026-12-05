<p align="center">
  <a href="https://aethersystems.net/"><img src="docs/assets/aether-website-mark.svg" width="46" height="46" alt="Aether AI"></a><br>
  <strong>AETHER AI · PREDATOR</strong>
</p>


<h1><img src="docs/assets/predator-gen4-header.svg" width="840" alt="Predator Gen4 by Aether AI"></h1>

Predator is Aether AI’s cybersecurity platform for authorized security testing, incident response, and offline repair delivery. This public repository contains the architecture, recordings, and experiment results. Aether maintains the operator software privately.

<a id="what-has-been-validated"></a><a id="platform-capabilities"></a><a id="start-here"></a>

[Subsystem map](#predator-subsystem-map) · [R4D](#r4d--authorized-offensive-security) · [Nano](#nano-language-and-its-search-mechanics) · [Model 1](#model-1-and-self-improvement-research) · [BLU4](#defensive-swarm-and-watchdog) · [AntiFlock](#antiflock) · [ATL4S](#atlas-delivery)

[Engineering](#engineering-and-operator-tools) · [Research and results](#research-and-results) · [Evidence and glossary](#evidence-and-glossary) · [Access](#access-and-participation)

## Predator subsystem map

| Subsystem | Role in Predator | Where to go |
| :--- | :--- | :--- |
| [**R4D**](#r4d--authorized-offensive-security) | Tests systems within an authorized scope and records findings. | [Attack-chain library](#attack-chain-coverage) · [CVE catalog](#cve-research-catalog) · [Gen3 case files](#gen3-private-security) |
| [**Nano**](#nano-language-and-its-search-mechanics) | Evaluates watchdog rules and produces a record that can be replayed. | [Nano repository](https://github.com/AetherAi4/Nano) · [Search and replay engines](#three-engines) |
| [**Model 1**](#model-1-and-self-improvement-research) | Tests whether training and replay improve decisions on held-out cases. | [Experiment records](#model-1-experiments) |
| [**BLU4**](#defensive-swarm-and-watchdog) | Uses signed observations and owner policy to govern holds and recovery. | [BLU4 contract](docs/research/blu4-contract-v1.md) · [AntiFlock repository](https://github.com/AetherAi4/AntiFlock) |
| [**ATL4S**](#atlas-delivery) | Delivers approved repairs offline and records apply and rollback. | [Offline qualification](docs/research/atlas-delivery-qualification.md) · [Receipt verifier](docs/research/atlas-receipt-verification.md) |

Solid lines show documented handoffs. Dashed lines mark proposed or optional paths.

[![Predator subsystem map linking the CLI and MCP, research libraries, Crucible, System 1 and System 2, Nano, ATLAS, IBM hardware, BLU3, verification, replay, training, and Ship](docs/assets/predator-subsystem-map.svg)](docs/assets/predator-subsystem-map.svg)

<details>
<summary><strong>Read the subsystem map as text</strong></summary>

- **Operator interfaces.** The Predator CLI and RC provide a console and remote control. The local MCP bridge and Aether Cloud MCP expose separately scoped capabilities. The tool registry covers HTTP, Agent Browser and source tools. P-BOX runs disposable VMs for scoped work and HTB training with reviewed control, viewing and cleanup.
- **Research and decisions.** Drive tracks scope, revisions, hosts, budget and mission receipts. The MITRE ATT&CK chain bank, CVE catalog and source-grounded energy profiles inform Crucible. System 2, CodePro and CFC coordinate scoped AgentPool workers through shared IR and UCL memory. JEV can advise between Crucible stages. The opt-in System 1 gate applies a separate allow, ask or deny decision to tool calls using policy rules, operator review, or a configured JEV adapter.
- **Nano and quantum research.** Nano parses words and syntax into checked IR, executes deterministic rules and includes an adaptive energy tokenizer. The classical brute-force engine tests bounded candidates. ATLAS houses AQRC, the third engine in the research architecture. Its reconstruction and replay work is distinct from QUBO circuit compilation, where AQRC and joint5 feed Qiskit. Qiskit can use Aer or FakeFez for simulation and IBM Runtime for authorized physical QPU jobs. Quantum Comm Ops demonstrated sealed briefing delivery on IBM hardware. Its mission bus was tested in shadow mode. The optional Quantum Oracle is a bounded candidate source.
- **BLU4 defense.** BLU4 sensors sign what they observe on web servers, workstations, and MCP servers and agents. Two independent sensors must agree before a hold, an owner-signed capability bounds any action, and every step is a record the public verifier checks offline. The map also shows the earlier BLU3 pilot. Scrambler rotates approved routes, [AntiFlock](#antiflock) signs route observations, and an independent probe checks the service. Nano evaluates the watchdog rule and the receiver enforces local policy. In the local demonstration, ATLAS QOTC ordered checks on CPU and AgentPool collected evidence. Receiver policy controls CircuitPool replay, review and owner alerts.
- **Verification, reuse, learning and Ship.** Native reproduction, ASan and regression checks can run under qualified Predator CI profiles or self-hosted runners. Verified receipts feed the ATLAS evidence bank and Observatory. CircuitPool revalidates preconditions before local replay. Its opt-in ModelPool provides bounded model routing for CircuitPool callers. GenPool is opt-in and plan-only. Aether's Model 1 training experiments have separate evaluation and promotion gates. Predator Ship hands a bound PR draft to Aether Agent Ship for reviewed publication.

</details>

### How a mission becomes reusable evidence

The solid paths show the research loop and one qualified offline Atlas repair. The dashed path shows the direction for broader receiver rollout.

```mermaid
flowchart TD
    S["Set authorized scope"] --> C["Propose finding or repair"]
    C --> V["Verify the result"]
    V -->|Supported| E["Bank evidence"]
    V -->|Unknown or refuted| H["Halt or request review"]
    E -->|One qualified repair| A["Deliver offline with Atlas"]
    A --> R["Verify signed closeout"]
    E -.-> B["Broader receiver rollout"]
```

[Verify a Gen4 result on your machine](docs/research/atlas-receipt-verification.md)

Two more ways to check the evidence here, both offline:

- **Hybrid receipts.** New ATL4S client receipts carry two signatures, Ed25519 and ML-DSA-65, and both have to verify. The [v2 byte contract](docs/research/atlas-receipt-v2.md) defines the format and the strict verifier, which needs Node.js 24. So far this is proven on fixtures with disposable keys; no client has issued a v2 receipt yet.
- **One command for the whole repository.** `node tools/verify-core/predator-verify.mjs repo . --legacy-ed25519` checks every receipt under `docs/research/`. You can also [install the verifier on its own](packages/README.md), with `pipx` or as a single Node file, without cloning anything. The same verifier exists in Python with no dependencies, and the two give identical output on a shared set of 56 test cases. A PASS means the signatures and chain links hold under the listed keys. It says nothing about severity or about any research claim. [Verifier rules](tools/verify-core/SPEC.md) · [packaging status](tools/verify-release/README.md)

## Security workflows

<a id="live-predator-red-team"></a><a id="r4d--authorized-offensive-security"></a><a id="r4d--authorized-security-testing-in-p-box-and-htb"></a>

### R4D · Authorized offensive security

R4D is Predator’s subsystem for authorized security testing. The Gen3 case files document where each test ran, what it confirmed, and what was disclosed.

[P-BOX and HTB training](#p-box-htb-training) · [Attack-chain library](#attack-chain-coverage) · [CVE catalog](#cve-research-catalog) · [Gen3 case files](#gen3-private-security)

<a id="p-box-htb-training"></a>

#### P-BOX and HTB training

<a id="p-box"></a>
<a id="disposable-pwnbox-for-autonomous-missions"></a>

##### [P-BOX] Predator's disposable Linux VM

**Give Predator a goal, confirm the VM, and watch it work.** P-BOX is a disposable Linux pwnbox for authorized CTF and HTB missions, spawned when a hosted Pwnbox is unavailable.

| What you can do | How it works |
| :--- | :--- |
| **Confirm and start** | You confirm the VM before Predator starts the approved mission. |
| **Work toward longer goals** | Predator runs reviewed terminal actions, reads fresh guest output, picks the next step inside the approved mission. |
| **Watch, take over, resume** | Watch live, take control, hand it back, or stop. |
| **Clean up automatically** | The VM's disk is removed when you stop it or its lease expires. |

*The recording below includes challenge spoilers and visible lab command history.*

<p align="center">
  <a href="docs/htb/machines/ghostlink/README.md"><img src="docs/htb/machines/ghostlink/Ghostlink-VM-Predator-final-replay.gif" width="960" alt="P-BOX in action: guest recording from Predator's GLM-5.3 Ghostlink mission, with blank browser-loading frames removed."></a><br>
  <sub>P-BOX in action · Predator / GLM-5.3 · 670 recorded guest frames · <a href="docs/htb/machines/ghostlink/README.md">Ghostlink evidence and execution roles</a></sub>
</p>

<details>
<summary><strong>About this GLM-5.3 replay</strong></summary>

The GIF is from **Predator's GLM-5.3 Ghostlink mission in P-BOX**: 670 recorded guest frames at 1600 × 920, blank browser-loading frames removed. The [frame provenance](docs/htb/machines/ghostlink/replay-provenance.json) records the retained source-frame hashes and GIF hash. The [machine guide](docs/htb/machines/ghostlink/README.md) separates GLM-5.3's research from the operator's later actions; the recorder stopped before the final user and root challenge-file reads, which are documented separately.

</details>

<a id="hack-the-box-modules-and-demos"></a>

##### Hack The Box: training and evidence

**HTB is the test and training ground for Predator's agent and VM workflows.** Two examples: autonomous VM command work, and saved lab research with completion records and execution roles.

<a id="network-enumeration-with-nmap"></a>

*The Satellite replay includes challenge spoilers. Both GIFs are assembled evidence replays.*

<table>
  <tr>
    <th width="50%">Nmap course · autonomous VM work</th>
    <th width="50%">Satellite Exploitation · recorded lab work</th>
  </tr>
  <tr>
    <td width="50%" valign="top"><a href="docs/htb/academy/README.md"><img src="docs/media/predator-vpn-scan-preview.gif" width="100%" alt="Sanitized evidence replay of Predator and GLM-5.3 running Academy Nmap commands autonomously in an owned Ubuntu VM."></a></td>
    <td width="50%" valign="top"><a href="docs/htb/satellite-exploitation/README.md"><img src="docs/htb/satellite-exploitation/combined-replay.gif" width="100%" alt="Satellite Exploitation replay covering four saved Predator lab records and the owner-supplied completion certificate."></a></td>
  </tr>
  <tr>
    <td width="50%" valign="top"><strong>12/12 Academy sections completed.</strong> Predator through GLM-5.3 ran the VM commands autonomously; the owner supplied prompts and exercise questions and entered the answers.<br><a href="docs/htb/academy/README.md">Course record and replays →</a></td>
    <td width="50%" valign="top"><strong>9/9 labs completed.</strong> Certificate and account activity support completion; the replay covers four saved lab records.<br><a href="docs/htb/satellite-exploitation/README.md">Certificate, lab list, and replays →</a></td>
  </tr>
</table>

<details>
<summary><strong>More HTB records and replay notes</strong></summary>

| Module or track | Recorded progress | Open the guide |
| :--- | :--- | :--- |
| **Academy: Network Enumeration with Nmap** | **12/12 sections completed** · October 3, 2026 | [Completion record and two replays](docs/htb/academy/README.md) |
| **Satellite Exploitation** | **9/9 labs completed** · October 5, 2026 | [Certificate, lab list, and replays](docs/htb/satellite-exploitation/README.md) |
| **AI and ML Exploitation** | **1/17 labs HTB-accepted** · in progress | [Lab status and three replays](docs/htb/ai-ml-exploitation/README.md) |
| **Machine: BlockSynergy** | **User and root challenge files read** · October 5, 2026; owner confirmed | [Machine record and sanitized replay](docs/htb/machines/blocksynergy/README.md) |
| **Machine: Ghostlink** | **User and root challenge files read** · October 5, 2026; HTB submission unobserved | [Machine record and full-screen pwnbox replay](docs/htb/machines/ghostlink/README.md) |

The [earlier Pwnbox console preview](docs/media/predator-pwnbox-ttl-preview.gif) shows a separate reviewed guest-session check. AI/ML counts only HTB-accepted results. The machine guides separate Predator research from operator execution and say what each recording contains.

</details>

**[Browse all HTB modules, certificates, and replays →](docs/htb/README.md)**

<a id="the-cli-crucible-and-the-research-loop"></a>
<a id="crucible-adaptive-modeling-and-quantum-depth"></a>

#### Crucible: adaptive quantum threat modeling

**Think of a lockpick. Hold tension, test one pin at a time, keep every pin that sets.** Crucible starts from a pinned source revision, a defined question and fixed acceptance checks; nothing already verified can slip while the next candidate is tested.

<p align="center">
  <img src="docs/assets/crucible-lockpick.svg" width="960" alt="Illustrative Crucible lockpick diagram. A checkpoint holds verified evidence while candidate chains fan out. Modeled energy ranks tests; a native software receipt is required before a candidate can become a HIT. If configured, JEV gives advisory triage. Supported evidence and open obligations feed the next checkpoint, while the repair is validated separately. The four pins are schematic, not four executed workers."><br>
  <sub>One depth step of the loop, drawn as a lockpick.</sub>
</p>

The four pins show a **research design**, not four measured workers or native checks in every run. The [execution and evidence guide](docs/research/crucible-evidence-contract.md) separates the CFC selector, an admitted exploit ratchet and manual research, and defines the minimum candidate record and the native effect a zero-click claim needs. A model score, a worker proposal and a native result are different records.

<details>
<summary><strong>The lock, part by part</strong></summary>

##### The lock, part by part

| In the lock | In Crucible | What it does |
| :--- | :--- | :--- |
| **Tension wrench** | **Master checkpoint (C)** | Holds verified evidence with provenance, signatures where present, passes that must not be lost, and open obligations. A manual checkpoint is not signed merely because it has a C label. |
| **Pins** | **Candidate chains** | Fanout proposes alternatives from a checkpoint. A proposal and its QUBO ranking do not imply a native check ran. |
| **The click** | **Native check** | The software itself says whether a pin set. No native receipt, no click. |
| **A set pin** | **HIT** | Banked only with a native receipt. Misses, refutations and inconclusive results stay in the record with their limits. |
| **Choosing the next pin** | **QUBO selection and evidence gate** | Modeled energy ranks a test; native outcomes decide. JEV participates only when an admitted stage records a typed call and its usage; its decision is advisory. |
| **Working the set pin** | **Repair lane** | Pair a supported attack observation with a repair hypothesis and regression plan. A fix counts only after its own check. |

</details>

<details>
<summary><strong>What happens in one cycle</strong></summary>

##### What happens in one cycle

| Step | What happens |
| :--- | :--- |
| **Pin** | Freeze the source revision, scope, evidence and acceptance checks. The tension. |
| **Fan out** | Open several small candidate chains; each proposes a threat path or repair. |
| **Model** | State target facts, choices, constraints and provenance. A bounded QUBO can rank tests; not every library chain has a populated energy profile. |
| **Search** | Record the solver actually used. A classical minimum is valid; a simulator or quantum device is a separate, evidenced run. |
| **Validate** | Run the admitted native check and keep its receipt. A proposal without that check remains a hypothesis. Record HIT, miss, refutation or inconclusive accurately. |
| **Select and carry** | Carry supported evidence and open obligations into the next checkpoint. Verify any repair separately. |

</details>

<a id="the-compounding-loop"></a>
<a id="the-compounding-loop-quantum-depth-over-ratchet-cycles"></a>

<details>
<summary><strong>Quantum depth: how cycles chain together</strong></summary>

##### Quantum depth

Each cycle leaves a checkpoint; each checkpoint seeds the next intervention. A failed check can reveal a missing constraint or a repair obligation that shapes the next pin.

**C0 → Q1 → C1 → Q2 → C2 → Q3 → C3**

| Label | Meaning |
| :--- | :--- |
| **C** | A saved evidence checkpoint. The tension at that depth. |
| **Q** | A dependent quantum-method intervention when one actually ran. Manual C/Q shorthand can label research stages; the label alone is not an execution receipt. |
| **Quantum depth** | How many evidenced, dependent quantum-method interventions ran in one chain. Circuit depth is a different number: the size of the circuit inside one intervention. |

The **ratchet** keeps verified earlier results and negative evidence visible while the next candidate is checked; it does not guarantee the next candidate passes. In the [CharLS case](docs/research/charls-q3.md), Q3 used C2's remaining repair obligation to move from **16/24 to 24/24** protected test passes, keeping all 16 earlier passes.

[Product generations, research triggers and sources →](docs/research/generations.md)

</details>

<details>
<summary><strong>Methods, evidence, and current limits</strong></summary>

QUBO stands for quadratic unconstrained binary optimization; its energy is the modeled cost to minimize. Low energy is a reason to test a candidate, not proof it works; only the native check sets a pin.

The public CharLS and QPACK studies used quantum-circuit simulation; the [joint5 pilot](docs/research/ibm-fez-pilot.md) is a separate hardware record. [Jev](https://docs.typesafe.ai/introduction) can provide structured triage only after the stage path is enabled, qualified and deployed; a `NOT_CONFIGURED` field, an adapter in source, or an offline preflight is not a provider call. A participating run records its typed decision, call count and spend; JEV never terminates a chain on its own.

Where issued, signed custody binds research stages to source and artifacts. Manual notes and C/Q labels are not signed receipts. Live signed acceptance, server-side stage minting and variable-depth custody remain under validation. Each continuation needs its own scope, budget and admission.

Gen3 seeks attributable quantum advantage over credible AI-only and classical alternatives, with matched resources and independent replication. Quantum advantage and a measured Jev contribution remain unestablished. The lockpick figure shows control structure, not a measurement, a severity or a claim of advantage.

</details>

<a id="gen3-private-security"></a><a id="vercel-ai-sdk-redacted-local-p-box-replay"></a>

#### Gen3 Private Security · Vercel AI SDK

Predator tested the Vercel AI SDK in an isolated Linux guest using synthetic values. The replay shows the recorded session with private commands and finding details redacted.

<p align="center">
  <a href="docs/pbox-vercel-ai-sdk-showcase.md"><img src="docs/media/predator-pbox-vercel-ai-sdk-public.gif" width="960" alt="Redacted Predator P-BOX replay of local Vercel AI SDK security research. Actual terminal execution remains visible; private commands and finding-specific output are blurred, while synthetic saved values remain redacted."></a><br>
  <sub>Five actual guest captures · seven replay frames · selective FFmpeg blur · <a href="docs/pbox-vercel-ai-sdk-showcase.md">provenance and disclosure limits</a></sub>
</p>

| Target | Public material | Status |
| :--- | :--- | :--- |
| **Vercel AI SDK** | [Redacted local P-BOX replay](docs/pbox-vercel-ai-sdk-showcase.md) | Verified local result with synthetic values; no production access. |
| **Gemini CLI** | [Sanitized Crucible sprint graphic](docs/assets/gemini-cli-crucible-sprint.svg) | Three private Google Cloud VRP reports were under triage at the time of the October record. |
| **GitLab Duo** | [Private-research tactic map](docs/assets/gitlab-duo-crucible-private.svg) | Owner-controlled local validation; no vulnerability report filed. |
| **GitLab for VS Code** | [Predator P-BOX research visual](docs/pbox-gitlab-extension-research-visual.md) | Private report filed; technical record private. |
| **Anthropic SDK** | [Conditional AX research map](docs/assets/anthropic-sdk-crucible-private.svg) | Three owner-controlled local paths from one shared boundary; no report filed. |

<details>
<summary><strong>Gemini CLI, GitLab, and Anthropic SDK case files</strong></summary>

#### Gemini CLI: private Crucible sprint

On **October 9, 2026** Predator's manual research workflow ran a deep Gemini CLI Crucible sprint across the **C1 → Q173 checkpoint span**. Three reports were filed privately with Google Cloud VRP that day; they remain under triage with no severity or reward assigned.

<p align="center">
  <img src="docs/assets/gemini-cli-crucible-sprint.svg" width="960" alt="Aether AI Predator Gemini CLI Crucible sprint, October 9, 2026: three private filings, C1 to Q173 checkpoint span, and a high-level MITRE ATT&amp;CK tactic map."><br>
  <sub>Public taxonomy only: Defense Evasion → Execution → Credential Access → Exfiltration. No reproduction details or credential material.</sub>
</p>

##### Sanitized research energy

<p align="center">
  <img src="docs/assets/gemini-cli-crucible-energy-public.svg" width="960" alt="Two sanitized views of one caller-calibrated research model: generic additive terms and a conditional model comparison. The values are not measured vulnerability severity.">
</p>

Two views of **one caller-calibrated model checkpoint**, private attack-condition labels removed. Its weights are research bookkeeping: they do not verify a finding, measure exploit probability, establish quantum advantage, or set a Google bounty tier. Validation evidence stays in the private reports while triage is pending.

#### GitLab Duo: private Crucible research

An owner-controlled GitLab Duo sprint began **October 9, 2026**; the graphic is a **C1 → Q48 snapshot from October 10**; later manual checkpoints remain private. Labels mark research checkpoints, not executed quantum interventions or a paid CFC run. The local result maps at the [MITRE ATT&CK](https://attack.mitre.org/tactics/) tactic level to **Execution → Credential Access → Exfiltration**: a research map of an owned test, not a claim about an attack on another user.

**Private findings: technical details not disclosed, no vulnerability report filed, no severity or bounty assigned.** The saved evidence does not establish zero-click execution or a sandbox escape.

<p align="center">
  <img src="docs/assets/gitlab-duo-crucible-private.svg" width="960" alt="Aether AI Predator GitLab Duo private Crucible research, begun October 9, 2026. Manual C1 to Q48 checkpoint span and owner-controlled lab tactic map: Execution, Credential Access, Exfiltration. Not reported or technically disclosed."><br>
  <sub>October 10 snapshot · owner-controlled validation · tactic names only · no reproduction steps, secrets, or third-party data</sub>
</p>

#### GitLab for VS Code: private report filed

An owner-controlled research record was banked and a private report filed. Technical details and evidence stay private while disclosure is coordinated.

#### Anthropic SDK: private Crucible research

On **October 10, 2026** Predator banked **AX001–AX003**: three conditional outcomes of one shared trust boundary in owner-controlled local fixtures, with public [MITRE ATT&CK](https://attack.mitre.org/tactics/) lenses **Collection**, **Credential Access** and **Execution**. Parallel research paths, not one attack sequence or three confirmed vulnerabilities. The evidence does not establish a deployed lower-trust writer route, Claude-selected tool action, real credential exposure, or deployed code execution. **No vulnerability report filed; no severity or bounty assigned.** Reproduction details private.

<p align="center">
  <img src="docs/assets/anthropic-sdk-crucible-private.svg" width="960" alt="Aether AI Predator Anthropic SDK private Crucible research, banked October 10, 2026: AX001 Collection, AX002 Credential Access, and AX003 Execution as parallel conditional owner-controlled local paths. No deployed route, Claude-selected action, real secret, filed report, or assigned severity."><br>
  <sub>Owner-controlled fixtures · parallel tactic lenses · no reproduction steps, secrets, or third-party data</sub>
</p>

</details>

<a id="research-sources"></a>
<a id="attack-chain-coverage"></a>

<a id="mitre-attck-chain-library"></a>

<a id="where-the-pins-come-from-the-attck-chain-library"></a>

#### Attack-chain library

V17 catalogs **426 research chains in 18 categories**. Each entry records a hypothesis, its prerequisites, and its sources. A finding requires separate verification. The October 2026 V16 figure shows the earlier count of **424** and distinguishes [MITRE ATT&CK Enterprise tactics](https://attack.mitre.org/tactics/) from Aether’s AI injection, [MCP](https://owasp.org/www-project-mcp-top-10/) and memory-safety research areas. Most entries have no calibrated energy model.

<p align="center">
  <img src="docs/assets/attack-buckets-v16.svg" width="960" alt="Predator research map: 424 source-bank chains, 15 MITRE ATT&amp;CK Enterprise tactic labels, 18 routing buckets, and separate Aether areas for AI injection, MCP Top 10, and memory-safety primitives. GX Gemini CLI, GLX GitLab Duo, and AX Anthropic SDK are case-family labels only."><br>
  <sub><a href="docs/assets/attack-buckets-v16.svg">Open the full-size research map</a> · GX, GLX, and AX are public case-family labels; no exploit steps are shown.</sub>
</p>

<details>
<summary><strong>What a chain contains, research mode, and the AX family</strong></summary>

| What a chain contains | Why it helps |
| :--- | :--- |
| **Connected steps** | Show how a proposed path depends on earlier conditions. |
| **Prerequisites and references** | Keep the model tied to stated assumptions and cited sources. |
| **Routing category** | Organize the review around the relevant research surface. |

<a id="research-mode-start-with-a-chain-follow-the-cves"></a>

**Research mode** follows chain and CVE references to develop cited hypotheses, counterexamples and proposed extensions; it is the c-stage of a pin. Source review and checks on the software must establish observed behavior before a modeled path becomes a finding.

##### AX · Anthropic SDK

AX001, AX002 and AX003 mark conditional local research paths with **Collection**, **Credential Access** and **Execution** tactic lenses. They share one trust boundary and are shown separately in the [Anthropic research card](docs/assets/anthropic-sdk-crucible-private.svg). The map does not claim a sequential exploit, a deployed integration or a vendor-confirmed finding.

</details>

<a id="cve-research-catalog"></a>

#### CVE catalog and database

The CVE library connects chain references to vulnerability records by CVE ID. The source record describes affected products and links to advisories. Enrichment adds context for review.

| Part of the catalog | What it contributes |
| :--- | :--- |
| **CVE source records** | [CVE JSON 5.x](https://github.com/CVEProject/cvelistV5) imports and affected-product information. |
| **Enrichment** | NVD adds vulnerability information. CISA’s Known Exploited Vulnerabilities (KEV) catalog flags documented exploitation. FIRST EPSS estimates the probability of exploitation. |
| **Research review** | Deep-cycle integration reads shortlisted full CVE cards before ranking and records what was reviewed. |

<a id="cross-reference-in-research-mode-and-drive"></a>

**Drive** uses the approved mission's pinned evidence for investigation and validation. Coverage and freshness depend on completed imports and pinned snapshots.

<a id="nano-language-and-its-search-mechanics"></a>

<a id="nano--language-runtime-and-verification"></a>

<a id="nano--rules-search-and-replay"></a>

### [<img src="docs/assets/nano-readme-badge.png" width="24" height="28" alt=""> Nano · Rules, search, and replay](https://github.com/AetherAi4/Nano)

Predator uses Nano so a watchdog decision can be replayed from the same rule and observations. Nano compiles rules into a checked intermediate representation, evaluates the inputs the host supplies, and records its proposed decision. In the [recorded route pilot](#recorded-blu3-pilots), Nano proposed a hold and the receiver applied local policy. Predator’s search and replay experiments use Nano to study which candidates to test and which verified steps can be reused.

[Language reference](https://github.com/AetherAi4/Nano/blob/main/docs/language.md) · [Run receipts](https://github.com/AetherAi4/Nano/blob/main/docs/receipts.md) · [Search and replay engines](#three-engines)

```mermaid
flowchart LR
    S[".nano source"] --> C["Compiler<br/>lexer → parser → type checks"]
    C --> IR["Validated IR"]
    IR --> R["Deterministic runtime<br/>host-injected inputs"]
    R --> G["Host gate<br/>scope + local authority"]
    G --> L["Ordered run log + receipt"]
    L --> V["Independent verifier"]
    V -->|supported| B["Evidence / replay candidate"]
    V -->|unknown or refuted| H["Record, halt, or review"]
```

<a id="three-engines"></a><a id="the-three-engines-in-plain-words"></a><a id="how-nano-represents-a-stalled-case"></a>

#### 1. Adaptive energy tokenizer

When a test stalls, the experimental tokenizer turns the checkpoint into a bounded set of choices. It ranks them by estimated cost and updates the ordering after each trial. Nano’s compiler lexer handles source syntax separately.

<p align="center">
  <a href="docs/assets/engine-nano-tokenizer.svg"><img src="docs/assets/engine-nano-tokenizer.svg" width="960" alt="Nano encodes a saved halt as bounded tool-call choices, assigns hand-written energy estimates without seeing the answer, and updates the next choice from blind feedback. A verifier-confirmed hit stops the search. The scripted reader improved search efficiency; Model 1's PL1 test showed no lift over random hints."></a>
</p>

On 260 synthetic cases, a scripted reader needed about two tries with the tokenizer, versus 23 with random search and about two with all calls supplied. A miss counted as 32 tries. With Model 1 reading the hints, the tokenizer scored 15 verified cases, within the random range of 11–19. The score was hand-written for this test. [Search-order evidence](#search-order)

#### 2. Classical brute-force engine

The classical engine tests candidates on a CPU. In the tokenizer experiment, it stopped when an independent verifier confirmed a result or the run used all 32 attempts. A separate selection experiment checked all 65,536 combinations in each block of 16 and cross-checked the winner.

<p align="center">
  <a href="docs/assets/engine-classical-search.svg"><img src="docs/assets/engine-classical-search.svg" width="960" alt="The classical engine replays one candidate's tool calls, receives blind feedback, and tries another candidate while the 32-try budget remains. A scripted reader makes a candidate claim; only independent verification ends with a hit. Exhaustion stops without a hit. No model runs inside the engine, and the optional quantum sampler is not wired into this loop."></a>
</p>

The optional quantum sampler played no part in these runs. A separate Gen2 experiment favored a 90/10 exploration split. A historical Gen3 replay favored the same split on one mission. [Search-order results](#search-order)

#### 3. Reconstruction and replay

Replay lets Predator reuse a procedure or a recorded path. Synthetic tests covered a hand-written procedure and a teacher path replayed on the same case. AQRC is a separate Atlas research project that tests whether steps from a trained network can be reconstructed for reuse.

<p align="center">
  <a href="docs/assets/engine-aqrc-reconstruction.svg"><img src="docs/assets/engine-aqrc-reconstruction.svg" width="960" alt="AQRC checks that a toy-network step repeats across retraining, keeps its function, and affects the output when broken. Passing steps are reconstructed through bypass, linear, low-rank, or simulated 3-qubit routes, compared with a same-size classical baseline, and retained only if behavior matches. These are toy-network simulator results; AQRC has not compiled Model 1 or run on quantum hardware."></a>
</p>

AQRC checked whether a step recurred after retraining, kept its function, and affected the output. On toy networks, it compared direct, linear, low-rank, and simulated three-qubit replacements against classical baselines. Its results cover simulation only. Compiling Model 1’s own steps remains a research goal. [Separate IBM Fez compiler pilot](#joint5-compiler-the-ibm-fez-hardware-result)

<p align="center">
  <a href="docs/research/quantum-comm-ops.md#self-improvement-loop"><img src="docs/assets/model1-replay.svg" width="960" alt="Design figure with first measurements: replay at about zero model inference. First time: Model 1 reasons, search and tools find the way, the verifier proves it, AQRC compiles a replayable step, Atlas stores it. Next time: a new pin arrives, it matches a stored step, the step is replayed, the result comes back, with model inference near zero. Measured on fixtures: a hand-written replay skill answered 8,400 of 8,400 pins on its home ground with no model but asserted false things on 5 of 11 unfamiliar code shapes; templates compiled from 400 verified traces of the hand-written walker answered 0 percent of unseen pins; replaying a proven path paid only when it handed over the decision, 27 of 32 findings against 13 to 14."></a>
</p>

A hand-written procedure passed 8,400 checks on familiar inputs and made false assertions on five of 11 unfamiliar shapes. Templates from 400 traces solved 0% of unseen cases. The figure shows the longer-term design for storing verified steps. [Measured teacher-path replay](#replay-path)

<a id="gen3-adaptive-training"></a>
<a id="self-improvement-loop"></a>

<a id="model-1-and-self-improvement-research"></a>

<a id="gen3--gen4-the-self-improvement-loop"></a>

### Model 1 · Training and replay

Aether trains adapters for a nine-billion-parameter model on synthetic cases with known answers. On 400 held-out cases, accuracy rose from 49% to 91%. On a harder cross-function task, the model verified 18 of 46 planted findings. These runs measure individual skills. Sustained improvement across generations is still an open question.

<p align="center">
  <a href="docs/research/quantum-comm-ops.md#self-improvement-loop"><img src="docs/assets/model1-rsi-loop.svg" width="960" alt="Design figure with what each step has measured: the self-improvement loop. Model 1 works the pin; when it is stuck the exact point is saved. If evidence is missing, door 1, search: an adaptive energy tokenizer (Nano) makes a small search and a classical engine tries candidates, with a quantum oracle optional. If the evidence is on screen, door 2, absorb: train the decision (run D1). Both lead to an independent verifier, then the Atlas bank, then replay at about zero model inference and training into the next Model 1. Status: Model 1, halts, the search door and the verifier measured; the absorb door preregistered; the bank design; replay partly measured; fewer rescues next generation not measured."></a>
</p>

In a 60-case replay test, an independent verifier confirmed 13–14 of 32 findings when the model started from partial teacher paths and 27 from the full path. False alarms stayed high at every depth. The next registered experiment, D1, tests whether training helps the model decide correctly when the evidence is already visible. [Model 1 experiments, figures, and limitations](#model-1-experiments)

<a id="defensive-swarm-and-watchdog"></a>
<a id="blu4--autonomous-defense-and-incident-response"></a>
<a id="blu4--defense-and-incident-response"></a>

### BLU4 · Defense and incident response

BLU4 is Predator’s defensive subsystem. Its receiver checks signed sensor observations and uses owner-approved policy to decide whether to hold an operation, switch a service to safe mode, or allow recovery. A reviewer can verify the evidence and decision chain offline. Aether maintains the receiver software privately and publishes the [record formats, fixtures, and verifier](docs/research/blu4-contract-v1-e2e/README.md) here.

[Decision rules](#how-blu4-makes-a-decision) · [Verify a BLU4 record](#checking-a-blu4-record-yourself) · [Recorded BLU3 pilots](#recorded-blu3-pilots)

<a id="antiflock"></a>

#### [<img src="docs/assets/antiflock-readme-badge.png" width="32" height="28" alt=""> AntiFlock · Signed route observations](https://github.com/AetherAi4/AntiFlock)

AntiFlock is an open-source project for verifying network routes on systems you control. Predator uses its signed route observations to check whether traffic is taking the owner-approved path, even when the application still responds. In the earlier BLU3 pilot, AntiFlock supplied route evidence, a separate HTTPS probe checked application health, and [Nano](#nano-language-and-its-search-mechanics) proposed a hold when the route differed. The receiver enforced local policy and required fresh route and health evidence before recovery.

[AntiFlock demo](https://github.com/AetherAi4/AntiFlock#run-the-demo) · [Predator route-hold walkthrough](docs/research/blu4-route-hold-demo.md)

#### How BLU4 makes a decision

1. **Sensors report what they see.** Each sensor has its own key and signs every observation: firing, healthy or quiet.
2. **Two independent sensors have to agree.** One sensor on its own never causes a hold. Each sensor gets one vote, and that vote is its newest report, so a sensor that has since reported healthy no longer counts as firing.
3. **Silence is never treated as safe.** A sensor that stops reporting shows as blind on the coverage map. It does not show as quiet.
4. **The owner decides what BLU4 may do.** An action needs a capability signed by the owner with two signatures, Ed25519 and ML-DSA-65, and both must verify. Without one, BLU4 records what it would have done and changes nothing.
5. **Actions can be undone.** The response is a switch to safe mode: a hardened backend keeps answering while the problem is looked at. Recovery needs fresh evidence that the problem has cleared, and the recovery is signed too.
6. **Rules earn the right to act.** A rule starts in observe, moves to would-hold, and reaches hold only on recorded evidence and the owner's signature. One false hold sends it back down automatically.

[BLU4 contract v1](docs/research/blu4-contract-v1.md) · [Promotion ladder](docs/research/blu4-promotion-ladder-v1.md) · [End-to-end chain](docs/research/blu4-contract-v1-e2e/README.md)

#### What BLU4 can watch

One sensor kit covers every kind of system below. A sensor enrols a key, signs its observations and reports its own health, so adding a new kind of system does not need a new receiver.

| System | What the sensors notice | Safe mode | Status |
| :--- | :--- | :--- | :--- |
| **Web and hosted servers** | Reverse-proxy errors at the edge, new processes and listening ports on the host, a network route that differs from the approved one, and any state-changing endpoint that answers without a credential. | Traffic moves to a hardened backend and moves back on recovery. | **built, not yet run** on an enrolled host. Rehearsed with a real NGINX: every request was served through the switch after one retry. |
| **MCP servers and AI agents** | Each tool call is recorded from both sides, the agent's client and the tool server. BLU4 notices a call outside the agent's grant, a tool list that changed since enrolment, and a burst of writes. Arguments appear only as keyed digests, never as content. | Read tools keep working. Each write waits for a person to approve that exact call. | **measured on fixtures**: 36 of 36 calls seen on both sides on a test agent and server. Not yet run with a production agent. |
| **Laptops and workstations** | New listening ports, new startup items and new outbound destinations. The sensor reads socket tables and folder entry names. It opens no file contents and makes no network connection. | Advisory only. It writes a plain note and changes nothing on the machine. | **measured** on one Linux machine: six observations, verified in both shells. Not yet run on macOS or Windows. |
| **Clusters and service meshes** | Planned: workload changes and connections between services that were never seen before. Two sensors on the same node will count as one, because they share the same failure. | Planned: per workload, never cluster-wide. | **design**. Not built. |

Sensors send their observations to the receiver over mutual TLS. The receiver accepts only the next record in each sensor's chain and records a gap as blind. In a loopback test it caught 100 of 100 injected gaps, replays and reorders. It has not yet run between two machines.

[Sensor kit and coverage map](docs/research/blu4-sensor-kit-v1.md)

#### What an operator sees

- **A coverage map.** For each protected system: which sensors are live, when each last reported, and where BLU4 is blind. It is built only from signed observations.
- **Why a decision was made.** `predator-verify blu4-why` explains a hold or would-hold after verifying it: which sensor said what and when, what was not cited, which sensor later reported healthy, and what the receiver did.
- **Agree or disagree, signed.** An operator answers a decision with one command. The answer is a signed record under its own operator key, so judging a decision stays separate from authorising one. These answers are the evidence a rule needs to move up the ladder.
- **Recordings that replay.** The observations a run delivered can be recorded and replayed offline with the network blocked, so a proposed rule is tested against real history before it sees live traffic.

[Why view and operator answers](docs/research/blu4-why-v1.md) · [Replay recording format](docs/research/blu4-replay-recording-v1.md)

#### Offense feeds defense

R4D and BLU4 work as a pair. On systems the owner has authorized in a signed scope:

- **Findings a person can act on.** Each finding says what is exposed, how it was confirmed, the exact fix, and one command that re-tests it.
- **Fixed findings stay fixed.** A fixed finding's re-test joins a permanent regression set. If the issue comes back, the next run reports it as returned and links the original.
- **A gate before release.** A release pipeline can ask for a signed pass or refuse. A known open finding passes only under a waiver that names an owner, a reason and an expiry.
- **A scored range.** R4D runs its preregistered steps against a guest that BLU4 watches, and the scoreboard reports detection per step, with false holds on clean traffic shown alongside.

All four are **measured on fixtures** on a loopback copy of the range. No scored range run exists yet. [Finding, regression and gate records](docs/research/r4d-findings-v1.md) · [Range scoreboard format](docs/research/blu4-range-scoreboard-format.md)

#### Checking a BLU4 record yourself

The verifier needs no account and no network. It ships as a Python package, a single Node file and a single HTML page you open from disk. All three give the same verdict on the shared test cases.

~~~sh
pipx install "git+https://github.com/AetherAi4/Predator#subdirectory=packages/predator-verify-py"
predator-verify blu4 --trust trust.json observation.json hold.json action.json recovery.json
~~~

A PASS means every signature verified under the keys you trusted, every record follows the one before it, and each action sat inside a capability that was valid for it. It says nothing about whether the traffic was an attack. [Install options and checksums](packages/README.md)

#### What has and has not been proven

| Claim | Status |
| :--- | :--- |
| One signed chain, from two observations through a hold, safe mode and recovery, verifies offline in both verifier shells | **measured**, with test keys on one machine |
| The two verifier shells agree on every shared test case | **measured** on Linux |
| BLU4 holding a real production service | **not run** |
| A scored attack-and-defense range run | **not run** |
| Any rule promoted to hold on a real receiver | **not run** |
| macOS, Windows and Firefox runs of the verifier | **not run** |

#### Recorded BLU3 pilots

These BLU3 recordings show the route check that BLU4 builds on. They cover the [AntiFlock](#antiflock) evidence handoff, a hold that survives a receiver restart, and the checks that clear it.

#### Route hold walkthrough

In a local Windows run with signed synthetic route evidence, the BLU3 receiver held a protected operation while the application’s HTTPS health check returned `204`. The hold survived a restart with route evidence missing. Fresh route and health evidence cleared it.

Replaying the same signed event after restart kept one owner alert. Withdrawing the owner grant before delivery sent the case to review with no new alert. [Six-case walkthrough and public component tests](docs/research/blu4-route-hold-demo.md)

#### Live Scrambler rotation in P-BOX

In an Aether-owned P-BOX guest, Scrambler switched three times between two NGINX backends. Each switch began with a signed request.

![Live BLU3 pilot showing a Scrambler cutover, a watchdog hold that survives restart, verified recovery, and Atlas reporting missing evidence](docs/media/predator-blu3-live-scrambler.gif)

| Step | Observed result |
| :--- | :--- |
| **Healthy cutover** | The signed route matched the approved path and the HTTPS probe passed. Predator allowed the protected operation. |
| **Route mismatch and restart** | The HTTPS probe passed. The signed route differed from the approved path, so Nano triggered a hold. The hold and redacted incident survived a receiver restart with the evidence source absent. |
| **Verified recovery** | Fresh route and application evidence verified the last good path. Predator allowed the protected operation again. |
| **Report removal** | Atlas showed missing coverage when the receiver report disappeared. |

CircuitPool rechecked a separately signed historical review after reopening and marked it stale at expiry. The GIF includes seven native status captures from the disposable Debian guest. Atlas read the live receiver report over loopback, and Chrome rendered the recorded states in a replay test.

#### BLU3 watchdog terminal demo

The left terminal sends a signed AntiFlock test event that reports a route change. The right terminal shows the enrolled BLU3 receiver handling it on the same Windows machine.

![Two terminals showing a signed route change, Nano pausing, Atlas QOTC coordinating three workers, and a single owner alert](docs/media/predator-blu3-canary-demo.gif)

Nano requested a pause. Three local workers checked the route, endpoint, and identity. The receiver requested review, then issued one owner-authorized alert. After the receiver reopened its inbox, replaying the signed event produced no duplicate. Removing the owner’s grant returned the case to review.

This recording uses synthetic evidence sent over Windows loopback. The watchdog, QOTC planner, worker dispatch, policy checks, and inbox writes ran live in the local development build.

#### Proposed response architecture

The proposed response extends the local pilot. Workers gather evidence and recommend actions. The receiving owner sets the policy for containment, revocation, isolation, or notification.

```mermaid
flowchart TD
    T["Host, network, and identity telemetry"] --> W["Nano watchdog<br/>pause / observe; fail closed"]
    W --> F["Incident fanout<br/>AgentPool / CFC"]
    F --> E["Evidence worker<br/>process / file / packet / auth"]
    F --> S["Scope worker<br/>affected assets / identities"]
    F --> B["Behavior worker<br/>TTP / chain / confidence"]
    F --> C["Containment worker<br/>suggest lowest-risk step"]
    E --> X["Correlated incident state<br/>confidence / contradictions / missing evidence"]
    S --> X
    B --> X
    X --> G["Receiver policy gate<br/>local authority"]
    C --> G
    G -->|pre-authorized| A["Contain / revoke / isolate / alert"]
    G -->|uncertain or outside policy| H["Observe / preserve / request review"]
```

Workers report confidence, contradictions, and gaps across host, network, identity, and application evidence. A receiver can contain a verified compromise before it knows who was responsible. Uncertain cases go to review. [Demonstrated controls and response policy](SAFETY.md)

<a id="atlas-delivery"></a>
<a id="atl4s--offline-validation-and-delivery"></a>

### ATL4S · Offline validation and delivery

ATL4S is Predator’s offline delivery subsystem. An operator on a disconnected machine can approve and apply an exact signed repair. A reviewer can later verify the signed apply and rollback receipts offline.

The Atlas Delivery qualification covered **one synthetic audit-logging repair** on an Aether-owned Linux guest with no network adapter. The client installed the package from read-only media and the operator approved the change. Logging turned on, report behavior stayed the same, and the repair survived reboot. Repeating the request produced one commit. Rollback restored the original settings, and a signed revocation blocked a fresh apply.

![Atlas Delivery on a disconnected Linux guest. The operator approves the audit-logging change, applies it once, reboots, rolls it back, and hands signed receipts to a reviewer.](docs/media/predator-atlas-delivery.gif)

The reviewer verified apply and rollback under two separate challenges and recovered both signed receipts after the transfer copies were removed.

Those two receipts are signed with Ed25519 alone. The [v2 receipt format](docs/research/atlas-receipt-v2.md) adds an ML-DSA-65 signature beside it, and the published receipts stay exactly as they were issued.

| Measured in this qualification | Result |
| :--- | :--- |
| Signed repair package | 978 bytes |
| Offline installation | 4.88 seconds with dependencies staged |
| First apply | 115 milliseconds |
| Approved apply attempts / commits | 2 / 1 |
| Model inference calls / QPU calls | 0 / 0 |

[Qualification evidence and run conditions](docs/research/atlas-delivery-qualification.md) · [Verify the apply and rollback receipts](docs/research/atlas-receipt-verification.md)

## Engineering and operator tools

<a id="clean-worktrees-and-unlimited-context"></a>
<a id="predator-rc-browser-views-and-ctf-work"></a>

<a id="the-private-cli-around-it"></a>

### Private operator CLI

The private **Predator CLI** brings research, tools and persistent evidence into one conversation: choose an available Aether model, keep each run attached to its sources and approved scope, continue from saved work. Restart checks verify the task, worktree and memory-pool identity.

<p align="center">
  <img src="docs/assets/predator-cli-console-preview.png" width="800" alt="Predator CLI console preview with red Predator branding, a mission label, and context indicators."><br>
  <sub>Predator CLI console preview · illustrative layout and counters</sub>
</p>

| Capability | What it does |
| :--- | :--- |
| **Research and Drive** | Cross-reference chains and CVEs, review candidates, run approved investigation and validation stages. |
| **Predator RC** | Follow browser and CLI activity through an encrypted relay, take over, hand control back. |
| **[P-BOX](#p-box)** | Spawn a disposable Linux pwnbox for a confirmed mission, with live viewing, operator control and automatic cleanup. |
| **Guest consoles** | Work through supported Pwnbox/noVNC sessions or an owned VM in an authorized training lab. |

<details>
<summary><strong>Browser, RC, and guest-session status</strong></summary>

Supported Pwnbox/noVNC sessions have recorded attachment, observation, reviewed input, human takeover, resume and cleanup. An owned Ubuntu VM supplied the Academy workflow shown earlier. Other CTF, Sherlock, VM and VPN environments need their own scope and validation.

RC is in controlled private preview: the production viewer and relay have been exercised in an owner validation; the complete sign-in, mission selection and controller hand-back journey remains under validation. Browser and guest sessions need a fresh check after interruption.

</details>

<a id="codepro-and-system-2"></a>
<a id="the-operator-workspace"></a>
<a id="predator-features"></a>

### CodePro and System-2: how the fanout runs

**Many workers, one evidence trail.** CodePro gives several workers the right context at once and reads their answers back as one record.

| Part | What it does, in plain terms |
| :--- | :--- |
| **CodePro fanout** | In an admitted run, starts scoped workers and records each returned claim and provider receipt. A manual turn or unavailable dispatch path is not a completed fanout. |
| **System-2 shared IR** | Aligns claims, evidence references and open questions from workers using the same intermediate representation. |
| **Clean model worktrees** | Source-backed runs can isolate model work in pinned Git worktrees; the run record names the actual checkout and revision. |
| **[Unlimited Context (UCL)](https://github.com/AetherAI3/Unlimited-Context-LLM)** | Keeps source-backed evidence in named memory pools across sessions and models. "Unlimited" means retrieval reach: relevant slices enter the model's normal attention window. |

**Evidence-accounting update:** a tested System-2 draft counts supporting sources rather than repeated statements; integration pending. [What was tested →](docs/research/quantum-comm-ops.md#system2-evidence-accounting)

<details>
<summary><strong>CodePro implementation links</strong></summary>

[System-2 orchestration](https://github.com/AetherAI3/AETHER-CLOUD/tree/main/lib/orchestrator/system2) · [Native compiler](https://github.com/AetherAI3/AETHER-CLOUD/tree/main/native) · [Benchmarks](https://github.com/AetherAI3/AETHER-CLOUD/tree/main/bench)

*Implementation links require repository access.*

</details>

### AgentPool, CircuitPool, and Protocol 1

**Design view:** these are separate jobs in one evidence path—parallel investigation, reusable procedures, and an optional decision signal.

```mermaid
flowchart LR
    O["Owner mission + capability envelope"] --> A["Admission / scheduler"]
    A --> AP["AgentPool<br/>scoped worker proposals"]
    AP --> IR["Shared evidence / System-2 IR<br/>claims + provenance + open questions"]
    IR --> CP["CircuitPool / replay<br/>match preconditions or search"]
    CP --> P1["Protocol 1<br/>JEV decision stage"]
    P1 -->|enabled, qualified, deployed| JEV["Typed JEV triage<br/>advisory; call + spend recorded"]
    P1 -->|not configured| NC["Record no JEV call"]
    JEV --> NV["Native verifier + receipt"]
    NC --> NV
    NV -->|supported| BANK["Evidence bank"]
    NV -->|miss / refuted / inconclusive| KEEP["Retain outcome + open obligation"]
```

- **AgentPool** admits workers under an owner-approved mission and capability envelope. Workers return scoped proposals and evidence to shared IR; that shared record does not give workers permission to execute, sign, or verify one another's work.
- **CircuitPool** is the shelf for executable solved procedures and replay. Each procedure keeps its preconditions and provenance; replay is considered only when those preconditions match and the receiver admits it. This is separate from an optional QPU search backend, which can provide candidates but cannot establish truth.
- **Protocol 1 (JEV decision integration)** is a proposed, optional typed handoff for structured triage. JEV may guide which candidate to inspect next; it cannot issue the native verdict, authorize an action, bank a result, or terminate the chain. A participating call must come from an enabled, qualified, deployed stage and record its typed decision, call count, and spend. `NOT_CONFIGURED` means no JEV call.

The native software check and its receipt remain the evidence gate. The public record has not established a measured JEV contribution; an adapter in source or an offline preflight is not a provider call. See the [Crucible evidence contract](docs/research/crucible-evidence-contract.md).

<a id="genpool"></a>

#### GenPool: the wake/sleep learning controller

**v0 · opt-in · plan-only.** GenPool sits beside AgentPool and CircuitPool. It takes pinned mission and corpus candidates from operators or agents and prepares the next learning cycle for Model 1. Its objective is to turn verified experience into better models and reusable capability, while planning efficient parallel trials on declared compute.

The **sleep cycle** is the organizing loop: freeze an experience window, consolidate it, propose material and learning recipes, plan independent evaluation, then either release a qualified candidate or keep the current champion. In v0, freezing, consolidation, planning, and release-decision checks run locally; material generation, training, evaluation runs, and checkpoint release remain unexecuted plans.

| Part of the cycle | What GenPool checks or plans |
| :--- | :--- |
| **Evidence and material** | Pins sources and provenance; builds minimal-witness, furthest-checkpoint, contrast, and plateau views; protects source-family splits before generation. Atlas M1 screens and M2 replicates evidence when Atlas is available. Native verification supplies labels; energy scores cannot supply an answer or reward. **M1/M2 are funnel stages, not Model 1/Model 2.** |
| **Learning recipes** | Plans SFT/LoRA, distillation, DPO, RFT, RLVR, and controller trials from a pinned parent. Generated scenarios remain proposals until checked. Combining adapters creates a new candidate whose expected lift starts unknown. |
| **Parallel compute** | Calculates VRAM fit, isolated trial branches and destinations, placement, budget reservations, backpressure, and an evaluation reserve configurable up to 90% of the planning budget. Plan-only makes no real reservations. Memory, throughput, and price stay labelled assumed until measured. AgentPool worker slots are API-call capacity, not GPU capacity; CircuitPool contributes read-only model, usage, and replay views. |
| **Lift and observability** | Keeps expected, pilot, and confirmed lift separate; expected lift stays unknown without comparable evidence. Emits a plan and a validated projection for the Atlas Observatory. Promotion needs candidate-specific held-out evidence, contamination checks, confirmed positive lift, and a passed uplift gate; otherwise the champion and generation label stay unchanged. |

<details>
<summary><strong>Audited implementation snapshot and next Model 1 steps · November 25, 2026</strong></summary>

Both source-pin hardening changes are merged:

| Implementation | Audited merge | What it establishes |
| :--- | :--- | :--- |
| [Predator #508](https://github.com/AetherAI3/AETHER-PREDATOR-M/pull/508) | `ecbfb6e9` | The PM1 lane supplies the sealed-family manifest as a committed blob. IDs are seed-qualified. GenPool verifies the commit, lane reachability, path, blob identity, and returned bytes with Git replace objects disabled; missing or mismatched protection fails closed. The configurable evaluation reserve may reach 0.9. |
| [Atlas #195](https://github.com/AetherAI3/AETHER-ATLAS/pull/195) | `81f5f7ba` | The scoreboard's pinned-count source check requires `lane_ref` and a reachable commit, independently hashes the blob bytes, and disables Git replace objects and environment overrides. |

*Implementation links require repository access.* These pins establish source identity and lineage; they do not establish training lift.

The next integrations are reviewed separately:

1. **PM1 trace adapter:** read per-pin trace runs and reject a run whose seed lies outside its split's declared range.
2. **Training-material pin:** pin PM1's 668-row training file by commit and blob, then hash it without parsing its contents in GenPool.
3. **E006-F plan:** prepare the LoRA pass through GenPool after those integrations are audited, still plan-only.

</details>

**Execution remains blocked.** GenPool v0 refuses every runner and `--execute`, even with an authorized spend record. Actual training needs explicit owner spend approval plus separately reviewed executor wiring. The proposed approximately $5 GPU probe and any subsequent capped run each need approval; producing a plan grants none. v0 does not train, call paid generators, rent compute, submit IBM jobs, or release a checkpoint.

## Research and results

[Software repair studies](#banked-scientific-results) · [Model 1](#model-1-experiments) · [Search order](#how-predator-chooses-the-next-move) · [Quantum communications](#gen3-quantum-comm-ops) · [Compiler benchmarks](#joint5-compiler-the-ibm-fez-hardware-result) · [Project history](#gen3-research-and-architecture)

<details>
<summary>How to read the measurements</summary>

#### How to read our numbers

| Label | Meaning |
| :--- | :--- |
| **MET** / **NOT MET** / **NOT RUN** | Every gate was preregistered before the run; the verdict is reported either way, misses included. |
| **measured on IBM hardware** | A run on a real IBM quantum device, with IBM's billed time and signed receipt. |
| **measured on a simulator** | A classical simulation of a quantum circuit (FakeFez models one IBM device). No hardware time. |
| **measured on fixtures, no quantum-computer time** | A run on fixture tasks: tasks with a known answer, scored by a deterministic checker. |
| **modelled** | Arithmetic from measured per-unit costs; not a run. |
| **built, not yet run** | Code exists and passed offline tests; nothing paid has executed. |
| **scripted agents** | Stand-ins that follow a fixed script; not reasoning models. |

</details>

<a id="gen3-oss"></a>
<a id="what-the-public-research-found"></a>
<a id="banked-scientific-results"></a>

<a id="gen3-oss-banked-scientific-results"></a>

### Software repair studies · CharLS and QPACK

**Two open-source test cases, published with their data and limits.** CharLS and QPACK carry deliberately introduced faults, so the loop can be scored against a known answer. "Banked" means the result and its evidence are kept and checkable.

<table>
  <tr>
    <th width="50%">CharLS Q3 repair</th>
    <th width="50%">QPACK feedback study</th>
  </tr>
  <tr>
    <td width="50%" valign="top"><a href="docs/research/charls-q3.md"><img src="docs/assets/readme-start-q3.svg" width="100%" alt="CharLS Q3: 24 of 24 protected tests passed, eight new passes, and no earlier passes lost."></a></td>
    <td width="50%" valign="top"><a href="docs/research/gen3-qpack-experiment1.md"><img src="docs/assets/card-qpack.svg" width="100%" alt="QPACK: five of eight controlled faults found with feedback, versus two of eight without feedback."></a></td>
  </tr>
</table>

| Study | Recorded result | What it shows |
| :--- | :--- | :--- |
| **[CharLS Q3 repair](docs/research/charls-q3.md)** | **16/24 → 24/24** protected passes; eight gained, all earlier passes kept | The ratchet at work: a dependent repair at depth 3 closed the obligation left by depth 2, on real C++ source, without dropping an earlier pass. |
| **[QPACK feedback study](docs/research/gen3-qpack-experiment1.md)** | **5/8** controlled faults found with feedback, **2/8** without | A second pass informed by the first pass's native checks found more in this exploratory campaign. The adaptive classical comparison was incomplete, so the quantum selector's own contribution was not isolated. |

Both studies used deliberately introduced faults. No newly discovered CVE finding has been published. Discovery, matched comparisons and quantum advantage remain research objectives.

<a id="model-1-experiments"></a>

### Model 1 experiment records

The tables and recordings below document the training, replay, and verification results summarized in [Model 1](#model-1-and-self-improvement-research).

#### What we have measured so far

<p align="center">
  <a href="docs/research/quantum-comm-ops.md#self-improvement-loop"><img src="docs/assets/model1-pl1.svg" width="960" alt="First test of the loop, PL1, measured on fixtures with no quantum-computer time: on 50 of Model 1's stuck points where evidence was missing, verified counts were placebo 9, Nano lockpick 15, random hint 17, 19, 15, 11 and 15 across five seeds, teacher's hint 18; noise floor 8. On 50 stuck points with the evidence on screen, every hint verified 0 or 1 and made 38 to 41 false alarms. Verdict: only the teacher's seat advances Model 1, not above guessing on both kinds of pin."></a>
</p>

| When | Step of the loop | Result | Verdict |
| :--- | :--- | :--- | :--- |
| Nov 11 | Model 1 decides one pin | 0.91 correct on 400 held-out cases, against 0.49 untrained (the always-HIT score) | **TRANSFERS** |
| Nov 12 | Model 1 runs a whole mission | 1,995 of 1,995 steps valid; 172 of 178 findings at 3 false alarms, against a scripted rule's 156 | **BEATS THE RULE** |
| Nov 13 | Replay without the model | hand-written step: 8,400 of 8,400 at home, false on 5 of 11 new shapes; templates from 400 walker traces: 0 % | as predicted |
| Nov 14 | Model 1 on a harder mission (tracing across functions) | 18 of 46 findings verified; below a coin-guessing operator once both kinds of pin count | **USES THE FORM** |
| Nov 15 | Replay part of a proven path | 13–14 of 32 from any partial start; 27 of 32 only when the decision itself is handed over | **DEPTH PAYS** |
| Nov 16 | First test of the loop (PL1) | 50 evidence-missing stuck points: teacher's hint 18, Nano lockpick 15, random hint 11–19, placebo 9. 50 evidence-on-screen stuck points: every hint verified 0 or 1 | **ONLY THE TEACHER'S SEAT ADVANCES MODEL 1, NOT ABOVE GUESSING ON BOTH KINDS OF PIN** |
| next | Train the decision (D1) | 1,216 decisive rows; does Model 1 decide right with the evidence on screen? | **preregistered**, not yet run |

The PL1 analysis reproduced byte-for-byte. On cases with the evidence already visible, hints rarely rescued the decision. Each training result used one seed and synthetic code. Training on the model’s own verified recoveries and sustained gains across generations remain unmeasured.

<a id="replay-at-0-inference-solve-once-run-again-without-the-model"></a>

#### Recorded replay and model inference

A stored procedure can run directly. A partially replayed path still needs model inference for the remaining decisions. The bridge to ATLAS records the sequence of calls and supporting evidence as a graph. Its proposed use as a bank of model-derived procedures remains untested.

<a id="replay-path"></a>

##### Model 1's replay path, measured

Model 1 already has a replay path. The first steps of the teacher's proven path for a pin are replayed into that pin straight from the record, so the model writes nothing for them; then Model 1 takes over. The depth ladder (T3 stage A, November 15) started the same trained model at five points along the teacher's proven path, on 60 synthetic pins.

<p align="center">
  <a href="docs/research/quantum-comm-ops.md#self-improvement-loop"><img src="docs/assets/model1-replay-path.svg" width="960" alt="Model 1's replay path, measured on fixtures with no quantum-computer time: the depth ladder, T3 stage A, 60 synthetic pins with 32 planted findings. Five starts along the teacher's proven path. From scratch: 0 calls replayed, 490 model replies, 13 findings verified, 22 false alarms of 28. A quarter of the way: 66 replayed, 420 replies, 13 verified, 21 false alarms. Halfway: 157, 347, 13, 20. Three quarters: 239, 271, 14, 20. The end of the path: 344, 134, 27, 20. One pin, fn_23965: from scratch Model 1 made 7 calls and a wrong claim; each later start replays one more call of the proven path; only from the end, with all 4 calls replayed, does a single model reply make a confirmed claim. On 12 findings verified from every start, model replies fell from 80 to 12. Replay is exact; the replayed path is the teacher's, not Model 1's own."></a>
</p>

- **Free steps.** Replayed calls need no model reply. On the 12 findings Model 1 verified from every start, its replies fell from 80 to 12.
- **Depth pays only at the decision.** Partial replays verified 13 to 14 of 32 findings. Only the whole path, which holds the deciding call, reached 27.
- **Exact.** Every start played back on a laptop to the same records and report, byte for byte.
- **Not shown yet.** The replayed path is the teacher's, not Model 1's own, and replay did not cut false alarms (20 to 22 of 28 at every start). Hand-written replay steps answered 8,400 of 8,400 pins at home but asserted false things on 5 of 11 new code shapes; a check on what the tools showed stops that, except for hidden calls. Templates compiled from 400 walker traces answered 0 % of unseen pins. Nothing yet turns Model 1's own runs into replayable steps.

<details>
<summary>Model 1 components, training design, and criteria for self-improvement</summary>

#### What each part does

| Component | Role and measured status |
| :--- | :--- |
| Model 1 | Qwen3.5-9B with a trained adapter found 172 of 178 planted findings in a 400-case mission. |
| Halt record | Saves the state where the model stalled. One run recorded 164 halts in 240 cases. |
| [Nano tokenizer](#three-engines) | Scores a small set of choices. Its hints fell within the random baseline in PL1. |
| Classical brute-force engine | Tested PL1’s choices on CPU. The optional quantum sampler was outside this experiment. |
| Verifier | Checks claims independently. Indirect calls remain a blind spot. |
| Atlas bank | Stores approved evidence. Its promotion gate has yet to accept a step from this loop. |
| AQRC and replay | [Teacher-path replay](#replay-path) was measured on the same case. AQRC has yet to compile a Model 1 step. |
| D1 training | Preregistered to test decisions the model got wrong. The record contains no run result. |
| Controller | People and a frontier model write the plans. The owner approves each run. |

#### Two doors when Model 1 fails

| Model 1 failed because… | Door | What happens |
| :--- | :--- | :--- |
| it was missing a piece of evidence | **Search** (discovery) | the tokenizer makes a small search, the engine tries candidates, the verifier checks a hit |
| it had the evidence on screen and still decided wrong | **Absorb** (training) | train the decision itself |

The first test of the loop (PL1) found that 102 of Model 1's 164 stuck points were the second kind; on the 50 of them tested, every hint verified 0 or 1. So the next run trains the decision (D1); the search door is not shown to help yet, and D1 adds no Nano arm.

#### Three ways the system learns

| Level | What learns | Where it stands |
| :--- | :--- | :--- |
| **Neural** | Model 1's weights | *measured*: adapters trained on teacher rows (Phase A, R1, T2); synthetic code only |
| **Procedural** | the bank of replayable steps | *partly measured*: hand-written steps replay at home; a teacher's path replays exactly into the same pin as a head start, with nothing stored; templates from the walker's traces answered 0 %; not yet tried on the model's own runs |
| **Discovery** | the search backend finds what neither knows | *measured once*: no better than a random hint on Model 1's own stuck points |

#### What would count as self-improvement

The shape we are looking for across trained generations. **Not data**: no generation has been trained on its own rescues yet.

| | Generation 1 → 2 → 3 |
| :--- | :--- |
| Rescues the model needs | fewer each time |
| Replayable steps in the bank | more each time |
| The model alone, without rescue | stronger each time |
| Verified frontier (how far it gets, proven) | keeps moving forward |

A bigger bank alone is not the signal. All four have to move together.

</details>

<details>
<summary><strong>The quantum oracle and the ATLAS pieces, honestly</strong></summary>

The optional quantum oracle scores candidate states. The Model 1 loop tested here used classical search. Separate ATLAS QAOA experiments on simulators and IBM hardware did not beat the classical solver. The IBM communication and compiler results below measure different workloads.

| ATLAS piece | Job in the loop | Where it stands |
| :--- | :--- | :--- |
| **AQRC** (Adaptive Quantum Reconstruction Compiler) | rebuild a proven step as a checked part that runs on its own | toy networks only, on a classical simulator, never on quantum hardware; the [joint5 pilot](#joint5-compiler-the-ibm-fez-hardware-result) ran ATLAS's quantum compiler, which AQRC builds on; it has never compiled a step of Model 1's |
| **Observatory** | a dashboard of the AQRC library: which parts get reused, and for what | built; its library view runs on synthetic design data today, never on Model 1's steps |
| **QOTC** | quantum-assisted choice among steps | a 3-qubit, depth-4 simulation on toy tasks (parity no gain, p = 0.70; a composed task 0.85 vs 0.40) |
| **Real code** | the target | 4,118 real vulnerable/fixed function pairs held as a test set only; none used for training; no result yet |

Pins: the read-only ATLAS survey [`014b5fca…`](https://github.com/AetherAI3/AETHER-PREDATOR-M/blob/014b5fcaf1f1708fff2bffaf08e7ed1f3e3cbfce/model/pm1/experiments/PM1-ATLAS-SURVEY_2026-11-13.md); owner note 9, which froze the loop as classical and asked for one pin-level test first, [`ebfae763…`](https://github.com/AetherAI3/AETHER-PREDATOR-M/blob/ebfae763b68b41985a2c32c53133ec836b445e29/model/pm1/experiments/PM1-FRONTIER_OWNER_NOTE_9_PIN_LEVEL_EXPERIMENT.md).

</details>

<details>
<summary><strong>Phase A in detail (November 10–11): the first adapter and its preregistered held-out read</strong></summary>

LoRA rank 8, 1,000 training rows, one pass, float32 on CPU. Task: decide **HIT / MISS / REJECT**, name the **sink line**, stop. The read was preregistered and the split sealed before any held-out row was rendered: 400 held-out cases, a code pattern never in training, alias chains up to 8 hops where training stopped at 4, zero overlap by the manifest's pattern-keyed count (2,846 of the 6,000 frozen rows share a pattern-blind code shape with training).

| | untrained 9B | trained (one adapter) |
| :--- | :--- | :--- |
| Valid reply with no trailing text | 1.00 | **1.00** |
| Outcome correct, all 400 cases | 0.4925 | **0.91** |
| Outcome correct, 5–8-hop chains (n = 189) | — | **0.952** |
| Outcome and sink line both correct | 0.43 | **0.9075** |

The adapter met the preregistered transfer thresholds. Of 36 errors, 32 were false alarms on safe code. Short chains produced more false alarms than long ones. The evaluation cost about $1.85 on CPU. [Phase A methods, controls, and result](docs/research/quantum-comm-ops.md#model-1-phase-a).

</details>

<details>
<summary><strong>Lane run R1 in detail (November 12): the model takes the operator's seat</strong></summary>

<p align="center">
  <a href="docs/research/quantum-comm-ops.md#model-1-lane-run-r1"><img src="docs/assets/model1-training-mission.svg" width="960" alt="Model-1 lane run R1, measured on fixtures with no quantum-computer time: a 9B model with an adapter trained on 804 teacher rows drove a 400-pin synthetic mission through C1, C2, C3, a selection step solved exactly on CPU (265 pins go on, 135 parked), then Q1, Q2 and Q3; 1,995 of 1,995 proposals valid. Findings found of 178: oracle 178, oracle with selection 176, trained model 172 at 3 false alarms, scripted rule 156. Preregistered verdict BEATS THE RULE. Caveats: a fixture shortcut picks the true sink in all 54 two-sink functions, the final decision is mostly a read-back, the model had no part in selection."></a>
</p>

Six Crucible stages in order (C1 pin, C2 analyse, C3 search, selection, Q1 optimise, Q2 refine, Q3 decide), one proposal per pin per stage, each verified before the next stage. The adapter was trained, from a later refinement of the Phase A adapter, on **804 teacher rows**: the scripted oracle's own proposals for 134 training pins, one pass. Mission: a sealed held-out seed, 400 pins, 178 planted findings (54 in two-sink functions), 222 safe pins. Rules, predictions, floor and ceiling runs were committed before the job existed.

| Operator on the same 400-pin mission | Findings found of 178 | False alarms of 222 safe pins | Two-sink findings found of 54 |
| :--- | :--- | :--- | :--- |
| Oracle, no selection (ceiling) | 178 | 0 | 54 |
| Oracle with selection | 176 | 0 | 53 |
| **Trained 9B model with selection** | **172** | **3** | **49** |
| Scripted rule with selection (floor) | 156 | 0 | 33 |

All 1,995 proposals were valid. Of 265 cases that reached the end, 255 finished correctly. The model met the finding threshold with 172 findings and exactly three false alarms, the maximum allowed. Replay reproduced the report. Seven of eight predictions held. The untrained checkpoint produced 396 valid first-stage reports, well above the predicted 120.

The model found 21 cases the rule missed and lost five the rule found. Four misses reached the correct target but closed incorrectly. The verifier rejected all three false alarms. Each function’s short chain fit in the prompt, limiting transfer to harder tasks. The run cost about $8.67 on one CPU node, excluding standing infrastructure.

Pins: preregistration [`3139642c…`](https://github.com/AetherAI3/AETHER-PREDATOR-M/blob/3139642c6db4380b3a3a02dae42c8f0b5f756bc9/model/pm1/experiments/PM1-9B-LANE-E001_PREREG.md), result record [`b68d812f…`](https://github.com/AetherAI3/AETHER-PREDATOR-M/blob/b68d812fedf90478de5cee1db9c2f79830fc72c0/model/pm1/experiments/PM1-9B-LANE-E001_RESULT.md) with run-file digests, next-mission plan draft [`9e0e97b7…`](https://github.com/AetherAI3/AETHER-PREDATOR-M/blob/9e0e97b73c049ce45dd9f5ab96477595af9fe6cc/model/pm1/experiments/PM1-9B-LANE-E002_PLAN_DRAFT.md), draft [PR #492](https://github.com/AetherAI3/AETHER-PREDATOR-M/pull/492) ([preregistration](https://github.com/AetherAI3/AETHER-PREDATOR-M/pull/492#issuecomment-6824757735), [result](https://github.com/AetherAI3/AETHER-PREDATOR-M/pull/492#issuecomment-6834578835), [plan](https://github.com/AetherAI3/AETHER-PREDATOR-M/pull/492#issuecomment-6840842060) comments). Full commits `3139642c6db4380b3a3a02dae42c8f0b5f756bc9`, `b68d812fedf90478de5cee1db9c2f79830fc72c0`, `9e0e97b73c049ce45dd9f5ab96477595af9fe6cc`. [Guide](docs/research/quantum-comm-ops.md#model-1-lane-run-r1) · JSON block `model1_lane_run_r1_2026_11_12`.

</details>

<details>
<summary><strong>Compiled pathways, first read (November 13): how far a verified pathway can be trusted without the model</strong></summary>

A hand-written replay procedure passed 8,400 checks on its own generator but made false assertions on five of 11 unfamiliar code shapes. Checking preconditions removed most false assertions, at the cost of rejecting 47% of valid answers on one harmless change. None of the templates compiled from 400 verified traces qualified for promotion. The laptop run used no model inference. [Full results and controls](docs/research/quantum-comm-ops.md#model-1-compiled-pathways).

</details>

<details>
<summary><strong>The harder mission: run T2 and the depth ladder (November 13–15)</strong></summary>

The harder task used paired cases differing by one change across up to three files. The model recorded its claim before receiving the verifier’s answer. Two development checks passed directly. A third passed only after the generator and criteria were revised. The first trace run exhausted memory before training.

**Run T2 (November 13–14, preregistered).** Model 1, trained on 1,200 teacher rows from the scripted walker's paths on 400 pins (each pin's claim row plus two tool-call rows drawn at random), read 100 sealed held-out pins with 46 planted findings, from scratch: 901 of 901 replies in form, **18 of 46** findings verified, 44 false alarms; the walker verifies 46 of 46. Starting it halfway down the teacher's path changed nothing (18 again). Verdict **USES THE FORM** (T2-a and T2-d MET; T2-b and T2-c NOT MET). About $16.1, CPU.

**Attacking our own scorer.** A climb that never opens a function body still verified 28 of 46 findings, and the lane's judge confirmed 190 of 190 verified claims that had one false statement added. A tight rule (one path a finding, no call site the tool did not list) now gates every count; it does not close every gap. Read on both kinds of pin, the trained model sat below a coin-guessing operator on T2's pins (balanced share 0.074 against 0.239) and level with it on the next run's pins (0.214 against 0.219).

**The depth ladder, T3 stage A (November 15, preregistered).** The same model, started at five depths of the teacher's path on 60 dev pins (32 findings), verified 13, 13, 13 and 14 findings from the start, a quarter, half and three quarters of the way, and 27 from the very end. Verdict **DEPTH PAYS** (T3A-a, T3A-b, T3A-d MET), but the shape is the lesson: replaying part of a path bought nothing; only a start that already holds the decision doubled the count. About $3.1, CPU.

Pins: T2 preregistration [`6994e1e9…`](https://github.com/AetherAI3/AETHER-PREDATOR-M/blob/6994e1e959eaf0260cfaf6f9d9600fa372ac2fc9/model/pm1/experiments/PM1-9B-TRACE-E002_CHECKPOINT_START_PREREG.md) and result [`b53a2464…`](https://github.com/AetherAI3/AETHER-PREDATOR-M/blob/b53a24649a03275210948ec29f7e6a128e2b0e44/model/pm1/experiments/PM1-9B-TRACE-E002_RESULT.md); T1 hold record [`bf379683…`](https://github.com/AetherAI3/AETHER-PREDATOR-M/blob/bf379683a300515eb5271adf90829985f79fa390/model/pm1/experiments/PM1-9B-TRACE-E001_HOLD.md); depth ladder [`4e7e2290…`](https://github.com/AetherAI3/AETHER-PREDATOR-M/blob/4e7e229056941abbd25d3f50c3b4545258e3af9d/model/pm1/experiments/PM1-9B-TRACE-E003_STAGE_A_RESULT.md); scorer attack [`f121e626…`](https://github.com/AetherAI3/AETHER-PREDATOR-M/blob/f121e626b4c8e73cfb9adcb61a8fd31c4d1ab10c/model/pm1/experiments/PM1-FRONTIER-DYNAMICS_ATTACKS.md) (a pushed branch); build notes and gate reads [`014b5fca…`](https://github.com/AetherAI3/AETHER-PREDATOR-M/blob/014b5fcaf1f1708fff2bffaf08e7ed1f3e3cbfce/model/pm1/experiments/PM1-9B-LANE-E002_BUILD_NOTES.md). JSON block `model1_trace_runs_2026_11_14_15`.

</details>

<details>
<summary><strong>PL1 in detail (November 16): the first test of the loop</strong></summary>

**Stage 1.** Model 1 (with T2's adapter) read 240 fresh training pins from scratch to find its own stuck points: **164 halts**, 102 with the evidence already on screen and 62 missing a call. Verdict STATES BOUGHT (S1-a, S1-b, S1-c MET). About $8.3: the first job was cut by its deadline after a pricing error, and a second job finished the read from kept replies.

**Stage 2 (preregistered, sealed before it ran).** 100 halts, 50 of each kind. At each one, seats (hint states) were made six ways and Model 1 read from each once; the rules read four (two reference kinds, still being read, cannot change the verdict): a **placebo** (its own halt, with its last call made once more), the **Nano lockpick**, **random search** (five seeds), and the **teacher's** shortest continuation. A claim counted only if the verifier's tight rule confirmed it.

| Seat | Verified, 50 evidence-missing | Verified, 50 evidence-on-screen | False alarms, evidence-on-screen |
| :--- | :--- | :--- | :--- |
| Placebo | 9 | 0 | 41 |
| Nano lockpick | 15 | 0 | 38 |
| Random search, 5 seeds | 17, 19, 15, 11, 15 | 1 (first seed) | 39 |
| Teacher's continuation | **18** | 1 | 41 |

Random seeds varied by eight rescued cases. The teacher hint beat placebo by nine (p = 0.022). The automated method gained six and stayed inside that range. An independent rerun reproduced the verdict byte for byte. Search on the model’s own stalled cases remained unproven.

Pins: sealed preregistration [`d537e40e…`](https://github.com/AetherAI3/AETHER-PREDATOR-M/blob/d537e40ed8d0874aadf8a17c6fc7779658a4f1b4/model/pm1/experiments/PM1-FRONTIER-PL1_PREREG_DRAFT.md) and stage 1 result [`d537e40e…`](https://github.com/AetherAI3/AETHER-PREDATOR-M/blob/d537e40ed8d0874aadf8a17c6fc7779658a4f1b4/model/pm1/experiments/PM1-FRONTIER-PL1_STAGE1_RESULT.md); stage 2 result [`cdca165c…`](https://github.com/AetherAI3/AETHER-PREDATOR-M/blob/cdca165c1dc88823a327da83bfc264ae12707dd8/model/pm1/experiments/PM1-FRONTIER-PL1_STAGE2_RESULT.md) (first committed at `598a776e…`). JSON block `model1_pl1_2026_11_16`.

</details>

<details>
<summary><strong>D1, the next run: train the decision (preregistered, not yet run)</strong></summary>

D1 was preregistered on 1,216 training rows drawn from decisive steps. It tests whether the model recognizes more safe cases with evidence in view, retains verified findings, and makes fewer false alarms from scratch. The November record describes the CPU plan and $24 cap.

Pins: sealed preregistration [`f121e626…`](https://github.com/AetherAI3/AETHER-PREDATOR-M/blob/f121e626b4c8e73cfb9adcb61a8fd31c4d1ab10c/model/pm1/experiments/PM1-FRONTIER-DYNAMICS_NEXT_RUN_PREREG_DRAFT.md) (a pushed branch); owner note 10 [`4886047f…`](https://github.com/AetherAI3/AETHER-PREDATOR-M/blob/4886047fab36a68c978c23573523727f9b4eeae3/model/pm1/experiments/PM1-FRONTIER_OWNER_NOTE_10_D1_EVIDENCE_PRESENT.md). JSON block `model1_rsi_loop_2026_11_17`.

</details>

<a id="how-predator-chooses-the-next-move"></a>

### Search-order experiments

**Ordinary computer search stays in charge; quantum experiments must earn a role with evidence.** The [tests described here](docs/research/search-scaling.md) have not shown a quantum advantage.

Predator picks from a menu of next moves that help, block or conflict with each other. A **QUBO** is the scorecard for those yes/no choices; **energy** is the score, lower is better. The score ranks candidates; only checks against the real software decide. Every run records which solver it used, including any quantum simulation or hardware.

<a id="search-order"></a>

**Search order: by mechanism, not by position (November 9–17).** Seventeen small, preregistered steps on the older Gen2 swarm taught one lesson: organise a search by mechanism (the kind of attack), not by where a candidate sits in a list. Recorded Gen3 outcomes point this way (not blind), the Nano lockpick's scripted result agrees, and the scripted steps measure what searching by mechanism is worth.

<p align="center">
  <a href="docs/research/search-order.md"><img src="docs/assets/search-order.svg" width="960" alt="Search by mechanism, not by position. Panel 1, recorded Gen3 outcomes, not blind: 125 recorded checks over 17 anonymised mechanisms; the mechanism alone predicts 111 of 125; one mechanism hit 17 of 18, another 0 of 45; the best 3 mechanisms hold 65 percent of the hits on 34 percent of the checks. Panel 2, scripted test targets, development round: targets reached of 200: every technique once, then focus, 200; no sweep 142; narrowing by position at 1, 2 and 3 levels 124, 111 and 107. On 200 fresh targets: 200 of 200 against 136 with no sweep, 5.4 times the hits. Panel 3, scripted: mechanisms found per target peak at 90 percent exploring (0.646) and fall to 0.371 with all digging; on fresh targets 0.660 against 0.600 for all exploring and 0.392 for all digging; worst loss 0.012 as the share of working variants moved. One IBM hardware run on ibm_marrakesh, where the hardware only carried the probes: narrowing found 1.7 to 3.4 times random order's good candidates per billed second, 27.0 billed seconds. A replay of recorded Gen3 missions (P18): 12 of 12 mechanisms against 11 for Gen3's current next-test rule on one mission; the win rests on one mechanism. Gen2 work: scripted targets, no real target, nothing replayed or trained into Model 1."></a>
</p>

- **What decides success.** In one Gen3 mission's recorded outcomes, the mechanism alone predicts 111 of 125 checks, and the best 3 of 17 mechanisms hold 65 % of the hits (*recorded data, not blind*).
- **Try every technique once, then focus.** On 200 scripted test targets the swarm reached all 200, against 68 % with no sweep, with 5.4 times the hits, at the old 15 % explore rate. Narrowing by position in the list reached fewer targets than no sweep (*measured on fixtures*).
- **Explore 90 %, dig 10 %.** That mix found the most distinct mechanisms per target; digging more finds more hits, but mostly repeats. It held when the test's key assumption changed (*measured on fixtures*).
- **Once on IBM hardware.** On ibm_marrakesh, narrowing found 1.7 to 3.4 times as many good candidates per billed second as random order, using 27.0 of the experiment's 120 allowed seconds (*measured on IBM hardware*, one run, no repeat). The hardware only carried the probes, with no quantum computation in the search, and the smaller size passed by one billed second per job.
- **Where it stands.** These are now the swarm's defaults, on a draft, not main; settings switch them back (the list order and the sweep together). It is Gen2 work: no real target, nothing replayed or trained into Model 1.
- **Then in Gen3, as a replay (P18).** Replayed on recorded Gen3 missions at no cost, the rule reached all 12 mechanisms that hit on the one mission large enough to count, against 11 for Gen3's current next-test rule. The win rests on one mechanism that missed first and hit later, which the current rule drops after one miss. It passed its preregistered ship rule but is not wired into Gen3 yet: Gen3's step works in cycles, so that form must be built and replayed first.

<details>
<summary><strong>The eighteen steps in short, what is still open, and the pins</strong></summary>

| Steps | What was tried | What happened |
| :--- | :--- | :--- |
| P1, P12 | The swarm's original sweep order (the owner's earlier method, kept private) | It did not home in on the good areas. Inside the swarm loop it moved on only when time ran out, and in 9 of 200 sessions it sent 3 of 5 agents past the end of the list |
| P2–P5 | A new order, narrowing, on test fields where good items sit together | 4.5 to 20 times as many good items as random order |
| P6, P9 | Narrowing as a hint inside a solver (P6), or as the solver (P9) | No net gain as a hint; as a solver it solved 4 to 5 times as many tasks as the unaligned order, but only 0.48 and 0.24 of them against a 0.50 line (NOT MET twice) |
| P7 | Narrowing once on IBM hardware | 1.7 to 3.4 times the good candidates per billed second; 27.0 billed seconds, the only spend; the hardware only carried the probes |
| P13, P14 | The swarm's real list, and recorded Gen3 outcomes | Success follows the mechanism; the list spreads each mechanism's variants evenly, so position carries little |
| P15–P17 | Every technique once (P15), then 90 % explore (P16, P17) | All 200 test targets and 5.4 times the hits at the old explore rate; 90/10 then found the most mechanisms and held when the key assumption changed |
| P18 | The rule against Gen3's current next-test rule, replayed on recorded missions | 12 of 12 mechanisms against 11 on the one counted mission; the win rests on one mechanism; not wired into Gen3 yet |

**Still open.** A smaller swarm defect wastes 2.7 % of turns at the old explore rate (about 0.3 % at 90 %) when a focus zone is tiny. The live hardware repeat (P8) was never run. The Gen3 probe-mission driver (P11) has nothing calling it yet, and neither does the P18 rule until its cycle form is built and replayed. **Kept private for the loop:** a held-out set of 17 recorded mechanisms, to score a future Model 1 choice of which mechanism to test next, and 879 narrowing steps logged on the scripted test fields, which could become replayable steps in Atlas.

Pins: the first seventeen reports at private commit [`a66d8f22…`](https://github.com/AetherAI3/AETHER-PREDATOR-M/tree/a66d8f223892bdd17f3debb46083486c863828b0/bench/qcomms/r_gen2_field) and the P18 result at [`1c3d9b21…`](https://github.com/AetherAI3/AETHER-PREDATOR-M/blob/1c3d9b2150265d64bdd8fb3e76c6fdc463850e32/bench/qcomms/r_gen2_field/REPORT_P18.md), on draft [PR #489](https://github.com/AetherAI3/AETHER-PREDATOR-M/pull/489) (into a feature branch, not main). [Guide](docs/research/search-order.md) · [data](docs/research/search-order.json).

</details>

[See the joint5 charts and measured limits →](#joint5-compiler-the-ibm-fez-hardware-result)

### Gen3 Quantum Comm Ops

**It sends each agent's briefing through a quantum computer and checks that it arrived intact.** A shared evidence bank holds verified findings; a compiler turns them into a short briefing per agent; each agent checks a tamper seal before using it; adaptive Custom Fanout Controls (CFC) decide which leads get more attention. The route is **Nano → ATLAS → an IBM backend**: first **FakeFez** (*measured on a simulator* of an IBM device), since October 31 the real **ibm_fez** and **ibm_kingston** on IBM's free open plan (*measured on IBM hardware*). A briefing selects or reconstructs a record; whether a model reasons well from it is a separate step, measured on fixtures.

<p align="center">
  <a href="docs/research/quantum-comm-ops.md"><img src="docs/assets/quantum-comm-ops-overview.svg" width="960" alt="Conceptual handoff: compile a packet from shared evidence, deliver it, and check its receipt and message tag. Accept a verified handoff or retry within the budget. The route was measured on the FakeFez simulator and then on IBM hardware; model continuation remains under qualification."></a>
</p>

<a id="status-november-8-2026"></a>

#### Status, November 8, 2026

One table for where comm ops stands; each row carries its [legend](#how-to-read-our-numbers) label. Detail sections are folded below; the [guide](docs/research/quantum-comm-ops.md#november-5-8-2026) and [JSON](docs/research/quantum-comm-ops.json) (block `status_2026_11_08`) carry the pins.

| Part | Where it stands | Label |
| :--- | :--- | :--- |
| **Delivery:** 400 briefings to 400 agents | **400 of 400 intact on the first try in all five missions, one IBM job each, 5.0 s billed** (October 31 – November 1). Unchanged since; [details](#measured-on-ibm-hardware-400-agents-400-messages-one-ibm-job-five-seconds). | measured on IBM hardware |
| **The agents either side:** encoder, filter, vote, compounding | Encoder **MET**, weighted vote **MET**, compounding **MET** on fixtures (24 → 38 → 39 of 40 over three cycles); cheap-worker price **NOT MET**; "think longer" model **NOT MET**; deep cells **NOT RUN**; [details](#measured-on-fixtures-no-quantum-computer-time-what-the-agents-measured). | measured on fixtures, no quantum-computer time |
| **One mission, all four lanes** (November 3–4) | 40 agents × 3 cycles sealed into one package. IBM leg: 397 control frames, **371 of 397** first pass, 26 caught by their tag check and re-sent, **397 of 397** after rescue, 23.0 s. **No model was changed**; [details](#first-compounding-mission). | measured on fixtures + measured on IBM hardware |
| **Training our own small model** | Round 1 (November 4): learned the answer format but hit the length cap more often, **NOT MET**. Round 2, dose study (November 5): **no dose removed the looping** (NO_DOSE; judging gates **NOT RUN**; round 1's NOT MET stands). Round 3, stop-at-goal (November 8, one H100 for 24 minutes): correct **2 → 42–46 of 96** but length-cap cuts **6 → 16–19 of 96**, rule failed for every version, held-out judging **NOT RUN**, nothing promoted. Round 4, frontier-model weight patch to round 3's best: *built, not yet run* (its preregistration refuses to create a GPU without H100 capacity; none was offered; on hold). Rounds 5 onward are Model-1 and the [self-improvement loop](#self-improvement-loop): Phase A **TRANSFERS** (0.91 on 400 held-out synthetic cases); lane run R1 **BEATS THE RULE** (172 of 178 findings at 3 false alarms against 156); the loop's first test, PL1, **ONLY THE TEACHER'S SEAT ADVANCES MODEL 1, NOT ABOVE GUESSING ON BOTH KINDS OF PIN**. | measured on fixtures, no quantum-computer time |
| **Comm ops inside the mission path** | The message bus is built and was tested in *shadow mode* (watches and records, never decides) on replayed missions, at $0: frames recompiled bit-identical **379 of 379**; briefings reproduced from cache with a shuffled-reference control passing; a simulator mirror matched **394 of 394** frames at **+0.006 s** on a 90 s stage. Hand-off cost gate **NOT RUN** (80 hand-offs, 100 needed). **Not switched on.** | measured on fixtures / measured on a simulator |
| **Spend to date** | Model calls **$62.72 of the $70 stop** (818 ledger rows). IBM **277 of 600** free seconds. GPU rentals about **$122 estimated** across four rentals, invoices pending; **about $106 of that was one GPU left idle for a day awaiting a sign-in** (19 minutes of work) against a $10 line. | accounting |

No quantum advantage is claimed or demonstrated anywhere on this page. The hardware saving is IBM's billing for batched circuits that carry known bit patterns.

#### Measured on IBM hardware: 400 agents, 400 messages, one IBM job, five seconds

**400 scripted worker agents each need a short briefing. Comm ops writes all 400, sends each through an IBM quantum computer, and checks every agent got exactly the briefing meant for it.** Each briefing is a **96-bit message** cut into three tiny circuits (1,200 circuits a mission); the device runs each a few times (**shots**) and a majority vote gives the bits; a 32-bit **check code** acts as a tamper seal and a failed check triggers a re-send; IBM returns a **signed receipt**. "400/400 first try" means every seal matched with no re-send. The agents are **scripted** stand-ins; whether a model can use the briefing is tested separately.

<p align="center">
  <a href="docs/research/quantum-comm-ops.md#ibm-hardware-missions"><img src="docs/assets/quantum-comm-ops-hardware-ladder.svg" width="960" alt="Seconds of quantum-computer time IBM billed for the same 400-agent mission: 162 seconds in 81 jobs on October 31 (ibm_fez), 6 seconds in two jobs (ibm_kingston), then 5 seconds in one job, repeated on three message sets, with a secret key, and on ibm_fez on November 1. Inset: three circuits compiled once bill 2.0 seconds as one job and 6.0 seconds as three jobs."></a>
</p>

**Misses, kept visible:** a 3-shot one-job run landed below its target (395 and 392 of 400; fixed at five shots); one job was cancelled after eleven hours in the queue and one was stopped by a time limit set too low; no model has been improved; the bus has not carried a live mission.

<details>
<summary><strong>The numbers: simulator vs IBM hardware, why it got cheaper, what did not work, where the evidence flowed</strong></summary>

| What we measured | Measured on a simulator (Oct 31) | Measured on IBM hardware (Oct 31 – Nov 1) |
| :--- | :--- | :--- |
| **Agents whose message arrived intact on the first try** (out of 400) | 400, 400 and 399 on three runs | **400 on all five runs**: three message sets on ibm_kingston, then two runs with a secret key (ibm_kingston, then ibm_fez) |
| **After one re-send** | 400 on every run | 400 on every run; no re-send needed |
| **IBM jobs per mission** | 1,200–1,203 | **1** (all 1,200 circuits in one request) |
| **Quantum-computer time IBM billed** | — (simulator) | **5.0 seconds**, down from **162 seconds in 81 jobs** when the mission first ran on ibm_fez |
| **Wrong bits after the majority vote** | 1 wrong piece in three runs | **0 wrong bits in 480,000 readings** across five runs; before the vote 0.41–0.52% of single readings were wrong |
| **Secret key check** | — | Wrong key: **0 of 400** pass (as intended); a scan of the run's files found the secret nowhere |
| **Does packing save money? Three circuits, same device** | — | One job: **2.0 s**. Three jobs: **6.0 s**. Same result in both orders (ibm_fez) |

**Why it got cheaper.** IBM bills by the second and charges much less for 1,200 small circuits in one job than spread over many. The saving is **IBM's billing for batched circuits**, not a quantum speed-up; the circuits carry known bit patterns. The 162 → 5 s comparison mixes devices, days and shot counts; the clean test is the three-circuit row.

**What did not work.** A one-job run at three shots had 395 and 392 of 400 messages arrive intact on the first try, below its target of 396 (a re-send fixed the rest; five shots fixed it for good). A compiler setting that looked better on paper did no better on the device and was dropped. One ibm_kingston job waited eleven hours in the queue and was cancelled; one ibm_marrakesh job was stopped by a time limit set too low. IBM finalized both on November 2: 0 seconds (30-second reservation released) and 5 seconds (settled), so the hardware programme total stays at **254 of the 600 free seconds**.

**Evidence flows onward.** Four hardware-delivered briefings (one from ibm_fez, three from ibm_kingston under the secret key) were re-checked from their signed receipts, decoded, matched to the bank, turned into a compact typed message, read by a frontier model, and scored by a deterministic checker: **4 of 4 correct end to end**. The typed-message format passed **12 of 12 held-out tasks** with zero formatting errors. The hardware programme used **254 of the 600 free seconds** and about **$18.65 of a $50 model budget**.

The simulator milestone it builds on, **three fresh 400-agent runs at three shots with a capped six-shot re-send** (1,199 of 1,200 intact first try, 1,200 of 1,200 after re-send), remains the research baseline, kept in full in the [guide](docs/research/quantum-comm-ops.md#earlier-simulator-milestone).

</details>

<a id="measured-on-fixtures-no-quantum-computer-time-what-the-agents-measured"></a>

<details>
<summary><strong>Measured on fixtures, no quantum-computer time: what the agents measured (November 1)</strong></summary>

#### Measured on fixtures, no quantum-computer time: what the agents measured

On November 1 the programme measured the **agents** on either side of the delivery step, on fixture tasks with known answers, following the same [lockpick](#crucible-adaptive-quantum-threat-modeling) Crucible uses.

| Lockpick | What it means for the 400-agent loop | Measured November 1 (fixtures, no quantum-computer time) |
| :--- | :--- | :--- |
| **Hold tension** | The bank holds every verified record with its receipt; a stronger **encoder** picks each agent's briefing; the **compiler** filters what reaches the agent | **MET for the encoder; the selection-to-agent gate was met only with the compiler filter, not as first registered.** Encoder: about **87%** of an agent's relevant records in its top eight within the agent's evidence pool (keyword search: 38%). A scripted agent verified **5 of 110** briefings without the filter and **99 of 110** with it. [Details](docs/research/quantum-comm-ops.md#agent-lanes-november-1-2026-evening) |
| **Feel many pins** | 400 cheap agents each take one briefing (one IBM job, 5 s) and report **HIT / MISS / REJECT** with a short reason | **NOT MET on price.** Best mid-cost model **12 of 12** at about **63%** of the frontier price; a free-tier model **7 of 12** at about **2%**. Target: 11 of 12 at a quarter of the price or less. [Details](docs/research/quantum-comm-ops.md#agent-lanes-november-1-2026-evening) |
| **Keep the pins that bind** | The program's own check decides; a verdict counts only when it type-checks and its receipt matches; disagreement is recorded as a split | **MET.** Plain majority **9 of 12**; reliability-weighted vote **12 of 12**. [Details](docs/research/quantum-comm-ops.md#agent-lanes-november-1-2026-evening) |
| **Set the binding pin** | Each surviving lead gets a **deep cell**: a "think longer" model plus a frontier model | **NOT MET for the "think longer" model**: **0 of 12** at every depth, so deep cells stay frontier-only. A harder task family was found where the frontier model alone verifies **2 of 12**. [Details](docs/research/quantum-comm-ops.md#agent-lanes-november-1-2026-evening) |
| **Only as many hands as we have** | Deep cells open only up to the machines we have; other leads wait with evidence intact | **NOT RUN.** The narrow-then-deepen comparison stopped at its **$5** cap before any deep cell opened; the mid-cost model verified **9 of the 9** leads it reached, 15 waiting. [Details](docs/research/quantum-comm-ops.md#agent-lanes-november-1-2026-evening) |
| **Next cycle** | Each cycle's verified records feed the next cycle's briefings | **MET on fixtures.** Three cycles over the same 40 fixture chains: first-try verified **24 → 38 → 39 of 40**, cost per verified record **0.45×** cycle one. Fresh, non-fixture tasks still open. [Details](docs/research/quantum-comm-ops.md#agent-lanes-november-1-2026-evening) |

<p align="center">
  <a href="docs/research/quantum-comm-ops.md#agent-lanes-november-1-2026-evening"><img src="docs/assets/quantum-comm-ops-compounding.svg" width="960" alt="Compounding measured on fixture tasks with no quantum-computer time: across three cycles over the same 40 chains, agents verified first try 24, then 38, then 39 of 40; hand-offs to the mid-cost model fell from 16 to 2 to 1; and the cost per verified record fell to 0.45 times cycle one."></a>
</p>

**One cycle now:** bank → encoder → compiler filter → 400 briefings in one IBM job → verified records banked with receipts → weighted vote on disagreements → next cycle from a deeper bank. Delivery *measured on IBM hardware*; encoder, filter, vote and compounding *measured on fixtures*; deep cells **NOT RUN**. The stages were measured separately; no cycle has yet run with the hardware step inside it.

<p align="center">
  <a href="docs/research/quantum-comm-ops.md"><img src="docs/assets/quantum-comm-ops-agent-loop.svg" width="960" alt="One cycle of the agent loop: the shared evidence bank feeds the encoder, which picks each agent's records (measured on fixtures: about 87 percent of relevant records in the top eight); the compiler drops other chains' and contradicted records (fixtures: 99 of 110 verified with the filter, 5 of 110 without); 400 briefings go out in one IBM job (hardware: 400 of 400 intact, 5 seconds billed); verified records are banked with their receipts; disagreements go to a reliability-weighted vote (fixtures: 12 of 12); deep cells on surviving leads are not run; and the bank feeds the next cycle (fixtures: first-try 24, 38, 39 of 40)."></a>
</p>

Why it matters: a cheap agent that cannot tell a hard lead is real discards it, so a loop that only narrows would find the easy findings and lose the hard ones; deepening on survivors is the untested hypothesis. For scale, the worker survey projects about **$4 of model calls plus 5 seconds of quantum-computer time** for a 400-agent round with the first-tier worker alone (one call per agent, no escalation), against about **$18** with a frontier model on every agent; the measured third cycle implies roughly **$9–10** per 400 verified records with escalation. These are *modelled* from measured per-call costs, not a measured 400-agent mission. The agent lanes cost about **$24** of model calls; **$42.50** of the model budget had been used at that point (cap $50 then, raised to $75 on November 3; the [status table](#status-november-8-2026) carries the current total).

</details>

<a id="first-compounding-mission"></a>

<details>
<summary><strong>First compounding mission (November 3–4, 2026): one 40-agent mission, all four lanes, sealed</strong></summary>

#### First compounding mission (November 3–4, 2026)

**One 40-agent, three-cycle mission ran all four lanes and sealed them into one package**: 249 records that verify **PASS** with the mission key and **PASS_UNSEALED** without it (Merkle root `sha256:63468836…`; key held off-repo).

- **Attack** (*measured on fixtures, no quantum-computer time*): Qwen3.5-27B on one rented H100; first-try verified **27 → 33 → 34 of 40**, cost per verified 652 → 490 → 467 units (GPU time in the gateway's cost unit, UVT); K-4a **NOT MET** (0.716× where 0.5× was needed), K-4b **MET**.
- **Repair** (*scripted*): a deterministic re-route of each verified path, 100 counterfactual pairs; no model involved.
- **Model** (*measured on fixtures, no quantum-computer time*): the frontier model may edit the weights of Qwen3.5-0.8B, which loops to its 512-token cap on 756 of 756 generations (252 tasks × 3 seeds), on CPU and GPU (L-1a **MET**: the failure is reproducible). Both cycles spent their caps on diagnosis and proposed no patch (L-1b **NOT MET**). **No model was changed.**
- **Communication** (*measured on IBM hardware*): 397 signed control frames carrying evidence references only, over ibm_fez in 6 jobs (3 first-pass, 3 re-send). First pass **371 of 397** intact; the other 26 failed their tag check (bit errors caught, never accepted) and were recovered by a re-send at 10 shots: **397 of 397** bit-exact after rescue, **23.0 s** of a 60 s line on IBM's free open plan. A transport test, not a speed claim.
- **Hosted economics, M2** (*measured on fixtures, no quantum-computer time*): on one rented H100 at $4.41 per GPU-hour, one 40-agent cycle of the 27B verified 32 of 40 at **$0.0217** of GPU time per verified agent (the 9B: 18 of 40 at $0.0118). The gateway's November 1 reference cycle (a mini first-tier model with GLM-5.3 on escalation) verified 40 of 40 at $0.0536. Hosted figures count only each phase's GPU time; setup, loading and idle (about $5 of the estimated $9.08 rental) are left out, so this is not a full cost comparison. M-2a **NOT MET** (best survey 6 of 12 with thinking off; 11 needed). The deep-cell lane stays **NOT RUN**: it needs a promoted patch first.
- **Spend**: model API ledger **$46.68** across the programme ($4.18 in this mission) against the $70 stop; GPU about **$9.08** estimated (invoice pending); **23.0 s** of quantum-computer time.

[What ran, how to check the package, and what it does not show →](docs/research/quantum-comm-ops.md#first-compounding-mission)

</details>

<details>
<summary><strong>Experiments L and M (November 3, 2026): the model lane, control packets, sealed package, economics and the model switch</strong></summary>

#### Built and reviewed offline: Experiments L and M (November 3, 2026)

Built and reviewed offline on November 3, before anything paid ran (0 new IBM seconds, 0 GPU hours at that review). The model lane and the GPU rental have since run in the [first compounding mission](#first-compounding-mission); the rest stands as reviewed.

**Experiment L: four parts** (attack, repair, model and communication lineages).

- **Model lane** (*built, not yet run* on November 3; *measured on fixtures, no quantum-computer time* since November 4). A frontier model may propose an exact edit to at most 1 % of the weights of a 0.8-billion-parameter local model that keeps failing the same way (looping, invalid output, invented steps). A judge the proposer never sees scores the patched model on hidden tasks (36 unseen, 3×40 adjacent). Promotion needs at least 4 more unseen tasks solved, at most 1 adjacent lost, no rise in the length-cap rate. An offline rehearsal with a stand-in model promoted one patch and rejected a repeat. On the real model: baseline (L-1a **MET**) and two programmer cycles that proposed no patch (L-1b **NOT MET**); no model changed. The promotion receipt is sealed with a key kept out of the repository. An independent review found the proposer's sandbox could reach the repository and the hidden tests; closed before any run.
- **Control packets** (*measured on fixtures, no quantum-computer time*). 96-bit signed messages carrying a lane, an operation, a cycle number, a 32-bit evidence fingerprint and a 32-bit tag; a reference, never a payload. **1,200 of 1,200 accepted; wrong key, 0; any flipped bit, 0; replays, 0** (L-2a **MET**). 378 packets point at real earlier records and 822 at ids minted for the test (*scripted*).
- **Sealed research package** (*measured on fixtures, no quantum-computer time*). Every patch, evaluation and message chained by hashes under one root; a 15-check verifier refuses a package where a rejected patch was used as a parent. **147 records PASS; corrupting any one of the 87,304 bytes of its lineage and manifest files fails it** (L-3a **MET**).
- **Scale model** (*modelled*, plus one fixture dry run). A 400-agent, three-lane round costs about **$30 of model calls (modelled)**; limits are the gateway's hourly call quota (about 90 calls an hour, so about 10.7 hours a round) and the frontier model's monthly allowance (about 0.4 of a month), not IBM time. IBM part about **4 jobs, about 20 seconds (modelled from the measured 5-second job)**; the IBM-leg preregistration later corrected this to about 9 jobs (a control frame needs 8 circuits). A 40-agent, three-lane dry run passed: 379 packets, 8 of 8 operations, package verified (L-4a **MET**, *measured on fixtures, no quantum-computer time*).

**Experiment M: economics and the model switch.**

- **Economics** (*modelled, not measured*). No measured token counts yet, so internal cost proxies. A mid-cost model through the gateway costs about **$0.063 per verified result**, cheaper than renting GPUs for a full-size open-weight model (about **$0.118 per verified result** on twelve rented GPUs) unless GPU rent falls to about **$1.25 per GPU-hour** or the gateway's per-call cost rises about threefold above its calibration (about 1.6× above the projected in-situ cost). The gateway's rate limit (about 90 calls an hour) makes a single-lane 400-agent round about **6 hours** (three lanes about 10.7 hours). A batched 9-billion-parameter model would cost about **$1.72 per round**, verified rate unmeasured. The one-GPU rental that measures this (M2) has run on one H100 (M-2a **NOT MET**; see the [first compounding mission](#first-compounding-mission)).
- **Model switch plumbing** (*measured on fixtures, no quantum-computer time*). A registry names sections of a model's weights; two new packet operations, "switch model" and "carry this patch's intent to another model". Weights never move between models; knowledge moves as a patch specification re-derived in the destination model. A Q-step (a small QUBO selection) picks the model and section. **40 + 40 packets, 462 frames, 0 unexpected rejects, 10 of 10 operations, package verified** (M-3a **MET**). The Q-step agreed with the plain rule on 10 of 12 cases, matched a classical control that sees the same evidence-size factor on 12 of 12, and modelled about 1 % lower cost per expected verified result (M-3b **MET**). Honest reading: it wins only because it sees evidence size, which the plain rule ignores.

**Tests and budget.** 300 tests across L and M, all passing offline at the M pin. **$42.50** of model spend used; the cap was raised from $50 to $75 on November 3 to fund the first real model-lane cycle. 0 new IBM seconds, 0 GPU hours at that review.

[Details and source pins →](docs/research/quantum-comm-ops.md#experiments-l-m)

</details>

<details>
<summary><strong>Still open, in order, and what this section does not show</strong></summary>

**Still open, in order:** a model-lane cycle that reaches a patch the judge can score (the round-4 repair in the [status table](#status-november-8-2026) is next, and a promoted patch is the entry condition for the deep-cell lane); the bus's hand-off cost gate at 100 or more hand-offs (80 today), then its two owner-gated stages (a model line, and switching it on after the shared-IR fence lifts); the 400-agent rung with the communication lane on hardware (about 9 IBM jobs, *modelled*); the narrow-then-deepen comparison at matched budget (above the $5 it ran under); the "width" lever (*built* behind a flag, *not yet run*: needs a simulator sampling change and a rebuilt host); the stronger encoder *inside* a live compounding loop; gating or replacing the cheap first-tier worker above about 20 evidence rows; then the ibm_kingston repeat after a fresh calibration, packing beyond three circuits, real key management, production dispatch. **Superposition multiplexing** (several messages in one circuit) ran on hardware but did not beat ordinary packing for *carrying* messages; whether it helps *choose* between disagreeing agents is untested against a plain vote on hardware (on a simulator a quantum-style selector only matched the weighted vote).

**What this section does not show.** Scripted agents and one synthetic message generator on the hardware missions; two devices, one day each. The agent lanes, the compounding mission's attack and model lanes, and every training round are measured on fixtures, not real software. No model has been improved. The bus has not carried a live mission. The joint5 pilot is separate, below.

</details>

**[Plain-English guide, hardware missions and open questions →](docs/research/quantum-comm-ops.md)** · [Public aggregate data and source pins](docs/research/quantum-comm-ops.json)

<a id="joint5-compiler-the-ibm-fez-hardware-result"></a>

### joint5 compiler and the IBM Fez result

**joint5 is another way to build a quantum circuit: on the IBM Fez pilot it used 28.5% fewer two-qubit gates, though not at every size in simulation; answer quality is measured separately.** AQRC translates the QUBO scorecard into instructions a simulator or device can run; joint5 is an alternative compilation path.

#### The IBM Fez hardware pilot

One six-variable fixture, its vulnerable and fixed poles, four circuits, 1,024 shots per circuit, one hardware job (3 seconds of billed QPU time):

| Measurement | Ordinary → joint5 | Change |
| :--- | :--- | :--- |
| Native two-qubit gates, each pole | **144 → 103** | **28.5% fewer** |
| Distance from ideal output, vulnerable pole | **0.3952 → 0.3165** | **19.9% lower** |
| Distance from ideal output, fixed pole | **0.4039 → 0.3080** | **23.7% lower** |

Lower total-variation distance means closer agreement with the ideal output distribution. **Expected energy worsened on both poles.** One acquisition, no independent confirmation; improved minimization and quantum advantage remain unestablished.

[Measurements and uncertainty →](docs/research/ibm-fez-pilot.md) · [Full-precision data →](docs/research/ibm-pilot.json)

<details>
<summary><strong>How the search and compiler scale (measured on a simulator)</strong></summary>

#### How the search and compiler scale

An **October 20, 2026 synthetic sweep** asked two questions: how close do sampled answers get to the best score, and does joint5 save hardware instructions as choices grow? Simulator and compilation tests, separate from the IBM Fez acquisition.

<p align="center">
  <a href="docs/research/search-scaling.md"><img src="docs/assets/search-scaling-2026-10-20.svg" width="960" alt="Two selected-size comparisons from the October 20 synthetic tests: untuned quantum-style search misses the best score by a larger margin at larger sizes; joint5 uses about 13% fewer routed two-qubit instructions at 12 choices and 7% fewer at 16, but about 4% more at 32 and 14% more at 40."></a><br>
  <sub>Answer quality and circuit size are different measurements. Selected sizes shown; full tables, methods, and limits are linked below.</sub>
</p>

The proposed upgrade: **compare both circuit layouts, keep the smaller one, use a suitable local simulator for quantum experiments.** Ordinary computer search keeps choosing the next move until another method earns that role in a fair comparison. Design recommendations; the sweep does not establish that they have shipped.

[Scaling tests: plain-English guide and full tables →](docs/research/search-scaling.md) · [Chart data →](docs/research/search-scaling.json)

</details>

<a id="gen3-research-and-architecture"></a>

### Project history · Gen3 to Gen4

<details>
<summary>November 2026 overview, timeline, and research milestones</summary>

<p align="center">
  <img src="docs/assets/readme-hero.svg" width="100%" alt="Predator by Aether AI — Map the chain. Fix the risk. Prove the result.">
</p>

<p align="center">
  <a href="#attack-chain-coverage"><img src="docs/assets/badge-attack-chains.svg" height="32" alt="424 source-bank Gen3 chains"></a>
  <a href="#live-predator-red-team"><img src="docs/assets/badge-scoped-work.svg" height="32" alt="Scope before testing"></a>
  <a href="#the-cli-crucible-and-the-research-loop"><img src="docs/assets/badge-gen3-research.svg" height="32" alt="Gen3 research is active"></a>
</p>

#### Status at a glance (November 2026)

| Area | Status |
| :--- | :--- |
| **Gen3 work at the time** | Gen3 research, scoped demonstrations, and selected open-source studies. |
| **Evidence rule** | Candidate rankings and model suggestions guide investigation; only supported results are banked. |
| **Gen4 research** | [Atlas Delivery](#atlas-delivery) qualified one synthetic repair offline. Cost-aware compute, broader repair distribution, and gated learning are research directions. |
| **Not shown** | No bounty has paid, no self-improvement has been demonstrated, and no quantum advantage has been established. |

<details>
<summary><strong>Gen3 research timeline and status · November 2026</strong></summary>

#### Where Predator is today (November 2026)

| Period | Recorded milestone |
| --- | --- |
| March–October | Gen2 research developed into scoped Gen3 repository and lab missions. The October bounty reports closed as informational. |
| Late October–November | One IBM job carried 400 sealed briefings in five billed seconds. All arrived intact across three message sets. The figures measure batched communication. |
| November | Model 1 reached 91% accuracy on 400 held-out synthetic cases. Later tests exposed false positives and weak performance on cases where the model got stuck. |
| November 9–17 | Recorded and scripted comparisons tested how search order affected coverage. The Gen3 replay covered one mission. |

[Model 1 results and controls](#self-improvement-loop) · [Communication experiments](#gen3-quantum-comm-ops) · [Search-order study](docs/research/search-order.md)

</details>

</details>

<a id="generations-in-plain-english"></a>

#### Generations in plain English

**Aether's own labels for how its work has evolved**, not an industry standard, and not a ranking of anyone else's work.

| Generation | What it means |
| :--- | :--- |
| **Gen1** | Chat and copilot help: one model, one answer. |
| **Gen2** | Agent loops: models that use tools, run multi-step tasks and check their own work. Most public agent work is here. |
| **Gen3** | The system around the models, built to turn failures into verified, reusable capability. AI and quantum workflows run together across the Aether stack (Aether Agent, Aether Cloud, Nano, ATLAS, UCL, CodePro, AQRC, Predator) with a shared verified evidence bank, signed receipts, swarm coordination of hundreds of small agents, and Predator lanes for bounty, open-source (OSS), mission and training work. Predator is the public showcase. |
| **Gen4** | The current Predator product generation. Aether has [qualified one Atlas repair offline](#atlas-delivery). The [self-improvement loop](#self-improvement-loop) tracks the broader Gen4 research and promotion gates. |

<details>
<summary>Gen4 qualification and research goals</summary>

#### Gen4 research and qualification

[Atlas Delivery](#atlas-delivery) demonstrated receiver-controlled approval, offline apply, rollback, and signed closeout on an owned synthetic repair. The broader research direction connects verified repairs to customer-owned CI and observability, and routes tasks to qualified compute. Learning and scheduler changes have separate held-out promotion gates.

**What Gen3 is, concretely.** Aether does not train models from scratch; it builds systems around models:

- **Weight adaptation.** A frontier model proposes an edit to at most 1 % of a small local model's weights; a judge it cannot see scores hidden tasks; only a clean gain is promoted. *Built, not yet run* on the real model.
- **Model 1.** Two adapters were tested on synthetic code. One transferred to a held-out pattern. The other beat the scripted rule on one mission, with a fixture shortcut still possible. The [training section](#self-improvement-loop) lists controls, false alarms, and replay results.
- **API model systems** (CodePro, AQRC, Predator). Fanout, compilation and evidence accounting around API models. *Measured on IBM hardware* (joint5 pilot, 400-agent delivery), *measured on a simulator* (CharLS, QPACK, search scaling), *measured on fixtures, no quantum-computer time* (agent lanes).
- **Local model modifications.** Patch and model-switch plumbing for small open-weight models. Plumbing *measured on fixtures, no quantum-computer time*; the patch itself *built, not yet run*.
- **Quantum cybersecurity research.** Crucible, the chain library, matched classical-vs-quantum selection on security tasks. *Measured on a simulator* and *on IBM hardware*; no quantum route has beaten the classical one so far.

<details>
<summary><strong>Gen3 research triggers and Gen4 research goals</strong></summary>

**Research triggers.** Any of these would motivate an advantage-transfer investigation. A specific finding still needs independent validation against a locked profile.

- Predator shows a quantum route beating the best classical route on a security task, preregistered, at matched budget, reproduced independently. Not shown so far; nothing here claims quantum advantage.
- Another team shows the same on a relevant workload.
- A lab demonstrates models that improve themselves without human-written training runs, and it holds up under review. Predator's own attempt is the [self-improvement loop](#self-improvement-loop); it has not shown this.

Another lab may supply the first evidence for a research trigger. Model labs now publish threat-intelligence reports on AI-assisted operations; sources are in [why now](docs/research/generations.md#why-now).

**Gen4, as far as we can see** (a direction, not a measurement):

- Quantum-safe and post-quantum defense for the evidence bank and receipts, using the NIST post-quantum standards (FIPS 203, 204 and 205, finalized August 2024).
- Authorized research into when quantum hardware becomes relevant to cryptography: resource estimation and testing post-quantum implementations.
- The central hypothesis: hybrid AI/quantum workflows may matter before raw quantum hardware does.
- No date is predicted.

[The long version: generations, triggers and sources →](docs/research/generations.md#plain-english)

</details>

</details>

## Evidence and glossary

<a id="documentation"></a>

### Read the evidence

#### Platform and qualification

| Record | What you can check |
| :--- | :--- |
| **[P-BOX feature showcase](#p-box)** | VM lifecycle, operator control, recorded guest session |
| **[HTB training evidence](docs/htb/README.md)** | Courses, tracks, machines, certificates, replay index |
| **[Crucible](#crucible-adaptive-quantum-threat-modeling)** | The loop as a lockpick, with [MITRE chains](#mitre-attck-chain-library) and the [CVE catalog](#cve-research-catalog) |
| **[Nano](#nano-language-and-its-search-mechanics)** | Compiler, deterministic runtime, and search experiments. [Public language repository](https://github.com/AetherAi4/Nano) |
| **[BLU4 defense](#defensive-swarm-and-watchdog)** | Signed observations, two-sensor agreement, safe mode and recovery, with the public contract and verifier. Recorded pilot: route mismatch, watchdog hold, and verified recovery. [AntiFlock integration](#antiflock) |
| **[Atlas Delivery qualification](docs/research/atlas-delivery-qualification.md)** | Offline install, isolated reboot, rollback, revocation, and verifiable signed receipts |
| **[CodePro and System-2](#codepro-and-system-2)** | How the fanout runs, and the private CLI around it |
| **[Unlimited Context](https://github.com/AetherAI3/Unlimited-Context-LLM)** | [How it works](https://github.com/AetherAI3/Unlimited-Context-LLM#how-it-works) and [safety measures](https://github.com/AetherAI3/Unlimited-Context-LLM/blob/main/SAFETY.md) |
| **[Predator safety model](SAFETY.md)** | Required boundaries and the status of implemented controls |

#### Study reports and data

| Record | What you can check |
| :--- | :--- |
| **[CharLS Q3](docs/research/charls-q3.md)** | [Public data](docs/research/charls-q3.json) and the completed dependent repair |
| **[QPACK study](docs/research/gen3-qpack-experiment1.md)** | [Episode data](docs/research/gen3-qpack-experiment1.json), comparisons, missing outcomes |
| **[Self-improvement loop](#self-improvement-loop)** | Model-1 Phase A ([guide](docs/research/quantum-comm-ops.md#model-1-phase-a)), lane run R1 ([guide](docs/research/quantum-comm-ops.md#model-1-lane-run-r1)), compiled pathways ([guide](docs/research/quantum-comm-ops.md#model-1-compiled-pathways)), the harder mission, PL1 and D1 ([guide](docs/research/quantum-comm-ops.md#self-improvement-loop)); [JSON](docs/research/quantum-comm-ops.json) blocks `model1_phase_a_2026_11_11`, `model1_lane_run_r1_2026_11_12`, `model1_compiled_c001_2026_11_13`, `model1_trace_runs_2026_11_14_15`, `model1_pl1_2026_11_16`, `model1_rsi_loop_2026_11_17` |
| **[Search order](docs/research/search-order.md)** | [Public data](docs/research/search-order.json), the seventeen steps, what is still open, and the pins |
| **[Quantum Comm Ops](docs/research/quantum-comm-ops.md)** | [Status, November 8](#status-november-8-2026); [the 400-agent mission on IBM hardware](docs/research/quantum-comm-ops.md#ibm-hardware-missions); [the first compounding mission](docs/research/quantum-comm-ops.md#first-compounding-mission); [the November 5–8 rounds and the bus](docs/research/quantum-comm-ops.md#november-5-8-2026); [aggregate data with pins](docs/research/quantum-comm-ops.json) |
| **[joint5 IBM Fez pilot](docs/research/ibm-fez-pilot.md)** | [Public data](docs/research/ibm-pilot.json), uncertainty, the energy regression |
| **[Generations](docs/research/generations.md)** | [Generations in plain English](#generations-in-plain-english), the research triggers, sources, and the requirements for promoting research into qualified profiles |

### Glossary

<details>
<summary>Look up a term (A–Z)</summary>

| Term | Plain English |
| :--- | :--- |
| **absorption** | Training the model on decisions it got wrong while the evidence was on screen. |
| **adaptive energy tokenizer** | Part of Nano: writes a stuck point as a small search, a few choices each with an energy score, and narrows it after every try. |
| **AQRC** | Adaptive Quantum Reconstruction Compiler, part of ATLAS: rebuilds a trained network's checked steps as small parts and picks how each part runs, classical or quantum; toy networks so far. |
| **brute-force engine** | Classical search that does not reason: it tries candidates one after another (PL1's search) or, when the problem is small, checks every option (the mission's selection step); two pieces of code, one idea. |
| **CFC** | Custom Fanout Controls: how many candidates to open, how long to look, when to stop. |
| **circuit (of a run)** | What the ATLAS compiler builds from the graph of a run's steps: the run's shape, not a reading of the model's weights. |
| **evidence bank** | The shared store of verified records, each with its receipt, that briefings are built from. |
| **fixture** | A task with a known answer, scored by a deterministic checker; measures agents without quantum-computer time. |
| **frontier model** | One of the strongest commercial models available; this page never names the product. |
| **halt** | The exact point where Model 1 got stuck on a pin, saved so the system can work from it. |
| **lane** | One stream of Predator work: bounty, open-source (OSS), mission or training. |
| **lockpick** | The tokenizer's first version: tries a choice, hears miss, colder, warmer or hit, and narrows where to look next. |
| **mid-cost / free-tier model** | Cheaper models called through a model gateway; mid-cost is well below the frontier price, free-tier costs almost nothing. |
| **modelled** | Arithmetic from measured per-unit costs; not a run. |
| **noise floor** | The smallest difference a comparison must beat to count; in PL1, 8 stuck points. |
| **packet** | A short signed message (96 bits) telling an agent which record to use; a reference, never the record. |
| **pathway / replayable step** | A proven procedure the system can run again on a known kind of problem without the model; see replay. |
| **pin (Model-1)** | One code function Predator is asked to judge: is the risky value protected before it reaches the sink? |
| **promotion** | Accepting a change, such as a weight patch, because it passed the judge's preregistered gates. |
| **quantum oracle** | An optional instrument: a bounded search encoded for a quantum computer, read back as ordinary numbers; design, not used in the loop. |
| **QUBO / energy** | A scorecard for yes/no choices that interact; energy is the score, lower is better. |
| **receipt** | A signed record that a step happened (an IBM job, a verdict, a message), kept so it can be re-checked. |
| **replay (~0 inference)** | Running proven steps again from the record, so the model writes nothing for them; Model 1 then carries on from there. |
| **scripted agent** | A stand-in that follows a fixed script; not a reasoning model. |
| **seat** | A hint state built at a halt for Model 1 to read from once; PL1 compared four kinds. |
| **self-improvement loop** | Failure → search → verify → remember → replay → train → a stronger model; design, not shown. |
| **shots** | How many times one quantum circuit is run and read out; a majority vote over the readings gives the answer. |

</details>

## Access and participation

<a id="ways-to-work-with-aether"></a>

### Clients and design partners

These cards describe Gen3 engagements. For current availability, see [Aether’s transition notice](https://aethersystems.net/).

<table>
  <tr>
    <td width="50%" valign="top"><a href="https://aethersystems.net/strikes/"><img src="docs/assets/card-strikes.svg" width="100%" alt="Predator Strikes: a focused CVE fix, discovery task, or repository repair."></a></td>
    <td width="50%" valign="top"><a href="https://aethersystems.net/actions/design-partner"><img src="docs/assets/card-ci.svg" width="100%" alt="Predator CI: qualify a scoped profile and check one exact repository commit."></a></td>
  </tr>
</table>

| Path | Best fit | Start here |
| :--- | :--- | :--- |
| **Predator Strikes** | A known CVE fix, focused discovery, or chain analysis for one agreed repository surface | [Discuss a Strike →](https://aethersystems.net/strikes/) |
| **Predator CI** | Repeatable checks against a qualified repository profile and exact commit; private preview | [Qualify a profile →](https://aethersystems.net/actions/design-partner) |
| **Predator Red Team** | An authorized assessment of a live environment, with reviewed findings and remediation | [Scope an assessment →](https://aethersystems.net/defense-stack) |

<a id="join-the-early-gen3-and-predator-ci-conversation"></a>

Agree the surface, acceptance checks and handoff before work begins; live assessments also need approved targets, methods, timing, contacts and stop conditions. The service pages list pricing and terms; broader engineering work starts with a [project inquiry](https://aethersystems.net/contact).

> **[Read the safety model →](SAFETY.md)** Human-approved scope and budgets bound each run. Memory, model suggestions and quantum results supply evidence; authority comes from the approved mission. The guide separates required policy from controls proven in code.

<a id="developers-join-the-research-program"></a>

### Developers and research access

Help build the CLI, repair chains, verification tools, or classical/quantum comparisons. Tell us what you have built and where you want to contribute; private research access is reviewed separately.

[Apply to join →](https://aethersystems.net/contact?intent=general&product=site_wide&cta=footer_updates_contact)

#### Predator R3D and Predator BLU3

<p align="center">
  <img src="docs/assets/badge-predator-r3d.svg" height="32" alt="Predator R3D — Gen3 authorization gate">
  <img src="docs/assets/badge-predator-blu3.svg" height="32" alt="Predator BLU3 — Gen3 authorization gate">
</p>

**Two authorization gates for Gen3 in the private Predator CLI.** Request access to **Predator R3D** or **Predator BLU3** from the CLI; requests are reviewed separately from developer-program applications.

<a id="join-the-community"></a>

### Community and security reporting

Ask about the studies, suggest a public demo, or share feedback in [GitHub Discussions](https://github.com/AetherAI3/Predator/discussions). Use [issues](https://github.com/AetherAI3/Predator/issues/new/choose) for documentation corrections.

[Contributing guide](CONTRIBUTING.md) · [Community guidelines](CODE_OF_CONDUCT.md) · [Security reporting](SECURITY.md)

<p align="center"><sub>Public overview and selected research notes · Private operator engines<br>© 2026 Aether AI LLC. All rights reserved. IBM is identified as a hardware provider; no affiliation or endorsement is implied. <a href="docs/assets/SOURCES.md">Visual sources</a>.</sub></p>
