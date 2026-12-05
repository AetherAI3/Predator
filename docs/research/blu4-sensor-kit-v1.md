# BLU4 sensor kit and coverage map v1

Status: **draft**. This page fixes two small things on top of the [BLU4 contract v1](blu4-contract-v1.md): the
heartbeat every kit-built sensor sends, and the coverage map that says, for each protected asset, which planes
have a sensor that is actually reporting. Neither adds a schema to the contract or changes a byte of it. The kit
and the map live in AETHER-PREDATOR-M (Lane 51). Every claim carries one label: **measured**, **built-not-run** or
**design**.

## Why

Adding BLU4 coverage to a new kind of system should be a small job you can repeat: write the part that looks at the
system, and let the kit do the key, the chain, the bytes and the signature. And there should be one honest number
for how much is covered, where a sensor that died can never pass for a sensor with nothing to say.

## The heartbeat

A kit-built sensor emits, for each asset it watches, one ordinary `blu4.observation/v1` every half interval:

| Member | Value |
| --- | --- |
| `rule_id` | `blu4.sensor-health` |
| `state` | `quiet` when every self-check passed, `firing` when any failed |
| `plane`, `host_id` | the sensor's enrolled plane and the asset it watches |
| `parent`, `generation` | the next link in the sensor's own chain, as for any of its observations |
| `facts_digest` | digest of the private check results (`blu4.sensor-health-facts/v1`: sensor, asset, interval, each check `pass` or `fail`) |

A heartbeat is never `healthy`. In the contract `healthy` means the watched thing is fine, and a receiver may count
a fresh `healthy` host observation toward a recovery. A heartbeat only says the sensor is running, so it must never
become recovery evidence. No receiver agrees on `blu4.sensor-health`, so a heartbeat never triggers a hold.

Half an interval is the cadence because it is what lets a map call a sensor blind after one silent interval while a
live sensor, a little late, still has half an interval to spare. **design**, implemented and **measured** in
AETHER-PREDATOR-M tests

## A new plane

The contract names four planes: `edge`, `host`, `route`, `app`. The kit refuses any other. If a new environment
needs one, the change is written as a proposal doc for review, and shipped as a new contract version. No lane
changes published bytes.

## Coverage map — `blu4.coverage-map/v1`

Inputs: a `blu4.trust/v1` file, a `blu4.protected-assets/v1` list (`{"schema", "assets": [{"host_id"}, …]}`), the
observations (journal or spool lines, replay recording entries, or a directory of single-envelope files), an
interval, and a time `now`. The assets and the trust file decide which cells exist. Only observations that verify
under the trust file decide what is in them. One dated after `now` is refused.

Each asset has one cell per plane:

| State | Meaning |
| --- | --- |
| `live` | a sensor of that plane reported about the asset within the last interval, and its newest heartbeat is not `firing` |
| `degraded` | it reported within the interval, but its newest heartbeat says a self-check failed |
| `blind` | a sensor of that plane has reported about the asset before, and none has within the interval |
| `uncovered` | no sensor of that plane has ever reported about the asset in these inputs |

Any verified observation counts as a report, heartbeat or not. There is no `quiet` cell: a dead sensor is `blind`.

The map also lists refused observations by reason, enrolled sensors that never reported, and how many verified
observations name a host that is not on the asset list.

## R4D steps on two planes

Given a purple range run directory and the range's public key, the map checks every preregistered chain step. A step
is **seen on two planes** when, in one non-void repeat, observations from at least two planes fall inside the step's
window. The window comes from the signed `r4d.step/v1` record. The observation's time comes from the run timeline,
whose digest the signed result carries. The observation itself must be among the inputs and verify under the trust
file, and its plane is read from that envelope; a timeline row alone counts for nothing. Heartbeats never count.
Runs that are void, unsigned, or whose timeline does not match are listed and skipped.

## Metric

- assets with two or more `live` planes, out of all listed assets;
- preregistered R4D steps seen on two planes, out of all preregistered steps, also split into development and
  held-out.

`degraded` and `blind` cells never count.

## Status

| Part | Label |
| --- | --- |
| Kit, example sensor, coverage map and their tests | **measured** in AETHER-PREDATOR-M tests, in a development container |
| Kit output accepted by both `predator-verify blu4` shells | **measured** in a development container (12 objects from two kit sensors) |
| A killed sensor shown blind within one interval | **measured** in a development container: 15 kills, at most 595 ms at a 600 ms interval and 1,993 ms at 2,000 ms |
| AntiFlock L0 agent heartbeat | **measured** in a development container: its spool verifies in both `predator-verify blu4` shells and the map reads it (`degraded`, then `blind`); the agent loop wiring compiles and passes `go vet`, but has not run on an enrolled host |
| A map of a real enrolled host or a range run on a guest | **design**: no guest run exists yet |

AI assistance: Claude (Anthropic) drafted this page from the Lane 51 brief and the contract v1 page.
