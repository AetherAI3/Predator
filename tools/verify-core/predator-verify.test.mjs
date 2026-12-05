// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { run } from './predator-verify.mjs';

const tools = fileURLToPath(new URL('..', import.meta.url));
const core = join(tools, 'verify-core', 'predator-verify.mjs');
const set = join(tools, 'verify-fixtures', 'set');
const vendor = join(tools, 'verify-release', 'vendor.mjs');
const scratch = mkdtempSync(join(tmpdir(), 'predator-verify-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const node = (args, opts = {}) => {
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', ...opts });
  if (r.error) throw r.error;
  return r;
};

test('fixture self-test passes from the source tree', () => {
  const r = run(['fixtures']);
  assert.equal(r.code, 0, r.out.join('\n'));
  assert.ok(r.out.includes('Core digest NOT VENDORED'));
});

test('a tampered fixture turns the self-test red with the signature reason', () => {
  const dir = join(scratch, 'tamper');
  cpSync(join(tools, 'verify-core'), join(dir, 'verify-core'), { recursive: true });
  cpSync(set, join(dir, 'verify-fixtures', 'set'), { recursive: true });
  const target = join(dir, 'verify-fixtures', 'set', 'good', 'atlas-labeled.json');
  writeFileSync(target, readFileSync(target, 'utf8').replace('enable-audit-log/v1', 'enable-audit-log/v2'));
  const r = node([join(dir, 'verify-core', 'predator-verify.mjs'), 'fixtures']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /MISMATCH good-labeled /);
  assert.match(r.stdout, /actual: {3}good\/atlas-labeled\.json FAIL \| signature does not verify under any trusted key/);
});

test('vendored npm tree passes, then fails when the core digest drifts', () => {
  const out = join(scratch, 'js');
  node([vendor, '--shell', 'js', '--out', out, '--allow-dirty']);
  const ok = node([join(out, 'bin', 'predator-verify.mjs'), 'fixtures']);
  assert.equal(ok.status, 0, ok.stdout);
  assert.match(ok.stdout, /Core digest MATCH/);
  const pkg = JSON.parse(readFileSync(join(out, 'package.json'), 'utf8'));
  assert.match(pkg.predatorVerify.sourceCommit, /^[0-9a-f]{40}/);
  appendFileSync(join(out, 'core', 'predator-verify.mjs'), '\n// drift\n');
  const bad = node([join(out, 'bin', 'predator-verify.mjs'), 'fixtures']);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /Core digest MISMATCH/);
  assert.match(bad.stdout, /Verdict FAIL/);
});

test('single-file build runs the embedded fixtures and detects an edited core', () => {
  const out = join(scratch, 'single');
  node([vendor, '--shell', 'single', '--out', out, '--allow-dirty']);
  const file = join(out, 'predator-verify.mjs');
  const ok = node([file, 'fixtures']);
  assert.equal(ok.status, 0, ok.stdout);
  assert.match(ok.stdout, /Fixtures \d+\/\d+\nCore source [0-9a-f]{40}/);
  assert.match(ok.stdout, /Core digest MATCH/);
  const atl = node([file, 'receipt', join(set, 'atl4s', 'apply.json'), '--trusted-key',
    join(set, 'atl4s', 'client-public.pem'), '--legacy-ed25519']);
  assert.equal(atl.status, 0, atl.stdout);
  const sums = readFileSync(join(out, 'SHA256SUMS.txt'), 'utf8');
  assert.match(sums, /^[0-9a-f]{64} {2}predator-verify\.mjs\n$/);
  writeFileSync(file, readFileSync(file, 'utf8').replace("const MAX_DEPTH = 64;", "const MAX_DEPTH = 65;"));
  const bad = node([file, 'fixtures']);
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /Core digest MISMATCH/);
});

