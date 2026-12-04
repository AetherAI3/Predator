// SPDX-License-Identifier: MIT
// Cross-shell check: runs every fixture case through the Node shell and the
// Python shell as real subprocesses and requires the same exit code and the
// same stdout bytes. Then tampers one fixture and requires both shells to fail
// it with the same reason. CI treats any difference as drift.
//
//   node tools/verify-release/crosscheck.mjs \
//     --node-entry tools/verify-core/predator-verify.mjs \
//     --python python3 --py-path tools --py-module verify_core \
//     --fixtures tools/verify-fixtures/set
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    'node-entry': { type: 'string' },
    python: { type: 'string', default: process.platform === 'win32' ? 'python' : 'python3' },
    'py-path': { type: 'string' },
    'py-module': { type: 'string' },
    fixtures: { type: 'string' },
  },
});
for (const k of ['node-entry', 'py-path', 'py-module', 'fixtures']) {
  if (!values[k]) {
    console.error('missing --' + k);
    process.exit(2);
  }
}
const nodeEntry = resolve(values['node-entry']);
const pyPath = resolve(values['py-path']);
const fixtures = resolve(values.fixtures);

function shell(kind, argv, cwd) {
  const [cmd, args, env] = kind === 'node'
    ? [process.execPath, [nodeEntry, ...argv], process.env]
    : [values.python, ['-m', values['py-module'], ...argv], { ...process.env, PYTHONPATH: pyPath, PYTHONDONTWRITEBYTECODE: '1' }];
  const r = spawnSync(cmd, args, { cwd, env });
  if (r.error) throw r.error;
  return { code: r.status, stdout: r.stdout.toString('utf8'), stderr: r.stderr.toString('utf8') };
}

const cases = JSON.parse(readFileSync(join(fixtures, 'cases.json'), 'utf8')).cases;
const extra = [
  { name: 'usage-no-args', argv: [] },
  { name: 'usage-unknown-command', argv: ['inspect'] },
  { name: 'usage-receipt-no-trust', argv: ['receipt', 'good/atlas-labeled.json'] },
  { name: 'usage-both-trust-flags', argv: ['receipt', 'x', '--trusted', 'a', '--trusted-key', 'b'] },
  { name: 'usage-repeated-flag', argv: ['receipt', 'x', '--trusted-key', 'a', '--trusted-key', 'b'] },
  { name: 'usage-unknown-flag', argv: ['receipt', 'x', '--network'] },
  { name: 'help', argv: ['--help'] },
  { name: 'version', argv: ['--version'] },
];

let failures = 0;
const report = (ok, name, detail) => {
  console.log((ok ? 'same ' : 'DRIFT ') + name + (detail ? ' | ' + detail : ''));
  if (!ok) failures += 1;
};

for (const c of [...cases, ...extra]) {
  const n = shell('node', c.argv, fixtures);
  const p = shell('python', c.argv, fixtures);
  const same = n.code === p.code && n.stdout === p.stdout && n.stderr === p.stderr;
  const expected = c.out === undefined || (n.code === c.exit && n.stdout === c.out.map(l => l + '\n').join(''));
  report(same && expected, c.name, same ? (expected ? '' : 'both shells differ from cases.json') :
    'node exit ' + n.code + ', python exit ' + p.code);
  if (!same) {
    console.log('  node:   ' + JSON.stringify(n.stdout + n.stderr).slice(0, 400));
    console.log('  python: ' + JSON.stringify(p.stdout + p.stderr).slice(0, 400));
  }
}

// Tamper one signed fixture: both shells must refuse it with the same reason.
const tmp = mkdtempSync(join(tmpdir(), 'predator-verify-tamper-'));
try {
  cpSync(fixtures, tmp, { recursive: true });
  const target = join(tmp, 'good', 'atlas-labeled.json');
  writeFileSync(target, readFileSync(target, 'utf8').replace('enable-audit-log/v1', 'enable-audit-log/v2'));
  const argv = ['receipt', 'good/atlas-labeled.json', '--trusted-key', 'keys/fixture-a.pem'];
  const n = shell('node', argv, tmp);
  const p = shell('python', argv, tmp);
  const reason = 'good/atlas-labeled.json FAIL | signature does not verify under any trusted key';
  report(n.code === 1 && p.code === 1 && n.stdout === p.stdout && n.stdout.includes(reason), 'tampered-fixture',
    'node exit ' + n.code + ', python exit ' + p.code);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(failures === 0 ? 'Cross-shell PASS | ' + (cases.length + extra.length + 1) + ' checks identical' : 'Cross-shell FAIL | ' + failures + ' differences');
process.exitCode = failures === 0 ? 0 : 1;
