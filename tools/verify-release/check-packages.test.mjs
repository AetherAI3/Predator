// SPDX-License-Identifier: MIT
// The installable copies under packages/ must match the core and fixtures in tools/.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const files = (dir, base = dir, acc = []) => {
  for (const name of readdirSync(dir).sort()) {
    if (name === '__pycache__') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) files(full, base, acc);
    else acc.push(relative(base, full).split('\\').join('/'));
  }
  return acc;
};
const same = (a, b) => {
  const left = files(a);
  assert.deepEqual(left, files(b), 'file lists differ: ' + a);
  for (const f of left) assert.deepEqual(readFileSync(join(a, f)), readFileSync(join(b, f)), f);
};
const py = join(repo, 'packages', 'predator-verify-py', 'predator_verify');

test('Python package core matches tools/verify_core', () => {
  for (const f of files(join(py, 'verify_core'))) {
    assert.deepEqual(readFileSync(join(py, 'verify_core', f)), readFileSync(join(repo, 'tools', 'verify_core', f)), f);
  }
});

test('Python package fixtures match tools/verify-fixtures/set', () => {
  same(join(py, 'fixtures'), join(repo, 'tools', 'verify-fixtures', 'set'));
});

test('single-file verifier matches its published checksum and passes its self-test', () => {
  const file = join(repo, 'packages', 'predator-verify.mjs');
  const listed = readFileSync(join(repo, 'packages', 'SHA256SUMS.txt'), 'utf8').split('\n')
    .find(line => line.endsWith('  predator-verify.mjs')).split(' ')[0];
  assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), listed);
  const out = execFileSync(process.execPath, [file, 'fixtures'], { encoding: 'utf8' });
  assert.match(out, /Verdict PASS/);
});

test('browser page matches its published checksum and rebuilds byte for byte', () => {
  const out = execFileSync(process.execPath, [join(repo, 'packages', 'predator-verify-web', 'build.mjs'), '--check'], { encoding: 'utf8' });
  assert.match(out, /rebuild MATCH, SHA256SUMS MATCH/);
});