test('repo --staged checks only staged JSON under docs/research', () => {
  const repo = join(scratch, 'staged');
  mkdirSync(join(repo, 'docs', 'research'), { recursive: true });
  const git = (...a) => {
    const r = spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  git('init', '-q');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'user.name', 'fixture');
  cpSync(join(set, 'keys', 'trusted.json'), join(repo, 'docs', 'research', 'trusted-keys.json'));
  const verify = () => node([core, 'repo', '--staged'], { cwd: repo });

  let r = verify();
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /no staged receipts under docs\/research/);

  cpSync(join(set, 'good', 'atlas-labeled.json'), join(repo, 'docs', 'research', 'a.json'));
  cpSync(join(set, 'refuse', 'tampered.json'), join(repo, 'docs', 'research', 'b.json'));
  git('add', 'docs/research/a.json');
  r = verify();
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /docs\/research\/a\.json PASS/);
  assert.doesNotMatch(r.stdout, /b\.json/);

  git('add', 'docs/research/b.json');
  r = verify();
  assert.equal(r.status, 1);
  assert.match(r.stdout, /docs\/research\/b\.json FAIL \| signature does not verify/);

  // The staged blob is what counts, not the working tree.
  git('rm', '-q', '--cached', 'docs/research/b.json');
  cpSync(join(set, 'refuse', 'tampered.json'), join(repo, 'docs', 'research', 'a.json'));
  r = verify();
  assert.equal(r.status, 0, r.stdout);
});

test('usage errors exit 2 and print nothing on stdout', () => {
  for (const argv of [[], ['nope'], ['receipt'], ['receipt', 'x'], ['fixtures', 'x'], ['chain', '--trusted', 'a']]) {
    const r = run(argv);
    assert.equal(r.code, 2, JSON.stringify(argv));
    assert.deepEqual(r.out, []);
  }
});

test('the core contains no network code', () => {
  const text = readFileSync(core, 'utf8');
  for (const banned of ["'node:net'", "'node:http'", "'node:https'", "'node:dgram'", "'node:tls'", 'fetch(', 'WebSocket']) {
    assert.ok(!text.includes(banned), banned);
  }
});

// ---------- ATL4S catalog v1 ----------

const catalogVectors = join(tools, 'atl4s-catalog-vectors');
const catalogArgs = (file, ...extra) =>
  ['catalog', '--trust', join(catalogVectors, 'trust.json'), '--at', '1796346000000', ...extra, join(catalogVectors, file)];
const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
const nodeHasMlDsa = nodeMajor > 24 || (nodeMajor === 24 && nodeMinor >= 18);

test('catalog: rules that need no ML-DSA-65 refuse with their own reason', () => {
  for (const [file, reason] of [
    ['refusals/noncanonical/catalog.json', 'noncanonical JSON'],
    ['refusals/path-escapes/catalog.json', 'invalid package path'],
    ['refusals/ml-dsa-missing/catalog.json', 'signatures must be exactly Ed25519 and ML-DSA-65'],
    ['refusals/ed25519-from-another-key/catalog.json', 'Ed25519 signature does not verify'],
    ['refusals/issuer-key-not-trusted/catalog.json', 'issuer key fingerprint does not match the trusted pair'],
  ]) {
    const r = run(catalogArgs(file));
    assert.equal(r.code, 1, file);
    assert.equal(r.out.at(-2), join(catalogVectors, file) + ' FAIL | ' + reason);
  }
});

test('catalog: a valid catalog passes, and an older one fails --min-generation', { skip: !nodeHasMlDsa && 'needs Node.js 24.18+ for ML-DSA-65' }, () => {
  let r = run(catalogArgs('valid/catalog-g2.json'));
  assert.equal(r.code, 0, r.out.join('\n'));
  assert.match(r.out.at(-1), /^Verdict PASS \(catalog: /);
  r = run(catalogArgs('valid/catalog-g1.json', '--min-generation', '2'));
  assert.equal(r.out.at(-2).endsWith(' FAIL | generation 1 is lower than 2'), true);
});

test('catalog: without ML-DSA-65 a valid catalog is refused, never passed', { skip: nodeHasMlDsa && 'this Node has ML-DSA-65' }, () => {
  const r = run(catalogArgs('valid/catalog-g2.json'));
  assert.equal(r.code, 1);
  assert.match(r.out.at(-2), / FAIL \| ML-DSA-65 verification is not available in this runtime$/);
});

test('catalog: usage errors exit 2', () => {
  const trust = join(catalogVectors, 'trust.json');
  for (const argv of [['catalog'], ['catalog', 'x'], ['catalog', '--trust', trust], ['catalog', '--trust', trust, 'a', 'b'],
    ['catalog', '--trust', trust, '--at', '01', 'a'], ['catalog', '--trust', trust, '--at', '-1', 'a'],
    ['catalog', '--trusted', trust, 'a'], ['receipt', 'a', '--trusted', trust, '--at', '5']]) {
    const r = run(argv);
    assert.equal(r.code, 2, JSON.stringify(argv));
    assert.deepEqual(r.out, []);
  }
});
