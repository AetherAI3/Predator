#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Runs both predator-verify shells on every case in cases.json and requires identical
// stdout and exit codes, plus the expected result: the golden why view, or the named refusal.
//
//   node tools/blu4-why-vectors/crosscheck.mjs --python python3
//   node tools/blu4-why-vectors/crosscheck.mjs --python python3 --write-golden
//
// Ed25519 only, so Node.js 22 is enough.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..');
const { values } = parseArgs({ options: { python: { type: 'string', default: 'python3' }, 'write-golden': { type: 'boolean' } } });
const TRUST = 'tools/blu4-why-vectors/trust.json';

const run = (cmd, args, env = {}) => {
  const r = spawnSync(cmd, args, { cwd: repo, encoding: 'utf8', env: { ...process.env, ...env } });
  return { code: r.status, out: r.stdout };
};
const node = args => run(process.execPath, ['tools/verify-core/predator-verify.mjs', ...args]);
const py = args => run(values.python, ['-m', 'verify_core', ...args], { PYTHONPATH: join(repo, 'tools') });

const { cases } = JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8'));
let failures = 0;
const [major, minor] = process.versions.node.split('.').map(Number);
const nodeMlDsa = major > 24 || (major === 24 && minor >= 18);
let skipped = 0;
for (const c of cases) {
  if (c.needs_ml_dsa && !nodeMlDsa) {
    skipped += 1;
    console.log('skip ' + c.name + ' | needs Node.js 24.18+ for ML-DSA-65');
    continue;
  }
  const args = [c.command, '--trust', c.trust ?? TRUST, ...c.files];
  const a = node(args);
  const b = py(args);
  if (a.code !== b.code || a.out !== b.out) {
    failures += 1;
    console.log('FAIL ' + c.name + ': shells differ\n--- node (' + a.code + ')\n' + a.out + '--- python (' + b.code + ')\n' + b.out);
    continue;
  }
  if (c.expect === 'golden') {
    if (values['write-golden']) writeFileSync(join(repo, c.golden), a.out);
    const golden = readFileSync(join(repo, c.golden), 'utf8');
    if (a.code !== 0 || a.out !== golden) {
      failures += 1;
      console.log('FAIL ' + c.name + ': output differs from ' + c.golden + '\n' + a.out);
      continue;
    }
    console.log('ok   ' + c.name + ' | identical in both shells and equal to ' + c.golden);
  } else {
    if (a.code !== 1 || !a.out.includes(c.expect)) {
      failures += 1;
      console.log('FAIL ' + c.name + ': expected exit 1 with "' + c.expect + '"\n' + a.out);
      continue;
    }
    console.log('ok   ' + c.name + ' | ' + c.expect);
  }
}
console.log(failures ? failures + ' failure(s)'
  : 'all ' + (cases.length - skipped) + ' cases identical in both shells' + (skipped ? ' (' + skipped + ' skipped)' : ''));
process.exit(failures ? 1 : 0);
