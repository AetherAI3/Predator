// SPDX-License-Identifier: MIT
// Regenerates the shared predator-verify fixture set. Deterministic: the two
// fixture keys come from fixed seeds (fixture use only, never trust them for
// anything real) and Ed25519 signing is deterministic, so a rerun reproduces
// identical bytes. The ATL4S receipts are copied from the published evidence.
//
//   node tools/verify-fixtures/generate.mjs          # write files + cases.json
//   node tools/verify-fixtures/generate.mjs --check  # fail if anything differs
//
// cases.json records the expected output of every case. It is produced by the
// Node shell and must match the Python shell byte for byte; CI runs both.
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson, run } from '../verify-core/predator-verify.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const evidence = join(root, '..', '..', 'docs', 'research', 'atlas-delivery-evidence');
const check = process.argv.includes('--check');
const L = (1n << 252n) + 27742317777372353535851937790883648493n;
const files = new Map();

function keyFromSeed(label) {
  const seed = createHash('sha256').update('predator-verify fixture key ' + label).digest();
  const pkcs8 = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]);
  const privateKey = createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });
  const pem = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' });
  return { privateKey, pem };
}

const A = keyFromSeed('A');
const B = keyFromSeed('B');
const atl4sPem = readFileSync(join(evidence, 'client-public.pem'), 'utf8');

const put = (rel, content) => files.set(rel, Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'));
const json = value => JSON.stringify(value) + '\n';
const sig = (statement, key) => sign(null, Buffer.from(canonicalJson(statement), 'utf8'), key.privateKey).toString('hex');
const envelope = (statement, key, { alg = 'ed25519' } = {}) =>
  alg === null ? { signature: sig(statement, key), statement } : { alg, signature: sig(statement, key), statement };
const digestOf = env => 'sha256:' + createHash('sha256').update(canonicalJson(env)).digest('hex');
const d = ch => 'sha256:' + ch.repeat(64);

const atlas = (extra = {}) => ({
  schema: 'atlas.delivery-client-receipt/v1',
  operation: 'enable-audit-log/v1',
  challenge: 'fixture-challenge-1',
  plan_digest: d('1'),
  package_digest: d('2'),
  apply_generation: 1,
  rollback_generation: null,
  offline_trust: { sequence: 1, snapshot_digest: d('3') },
  verified_checks: ['audit_event_emitted', 'baseline_missing_audit'],
  ...extra,
});
const link = (seq, prev, extra = {}) => ({
  schema: 'predator.chain-link/v1',
  chain_id: 'fixture-chain-1',
  seq,
  prev,
  subject: 'stage-' + seq,
  payload_digest: d(String(seq + 4)),
  ...extra,
});

// keys
put('keys/fixture-a.pem', A.pem);
put('keys/fixture-b.pem', B.pem);
put('keys/not-a-key.pem', '-----BEGIN PUBLIC KEY-----\nbm90IGEga2V5\n-----END PUBLIC KEY-----\n');
put('keys/noncanonical.pem', '-----BEGIN PUBLIC KEY-----\n' +
  Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from('ff'.repeat(31) + '7f', 'hex')]).toString('base64') +
  '\n-----END PUBLIC KEY-----\n');
// The identity point as a key. With it, R = identity and S = 0 satisfy the Ed25519 equation for
// every message, so a verifier that loads it would pass a receipt nobody signed.
put('keys/small-order.pem', '-----BEGIN PUBLIC KEY-----\n' +
  Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from('01' + '00'.repeat(31), 'hex')]).toString('base64') +
  '\n-----END PUBLIC KEY-----\n');
const fpr = pem => 'sha256:' + createHash('sha256').update(createPublicKey(pem).export({ type: 'spki', format: 'der' })).digest('hex');
put('keys/trusted.json', JSON.stringify({
  schema: 'predator.trusted-keys/v1',
  keys: [
    { name: 'fixture-a', public_key_pem: A.pem, fingerprint: fpr(A.pem) },
    { name: 'atl4s-demo', public_key_pem: atl4sPem, fingerprint: fpr(atl4sPem) },
  ],
}, null, 2) + '\n');
put('keys/trusted-bad-fingerprint.json', json({
  schema: 'predator.trusted-keys/v1',
  keys: [{ name: 'fixture-a', public_key_pem: A.pem, fingerprint: d('0') }],
}));
put('keys/trusted-wrong-schema.json', json({ schema: 'other/v1', keys: [] }));

