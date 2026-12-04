// SPDX-License-Identifier: MIT
// Hill-climb metric: seconds from a fresh machine to a PASS on the published
// ATL4S apply receipt. Times a cold global install (empty npm cache, empty
// prefix), the download of the receipt and its key, and the verify run.
// This script uses the network; the verifier it installs never does.
//
//   node scripts/time-to-pass.mjs --install ./aetherai4-predator-verify-0.1.0-rc.1.tgz
//   node scripts/time-to-pass.mjs --install @aetherai4/predator-verify@next
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    install: { type: 'string' },
    ref: { type: 'string', default: 'main' },
    floor: { type: 'string', default: '60' },
    label: { type: 'string', default: '' },
  },
});
if (!values.install) {
  console.error('usage: time-to-pass.mjs --install SPEC [--ref main] [--floor 60]');
  process.exit(2);
}
const spec = /^[.~]|\.tgz$/.test(values.install) && !isAbsolute(values.install) ? resolve(values.install) : values.install;
const win = process.platform === 'win32';
const base = mkdtempSync(join(tmpdir(), 'ttp-js-'));
const env = { ...process.env, npm_config_cache: join(base, 'cache'), npm_config_prefix: join(base, 'prefix'),
  npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false' };
const now = () => performance.now() / 1000;

const t0 = now();
const install = spawnSync(win ? 'npm.cmd' : 'npm', ['install', '--global', spec], { env, encoding: 'utf8', shell: win });
if (install.status !== 0) throw new Error('install failed:\n' + install.stdout + install.stderr);
const t1 = now();
const raw = 'https://raw.githubusercontent.com/AetherAi4/Predator/' + values.ref + '/docs/research/atlas-delivery-evidence/';
for (const f of ['apply.json', 'client-public.pem']) {
  const res = await fetch(raw + f);
  if (!res.ok) throw new Error('download failed: ' + f + ' ' + res.status);
  writeFileSync(join(base, f), Buffer.from(await res.arrayBuffer()));
}
const t2 = now();
const bin = win ? join(base, 'prefix', 'predator-verify.cmd') : join(base, 'prefix', 'bin', 'predator-verify');
const verify = spawnSync(bin, ['receipt', 'apply.json', '--trusted-key', 'client-public.pem', '--legacy-ed25519', '--offline'],
  { cwd: base, env, encoding: 'utf8', shell: win });
const t3 = now();
rmSync(base, { recursive: true, force: true });

const passed = verify.status === 0 && /apply\.json PASS \|/.test(verify.stdout);
const result = {
  shell: 'js', label: values.label, runtime: 'node ' + process.version, os: process.platform + '-' + process.arch,
  source: spec, seconds: +(t3 - t0).toFixed(2), install_seconds: +(t1 - t0).toFixed(2),
  download_seconds: +(t2 - t1).toFixed(2), verify_seconds: +(t3 - t2).toFixed(2), passed,
  commit: process.env.GITHUB_SHA ?? null,
};
console.log(verify.stdout.trim());
console.log(JSON.stringify(result));
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, '| js | ' + result.runtime + ' | ' + result.os + ' | ' + result.seconds +
    ' s | install ' + result.install_seconds + ' s, download ' + result.download_seconds + ' s, verify ' +
    result.verify_seconds + ' s | ' + (passed ? 'PASS' : 'FAIL') + ' |\n');
}
if (!passed) {
  console.error('verify did not PASS:\n' + verify.stdout + verify.stderr);
  process.exitCode = 1;
} else if (result.seconds >= Number(values.floor)) {
  console.error('time to PASS ' + result.seconds + ' s is over the ' + values.floor + ' s floor');
  process.exitCode = 1;
}
