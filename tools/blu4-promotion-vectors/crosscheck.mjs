#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Runs both predator-verify shells over every promotion ladder vector and requires the expected
// verdict for each case, every file matching manifest.json, and byte-identical stdout and exit codes.
//
//   node tools/blu4-promotion-vectors/crosscheck.mjs [--python python3]
//
// Every run starts with a hybrid owner object, so a shell needs ML-DSA-65: Node.js 24.18+ and a Python
// with cryptography 50+ (or dilithium-py 1.5.1). On an older Node the Python shell is still checked
// against cases.json and the line "node shell: skipped" says the comparison did not happen.
import { createHash, generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const python = process.argv.includes('--python') ? process.argv[process.argv.indexOf('--python') + 1] : 'python3';
const rel = name => relative(root, join(here, name)).split('\\').join('/');
let failures = 0;
const fail = message => { failures += 1; console.log('FAIL ' + message); };

const manifest = JSON.parse(readFileSync(join(here, 'manifest.json'), 'utf8'));
const trust = rel(manifest.trust);
for (const [name, digest] of Object.entries(manifest.files)) {
  const actual = 'sha256:' + createHash('sha256').update(readFileSync(join(here, name))).digest('hex');
  if (actual !== digest) fail('manifest: ' + name + ' is ' + actual + ', pinned ' + digest);
}

let nodeHasMlDsa;
try {
  const [major, minor] = process.versions.node.split('.').map(Number);
  nodeHasMlDsa = (major > 24 || (major === 24 && minor >= 18)) && Boolean(generateKeyPairSync('ml-dsa-65'));
} catch {
  nodeHasMlDsa = false;
}

function run(files) {
  const args = ['blu4', '--trust', trust, ...files.map(rel)];
  const py = spawnSync(python, ['-I', '-c',
    'import sys; sys.path.insert(0, "tools"); from verify_core.cli import main; sys.exit(main(sys.argv[1:]))',
    ...args], { cwd: root, encoding: 'utf8' });
  const node = nodeHasMlDsa
    ? spawnSync(process.execPath, [join(root, 'tools/verify-core/predator-verify.mjs'), ...args],
      { cwd: root, encoding: 'utf8' })
    : null;
  return { py, node };
}

const { chain, cases } = JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8'));
const runs = [{ name: 'ladder-chain', files: chain, code: 0 }, ...cases.map(c => ({ ...c, code: 1 }))];
for (const r of runs) {
  const { py, node } = run(r.files);
  if (node && (node.stdout !== py.stdout || node.status !== py.status)) {
    fail(r.name + ': shells differ\n--- node (' + node.status + ')\n' + node.stdout + node.stderr +
      '--- python (' + py.status + ')\n' + py.stdout + py.stderr);
    continue;
  }
  if (py.status !== r.code) { fail(r.name + ': exit ' + py.status + ', expected ' + r.code + '\n' + py.stdout + py.stderr); continue; }
  const lines = py.stdout.trimEnd().split('\n');
  if (r.code === 1 && !lines.at(-2).endsWith(' FAIL | ' + r.reason)) {
    fail(r.name + ': expected reason ' + JSON.stringify(r.reason) + ', got ' + JSON.stringify(lines.at(-2)));
    continue;
  }
  console.log('ok   ' + r.name + (r.code ? ' | ' + r.reason : ' | ' + lines.at(-1)));
}
if (!nodeHasMlDsa) console.log('node shell: skipped (needs Node.js 24.18+ for ML-DSA-65); Python checked against cases.json');
console.log(failures ? failures + ' failure(s)' : 'all ' + runs.length + ' runs ' +
  (nodeHasMlDsa ? 'identical in both shells' : 'as expected in the Python shell'));
process.exitCode = failures ? 1 : 0;