// published ATL4S receipts, unchanged bytes
for (const f of ['apply.json', 'rollback.json', 'client-public.pem']) put('atl4s/' + f, readFileSync(join(evidence, f)));

// good receipts
const unicodeStatement = atlas({ note: { 10: 'caf\u00e9 \ud83d\ude00 \u007f', 2: true, z: [2, null] } });
put('good/atlas-labeled.json', json(envelope(atlas(), A)));
put('good/atlas-legacy.json', json(envelope(atlas(), A, { alg: null })));
put('good/atlas-unicode.json', json(envelope(unicodeStatement, A)));
put('good/rolled-back.json', json(envelope(atlas({ rollback_generation: 2, challenge: 'fixture-challenge-2' }), A)));

// a three-link chain
const l0 = envelope(link(0, null), A);
const l1 = envelope(link(1, digestOf(l0)), A);
const l2 = envelope(link(2, digestOf(l1)), A);
put('chain/link-0.json', json(l0));
put('chain/link-1.json', json(l1));
put('chain/link-2.json', json(l2));

// signed by nobody: R is the identity point and S is zero
put('forged/small-order-signature.json', json({ alg: 'ed25519', signature: '01' + '00'.repeat(63), statement: atlas({ challenge: 'forged-under-a-small-order-key' }) }));

// broken chains
put('broken/link-1-wrong-prev.json', json(envelope(link(1, d('9')), A)));
put('broken/link-1-other-chain.json', json(envelope(link(1, digestOf(l0), { chain_id: 'fixture-chain-2' }), A)));
put('broken/link-0-with-prev.json', json(envelope(link(0, d('9')), A)));
put('broken/link-2-tampered.json', json({ ...l2, statement: { ...l2.statement, subject: 'stage-2-edited' } }));

// refusals: one file per reason
const good = envelope(atlas(), A);
put('refuse/not-utf8.json', Buffer.from([0x7b, 0xff, 0x7d]));
put('refuse/bom.json', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(json(good))]));
put('refuse/invalid-json.json', '{"statement": {');
put('refuse/too-deep.json', '['.repeat(65) + ']'.repeat(65));
put('refuse/duplicate-key.json', json(good).replace('{"alg":"ed25519",', '{"alg":"ed25519","alg":"ed25519",'));
put('refuse/float.json', json(good).replace('"apply_generation":1', '"apply_generation":1.0'));
put('refuse/unsafe-integer.json', json(good).replace('"sequence":1', '"sequence":9007199254740993'));
put('refuse/extra-envelope-key.json', json({ ...good, note: 'x' }));
put('refuse/statement-not-object.json', json({ alg: 'ed25519', signature: good.signature, statement: 'x' }));
put('refuse/alg-ml-dsa.json', json({ ...good, alg: 'ml-dsa-65' }));
put('refuse/signature-short.json', json({ ...good, signature: good.signature.slice(2) }));
put('refuse/unknown-schema.json', json(envelope(atlas({ schema: 'atlas.delivery-client-receipt/v9' }), A)));
put('refuse/atlas-empty-challenge.json', json(envelope(atlas({ challenge: '' }), A)));
put('refuse/atlas-bad-digest.json', json(envelope(atlas({ plan_digest: 'sha256:ABC' }), A)));
put('refuse/atlas-bad-generation.json', json(envelope(atlas({ rollback_generation: 1 }), A)));
put('refuse/atlas-bad-trust.json', json(envelope(atlas({ offline_trust: { sequence: -1, snapshot_digest: d('3') } }), A)));
put('refuse/atlas-bad-checks.json', json(envelope(atlas({ verified_checks: ['ok', ''] }), A)));
put('refuse/link-bad-seq.json', json(envelope(link(-1, null), A)));
put('refuse/link-missing-prev.json', json(envelope((({ prev, ...rest }) => rest)(link(0, null)), A)));
put('refuse/link-bad-payload.json', json(envelope(link(0, null, { payload_digest: 'nope' }), A)));
put('refuse/link-empty-chain-id.json', json(envelope(link(0, null, { chain_id: '' }), A)));
put('refuse/tampered.json', json({ ...good, statement: { ...good.statement, operation: 'disable-audit-log/v1' } }));
put('refuse/wrong-key.json', json(envelope(atlas(), B)));
const sBytes = Buffer.from(good.signature.slice(64), 'hex');
let s = 0n;
for (let i = 31; i >= 0; i -= 1) s = (s << 8n) | BigInt(sBytes[i]);
let high = s + L;
const hi = Buffer.alloc(32);
for (let i = 0; i < 32; i += 1) { hi[i] = Number(high & 0xffn); high >>= 8n; }
put('refuse/high-s.json', json({ ...good, signature: good.signature.slice(0, 64) + hi.toString('hex') }));

