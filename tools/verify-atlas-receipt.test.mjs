// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('./verify-atlas-receipt.mjs', import.meta.url));
const evidence = new URL('../docs/research/atlas-delivery-evidence/', import.meta.url);
const plan = 'sha256:' + '1'.repeat(64);
const pkg = 'sha256:' + '2'.repeat(64);
const snapshot = 'sha256:' + '3'.repeat(64);
const challenge = 'reviewer-test-challenge';
const { privateKey, publicKey } = generateKeyPairSync('ed25519');

// Independent signing vector. It covers nested lexical order, numeric-looking
// member names, Unicode escapes, and ordered array elements.
const canonical = [
  '{"apply_generation":1,"challenge":"' + challenge + '",',
  '"offline_trust":{"10":{"a":"\\u00e9\\ud83d\\ude00\\u007f","z":[2,null]},"2":true,',
  '"sequence":1,"snapshot_digest":"' + snapshot + '"},',
  '"operation":"enable-audit-log/v1","package_digest":"' + pkg + '",',
  '"plan_digest":"' + plan + '","rollback_generation":null,',
  '"schema":"atlas.delivery-client-receipt/v1","verified_checks":["first","second"]}',
].join('');
const statement = JSON.parse(canonical);
const signature = sign(null, Buffer.from(canonical), privateKey).toString('hex');

function invoke(args) {
  const { status, stdout, stderr, error } = spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
  });
  if (error) throw error;
  return { status, stdout, stderr };
}

function writeKey(path, key) {
  writeFileSync(path, key.export({ type: 'spki', format: 'pem' }));
}

function runFresh(t, { receipt = JSON.stringify({ signature, statement }), key = publicKey, overrides = {} } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'atlas-receipt-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const receiptPath = join(directory, 'receipt.json');
  const keyPath = join(directory, 'key.pem');
  writeFileSync(receiptPath, receipt);
  writeKey(keyPath, key);
  const expected = {
    'expected-plan': plan,
    'expected-package': pkg,
    'expected-outcome': 'APPLIED',
    challenge,
    ...overrides,
  };
  return invoke([
    '--receipt', receiptPath, '--trusted-key', keyPath,
    ...Object.entries(expected).flatMap(([name, value]) => ['--' + name, value]),
  ]);
}

test('both published receipts pass with their original bytes and enrolled demo key', () => {
  const publishedFiles = {
    'apply.json': '9de200aa50f35ff5221a21928eff1f1dab8994e7',
    'rollback.json': '01093d21cbf916cce5e954510e419086749df977',
    'client-public.pem': '0847d807a4d9841d2c06fade192da25dfe6e4349',
  };
  for (const [file, expectedBlob] of Object.entries(publishedFiles)) {
    const bytes = readFileSync(new URL(file, evidence));
    const blob = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
    assert.equal(blob, expectedBlob, file);
  }
  const result = invoke(['--demo']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /apply\.json APPLIED .*apply generation 1/);
  assert.match(result.stdout, /rollback\.json ROLLED_BACK .*rollback generation 2/);
  assert.equal([...result.stdout.matchAll(/Verdict PASS/g)].length, 2);
});

test('fresh signature survives recursive object reordering and alternate formatting', t => {
  function reverseObjects(value) {
    if (Array.isArray(value)) return value.map(reverseObjects);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reverseObjects(item)]));
    }
    return value;
  }
  const reordered = JSON.stringify(reverseObjects({ signature, statement }), null, 2);
  const result = runFresh(t, { receipt: reordered });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Signature VALID/);
  for (const label of ['Plan digest', 'Package digest', 'Outcome', 'Challenge']) {
    assert.match(result.stdout, new RegExp(label + ' MATCH'));
  }
  assert.match(result.stdout, /Verdict PASS/);
});

test('an independently signed rollback matches its separate outcome and challenge', t => {
  const challenge = 'reviewer-rollback-challenge';
  const signed = canonical.replace(statement.challenge, challenge).replace('"rollback_generation":null', '"rollback_generation":2');
  const receipt = JSON.stringify({
    statement: JSON.parse(signed),
    signature: sign(null, Buffer.from(signed), privateKey).toString('hex'),
  });
  const result = runFresh(t, { receipt, overrides: { 'expected-outcome': 'ROLLED_BACK', challenge } });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Signature VALID[\s\S]*Outcome MATCH[\s\S]*Challenge MATCH[\s\S]*Verdict PASS/);
});

test('changing a signed field or supplying a different Ed25519 key invalidates the signature', async t => {
  await t.test('changed signed field', t => {
    const receipt = JSON.stringify({ signature, statement: { ...statement, operation: 'changed/v1' } });
    const result = runFresh(t, { receipt });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /Signature INVALID[\s\S]*Expectations SKIPPED/);
  });
  await t.test('wrong trusted key', t => {
    const { publicKey: key } = generateKeyPairSync('ed25519');
    const result = runFresh(t, { key });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /Signature INVALID[\s\S]*Expectations SKIPPED/);
  });
});

