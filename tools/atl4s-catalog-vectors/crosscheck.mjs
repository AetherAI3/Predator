#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Runs both predator-verify shells over every ATL4S catalog v1 case and requires identical stdout
// and exit codes, the verdict and reason recorded in cases.json, and every file matching
// manifest.json.
//
//   node tools/atl4s-catalog-vectors/crosscheck.mjs [--python python3]
//
// Run from the repository root. The full check needs Node.js 24.18+ and a Python with
// cryptography 50+ (or dilithium-py 1.5.1). On an older Node the script says so, checks the
// Python shell against cases.json with ML-DSA-65 available, and then compares the two shells
// with ML-DSA-65 unavailable in both. That second comparison proves the shells agree on every
// rule except the ML-DSA-65 verification itself; it does not exercise Node's ML-DSA-65 path.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const python = process.argv.includes('--python') ? process.argv[process.argv.indexOf('--python') + 1] : 'python3';
const rel = name => relative(root, join(here, name));
let failures = 0;
const fail = message => { failures += 1; console.log('FAIL ' + message); };

const manifest = JSON.parse(readFileSync(join(here, 'manifest.json'), 'utf8'));
for (const [name, digest] of Object.entries(manifest.files)) {
  const actual = 'sha256:' + createHash('sha256').update(readFileSync(join(here, name))).digest('hex');
  if (actual !== digest) fail('manifest: ' + name + ' is ' + actual + ', pinned ' + digest);
}

const [major, minor] = process.versions.node.split('.').map(Number);
const nodeHasMlDsa = major > 24 || (major === 24 && minor >= 18);
// Makes both ML-DSA-65 providers unimportable, the state the Python shell is in without them.
const BLOCK = 'import sys\nclass B:\n  def find_spec(self, n, p=None, t=None):\n' +
  '    if n.startswith("cryptography.hazmat.primitives.asymmetric.mldsa") or n.startswith("dilithium_py"):\n' +
  '      raise ImportError(n)\nsys.meta_path.insert(0, B())\n';
const PY = 'sys.path.insert(0, "tools"); from verify_core.cli import main; sys.exit(main(sys.argv[1:]))';

function args(c) {
  return ['catalog', '--trust', rel('trust.json'), '--at', String(c.at_ms),
    ...(c.min_generation === null ? [] : ['--min-generation', String(c.min_generation)]), rel(c.catalog)];
}
const runNode = c => spawnSync(process.execPath, [join(root, 'tools/verify-core/predator-verify.mjs'), ...args(c)],
  { cwd: root, encoding: 'utf8' });
const runPy = (c, mldsa) => spawnSync(python, ['-I', '-c', (mldsa ? 'import sys\n' : BLOCK) + PY, ...args(c)],
  { cwd: root, encoding: 'utf8' });

function expected(c, r) {
  const lines = r.stdout.trimEnd().split('\n');
  if (r.status !== c.verifier.exit) return 'exit ' + r.status + ', expected ' + c.verifier.exit + '\n' + r.stdout + r.stderr;
  if (c.verifier.exit === 1 && !lines.at(-2).endsWith(' FAIL | ' + c.verifier.reason)) {
    return 'expected reason ' + JSON.stringify(c.verifier.reason) + ', got ' + JSON.stringify(lines.at(-2));
  }
  if (c.verifier.exit === 0 && !lines.at(-1).startsWith('Verdict PASS')) return 'no PASS verdict';
  return null;
}

const { cases } = JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8'));
if (!nodeHasMlDsa) {
  console.log('note Node ' + process.versions.node + ' has no ML-DSA-65 context support; Node is compared ' +
    'against Python with ML-DSA-65 unavailable, and Node\'s ML-DSA-65 path is not exercised');
}
for (const c of cases) {
  const py = runPy(c, true);
  const problem = expected(c, py);
  if (problem) { fail(c.name + ' (python): ' + problem); continue; }
  const node = runNode(c);
  const reference = nodeHasMlDsa ? py : runPy(c, false);
  if (node.stdout !== reference.stdout || node.status !== reference.status) {
    fail(c.name + ': shells differ\n--- node (' + node.status + ')\n' + node.stdout + node.stderr +
      '--- python (' + reference.status + ')\n' + reference.stdout + reference.stderr);
    continue;
  }
  console.log('ok   ' + c.name + ' | ' + (c.verifier.exit ? c.verifier.reason : 'PASS'));
}
const mode = nodeHasMlDsa ? 'identical in both shells' : 'checked in Python; shells identical with ML-DSA-65 unavailable';
console.log(failures ? failures + ' failure(s)' : 'all ' + cases.length + ' cases ' + mode);
process.exitCode = failures ? 1 : 0;
