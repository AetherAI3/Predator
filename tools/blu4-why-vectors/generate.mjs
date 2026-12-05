#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Reference producer for the BLU4 why-view and operator-answer vectors (Lane 55).
// docs/research/blu4-why-v1.md is the format; this file only writes bytes that follow it.
//
//   node tools/blu4-why-vectors/generate.mjs           regenerate the set (Node.js 22+)
//   node tools/blu4-why-vectors/generate.mjs --check   regenerate in memory, fail on any byte difference
//
// Every key is a disposable fixture key derived from its id, so the whole set is
// reproducible byte for byte: Ed25519 signing is deterministic and nothing here is ML-DSA.
// Never enroll one of these keys.
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson, blu4KeyFingerprint } from '../verify-core/predator-verify.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const check = process.argv.includes('--check');
const sha = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const ED_PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');

const IDENTITIES = [
  { id: 'fixture-why-rx', role: 'receiver', plane: null },
  { id: 'fixture-why-edge', role: 'sensor', plane: 'edge' },
  { id: 'fixture-why-host', role: 'sensor', plane: 'host' },
  { id: 'fixture-why-route', role: 'sensor', plane: 'route' },
  { id: 'fixture-why-operator-01', role: 'operator', plane: null },
  { id: 'fixture-why-operator-02', role: 'operator', plane: null },
];

const keys = {};
for (const ident of IDENTITIES) {
  const seed = createHash('sha256').update('blu4-why-v1 fixture seed/' + ident.id).digest();
  const priv = createPrivateKey({ key: Buffer.concat([ED_PKCS8, seed]), format: 'der', type: 'pkcs8' });
  const der = createPublicKey(priv).export({ format: 'der', type: 'spki' });
  keys[ident.id] = { ...ident, priv, der, seed, fingerprint: blu4KeyFingerprint([der]) };
}

const files = new Map();
const put = (rel, text) => files.set(rel, Buffer.from(text, 'utf8'));
const bytesOf = env => Buffer.from(canonicalJson(env), 'ascii');

function seal(signerId, statement) {
  const k = keys[signerId];
  const s = { ...statement, signer: signerId, signer_key_fingerprint: k.fingerprint };
  const message = Buffer.concat([Buffer.from(s.schema + '\0', 'ascii'), Buffer.from(canonicalJson(s), 'ascii')]);
  const env = { signatures: { Ed25519: sign(null, message, k.priv).toString('base64url') }, statement: s };
  return { env, digest: sha(bytesOf(env)), s };
}

const T0 = Date.UTC(2026, 11, 4, 9, 0, 0);
const obs = (signer, { parent = null, generation, id, host, rule = 'l0.health', state, at }) => seal(signer, {
  schema: 'blu4.observation/v1', parent: parent ? parent.digest : null, generation, observation_id: id,
  host_id: host, plane: keys[signer].plane, rule_id: rule, state, at_ms: T0 + at,
  facts_digest: sha(Buffer.from('fixture facts/' + id)),
});
const decision = (schema, { parent, evidence, generation, incident, host, rule = 'l0.health', at }) =>
  seal('fixture-why-rx', {
    schema, parent: parent.digest, generation, incident_id: incident, host_id: host, rule_id: rule,
    evidence: evidence.map(e => e.digest).sort(), at_ms: T0 + at,
  });
const answer = (signer, d, { generation, value, at, overrides = {} }) => seal(signer, {
  schema: 'blu4.answer/v1', parent: d.digest, generation, incident_id: d.s.incident_id,
  host_id: d.s.host_id, rule_id: d.s.rule_id, answer: value, at_ms: T0 + at, ...overrides,
});

