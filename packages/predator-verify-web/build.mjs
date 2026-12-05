// SPDX-License-Identifier: MIT
// Builds predator-verify.html: one self-contained file with the browser port of the verifier,
// the vendored ML-DSA-65 bundle, the shells' fixture set and the BLU4 vectors for the self-test,
// and a Content-Security-Policy that allows only this file's own script and style, by hash.
//
//   node packages/predator-verify-web/build.mjs           # build, and record the checksum
//   node packages/predator-verify-web/build.mjs --check   # rebuild and fail on any byte difference
//
// The page records the Predator commit it was built from. Uncommitted inputs mark it "+dirty".
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..');
const OUT = join(here, 'predator-verify.html');
const SUMS = join(here, '..', 'SHA256SUMS.txt');
const SUMS_NAME = 'predator-verify-web/predator-verify.html';
const check = process.argv.includes('--check');

const sha256 = bytes => createHash('sha256').update(bytes).digest();
const hex = bytes => sha256(bytes).toString('hex');
const read = rel => readFileSync(join(repo, ...rel.split('/')));
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();

function listFiles(dir, base = dir, acc = []) {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) listFiles(full, base, acc);
    else acc.push(relative(base, full).split('\\').join('/'));
  }
  return acc;
}

const inputs = ['packages/predator-verify-web/src', 'packages/predator-verify-web/vendor', 'packages/predator-verify-web/build.mjs',
  'tools/verify-fixtures/set', 'tools/blu4-vectors', 'docs/research/trusted-keys.json'];

function sourceCommit() {
  const commit = git('rev-parse', 'HEAD');
  return git('status', '--porcelain', '--', ...inputs) ? commit + '+dirty' : commit;
}

export function build(commit) {
  // The vendored ML-DSA-65 bundle must be exactly the bytes VENDOR.json pins.
  const vendor = JSON.parse(read('packages/predator-verify-web/vendor/VENDOR.json'));
  const bundle = read('packages/predator-verify-web/vendor/' + vendor.bundle.file);
  if (hex(bundle) !== vendor.bundle.sha256) {
    throw new Error('vendored ML-DSA-65 bundle does not match VENDOR.json: ' + hex(bundle));
  }
  const pq = vendor.packages.find(p => p.name === '@noble/post-quantum');

  const fixtureRoot = 'tools/verify-fixtures/set';
  const fixtures = {};
  for (const rel of listFiles(join(repo, fixtureRoot))) fixtures[rel] = read(fixtureRoot + '/' + rel).toString('base64');

  // Public material only: the trust file and the signed objects. keys.json holds fixture seeds and stays out.
  const blu4Root = 'tools/blu4-vectors';
  const blu4Files = {};
  for (const rel of listFiles(join(repo, blu4Root))) {
    if (rel === 'trust.json' || rel.startsWith('valid/') || rel.startsWith('refusals/')) {
      blu4Files[rel] = read(blu4Root + '/' + rel).toString('base64');
    }
  }
  const blu4Cases = JSON.parse(read(blu4Root + '/cases.json'));
  // The same runs as tools/blu4-vectors/crosscheck.mjs.
  const blu4Runs = [
    { name: 'incident-chain', files: blu4Cases.chain, code: 0 },
    { name: 'would-hold', files: ['valid/observation-edge.json', 'valid/would-hold.json'], code: 0 },
    { name: 'operator-action', files: ['valid/action-operator.json'], code: 0 },
    { name: 'l0-route-observation', files: ['valid/observation-l0-route.json'], code: 0 },
    ...blu4Cases.cases.map(c => ({ name: c.name, files: c.files, code: 1, reason: c.reason })),
  ];

  const published = read('docs/research/trusted-keys.json');
  const publishedDoc = JSON.parse(published);
  const BUILD = {
    commit,
    mlDsa: '@noble/post-quantum ' + pq.version + ' (bundle sha256 ' + vendor.bundle.sha256 + ')',
  };
  const DATA = {
    fixtures,
    blu4: { files: blu4Files, runs: blu4Runs },
    publishedKeys: published.toString('base64'),
    publishedKeyNames: publishedDoc.keys.map(k => k.name + ' ' + k.fingerprint).join('; '),
  };

  const core = read('packages/predator-verify-web/src/core.mjs').toString('utf8')
    .replace(/^export (?=(?:async function|function|const|let|class) )/gm, '');
  if (/^\s*(?:export|import)\b/m.test(core)) throw new Error('core.mjs still has an import or export after stripping');
  const app = read('packages/predator-verify-web/src/app.mjs').toString('utf8');
  const json = v => JSON.stringify(v).replace(/</g, '\\u003c');
  const script = '\n(() => {\n\'use strict\';\n' + bundle.toString('utf8') + '\n' + core + '\nconst BUILD = ' + json(BUILD) +
    ';\nconst DATA = ' + json(DATA) + ';\n' + app + '})();\n';
  const style = '\n' + read('packages/predator-verify-web/src/page.css').toString('utf8');
  for (const [name, text] of [['script', script], ['style', style]]) {
    if (/<\/(script|style)|<!--/i.test(text)) throw new Error(name + ' contains a sequence that would end its tag early');
  }

  const b64hash = text => "'sha256-" + sha256(Buffer.from(text, 'utf8')).toString('base64') + "'";
  const csp = [
    "default-src 'none'",
    'script-src ' + b64hash(script),
    'style-src ' + b64hash(style),
    'img-src data:',
    "connect-src 'none'",
    "font-src 'none'",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "manifest-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');
  const template = read('packages/predator-verify-web/src/page.html').toString('utf8');
  const parts = template.split(/@@(CSP|STYLE|SCRIPT)@@/);
  if (parts.length !== 7) throw new Error('page.html must hold each placeholder once');
  const fill = { CSP: csp, STYLE: style, SCRIPT: script };
  return Buffer.from(parts.map((p, i) => (i % 2 ? fill[p] : p)).join(''), 'utf8');
}

function sumsWith(digest) {
  const prior = readFileSync(SUMS, 'utf8').split('\n').filter(l => l && !l.endsWith('  ' + SUMS_NAME));
  return [...prior, digest + '  ' + SUMS_NAME].sort().join('\n') + '\n';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (check) {
    const committed = readFileSync(OUT);
    const m = /const BUILD = \{"commit":"([^"]+)"/.exec(committed.toString('utf8'));
    if (!m) throw new Error('no build record in ' + OUT);
    const rebuilt = build(m[1]);
    const sumsOk = readFileSync(SUMS, 'utf8') === sumsWith(hex(committed));
    console.log('built from ' + m[1]);
    console.log('rebuild ' + (rebuilt.equals(committed) ? 'MATCH' : 'MISMATCH') + ', SHA256SUMS ' + (sumsOk ? 'MATCH' : 'MISMATCH'));
    process.exitCode = rebuilt.equals(committed) && sumsOk ? 0 : 1;
  } else {
    const commit = sourceCommit();
    const page = build(commit);
    writeFileSync(OUT, page);
    writeFileSync(SUMS, sumsWith(hex(page)));
    console.log('wrote ' + relative(repo, OUT) + ' (' + page.length + ' bytes) from ' + commit + ', sha256 ' + hex(page));
  }
}
