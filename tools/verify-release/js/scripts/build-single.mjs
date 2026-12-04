// SPDX-License-Identifier: MIT
// Builds the no-install fallback: one predator-verify.mjs with the vendored
// fixture set and vendor record embedded, plus SHA256SUMS.txt. Same layout as
// AetherAi4/Predator tools/verify-release/vendor.mjs --shell single.
//   node scripts/build-single.mjs dist
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2] ?? 'dist';
const sha = b => createHash('sha256').update(b).digest('hex');
const vendor = JSON.parse(readFileSync(join(pkg, 'vendor.json'), 'utf8'));
const list = (dir, acc = []) => {
  for (const n of readdirSync(dir).sort()) {
    const f = join(dir, n);
    if (statSync(f).isDirectory()) list(f, acc);
    else acc.push(f);
  }
  return acc;
};
const core = readFileSync(join(pkg, 'core', 'predator-verify.mjs'));
const record = { ...vendor, shell: 'single', files: { 'core/predator-verify.mjs': sha(core) } };
const fixtures = {};
for (const f of list(join(pkg, 'fixtures'))) {
  const rel = relative(join(pkg, 'fixtures'), f).split('\\').join('/');
  const bytes = readFileSync(f);
  fixtures[rel] = bytes.toString('base64');
  record.files['fixtures/' + rel] = sha(bytes);
}
for (const [rel, digest] of Object.entries(record.files)) {
  if (vendor.files[rel] !== digest) throw new Error('vendored file drifted from vendor.json: ' + rel);
}
const marker = /(\/\/ @@EMBED-BEGIN\r?\n)const EMBEDDED = null;(\r?\n\/\/ @@EMBED-END)/;
const text = core.toString('utf8');
if (!marker.test(text)) throw new Error('embed markers not found');
const single = text.replace(marker, (_, a, b) => a + 'const EMBEDDED = ' + JSON.stringify({ vendor: record, fixtures }) + ';' + b);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'predator-verify.mjs'), single);
writeFileSync(join(out, 'SHA256SUMS.txt'), sha(Buffer.from(single)) + '  predator-verify.mjs\n');
console.log('Wrote ' + join(out, 'predator-verify.mjs') + ' from ' + vendor.source_commit);
