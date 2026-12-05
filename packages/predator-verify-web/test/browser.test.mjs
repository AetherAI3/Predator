// SPDX-License-Identifier: MIT
// Headless tests for predator-verify.html. Run from the repository root:
//
//   node packages/predator-verify-web/test/browser.test.mjs --browsers chromium,firefox [--python python3]
//
// Needs playwright (npm install --no-save playwright@1.63.0 in this folder, then
// npx playwright install chromium firefox), and a Python with cryptography 50+ for the BLU4 comparison.
// CHROMIUM_PATH or FIREFOX_PATH point Playwright at a browser it did not download itself.
//
// What it proves, in every browser named:
//   1. all 56 fixture cases print the recorded lines and exit code, which both shells match in CI;
//   2. all 17 BLU4 runs print exactly what the Python shell prints (and the Node shell, on Node 24.18+);
//   3. the page makes zero network requests while opening, checking files and self-testing, and its
//      CSP blocks every request a script inside it tries to make;
//   4. an unknown receipt type is refused and never shown as a pass, even when its signature verifies;
//   5. a first-time flow on the published ATL4S receipt reaches a verdict, and how many seconds it took;
//   6. a PASS names the key it rests on, and a PASS under the key built into the page never reads like a PASS
//      under the reader's own; that key is never used for BLU4 objects or ATL4S catalogs.
import assert from 'node:assert/strict';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkg = join(here, '..');
const repo = join(pkg, '..', '..');
const PAGE = join(pkg, 'predator-verify.html');
const argValue = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const browsers = argValue('--browsers', 'chromium,firefox').split(',');
const python = argValue('--python', 'python3');
const report = argValue('--report', null);

const { chromium, firefox } = await import('playwright');
const engines = {
  chromium: () => chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }),
  firefox: () => firefox.launch({ executablePath: process.env.FIREFOX_PATH || undefined }),
};

const b64 = bytes => Buffer.from(bytes).toString('base64');
function tree(root) {
  const out = {};
  const walk = dir => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else out[relative(root, full).split('\\').join('/')] = b64(readFileSync(full));
    }
  };
  walk(root);
  return out;
}

// ---------- expected outputs from the shells ----------

const fixtureSet = join(repo, 'tools', 'verify-fixtures', 'set');
const fixtureFiles = tree(fixtureSet);
const { cases } = JSON.parse(readFileSync(join(fixtureSet, 'cases.json'), 'utf8'));
assert.equal(cases.length, 56, 'held to the 56 recorded fixture cases');

const blu4Dir = join(repo, 'tools', 'blu4-vectors');
const blu4Files = {};
for (const [rel, data] of Object.entries(tree(blu4Dir))) {
  if (rel === 'trust.json' || rel.startsWith('valid/') || rel.startsWith('refusals/')) blu4Files['tools/blu4-vectors/' + rel] = data;
}
const blu4Cases = JSON.parse(readFileSync(join(blu4Dir, 'cases.json'), 'utf8'));
const blu4Runs = [
  { name: 'incident-chain', files: blu4Cases.chain },
  { name: 'would-hold', files: ['valid/observation-edge.json', 'valid/would-hold.json'] },
  { name: 'operator-action', files: ['valid/action-operator.json'] },
  { name: 'l0-route-observation', files: ['valid/observation-l0-route.json'] },
  ...blu4Cases.cases,
].map(r => ({ name: r.name, argv: ['blu4', '--trust', 'tools/blu4-vectors/trust.json', ...r.files.map(f => 'tools/blu4-vectors/' + f)] }));

const [major, minor] = process.versions.node.split('.').map(Number);
const nodeHasMlDsa = major > 24 || (major === 24 && minor >= 18);
for (const r of blu4Runs) {
  const py = spawnSync(python, ['-I', '-c',
    'import sys; sys.path.insert(0, "tools"); from verify_core.cli import main; sys.exit(main(sys.argv[1:]))', ...r.argv],
  { cwd: repo, encoding: 'utf8' });
  assert.equal(py.error, undefined, 'cannot run ' + python);
  assert.ok(!py.stdout.includes('not available in this runtime'), 'Python shell has no ML-DSA-65; install cryptography>=50');
  r.expected = { code: py.status, stdout: py.stdout };
  if (nodeHasMlDsa) {
    const node = spawnSync(process.execPath, [join(repo, 'tools/verify-core/predator-verify.mjs'), ...r.argv], { cwd: repo, encoding: 'utf8' });
    assert.equal(node.stdout, py.stdout, r.name + ': the two shells already differ');
  }
}

