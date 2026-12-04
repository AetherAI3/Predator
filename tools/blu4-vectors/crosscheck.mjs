#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Runs both predator-verify shells over every BLU4 vector and requires byte-identical stdout and
// the same exit code, the expected verdict for each case, and every file matching manifest.json.
//
//   node tools/blu4-vectors/crosscheck.mjs [--python python3]
//
// Run from the repository root with Node.js 24.18+ and a Python that has cryptography 50+ (or
// dilithium-py 1.5.1), so both shells can check the hybrid capability.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const python = process.argv.includes('--python') ? process.argv[process.argv.indexOf('--python') + 1] : 'python3';
const rel = name => relative(root, join(here, name));
const trust = rel('trust.json');
let failures = 0;
const fail = message => { failures += 1; console.log('FAIL ' + message); };

const manifest = JSON.parse(readFileSync(join(here, 'manifest.json'), 'utf8'));
for (const [name, digest] of Object.entries(manifest.files)) {
  const actual = 'sha256:' + createHash('sha256').update(readFileSync(join(here, name))).digest('hex');
  if (actual !== digest) fail('manifest: ' + name + ' is ' + actual + ', pinned ' + digest);
}

function both(files) {
  const args = ['blu4', '--trust', trust, ...files.map(rel)];
  const node = spawnSync(process.execPath, [join(root, 'tools/verify-core/predator-verify.mjs'), ...args],
    { cwd: root, encoding: 'utf8' });
  const py = spawnSync(python, ['-I', '-c',
    'import sys; sys.path.insert(0, "tools"); from verify_core.cli import main; sys.exit(main(sys.argv[1:]))',
    ...args], { cwd: root, encoding: 'utf8' });
  return { node, py };
}

const { chain, cases } = JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8'));
const runs = [{ name: 'incident-chain', files: chain, code: 0 },
  { name: 'would-hold', files: ['valid/observation-edge.json', 'valid/would-hold.json'], code: 0 },
  { name: 'operator-action', files: ['valid/action-operator.json'], code: 0 },
  { name: 'l0-route-observation', files: ['valid/observation-l0-route.json'], code: 0 },
  ...cases.map(c => ({ ...c, code: 1 }))];

for (const run of runs) {
  const { node, py } = both(run.files);
  if (node.stdout !== py.stdout || node.status !== py.status) {
    fail(run.name + ': shells differ\n--- node (' + node.status + ')\n' + node.stdout + node.stderr +
      '--- python (' + py.status + ')\n' + py.stdout + py.stderr);
    continue;
  }
  if (node.status !== run.code) { fail(run.name + ': exit ' + node.status + ', expected ' + run.code); continue; }
  const lines = node.stdout.trimEnd().split('\n');
  if (run.code === 1 && !lines.at(-2).endsWith(' FAIL | ' + run.reason)) {
    fail(run.name + ': expected reason ' + JSON.stringify(run.reason) + ', got ' + JSON.stringify(lines.at(-2)));
    continue;
  }
  console.log('ok   ' + run.name + (run.code ? ' | ' + run.reason : ' | ' + lines.at(-1)));
}
console.log(failures ? failures + ' failure(s)' : 'all ' + runs.length + ' runs identical in both shells');
process.exitCode = failures ? 1 : 0;