// ---------- the explained run ----------
// Decision 1: would-hold on web-01 from edge + host; route said healthy and was not cited;
// the host sensor withdrew 40 s later; operator-01 agreed, then changed to disagree.
// Decision 2: would-hold on web-02 from edge only; the edge sensor had already withdrawn
// before the decision; operator-02 agreed.
// Decision 3: hold on web-03 from edge + host; nobody has answered.
const chain = [];
const add = (name, item) => { chain.push([name, item]); return item; };
const e1 = add('01-obs-edge-web01', obs('fixture-why-edge', { generation: 1, id: 'edge-1', host: 'web-01', state: 'firing', at: 1000 }));
const r1 = add('02-obs-route-web01', obs('fixture-why-route', { generation: 1, id: 'route-1', host: 'web-01', state: 'healthy', at: 2000 }));
const h1 = add('03-obs-host-web01', obs('fixture-why-host', { generation: 1, id: 'host-1', host: 'web-01', state: 'firing', at: 3000 }));
const d1 = add('04-would-hold-web01', decision('blu4.would-hold/v1', { parent: h1, evidence: [e1, h1], generation: 2, incident: 'inc-web01', host: 'web-01', at: 5000 }));
const e2 = add('05-obs-edge-web02', obs('fixture-why-edge', { parent: e1, generation: 2, id: 'edge-2', host: 'web-02', state: 'firing', at: 10000 }));
add('06-obs-edge-web02-quiet', obs('fixture-why-edge', { parent: e2, generation: 3, id: 'edge-3', host: 'web-02', state: 'quiet', at: 11000 }));
const d2 = add('07-would-hold-web02', decision('blu4.would-hold/v1', { parent: e2, evidence: [e2], generation: 3, incident: 'inc-web02', host: 'web-02', at: 12000 }));
const e4 = add('08-obs-edge-web03', obs('fixture-why-edge', { parent: e2, generation: 4, id: 'edge-4', host: 'web-03', state: 'firing', at: 20000 }));
const h4 = add('09-obs-host-web03', obs('fixture-why-host', { parent: h1, generation: 2, id: 'host-2', host: 'web-03', state: 'firing', at: 21000 }));
const d3 = add('10-hold-web03', decision('blu4.hold/v1', { parent: h4, evidence: [e4, h4], generation: 3, incident: 'inc-web03', host: 'web-03', at: 22000 }));
add('11-obs-host-web01-quiet', obs('fixture-why-host', { parent: h4, generation: 3, id: 'host-3', host: 'web-01', state: 'quiet', at: 45000 }));
add('12-answer-web01-agree', answer('fixture-why-operator-01', d1, { generation: 3, value: 'agree', at: 120000 }));
add('13-answer-web02-agree', answer('fixture-why-operator-02', d2, { generation: 4, value: 'agree', at: 150000 }));
add('14-answer-web01-disagree', answer('fixture-why-operator-01', d1, { generation: 4, value: 'disagree', at: 180000 }));

const chainNames = [];
for (const [name, item] of chain) {
  put('chain/' + name + '.json', canonicalJson(item.env));
  chainNames.push('tools/blu4-why-vectors/chain/' + name + '.json');
}
put('chain.txt', chainNames.join('\n') + '\n');

// ---------- trust ----------
put('trust.json', JSON.stringify({
  schema: 'blu4.trust/v1',
  keys: IDENTITIES.map(i => ({
    id: i.id, role: i.role, plane: i.plane,
    public_keys: { Ed25519: keys[i.id].der.toString('base64url') },
    key_fingerprint: keys[i.id].fingerprint,
  })),
}, null, 2) + '\n');
put('keys.json', JSON.stringify({
  note: 'Disposable fixture keys, published on purpose. Never enroll one.',
  keys: IDENTITIES.map(i => ({ id: i.id, role: i.role, ed25519_seed_hex: keys[i.id].seed.toString('hex') })),
}, null, 2) + '\n');