// ---------- files a first-time reader might drop ----------

function fixtureKeyA() {
  const seed = createHash('sha256').update('predator-verify fixture key A').digest();
  return createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
}
const canonical = v => (Array.isArray(v) ? '[' + v.map(canonical).join(',') + ']'
  : v !== null && typeof v === 'object' ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}'
    : JSON.stringify(v));
const signed = (statement, alg = 'ed25519') => {
  const signature = sign(null, Buffer.from(canonical(statement)), fixtureKeyA()).toString('hex');
  return JSON.stringify(alg === null ? { signature, statement } : { alg, signature, statement }) + '\n';
};
const evidence = join(repo, 'docs', 'research', 'atlas-delivery-evidence');
const keyA = readFileSync(join(fixtureSet, 'keys', 'fixture-a.pem'), 'utf8');
const catalogDir = join(repo, 'tools', 'atl4s-catalog-vectors');
// The two wordings a PASS can take on the same published receipt, depending on whose key it rests on.
const DEMO_FP = 'sha256:b678ab418cb0c86ac906efaed221aee7aab1f5b53c311f81ca57192267027cf9';
const FIXTURE_A_FP = 'sha256:b31c700ffab2b7175936d61fe0604218c8832433ed892bd1a9afcd914dfec49a';
const UNDER_BUILTIN = 'under the key published in this page: atl4s-demo-client ' + DEMO_FP;
const UNDER_DROPPED_PEM = 'under your key client-public.pem ' + DEMO_FP;
const BLU4_NO_TRUST = 'BLU4 objects need the blu4.trust/v1 file that names their signers; the key built into this page ' +
  'is for receipts only, so drop the trust file with them';
const CATALOG_REFUSED = 'an ATL4S catalog; this page does not check catalogs, and the key built into it is for receipts ' +
  'only. Run: predator-verify catalog catalog-g1.json --trust <catalog trust file>';
const UNKNOWN = {
  'signed-unknown-schema': { files: { 'mystery.json': signed({ schema: 'predator.mystery/v1', subject: 'x' }), 'fixture-a.pem': keyA }, reason: 'unsupported statement schema' },
  'signed-unknown-alg': { files: { 'pq.json': signed({ schema: 'predator.chain-link/v1', chain_id: 'c', subject: 's', seq: 0, prev: null, payload_digest: 'sha256:' + '0'.repeat(64) }, 'ml-dsa-87'), 'fixture-a.pem': keyA }, reason: 'unsupported signature algorithm "ml-dsa-87"' },
  'unknown-blu4-kind': { files: { 'odd.json': JSON.stringify({ signatures: { Ed25519: 'AA' }, statement: { schema: 'blu4.mystery/v1' } }), 'trust.json': readFileSync(join(blu4Dir, 'trust.json'), 'utf8') }, reason: 'unsupported BLU4 schema' },
  'receipt-shaped-junk': { files: { 'r.json': JSON.stringify({ statement: { schema: 'atlas.delivery-client-receipt/v1' }, sig: 'x' }), 'fixture-a.pem': keyA }, reason: 'expected a receipt envelope with a statement object and a signature' },
  'not-json': { files: { 'receipt.json': 'this is not a receipt' }, reason: 'invalid JSON' },
  'nothing-recognisable': { files: { 'notes.txt': 'hello' }, reason: 'nothing here is a receipt, a chain or a BLU4 object, so nothing was checked' },
  'blu4-without-trust-file': { files: { 'observation-edge.json': readFileSync(join(blu4Dir, 'valid', 'observation-edge.json')) }, reason: 'observation-edge.json: ' + BLU4_NO_TRUST, noBuiltin: true },
  'blu4-with-only-a-receipt-key': { files: { 'capability.json': readFileSync(join(blu4Dir, 'valid', 'capability.json')), 'fixture-a.pem': keyA }, reason: 'capability.json: ' + BLU4_NO_TRUST, noBuiltin: true },
  'catalog-with-no-key': { files: { 'catalog-g1.json': readFileSync(join(catalogDir, 'valid', 'catalog-g1.json')) }, reason: 'catalog-g1.json: ' + CATALOG_REFUSED, noBuiltin: true },
  'catalog-with-its-trust-file': { files: { 'catalog-g1.json': readFileSync(join(catalogDir, 'valid', 'catalog-g1.json')), 'trust.json': readFileSync(join(catalogDir, 'trust.json')) }, reason: 'catalog-g1.json: ' + CATALOG_REFUSED, noBuiltin: true },
  'private-key': { files: { 'secret.pem': '-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIA==\n-----END PRIVATE KEY-----\n' }, reason: 'secret.pem: this is a private key; the page never reads private keys, so nothing was checked with it' },
};

