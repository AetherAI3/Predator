// SPDX-License-Identifier: MIT
// Rebuilds the vendored ML-DSA-65 bundle from exact npm versions and checks it against VENDOR.json.
// The page's build never runs this: it only inlines the committed bundle after checking its SHA-256.
//
//   node packages/predator-verify-web/vendor/rebundle.mjs           # rebuild in a temp dir, compare bytes
//   node packages/predator-verify-web/vendor/rebundle.mjs --write   # also overwrite the committed bundle
//
// Needs npm and registry access. Installs with --ignore-scripts and checks every tarball's integrity
// against the value pinned in VENDOR.json before bundling.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const record = JSON.parse(readFileSync(join(here, 'VENDOR.json'), 'utf8'));
const work = mkdtempSync(join(tmpdir(), 'predator-ml-dsa-'));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = (cmd, args) => execFileSync(cmd, args, { cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

try {
  writeFileSync(join(work, 'package.json'), JSON.stringify({ private: true }));
  const specs = [...record.packages.map(p => p.name + '@' + p.version), 'esbuild@' + record.bundler.version];
  run(npm, ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--save-exact', ...specs]);
  const lock = JSON.parse(readFileSync(join(work, 'package-lock.json'), 'utf8'));
  for (const p of record.packages) {
    const entry = lock.packages['node_modules/' + p.name];
    if (!entry || entry.version !== p.version || entry.integrity !== p.integrity) {
      throw new Error(p.name + ': lockfile has ' + (entry && entry.version) + ' ' + (entry && entry.integrity) +
        ', VENDOR.json pins ' + p.version + ' ' + p.integrity);
    }
  }
  // esbuild ships a platform binary through optionalDependencies, so --ignore-scripts still leaves it usable.
  writeFileSync(join(work, 'entry.mjs'), "export { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';\n");
  const esbuild = (await import(join(work, 'node_modules', 'esbuild', 'lib', 'main.js'))).default;
  const result = await esbuild.build({
    entryPoints: [join(work, 'entry.mjs')],
    bundle: true,
    format: 'iife',
    globalName: 'PredatorMlDsa',
    platform: 'browser',
    target: 'es2022',
    legalComments: 'inline',
    charset: 'utf8',
    write: false,
    absWorkingDir: work,
  });
  const header = '// Vendored for predator-verify-web. Do not edit: run vendor/rebundle.mjs.\n' +
    '// ' + record.packages.map(p => p.name + '@' + p.version).join(', ') + '; bundled with esbuild@' +
    record.bundler.version + '. MIT, see LICENSE.noble.\n';
  const bytes = Buffer.concat([Buffer.from(header, 'utf8'), Buffer.from(result.outputFiles[0].contents)]);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const target = join(here, record.bundle.file);
  if (process.argv.includes('--write')) {
    writeFileSync(target, bytes);
    console.log('wrote ' + record.bundle.file + ' sha256 ' + digest + ' (' + bytes.length + ' bytes)');
  } else {
    const committed = createHash('sha256').update(readFileSync(target)).digest('hex');
    console.log('rebuilt sha256 ' + digest);
    console.log('pinned  sha256 ' + record.bundle.sha256);
    console.log('on disk sha256 ' + committed);
    process.exitCode = digest === record.bundle.sha256 && committed === record.bundle.sha256 ? 0 : 1;
    console.log(process.exitCode ? 'MISMATCH' : 'MATCH');
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
