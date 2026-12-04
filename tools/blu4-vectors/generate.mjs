#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Reference producer for the BLU4 contract v1 vector set.
// docs/research/blu4-contract-v1.md is the contract; this file only writes bytes that follow it.
//
//   node tools/blu4-vectors/generate.mjs            regenerate the set (Node.js 24.18+)
//
// Every key here is a disposable fixture key, published on purpose so other repositories can
// reproduce the Ed25519 objects byte for byte. Never enroll one. ML-DSA-65 signing is randomized,
// so a regenerated capability has new bytes; the committed set and its manifest are the pin.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson, blu4KeyFingerprint } from '../verify-core/predator-verify.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const sha = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const ED_PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');

// ---------- keys ----------

const IDENTITIES = [
  { id: 'fixture-blu4-owner-01', role: 'owner', plane: null },
  { id: 'fixture-blu4-l0-rx', role: 'receiver', plane: null },
  { id: 'fixture-edge', role: 'sensor', plane: 'edge' },
  { id: 'fixture-osquery', role: 'sensor', plane: 'host' },
  { id: 'fixture-route', role: 'sensor', plane: 'route' },
  { id: 'fixture-https', role: 'sensor', plane: 'app' },
];

function edSeed(id) {
  return createHash('sha256').update('blu4-contract-v1 fixture seed/' + id).digest();
}

function loadOrCreateKeys() {
  const path = join(here, 'keys.json');
  const previous = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
  const keys = {};
  for (const ident of IDENTITIES) {
    const seed = edSeed(ident.id);
    const edPrivate = createPrivateKey({ key: Buffer.concat([ED_PKCS8, seed]), format: 'der', type: 'pkcs8' });
    const edDer = createPublicKey(edPrivate).export({ format: 'der', type: 'spki' });
    const entry = { ...ident, edPrivate, ders: [edDer], ed25519_seed_hex: seed.toString('hex') };
    if (ident.role === 'owner') {
      let mlPkcs8 = previous?.keys?.find(k => k.id === ident.id)?.ml_dsa_65_pkcs8_b64url;
      const mlPrivate = mlPkcs8
        ? createPrivateKey({ key: Buffer.from(mlPkcs8, 'base64url'), format: 'der', type: 'pkcs8' })
        : generateKeyPairSync('ml-dsa-65').privateKey;
      mlPkcs8 = mlPrivate.export({ format: 'der', type: 'pkcs8' }).toString('base64url');
      entry.mlPrivate = mlPrivate;
      entry.ml_dsa_65_pkcs8_b64url = mlPkcs8;
      entry.ders.push(createPublicKey(mlPrivate).export({ format: 'der', type: 'spki' }));
    }
    entry.fingerprint = blu4KeyFingerprint(entry.ders);
    keys[ident.id] = entry;
  }
  return keys;
}

// ---------- objects ----------

function message(schema, statement) {
  return Buffer.concat([Buffer.from(schema + '\0', 'ascii'), Buffer.from(canonicalJson(statement), 'ascii')]);
}

// `domain` exists only to build the wrong-domain refusal; correct objects never pass it.
function seal(key, statement, { domain = statement.schema, hybrid = statement.schema === 'blu4.capability/v1' } = {}) {
  const signatures = { Ed25519: sign(null, message(domain, statement), key.edPrivate).toString('base64url') };
  if (hybrid) {
    signatures['ML-DSA-65'] = sign(null, message(domain, statement),
      { key: key.mlPrivate, context: Buffer.from(domain, 'ascii') }).toString('base64url');
  }
  return { signatures, statement };
}

const bytesOf = envelope => Buffer.from(canonicalJson(envelope), 'ascii');
const digestOf = envelope => sha(bytesOf(envelope));

function signerFields(key, schema) {
  return schema === 'blu4.capability/v1'
    ? { issuer: key.id, issuer_key_fingerprint: key.fingerprint }
    : { signer: key.id, signer_key_fingerprint: key.fingerprint };
}

function observation(key, { parent = null, generation = 1, ...rest }) {
  return seal(key, { schema: 'blu4.observation/v1', ...signerFields(key, 'blu4.observation/v1'), parent,
    generation, plane: key.plane, ...rest });
}