// ---------- helpers ----------

const tmp = mkdtempSync(join(tmpdir(), 'predator-verify-web-'));
function writeFiles(name, files) {
  const dir = join(tmp, name);
  const paths = [];
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel);
    spawnSync('mkdir', ['-p', dirname(full)]);
    writeFileSync(full, content);
    paths.push(full);
  }
  return paths;
}

async function open(browser, url, record) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('request', r => record.requests.push(r.url()));
  page.on('console', m => { if (m.type() === 'error') record.errors.push(m.text()); });
  page.on('pageerror', e => record.errors.push(String(e)));
  await page.goto(url);
  await page.waitForFunction(() => document.body.dataset.ready === 'yes', null, { timeout: 20000 });
  return { context, page };
}

async function verdictOf(page) {
  await page.waitForSelector('#result:not([hidden])');
  return page.evaluate(() => ({
    word: document.querySelector('#result .word')?.textContent ?? '',
    reason: document.querySelector('#result .reason')?.textContent ?? '',
    timing: document.querySelector('#result .timing')?.textContent ?? '',
    cls: document.getElementById('result').className,
    text: document.getElementById('result').innerText,
  }));
}

async function dropFiles(page, paths) {
  await page.setInputFiles('#files', paths);
  return page.waitForFunction(() => document.querySelector('#result .word, #result.wait'), null, { timeout: 20000 });
}

// ---------- the run ----------

const results = { page_sha256: createHash('sha256').update(readFileSync(PAGE)).digest('hex'), browsers: {} };
let failures = 0;
const check = async (label, fn) => {
  try {
    await fn();
    console.log('ok   ' + label);
  } catch (error) {
    failures += 1;
    console.log('FAIL ' + label + '\n     ' + String(error.message).split('\n').join('\n     '));
  }
};