test('malformed receipts fail with a reason', async t => {
  for (const [name, receipt, reason] of [
    ['invalid JSON', '{', /invalid JSON/],
    ['short signature', JSON.stringify({ signature: 'aa', statement }), /64-byte Ed25519 signature/],
    ['duplicate nested key', '{"signature":"' + signature + '","statement":' +
      canonical.replace('"sequence":1', '"sequence":0,"sequen\\u0063e":1') + '}', /duplicate JSON object key/],
    ['noninteger number token', '{"signature":"' + signature + '","statement":' +
      canonical.replace('"sequence":1', '"sequence":1.0') + '}', /safe integers/],
    ['missing generation', JSON.stringify({ signature, statement: { ...statement, rollback_generation: undefined } }),
      /invalid apply or rollback generation/],
  ]) {
    await t.test(name, t => {
      const result = runFresh(t, { receipt });
      assert.equal(result.status, 1);
      assert.match(result.stderr, reason);
    });
  }
});

test('each independently supplied expectation can fail with a valid signature', async t => {
  for (const [name, value, label] of [
    ['expected-plan', pkg, 'Plan digest'],
    ['expected-package', plan, 'Package digest'],
    ['expected-outcome', 'ROLLED_BACK', 'Outcome'],
    ['challenge', 'different-challenge', 'Challenge'],
  ]) {
    await t.test(name, t => {
      const result = runFresh(t, { overrides: { [name]: value } });
      assert.equal(result.status, 1);
      assert.match(result.stdout, /Signature VALID/);
      assert.match(result.stdout, new RegExp(label + ' MISMATCH'));
      assert.equal([...result.stdout.matchAll(/ MATCH/g)].length, 3);
      assert.match(result.stdout, /Verdict FAIL/);
    });
  }
});

test('checks both receipts against the reviewer enrollment and request record', async t => {
  const rollbackChallenge = 'reviewer-rollback-challenge';
  const rollback = canonical.replace(challenge, rollbackChallenge)
    .replace('"rollback_generation":null', '"rollback_generation":2');
  const key = publicKey.export({ type: 'spki', format: 'pem' });
  const expected = {
    operation: statement.operation,
    plan_digest: plan,
    package_digest: pkg,
    client_key_pem_sha256: 'sha256:' + createHash('sha256').update(key).digest('hex'),
    requests: {
      apply: { plan_digest: plan, package_digest: pkg, outcome: 'APPLIED', challenge },
      rollback: { plan_digest: plan, package_digest: pkg, outcome: 'ROLLED_BACK', challenge: rollbackChallenge },
    },
  };
  for (const [name, change, status, pattern] of [
    ['both signed receipts accepted', () => rollback, 0, /Apply generation MATCH[\s\S]*Receipt pair verdict PASS/],
    ['wrong enrollment pin', e => { e.client_key_pem_sha256 = snapshot; return rollback; }, 1, /PEM digest/],
    ['reused challenge', e => { e.requests.rollback.challenge = challenge; return rollback; }, 1, /must be distinct/],
    ['inconsistent request plan', e => { e.requests.rollback.plan_digest = pkg; return rollback; }, 1, /rollback request must agree/],
    ['wrong signed operation', () => rollback.replace(statement.operation, 'different/v1'), 1, /Operation MISMATCH/],
    ['different signed apply generation', () => rollback.replace('"apply_generation":1', '"apply_generation":2')
      .replace('"rollback_generation":2', '"rollback_generation":3'), 1, /Apply generation MISMATCH/],
  ]) {
    await t.test(name, t => {
      const directory = mkdtempSync(join(tmpdir(), 'atlas-receipt-pair-'));
      t.after(() => rmSync(directory, { recursive: true, force: true }));
      const reviewerRecord = structuredClone(expected);
      const signedRollback = change(reviewerRecord);
      const records = {
        expectations: ['expectations.json', JSON.stringify(reviewerRecord)],
        'trusted-key': ['client-public.pem', key],
        'apply-receipt': ['apply.json', JSON.stringify({ signature, statement })],
        'rollback-receipt': ['rollback.json', JSON.stringify({
          statement: JSON.parse(signedRollback),
          signature: sign(null, Buffer.from(signedRollback), privateKey).toString('hex'),
        })],
      };
      const args = Object.entries(records).flatMap(([flag, [name, contents]]) => {
        const path = join(directory, name);
        writeFileSync(path, contents);
        return ['--' + flag, path];
      });
      const result = invoke(args);
      assert.equal(result.status, status, result.stderr + result.stdout);
      assert.match(result.stderr + result.stdout, pattern);
    });
  }
});