// The exact antiflock.l0-observation/v1 payload bytes AntiFlock's NewL0Payload writes for this
// input (Go json.Marshal, fields in declared order, which is also sorted order).
export function l0RoutePayload({ origin, id, generation, fields }) {
  return Buffer.from(canonicalJson({ capture_origin: origin, fields, observation_id: id,
    resource_generation: generation, schema: 'antiflock.l0-observation/v1', source_type: 'route' }), 'ascii');
}

const BASE = 1796342400000; // 2026-12-04T00:00:00Z
const PROFILE = sha(Buffer.from('fixture safe-mode profile v1'));
const HOST = 'fixture-vps-02';
const RULE = 'fixture-rule-01';
const TARGET = { host_id: HOST, resource_kind: 'route_profile', resource_id: PROFILE, resource_generation: 1 };

function build(keys) {
  const rx = keys['fixture-blu4-l0-rx'];
  const owner = keys['fixture-blu4-owner-01'];
  const files = {};
  const put = (name, envelope) => { files[name] = envelope; return envelope; };

  const obsEdge = put('valid/observation-edge.json', observation(keys['fixture-edge'], {
    observation_id: 'fixture-edge-obs-0001', host_id: HOST, rule_id: RULE, state: 'firing',
    at_ms: BASE + 1000, facts_digest: sha(Buffer.from('fixture edge facts 0001')) }));
  const obsHost = put('valid/observation-host.json', observation(keys['fixture-osquery'], {
    observation_id: 'fixture-osquery-obs-0001', host_id: HOST, rule_id: RULE, state: 'firing',
    at_ms: BASE + 1500, facts_digest: sha(Buffer.from('fixture host facts 0001')) }));

  const capabilityStatement = (over = {}) => ({ schema: 'blu4.capability/v1',
    ...signerFields(owner, 'blu4.capability/v1'), audience: rx.id, revocation_id: 'fixture-blu4-revocation-01',
    not_before_ms: BASE, expires_at_ms: BASE + 86400000, max_distinct_hosts: 1, max_distinct_tokens: 0,
    minimum_independent_planes: 2, scope: [{ action: 'rotate_route', ...TARGET }], parent: null, generation: 1,
    ...over });
  const capability = put('valid/capability.json', seal(owner, capabilityStatement()));

  const holdStatement = (over = {}) => ({ schema: 'blu4.hold/v1', ...signerFields(rx, 'blu4.hold/v1'),
    parent: digestOf(obsEdge), generation: 2, incident_id: 'fixture-incident-01', host_id: HOST, rule_id: RULE,
    evidence: [digestOf(obsEdge), digestOf(obsHost)].sort(), at_ms: BASE + 2000, ...over });
  const hold = put('valid/hold.json', seal(rx, holdStatement()));

  const actionStatement = (parent, cap, over = {}) => ({ schema: 'blu4.action/v1',
    ...signerFields(rx, 'blu4.action/v1'), parent: digestOf(parent), generation: parent.statement.generation + 1,
    incident_id: 'fixture-incident-01', action: 'rotate_route', target: TARGET, trigger: 'hold',
    capability: digestOf(cap), operator_command: null, effect_id: sha(Buffer.from('fixture effect enter')),
    from_state: 'primary-a', to_state: 'safe-mode', at_ms: BASE + 2500, ...over });
  const action = put('valid/action.json', seal(rx, actionStatement(hold, capability)));

  const obsEdgeQuiet = put('valid/observation-edge-quiet.json', observation(keys['fixture-edge'], {
    parent: digestOf(obsEdge), generation: 2, observation_id: 'fixture-edge-obs-0002', host_id: HOST,
    rule_id: RULE, state: 'quiet', at_ms: BASE + 40000, facts_digest: sha(Buffer.from('fixture edge facts 0002')) }));
  const obsHostHealthy = put('valid/observation-host-healthy.json', observation(keys['fixture-osquery'], {
    parent: digestOf(obsHost), generation: 2, observation_id: 'fixture-osquery-obs-0002', host_id: HOST,
    rule_id: RULE, state: 'healthy', at_ms: BASE + 41000, facts_digest: sha(Buffer.from('fixture host facts 0002')) }));
  const probe = sha(Buffer.from('fixture https probe 0001'));
  put('valid/recovery.json', seal(rx, { schema: 'blu4.recovery/v1', ...signerFields(rx, 'blu4.recovery/v1'),
    parent: digestOf(action), generation: 4, incident_id: 'fixture-incident-01', action: 'rotate_route',
    target: TARGET, trigger: 'recovery', capability: digestOf(capability), operator_command: null,
    evidence: [digestOf(obsEdgeQuiet), digestOf(obsHostHealthy), probe].sort(),
    effect_id: sha(Buffer.from('fixture effect exit')), from_state: 'safe-mode', to_state: 'primary-a',
    at_ms: BASE + 45000 }));

  const wouldHold = put('valid/would-hold.json', seal(rx, holdStatement({ schema: 'blu4.would-hold/v1',
    incident_id: 'fixture-incident-02', evidence: [digestOf(obsEdge)] })));
  put('valid/action-operator.json', seal(rx, { schema: 'blu4.action/v1', ...signerFields(rx, 'blu4.action/v1'),
    parent: null, generation: 1, incident_id: 'fixture-operator-01', action: 'rotate_route', target: TARGET,
    trigger: 'operator', capability: null, operator_command: sha(Buffer.from('fixture operator command 0001')),
    effect_id: sha(Buffer.from('fixture effect operator')), from_state: 'primary-a', to_state: 'safe-mode',
    at_ms: BASE + 3000 }));

  // The L0 route observation AntiFlock must reproduce byte for byte.
  const l0 = l0RoutePayload({ origin: 'fixture-route', id: 'fixture-route-obs-0001', generation: 1, fields: {
    address_family: 'ipv4', asn_provenance: 'UNAVAILABLE', asns: [0, 0], duration_ms: 412,
    endpoint_alias: 'fixture-backend-a', hops: [sha(Buffer.from('fixture hop 1')), '-'], path_status: 'INCOMPLETE' } });
  files['valid/observation-l0-route.facts.json'] = l0;
  put('valid/observation-l0-route.json', observation(keys['fixture-route'], {
    observation_id: 'fixture-route-obs-0001', host_id: HOST, rule_id: 'l0.route.path', state: 'firing',
    at_ms: BASE + 1100, facts_digest: sha(l0) }));

  // ---------- refusals: one per rule ----------
  const cases = [];
  const refusal = (name, reason, list, extra = {}) => {
    for (const [file, envelope] of Object.entries(extra)) files['refusals/' + name + '/' + file] = envelope;
    cases.push({ name, reason, files: list.map(f => f.startsWith('valid/') ? f : 'refusals/' + name + '/' + f) });
  };
  const base = ['valid/observation-edge.json', 'valid/observation-host.json', 'valid/capability.json'];

  refusal('bad-parent', 'parent is not an earlier object in this run', [...base, 'valid/hold.json', 'action.json'],
    { 'action.json': seal(rx, actionStatement(hold, capability, { parent: sha(Buffer.from('not an object')) })) });
  refusal('non-rising-generation', 'generation does not rise above the parent', [...base, 'hold.json'],
    { 'hold.json': seal(rx, holdStatement({ generation: 1 })) });
  const edge = keys['fixture-edge'];
  refusal('wrong-signer-for-kind', 'signer role sensor may not sign blu4.action/v1',
    [...base, 'valid/hold.json', 'action.json'],
    { 'action.json': seal(edge, { ...actionStatement(hold, capability), ...signerFields(edge, 'blu4.action/v1') }) });
  const shortCap = seal(owner, capabilityStatement({ expires_at_ms: BASE + 2400 }));
  refusal('expired-capability', 'capability expired before the action time',
    [...base.slice(0, 2), 'capability.json', 'valid/hold.json', 'action.json'],
    { 'capability.json': shortCap, 'action.json': seal(rx, actionStatement(hold, shortCap)) });
  const otherCap = seal(owner, capabilityStatement({ audience: 'fixture-other-rx' }));
  refusal('capability-for-another-receiver', 'capability is for another receiver',
    [...base.slice(0, 2), 'capability.json', 'valid/hold.json', 'action.json'],
    { 'capability.json': otherCap, 'action.json': seal(rx, actionStatement(hold, otherCap)) });
  refusal('unknown-member', 'unexpected or missing statement members', ['observation.json'],
    { 'observation.json': seal(edge, { ...obsEdge.statement, note: 'extra' }) });
  refusal('wrong-domain', 'Ed25519 signature does not verify', [...base, 'hold.json'],
    { 'hold.json': seal(rx, holdStatement(), { domain: 'blu4.would-hold/v1' }) });
  refusal('action-from-would-hold', 'parent kind blu4.would-hold/v1 is not allowed for blu4.action/v1',
    [...base, 'valid/would-hold.json', 'action.json'],
    { 'action.json': seal(rx, actionStatement(wouldHold, capability, { incident_id: 'fixture-incident-02' })) });
  const thinHold = seal(rx, holdStatement({ evidence: [digestOf(obsEdge)] }));
  refusal('too-few-planes', 'independent plane count is 1; the capability requires 2',
    [...base, 'hold.json', 'action.json'],
    { 'hold.json': thinHold, 'action.json': seal(rx, actionStatement(thinHold, capability)) });
  refusal('tampered-statement', 'Ed25519 signature does not verify', ['observation.json'],
    { 'observation.json': { ...obsEdge, statement: { ...obsEdge.statement, at_ms: BASE + 999 } } });
  refusal('capability-missing-ml-dsa', 'signatures must be exactly Ed25519 and ML-DSA-65', ['capability.json'],
    { 'capability.json': { statement: capability.statement, signatures: { Ed25519: capability.signatures.Ed25519 } } });
  const badMl = Buffer.from(capability.signatures['ML-DSA-65'], 'base64url');
  badMl[100] ^= 1;
  refusal('capability-bad-ml-dsa', 'ML-DSA-65 signature does not verify', ['capability.json'],
    { 'capability.json': { statement: capability.statement,
      signatures: { ...capability.signatures, 'ML-DSA-65': badMl.toString('base64url') } } });
  // Valid object, noncanonical bytes: two spaces where canonical JSON has none.
  files['refusals/noncanonical/observation.json'] = Buffer.from(
    canonicalJson(obsEdge).replace('{"signatures":', '{ "signatures": '), 'ascii');
  cases.push({ name: 'noncanonical', reason: 'noncanonical JSON', files: ['refusals/noncanonical/observation.json'] });

  const chain = ['valid/observation-edge.json', 'valid/observation-host.json', 'valid/capability.json',
    'valid/hold.json', 'valid/action.json', 'valid/observation-edge-quiet.json',
    'valid/observation-host-healthy.json', 'valid/recovery.json'];
  return { files, cases, chain };
}