// ---------- refusals: each is the explained run's prefix plus one bad answer ----------
const upTo = n => chainNames.slice(0, n);
const refusals = [
  ['answer-root', 10, answer('fixture-why-operator-01', d3, { generation: 4, value: 'agree', at: 60000, overrides: { parent: null } }),
    'a root is not allowed for blu4.answer/v1'],
  ['answer-before-decision', 10, answer('fixture-why-operator-01', d3, { generation: 4, value: 'agree', at: 21999 }),
    'answer is dated before its decision'],
  ['answer-other-host', 10, answer('fixture-why-operator-01', d3, { generation: 4, value: 'agree', at: 60000, overrides: { host_id: 'web-01' } }),
    'answer names another incident, host or rule than its decision'],
  ['answer-on-observation', 10, seal('fixture-why-operator-01', { schema: 'blu4.answer/v1', parent: h4.digest, generation: 4,
    incident_id: 'inc-web03', host_id: 'web-03', rule_id: 'l0.health', answer: 'agree', at_ms: T0 + 60000 }),
  'parent kind blu4.observation/v1 is not allowed for blu4.answer/v1'],
  ['answer-by-receiver', 10, answer('fixture-why-rx', d3, { generation: 4, value: 'agree', at: 60000 }),
    'signer role receiver may not sign blu4.answer/v1'],
  ['answer-bad-value', 10, answer('fixture-why-operator-01', d3, { generation: 4, value: 'maybe', at: 60000 }),
    'invalid answer'],
  ['answer-non-rising-generation', 10, answer('fixture-why-operator-01', d3, { generation: 3, value: 'agree', at: 60000 }),
    'generation does not rise above the parent'],
];
const cases = [
  { name: 'why-run', command: 'blu4-why', files: chainNames, expect: 'golden', golden: 'tools/blu4-why-vectors/why.txt' },
  // The contract's own incident chain: hold, action and recovery. Its capability is ML-DSA-65,
  // so this case runs only where both shells can verify ML-DSA-65 (Node.js 24.18+).
  { name: 'why-contract-incident', command: 'blu4-why', trust: 'tools/blu4-vectors/trust.json',
    files: readFileSync(join(here, '..', 'blu4-vectors', 'chain.txt'), 'utf8').trim().split(/\s+/),
    expect: 'golden', golden: 'tools/blu4-why-vectors/why-contract-incident.txt', needs_ml_dsa: true },
];
for (const [name, n, item, reason] of refusals) {
  put('refusals/' + name + '.json', canonicalJson(item.env));
  cases.push({ name, command: 'blu4', files: [...upTo(n), 'tools/blu4-why-vectors/refusals/' + name + '.json'],
    expect: 'FAIL | ' + reason });
}
put('cases.json', JSON.stringify({ schema: 'predator.blu4-why-vector-cases/v1', cases }, null, 2) + '\n');

// ---------- write or check ----------
const managed = ['chain', 'refusals', 'chain.txt', 'trust.json', 'keys.json', 'cases.json'];
function onDisk() {
  const acc = new Map();
  const walk = dir => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else acc.set(relative(here, full).split('\\').join('/'), readFileSync(full));
    }
  };
  for (const m of managed) {
    const p = join(here, m);
    if (!existsSync(p)) continue;
    if (statSync(p).isDirectory()) walk(p);
    else acc.set(m, readFileSync(p));
  }
  return acc;
}

if (check) {
  const disk = onDisk();
  const problems = [];
  for (const [rel, bytes] of files) if (!disk.has(rel) || !disk.get(rel).equals(bytes)) problems.push('differs: ' + rel);
  for (const rel of disk.keys()) if (!files.has(rel)) problems.push('unexpected: ' + rel);
  if (problems.length) {
    console.log(problems.join('\n'));
    console.log('generator --check FAIL');
    process.exit(1);
  }
  console.log('generator --check MATCH (' + files.size + ' files)');
} else {
  for (const m of ['chain', 'refusals']) rmSync(join(here, m), { recursive: true, force: true });
  for (const [rel, bytes] of files) {
    mkdirSync(dirname(join(here, rel)), { recursive: true });
    writeFileSync(join(here, rel), bytes);
  }
  console.log('wrote ' + files.size + ' files');
}