// A local server that serves the page once and counts every request anything sends it.
const hits = [];
const server = createServer((req, res) => {
  hits.push(req.method + ' ' + req.url);
  if (req.url === '/predator-verify.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(readFileSync(PAGE));
  } else {
    res.writeHead(404);
    res.end();
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;

for (const name of browsers) {
  let browser;
  try {
    browser = await engines[name]();
  } catch (error) {
    failures += 1;
    console.log('FAIL ' + name + ': cannot launch (' + String(error.message).split('\n')[0] + ')');
    continue;
  }
  const out = { version: browser.version() };
  results.browsers[name] = out;
  console.log('# ' + name + ' ' + out.version);
  const fileUrl = pathToFileURL(PAGE).href;
  const record = { requests: [], errors: [] };
  const { context, page } = await open(browser, fileUrl, record);

  await check(name + ': 56 fixture cases match the recorded output', async () => {
    const bad = [];
    for (const c of cases) {
      const r = await page.evaluate(([argv, files]) => window.predatorVerify.run(argv, files), [c.argv, fixtureFiles]);
      if (r.code !== c.exit || JSON.stringify(r.out) !== JSON.stringify(c.out)) bad.push(c.name + ': ' + JSON.stringify(r));
    }
    out.fixtures = cases.length - bad.length + '/' + cases.length;
    assert.deepEqual(bad, []);
  });

  await check(name + ': 17 BLU4 runs print exactly what the Python shell prints', async () => {
    const bad = [];
    for (const r of blu4Runs) {
      const got = await page.evaluate(([argv, files]) => window.predatorVerify.run(argv, files), [r.argv, blu4Files]);
      const stdout = got.out.join('\n') + '\n';
      if (got.code !== r.expected.code || stdout !== r.expected.stdout) bad.push(r.name + '\n' + stdout + '---\n' + r.expected.stdout);
    }
    out.blu4 = blu4Runs.length - bad.length + '/' + blu4Runs.length;
    assert.deepEqual(bad, []);
  });

  await check(name + ': the embedded self-test passes from its button', async () => {
    await page.click('summary >> text=Can I trust this page?');
    await page.click('#selftest');
    await page.waitForFunction(() => /Verdict (PASS|FAIL)/.test(document.getElementById('selftest-out').textContent));
    const text = await page.textContent('#selftest-out');
    assert.match(text, /Fixtures 56\/56\nBLU4 runs 17\/17\n.*\nVerdict PASS/);
  });

  // Unknown types, each in a fresh page so nothing carries over.
  for (const [label, u] of Object.entries(UNKNOWN)) {
    await check(name + ': refused, never a pass: ' + label, async () => {
      const s = await open(browser, fileUrl, record);
      await dropFiles(s.page, writeFiles(name + '-' + label, u.files));
      const v = await verdictOf(s.page);
      assert.equal(v.word, 'FAIL', JSON.stringify(v));
      assert.ok(v.cls.includes('fail') && !v.cls.includes('pass'));
      assert.equal(v.reason, u.reason);
      assert.ok(!/\bPASS\b/.test(v.text.replace(/A PASS means[\s\S]*$/, '')), 'the word PASS appears: ' + v.text);
      if (u.noBuiltin) assert.ok(!v.text.includes('(built-in)') && !v.text.includes('built into this page:'), 'the built-in key was used: ' + v.text);
      await s.context.close();
    });
  }

  await check(name + ': a chain dropped out of order is checked in seq order', async () => {
    const s = await open(browser, fileUrl, record);
    const files = {};
    for (const f of ['chain/link-2.json', 'chain/link-0.json', 'chain/link-1.json', 'keys/trusted.json']) {
      files[f.split('/')[1]] = readFileSync(join(fixtureSet, f));
    }
    await dropFiles(s.page, writeFiles(name + '-chain', files));
    const v = await verdictOf(s.page);
    assert.equal(v.word, 'PASS', v.text);
    assert.match(v.text, /Chain PASS \| "fixture-chain-1" \| 3 links/);
    assert.equal(v.reason, 'under your key fixture-a ' + FIXTURE_A_FP + ' from trusted.json');
    await s.context.close();
  });

  await check(name + ': the BLU4 end-to-end chain passes when dropped with its trust file', async () => {
    const s = await open(browser, fileUrl, record);
    const e2e = join(repo, 'docs', 'research', 'blu4-contract-v1-e2e');
    const files = { 'trust.json': readFileSync(join(e2e, 'trust.json')), 'run.json': readFileSync(join(e2e, 'run.json')) };
    for (const f of readdirSync(join(e2e, 'chain')).reverse()) files[f] = readFileSync(join(e2e, 'chain', f));
    await dropFiles(s.page, writeFiles(name + '-e2e', files));
    const v = await verdictOf(s.page);
    assert.equal(v.word, 'PASS', v.text);
    assert.match(v.text, /Verdict PASS \(BLU4/);
    assert.match(v.text, /ed25519\+ml-dsa-65/);
    assert.equal(v.reason, 'under the signers named in your trust.json');
    await s.context.close();
  });

  await check(name + ': a folder holding docs/research is checked like predator-verify repo', async () => {
    const s = await open(browser, fileUrl, record);
    await s.page.setInputFiles('#folder', join(fixtureSet, 'repo-good'));
    let v = await verdictOf(s.page);
    assert.equal(v.word, 'FAIL', v.text);
    await s.page.click('#accept-legacy');
    await s.page.waitForFunction(() => document.querySelector('#result .word')?.textContent === 'PASS');
    v = await verdictOf(s.page);
    assert.match(v.text, /Repo PASS \| 3 verified, 0 failed, 2 skipped/);
    assert.match(v.reason, /^under [^;]* from repo-good\/docs\/research\/trusted-keys\.json in your folder$/);
    assert.ok(!v.reason.includes('published in this page'), v.reason);
    await s.context.close();
  });

  await check(name + ': first-time flow on the published ATL4S receipt reaches a verdict', async () => {
    const s = await open(browser, fileUrl, record);
    const started = Date.now();
    await dropFiles(s.page, [join(evidence, 'apply.json'), join(evidence, 'client-public.pem')]);
    let v = await verdictOf(s.page);
    assert.equal(v.word, 'FAIL');
    assert.match(v.text, /older Ed25519 receipt/);
    await s.page.click('#accept-legacy');
    await s.page.waitForFunction(() => document.querySelector('#result .word')?.textContent === 'PASS');
    v = await verdictOf(s.page);
    out.first_time = { scripted_ms: Date.now() - started, page_says: v.timing };
    assert.match(v.text, /apply\.json PASS \| atlas\.delivery-client-receipt\/v1 \| legacy-ed25519 \| key trusted-key/);
    assert.equal(v.reason, UNDER_DROPPED_PEM);
    assert.ok(!v.text.includes('You did not drop a key'), v.text);
    await s.context.close();
  });

  await check(name + ': with no key dropped the page uses the published key and says so', async () => {
    const s = await open(browser, fileUrl, record);
    await s.page.check('#legacy');
    await dropFiles(s.page, [join(evidence, 'rollback.json')]);
    const v = await verdictOf(s.page);
    assert.equal(v.word, 'PASS', v.text);
    assert.match(v.text, /Trusted file \(built-in\)\/trusted-keys\.json \(1 key\)/);
    assert.match(v.text, /You did not drop a key, so this PASS rests on the key built into this page/);
    assert.equal(v.reason, UNDER_BUILTIN);
    assert.equal(await s.page.textContent('#result .verdict'), 'PASS' + UNDER_BUILTIN);
    await s.context.close();
  });

  await check(name + ': a receipt with no key passes under the built-in key while a BLU4 object beside it is refused', async () => {
    const s = await open(browser, fileUrl, record);
    await s.page.check('#legacy');
    await dropFiles(s.page, writeFiles(name + '-mixed', {
      'rollback.json': readFileSync(join(evidence, 'rollback.json')),
      'hold.json': readFileSync(join(blu4Dir, 'valid', 'hold.json')),
    }));
    const v = await verdictOf(s.page);
    assert.equal(v.word, 'FAIL', v.text);
    assert.equal(v.reason, 'hold.json: ' + BLU4_NO_TRUST);
    assert.match(v.text, /rollback\.json PASS \| atlas\.delivery-client-receipt\/v1 \| legacy-ed25519 \| key atl4s-demo-client/);
    assert.ok(!/predator-verify blu4/.test(v.text), 'a BLU4 run was made: ' + v.text);
    assert.match(v.text, /You did not drop a key, so the page checked against the key built into this page/);
    await s.context.close();
  });

  await check(name + ': no console errors', async () => assert.deepEqual(record.errors, []));

  await check(name + ': zero network requests from the page over file://', async () => {
    const others = record.requests.filter(u => u !== fileUrl);
    out.file_requests = record.requests.length;
    assert.deepEqual(others, []);
  });
  await context.close();

  await check(name + ': served over http, the page asks for nothing but itself, and the CSP blocks every attempt', async () => {
    hits.length = 0;
    const r = { requests: [], errors: [] };
    const s = await open(browser, origin + '/predator-verify.html', r);
    await dropFiles(s.page, [join(evidence, 'apply.json'), join(evidence, 'client-public.pem')]);
    await verdictOf(s.page);
    const blocked = await s.page.evaluate(async probe => {
      const violations = [];
      document.addEventListener('securitypolicyviolation', e => violations.push(e.effectiveDirective));
      const attempts = [];
      attempts.push(fetch(probe + '/fetch').then(() => 'fetched', () => 'refused'));
      const img = new Image();
      img.src = probe + '/img';
      const s = document.createElement('script');
      s.src = probe + '/script';
      document.body.append(s);
      const f = document.createElement('iframe');
      f.src = probe + '/frame';
      document.body.append(f);
      try { new WebSocket(probe.replace('http', 'ws') + '/ws'); } catch { /* refused */ }
      try { new EventSource(probe + '/sse'); } catch { /* refused */ }
      try { navigator.sendBeacon(probe + '/beacon', 'x'); } catch { /* refused */ }
      const results = await Promise.all(attempts);
      await new Promise(resolve => setTimeout(resolve, 1500));
      return { results, violations };
    }, origin);
    assert.deepEqual(blocked.results, ['refused']);
    assert.ok(blocked.violations.length >= 4, 'CSP reported ' + JSON.stringify(blocked.violations));
    out.http_server_hits = [...hits];
    assert.deepEqual(hits, ['GET /predator-verify.html']);
    await s.context.close();
  });

  await browser.close();
}

server.close();
rmSync(tmp, { recursive: true, force: true });
if (report) writeFileSync(report, JSON.stringify(results, null, 2) + '\n');
console.log(JSON.stringify(results, null, 2));
console.log(failures ? failures + ' failure(s)' : 'all checks passed in ' + Object.keys(results.browsers).join(', '));
process.exitCode = failures ? 1 : 0;