function main() {
  const keys = loadOrCreateKeys();
  const { files, cases, chain } = build(keys);
  for (const dir of ['valid', 'refusals']) rmSync(join(here, dir), { recursive: true, force: true });
  const write = (name, bytes) => {
    mkdirSync(dirname(join(here, name)), { recursive: true });
    writeFileSync(join(here, name), bytes);
    return bytes;
  };
  const written = {};
  for (const [name, value] of Object.entries(files)) {
    written[name] = write(name, Buffer.isBuffer(value) ? value : bytesOf(value));
  }
  const trust = { schema: 'blu4.trust/v1', keys: IDENTITIES.map(({ id, role, plane }) => ({ id, role, plane,
    public_keys: Object.fromEntries(keys[id].ders.map((der, i) => [i ? 'ML-DSA-65' : 'Ed25519', der.toString('base64url')])),
    key_fingerprint: keys[id].fingerprint })) };
  written['trust.json'] = write('trust.json', bytesOf(trust));
  const keyFile = { warning: 'FIXTURE KEYS ONLY. Published on purpose for byte-for-byte reproduction. Never enroll.',
    keys: IDENTITIES.map(({ id, role, plane }) => ({ id, role, plane, ed25519_seed_hex: keys[id].ed25519_seed_hex,
      ...(keys[id].ml_dsa_65_pkcs8_b64url ? { ml_dsa_65_pkcs8_b64url: keys[id].ml_dsa_65_pkcs8_b64url } : {}) })) };
  written['keys.json'] = write('keys.json', Buffer.from(JSON.stringify(keyFile, null, 2) + '\n'));
  written['chain.txt'] = write('chain.txt', Buffer.from(chain.map(f => 'tools/blu4-vectors/' + f).join('\n') + '\n'));
  written['cases.json'] = write('cases.json', Buffer.from(JSON.stringify({ chain, cases }, null, 2) + '\n'));
  const manifest = { schema: 'blu4.vectors-manifest/v1', contract: 'docs/research/blu4-contract-v1.md',
    files: Object.fromEntries(Object.keys(written).sort().map(name => [name, sha(written[name])])) };
  write('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));
  console.log('wrote ' + Object.keys(written).length + ' files and manifest.json');
}

main();
