// SPDX-License-Identifier: MIT
// Vendors the predator-verify core and fixture set from this Predator checkout
// into a package tree, and records where it came from.
//
//   node tools/verify-release/vendor.mjs --shell js     --out ../predator-verify-js
//   node tools/verify-release/vendor.mjs --shell py     --out ../predator-verify-py
//   node tools/verify-release/vendor.mjs --shell single --out dist
//
// The record (vendor.json, plus "predatorVerify" in package.json for npm) holds
// the Predator source commit and the SHA-256 of every vendored file. The
// `fixtures` command re-hashes those files and fails on any difference, and
// each package repo's CI checks the same files byte for byte against Predator
// at that commit. Refuses to vendor from uncommitted core or fixture changes
// unless --allow-dirty is given, in which case the commit is marked "+dirty".
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const tools = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(tools, '..');
const { values } = parseArgs({
  options: {
    shell: { type: 'string' },
    out: { type: 'string' },
    'allow-dirty': { type: 'boolean' },
  },
});
if (!['js', 'py', 'single'].includes(values.shell) || !values.out) {
  console.error('usage: vendor.mjs --shell js|py|single --out DIR [--allow-dirty]');
  process.exit(2);
}

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
const sourcePaths = ['tools/verify-core', 'tools/verify_core', 'tools/verify-fixtures'];
let commit = git('rev-parse', 'HEAD');
const dirty = git('status', '--porcelain', '--', ...sourcePaths);
if (dirty) {
  if (!values['allow-dirty']) {
    console.error('Refusing to vendor uncommitted core or fixture changes:\n' + dirty);
    process.exit(1);
  }
  commit += '+dirty';
}

function listFiles(dir, base = dir, acc = []) {
  for (const name of readdirSync(dir).sort()) {
    if (name === '__pycache__' || name === 'node_modules') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) listFiles(full, base, acc);
    else acc.push(relative(base, full).split('\\').join('/'));
  }
  return acc;
}

const fixtureRoot = join(tools, 'verify-fixtures', 'set');
const fixtureFiles = listFiles(fixtureRoot);
const out = values.out;
const record = {
  schema: 'predator.verify-vendor/v1',
  source_repo: 'https://github.com/AetherAi4/Predator',
  source_commit: commit,
  shell: values.shell,
  files: {},
};

function copyInto(pkgRoot, rel, from) {
  const target = join(pkgRoot, ...rel.split('/'));
  mkdirSync(dirname(target), { recursive: true });
  const bytes = readFileSync(from);
  writeFileSync(target, bytes);
  record.files[rel] = sha(bytes);
}

if (values.shell === 'js' || values.shell === 'py') {
  const template = join(tools, 'verify-release', values.shell);
  mkdirSync(out, { recursive: true });
  cpSync(template, out, { recursive: true });
  cpSync(join(tools, 'verify-release', 'shared'), out, { recursive: true });
  cpSync(join(tools, 'LICENSE.atlas-receipt'), join(out, 'LICENSE'));
  const pkgRoot = values.shell === 'js' ? out : join(out, 'predator_verify');
  for (const sub of ['core', 'verify_core', 'fixtures']) rmSync(join(pkgRoot, sub), { recursive: true, force: true });
  if (values.shell === 'js') {
    copyInto(pkgRoot, 'core/predator-verify.mjs', join(tools, 'verify-core', 'predator-verify.mjs'));
  } else {
    for (const f of ['__init__.py', '__main__.py', 'cli.py', 'core.py', 'ed25519.py']) {
      copyInto(pkgRoot, 'verify_core/' + f, join(tools, 'verify_core', f));
    }
  }
  for (const rel of fixtureFiles) copyInto(pkgRoot, 'fixtures/' + rel, join(fixtureRoot, rel));
  writeFileSync(join(pkgRoot, 'vendor.json'), JSON.stringify(record, null, 2) + '\n');
  if (values.shell === 'js') {
    const pkgPath = join(out, 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    pkg.predatorVerify = {
      sourceRepo: record.source_repo,
      sourceCommit: commit,
      vendorRecordSha256: sha(readFileSync(join(pkgRoot, 'vendor.json'))),
      coreSha256: record.files['core/predator-verify.mjs'],
    };
    writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  } else {
    const pyproject = join(out, 'pyproject.toml');
    const text = readFileSync(pyproject, 'utf8')
      .replace(/^source-commit = .*$/m, 'source-commit = "' + commit + '"')
      .replace(/^vendor-record-sha256 = .*$/m, 'vendor-record-sha256 = "' + sha(readFileSync(join(pkgRoot, 'vendor.json'))) + '"');
    writeFileSync(pyproject, text);
  }
  console.log('Vendored ' + Object.keys(record.files).length + ' files from ' + commit + ' into ' + out);
} else {
  mkdirSync(out, { recursive: true });
  const coreBytes = readFileSync(join(tools, 'verify-core', 'predator-verify.mjs'));
  record.files['core/predator-verify.mjs'] = sha(coreBytes);
  const fixtures = {};
  for (const rel of fixtureFiles) {
    const bytes = readFileSync(join(fixtureRoot, rel));
    fixtures[rel] = bytes.toString('base64');
    record.files['fixtures/' + rel] = sha(bytes);
  }
  const embedded = 'const EMBEDDED = ' + JSON.stringify({ vendor: record, fixtures }) + ';';
  const core = coreBytes.toString('utf8');
  const marker = /(\/\/ @@EMBED-BEGIN\r?\n)const EMBEDDED = null;(\r?\n\/\/ @@EMBED-END)/;
  if (!marker.test(core)) throw new Error('embed markers not found in the core');
  const single = core.replace(marker, (_, a, b) => a + embedded + b);
  const target = join(out, 'predator-verify.mjs');
  writeFileSync(target, single);
  const sums = join(out, 'SHA256SUMS.txt');
  const prior = existsSync(sums) ? readFileSync(sums, 'utf8').split('\n').filter(l => l && !l.endsWith('  predator-verify.mjs')) : [];
  writeFileSync(sums, [...prior, sha(Buffer.from(single)) + '  predator-verify.mjs'].sort().join('\n') + '\n');
  console.log('Wrote ' + target + ' (' + single.length + ' bytes) from ' + commit);
}