// repo trees
const trustedRepo = files.get('keys/trusted.json');
put('repo-good/docs/research/trusted-keys.json', trustedRepo);
put('repo-good/docs/research/notes.json', json({ title: 'a non-receipt', ratio: 0.5, nested: { ok: true } }));
put('repo-good/docs/research/receipts/apply.json', files.get('atl4s/apply.json'));
put('repo-good/docs/research/receipts/labeled.json', files.get('good/atlas-labeled.json'));
put('repo-good/docs/research/chain/link-0.json', json(l0));
put('repo-good/docs/research/README.md', '# not json, never walked\n');
put('repo-bad/docs/research/trusted-keys.json', trustedRepo);
put('repo-bad/docs/research/broken.json', '{"title": ');
put('repo-bad/docs/research/receipts/good.json', files.get('good/atlas-labeled.json'));
put('repo-bad/docs/research/receipts/tampered.json', files.get('refuse/tampered.json'));
put('repo-empty/docs/research/trusted-keys.json', trustedRepo);
put('repo-empty/docs/research/notes.json', json({ ratio: 0.25 }));
put('repo-no-trust/docs/research/receipts/labeled.json', files.get('good/atlas-labeled.json'));

// cases
const T = ['--trusted', 'keys/trusted.json'];
const KA = ['--trusted-key', 'keys/fixture-a.pem'];
const ATL = ['--trusted-key', 'atl4s/client-public.pem'];
const caseList = [
  ['atl4s-apply', ['receipt', 'atl4s/apply.json', ...ATL, '--legacy-ed25519']],
  ['atl4s-rollback', ['receipt', 'atl4s/rollback.json', ...ATL, '--legacy-ed25519']],
  ['atl4s-apply-trusted-json', ['receipt', 'atl4s/apply.json', ...T, '--legacy-ed25519', '--offline']],
  ['atl4s-apply-needs-legacy-flag', ['receipt', 'atl4s/apply.json', ...ATL]],
  ['atl4s-apply-wrong-key', ['receipt', 'atl4s/apply.json', ...KA, '--legacy-ed25519']],
  ['good-labeled', ['receipt', 'good/atlas-labeled.json', ...KA]],
  ['good-labeled-trusted-json', ['receipt', 'good/atlas-labeled.json', ...T]],
  ['good-legacy', ['receipt', 'good/atlas-legacy.json', ...KA, '--legacy-ed25519']],
  ['good-unicode', ['receipt', 'good/atlas-unicode.json', ...KA]],
  ['good-rolled-back', ['receipt', 'good/rolled-back.json', ...KA]],
  ['good-link-as-receipt', ['receipt', 'chain/link-1.json', ...KA]],
  ['chain-3-links', ['chain', 'chain/link-0.json', 'chain/link-1.json', 'chain/link-2.json', ...T]],
  ['chain-out-of-order', ['chain', 'chain/link-0.json', 'chain/link-2.json', 'chain/link-1.json', ...T]],
  ['chain-wrong-prev', ['chain', 'chain/link-0.json', 'broken/link-1-wrong-prev.json', ...T]],
  ['chain-other-chain', ['chain', 'chain/link-0.json', 'broken/link-1-other-chain.json', ...T]],
  ['chain-first-has-prev', ['chain', 'broken/link-0-with-prev.json', ...T]],
  ['chain-tampered-link', ['chain', 'chain/link-0.json', 'chain/link-1.json', 'broken/link-2-tampered.json', ...T]],
  ['chain-with-atlas-receipt', ['chain', 'chain/link-0.json', 'good/atlas-labeled.json', ...T]],
  ['missing-file', ['receipt', 'refuse/missing.json', ...KA]],
  ['bad-key-pem', ['receipt', 'good/atlas-labeled.json', '--trusted-key', 'keys/not-a-key.pem']],
  ['noncanonical-key', ['receipt', 'good/atlas-labeled.json', '--trusted-key', 'keys/noncanonical.pem']],
  ['small-order-key', ['receipt', 'forged/small-order-signature.json', '--trusted-key', 'keys/small-order.pem']],
  ['missing-key-file', ['receipt', 'good/atlas-labeled.json', '--trusted-key', 'keys/missing.pem']],
  ['trusted-bad-fingerprint', ['receipt', 'good/atlas-labeled.json', '--trusted', 'keys/trusted-bad-fingerprint.json']],
  ['trusted-wrong-schema', ['receipt', 'good/atlas-labeled.json', '--trusted', 'keys/trusted-wrong-schema.json']],
  ['repo-good', ['repo', 'repo-good', '--legacy-ed25519']],
  ['repo-good-without-legacy-flag', ['repo', 'repo-good']],
  ['repo-bad', ['repo', 'repo-bad']],
  ['repo-empty', ['repo', 'repo-empty']],
  ['repo-no-trust', ['repo', 'repo-no-trust']],
  ['repo-explicit-trust', ['repo', 'repo-no-trust', ...KA]],
  ['repo-missing', ['repo', 'no-such-repo', ...KA]],
];
for (const f of [...files.keys()].filter(f => f.startsWith('refuse/')).sort()) {
  caseList.push(['refuse-' + f.slice(7, -5), ['receipt', f, ...KA]]);
}

