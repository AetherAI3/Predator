// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { canonicalJson, pairFingerprint } from './atlas-receipt-v2.mjs';
import { makeNodeFixture } from './atlas-receipt-v2-fixture-signer.mjs';

const verifier = fileURLToPath(new URL('./verify-atlas-receipt.mjs', import.meta.url));
const vectors = new URL('./atlas-receipt-v2-vectors/', import.meta.url);
const historical = new URL('../docs/research/atlas-delivery-evidence/', import.meta.url);
const node = (...args) => spawnSync(process.execPath, [verifier, ...args], { encoding: 'utf8' });
const strict = (receipt, review) => node('--strict', '--receipt', receipt, '--expectations', review);
const vector = (peer, kind) => fileURLToPath(new URL(peer + '.' + kind + '.json', vectors));

function refuse(result, reason) {
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, reason);
  assert.doesNotMatch(result.stdout, /PASS/);
}

const first = makeNodeFixture();
const second = makeNodeFixture();
const receipt = first.signStatement(first.statement);
const raw = canonicalJson(receipt);

function runFixture(t, input = raw, review = canonicalJson(first.review)) {
  const directory = mkdtempSync(join(tmpdir(), 'atl4s-v2-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const receiptPath = join(directory, 'receipt.json');
  const reviewPath = join(directory, 'review.json');
  writeFileSync(receiptPath, input);
  writeFileSync(reviewPath, review);
  return strict(receiptPath, reviewPath);
}

test('fixture: pinned public bytes and both outcomes verify', () => {
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', vectors), 'utf8'));
  assert.equal(manifest.evidence, 'fixture');
  for (const [peer, outcome] of [['python', 'APPLIED'], ['node', 'ROLLED_BACK']]) {
    for (const kind of ['receipt', 'review']) {
      const digest = createHash('sha256').update(readFileSync(vector(peer, kind))).digest('hex');
      assert.equal(digest, manifest.sha256[peer + '.' + kind + '.json']);
    }
    const result = strict(vector(peer, 'receipt'), vector(peer, 'review'));
    assert.equal(result.status, 0, result.stderr);
    const verdict = JSON.parse(result.stdout);
    assert.equal(verdict.verdict, 'PASS');
    assert.equal(verdict.outcome, outcome);
    assert.deepEqual(verdict.verified_signatures, ['Ed25519', 'ML-DSA-65']);
  }
});

for (const name of ['Ed25519', 'ML-DSA-65']) {
  test('fixture: missing ' + name + ' is refused', t => {
    const signatures = { ...receipt.signatures };
    delete signatures[name];
    refuse(runFixture(t, canonicalJson({ ...receipt, signatures })), /Invalid v2 signatures members/);
  });
}

test('fixture: a correct-length ML-DSA signature under another context is refused', t => {
  const other = first.signStatement(first.statement, Buffer.from('wrong-context'));
  assert.equal(Buffer.from(other.signatures['ML-DSA-65'], 'base64url').length, 3309);
  refuse(runFixture(t, canonicalJson(other)), /Invalid ML-DSA-65 signature/);
});

for (const name of ['Ed25519', 'ML-DSA-65']) {
  test('fixture: ' + name + ' from another identity over the same bytes is refused', t => {
    const other = second.signStatement(first.statement);
    const mixed = { ...receipt, signatures: { ...receipt.signatures, [name]: other.signatures[name] } };
    refuse(runFixture(t, canonicalJson(mixed)), new RegExp('Invalid ' + name + ' signature'));
  });
}

test('fixture: mixing independently supplied public keys is refused by the pair pin', t => {
  const mixed = { ...first.review, public_keys: {
    ...first.review.public_keys, 'ML-DSA-65': second.review.public_keys['ML-DSA-65'],
  } };
  refuse(runFixture(t, raw, canonicalJson(mixed)), /key-pair fingerprint mismatch/);
});

for (const [field, value] of [
  ['issuer', 'fixture:wrong-issuer'], ['audience', 'fixture:wrong-audience'],
  ['challenge', 'f'.repeat(64)], ['issuer_key_pair_fingerprint', 'sha256:' + 'f'.repeat(64)],
  ['operation', 'wrong-operation'], ['plan_digest', 'sha256:' + 'f'.repeat(64)],
  ['package_digest', 'sha256:' + 'f'.repeat(64)], ['rollback_generation', 4],
]) {
  test('fixture: a correctly signed mismatch for ' + field + ' is refused', t => {
    const different = first.signStatement({ ...first.statement, [field]: value });
    const expected = field === 'rollback_generation' ? 'outcome' : field;
    refuse(runFixture(t, canonicalJson(different)), new RegExp('expectation mismatch for ' + expected));
  });
}

for (const [label, input, reason] of [
  ['whitespace', raw + '\n', /Noncanonical/],
  ['out-of-order envelope', '{"statement":' + canonicalJson(receipt.statement) +
    ',"signatures":' + canonicalJson(receipt.signatures) + '}', /Noncanonical/],
  ['UTF-8 BOM', '\uFEFF' + raw, /Invalid UTF-8 JSON/],
  ['invalid UTF-8', Buffer.concat([Buffer.from([0xff]), Buffer.from(raw)]), /Invalid UTF-8 JSON/],
  ['duplicate member', raw.replace('"sequence":7', '"sequence":7,"sequence":7'), /duplicate key/],
  ['duplicate escaped alias', raw.replace('"sequence":7', '"sequence":7,"\\u0073equence":7'), /duplicate key/],
  ['integer with exponent', raw.replace('"apply_generation":3', '"apply_generation":3e0'), /Noncanonical/],
  ['negative zero', raw.replace('"sequence":7', '"sequence":-0'), /Noncanonical/],
  ['unsafe integer', raw.replace('"sequence":7', '"sequence":9007199254740993'), /Invalid offline trust/],
  ['unknown field', raw.replace('"sequence":7', '"extra":true,"sequence":7'), /Invalid offline trust members/],
  ['lone surrogate', raw.replace('fixture-check', '\\ud800'), /Invalid verified checks/],
  ['unescaped non-ASCII', raw.replace('\\u00e9', 'é'), /Noncanonical/],
  ['over the size limit', raw.padEnd(32_769, ' '), /exceeds 32768 bytes/],
]) {
  test('fixture: malformed input is refused (' + label + ')', t => refuse(runFixture(t, input), reason));
}

test('fixture: duplicated reviewer fields are refused', t => {
  const duplicated = canonicalJson(first.review).replace('"outcome":', '"outcome":"APPLIED","outcome":');
  refuse(runFixture(t, raw, duplicated), /duplicate key in reviewer record/);
});

test('fixture: base64url alternate unused bits are refused', t => {
  const signature = receipt.signatures.Ed25519;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const changed = signature.slice(0, -1) + alphabet[alphabet.indexOf(signature.at(-1)) + 1];
  assert.deepEqual(Buffer.from(changed, 'base64url'), Buffer.from(signature, 'base64url'));
  const signatures = { ...receipt.signatures, Ed25519: changed };
  refuse(runFixture(t, canonicalJson({ ...receipt, signatures })), /Invalid base64url.*Ed25519 signature/);
});

test('fixture: malformed SPKI is refused even with a matching fingerprint', t => {
  const ed = Buffer.from(first.review.public_keys.Ed25519, 'base64url');
  const ml = Buffer.from(first.review.public_keys['ML-DSA-65'], 'base64url');
  ed[8] ^= 1;
  const review = { ...first.review, issuer_key_pair_fingerprint: pairFingerprint(ed, ml),
    public_keys: { ...first.review.public_keys, Ed25519: ed.toString('base64url') } };
  refuse(runFixture(t, raw, canonicalJson(review)), /Invalid DER SPKI for Ed25519/);
});

test('fixture replay: historical v1 requires explicit legacy mode in the strict path', () => {
  const apply = fileURLToPath(new URL('apply.json', historical));
  refuse(strict(apply, vector('python', 'review')), /Invalid v2 receipt members/);
  const legacy = node('--strict', '--legacy-v1', '--demo');
  assert.equal(legacy.status, 0, legacy.stderr);
  assert.match(legacy.stdout, /^Mode LEGACY_V1 \(Ed25519 only\)/);
  assert.match(legacy.stdout, /apply\.json APPLIED/);
  assert.match(legacy.stdout, /rollback\.json ROLLED_BACK/);
  const noFallback = node('--strict', '--legacy-v1', '--receipt', vector('node', 'receipt'),
    '--trusted-key', fileURLToPath(new URL('client-public.pem', historical)),
    '--expected-plan', 'sha256:' + '3'.repeat(64), '--expected-package', 'sha256:' + '2'.repeat(64),
    '--expected-outcome', 'ROLLED_BACK', '--challenge', 'example');
  refuse(noFallback, /64-byte Ed25519 signature in hex/);
});