function write(dir) {
  rmSync(dir, { recursive: true, force: true });
  for (const [rel, bytes] of files) {
    const target = join(dir, ...rel.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
}

function listFiles(dir, acc = [], base = dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) listFiles(full, acc, base);
    else acc.push(relative(base, full).split('\\').join('/'));
  }
  return acc;
}

const target = check ? join(root, '..', '..', '.verify-fixtures-check') : join(root, 'set');
write(target);
const cases = caseList.map(([name, argv]) => {
  const r = run(argv, { cwd: target });
  if (r.code === 2) throw new Error('fixture case ' + name + ' is a usage error: ' + r.err.join(' '));
  return { name, argv, exit: r.code, out: r.out };
});
const casesText = JSON.stringify({ cases }, null, 1) + '\n';
writeFileSync(join(target, 'cases.json'), casesText);

if (check) {
  const live = join(root, 'set');
  const want = listFiles(target).sort();
  const have = listFiles(live).sort();
  const diffs = [];
  if (want.join('\n') !== have.join('\n')) diffs.push('file list differs');
  for (const rel of want) {
    if (have.includes(rel) && !readFileSync(join(target, rel)).equals(readFileSync(join(live, rel)))) diffs.push(rel);
  }
  rmSync(target, { recursive: true, force: true });
  if (diffs.length) {
    console.error('Fixture set is stale: ' + diffs.join(', '));
    process.exitCode = 1;
  } else {
    console.log('Fixture set matches the generator (' + want.length + ' files, ' + cases.length + ' cases)');
  }
} else {
  console.log('Wrote ' + (files.size + 1) + ' files and ' + cases.length + ' cases to ' + relative(process.cwd(), target));
}
