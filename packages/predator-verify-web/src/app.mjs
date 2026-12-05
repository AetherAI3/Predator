// SPDX-License-Identifier: MIT
// The page around the core: read what the reader dropped, decide which predator-verify command
// that is, run it, and say PASS or FAIL with the reason. build.mjs inlines this after core.mjs and
// the vendored ML-DSA-65 bundle, inside one function, so the names below are the core's.
/* global BUILD, DATA, PredatorMlDsa, run, memoryFs, setCrypto, normalizePath, sha256hex, bytesToHex,
   compareCodePoints, looksLikeEnvelope, TRUST_SCHEMA, BLU4_TRUST, LEGACY_REASON */

const BUILTIN = '(built-in)/trusted-keys.json';
const MAX_FILE = 4 * 1024 * 1024;
// ATL4S catalogs are checked by `predator-verify catalog`, which this page does not port. They are recognised so
// they are refused with that reason, instead of being run as a receipt against the built-in key.
const CATALOG = 'atlas.delivery-catalog/v1';
const CATALOG_TRUST = 'atlas.delivery-catalog-trust/v1';
const $ = id => document.getElementById(id);

function fromBase64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

const decodeMap = map => Object.fromEntries(Object.entries(map).map(([k, v]) => [k, fromBase64(v)]));

// ---------- what is this file? ----------

function classify(path, bytes) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { kind: 'other' };
  }
  const head = text.trimStart();
  if (head.startsWith('-----BEGIN PUBLIC KEY-----')) return { kind: 'pem' };
  if (/^-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(head) || /PRIVATE KEY-----/.test(text)) return { kind: 'private' };
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    // Not JSON: if it is named like a receipt, the verifier gets it and refuses it with a reason.
    return /\.json$/i.test(path) ? { kind: 'receipt' } : { kind: 'other' };
  }
  const obj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
  if (!obj(v)) return { kind: 'other' };
  if (v.schema === TRUST_SCHEMA) return { kind: 'trusted' };
  if (v.schema === BLU4_TRUST) return { kind: 'blu4trust' };
  if (v.schema === CATALOG_TRUST) return { kind: 'catalogtrust' };
  if (obj(v.statement) && typeof v.statement.schema === 'string' && v.statement.schema.startsWith('blu4.')) {
    return { kind: 'blu4', statement: v.statement };
  }
  if (obj(v.statement) && v.statement.schema === CATALOG) return { kind: 'catalog' };
  if (obj(v.statement) && obj(v.signatures)) return { kind: 'receipt' };
  if (looksLikeEnvelope(v)) {
    return { kind: obj(v.statement) && v.statement.schema === 'predator.chain-link/v1' ? 'link' : 'receipt',
      statement: v.statement };
  }
  // Anything with a statement, a signature or an alg is trying to be a receipt; let the verifier refuse it.
  if ('statement' in v || 'signature' in v || 'signatures' in v || 'alg' in v) return { kind: 'receipt' };
  return { kind: 'other' };
}

// ---------- which command is this drop? ----------

const byName = (a, b) => compareCodePoints(a.path, b.path);

async function orderBlu4(items) {
  // Oldest first: an object goes after its parent, its evidence and its capability.
  const digests = new Map();
  for (const it of items) digests.set('sha256:' + await sha256hex(it.bytes), it);
  const deps = it => {
    const s = it.statement || {};
    const named = [s.parent, s.capability, ...(Array.isArray(s.evidence) ? s.evidence : [])];
    return named.filter(d => typeof d === 'string' && digests.has(d) && digests.get(d) !== it).map(d => digests.get(d));
  };
  const done = new Set();
  const out = [];
  const pending = [...items].sort(byName);
  while (out.length < items.length) {
    const next = pending.find(it => !done.has(it) && deps(it).every(d => done.has(d))) ||
      pending.find(it => !done.has(it));
    done.add(next);
    out.push(next);
  }
  return out;
}

function trustArgs(keys, legacy) {
  const args = [];
  if (keys.length === 1) args.push(keys[0].kind === 'pem' ? '--trusted-key' : '--trusted', keys[0].path);
  else args.push('--trusted', BUILTIN);
  if (legacy) args.push('--legacy-ed25519');
  return args;
}

async function plan(items, { legacy }) {
  const runs = [];
  const notes = [];
  const fail = (path, reason) => notes.push({ path, reason, fail: true });
  const skip = (path, reason) => notes.push({ path, reason, fail: false });

  for (const it of items.filter(i => i.kind === 'private')) {
    fail(it.path, 'this is a private key; the page never reads private keys, so nothing was checked with it');
  }
  for (const it of items.filter(i => i.kind === 'toolarge')) skip(it.path, 'larger than 4 MB, not read');
  const keys = items.filter(i => i.kind === 'pem' || i.kind === 'trusted');

  const repoItem = items.find(i => /(^|\/)docs\/research\//.test(i.path));
  if (repoItem) {
    const root = repoItem.path.slice(0, repoItem.path.search(/(^|\/)docs\/research\//)) || '.';
    const outside = keys.filter(k => !/(^|\/)docs\/research\//.test(k.path));
    if (outside.length > 1) {
      fail('(keys)', 'drop one key file (a .pem or a trusted-keys.json), not ' + outside.length);
      return { runs, notes };
    }
    const argv = ['repo', root];
    if (outside.length === 1) argv.push(outside[0].kind === 'pem' ? '--trusted-key' : '--trusted', outside[0].path);
    if (legacy) argv.push('--legacy-ed25519');
    runs.push({ title: 'Repository ' + root, argv });
    for (const it of items) {
      if (!/(^|\/)docs\/research\//.test(it.path) && !outside.includes(it) && it.kind !== 'private') {
        skip(it.path, 'outside docs/research, not checked');
      }
    }
    return { runs, notes };
  }

  const blu4 = items.filter(i => i.kind === 'blu4');
  const blu4Trust = items.filter(i => i.kind === 'blu4trust');
  if (blu4.length) {
    if (blu4Trust.length !== 1) {
      const why = blu4Trust.length ? 'drop one blu4.trust/v1 file, not ' + blu4Trust.length
        : 'BLU4 objects need the blu4.trust/v1 file that names their signers; the key built into this page is ' +
          'for receipts only, so drop the trust file with them';
      for (const it of blu4) fail(it.path, why);
    } else {
      const ordered = await orderBlu4(blu4);
      runs.push({ title: 'BLU4 ' + (ordered.length === 1 ? 'object' : 'chain of ' + ordered.length),
        argv: ['blu4', '--trust', blu4Trust[0].path, ...ordered.map(i => i.path)] });
    }
  } else {
    for (const it of blu4Trust) skip(it.path, 'BLU4 trust file, but no BLU4 objects were dropped');
  }

  const receipts = items.filter(i => i.kind === 'receipt' || i.kind === 'link');
  if (receipts.length) {
    if (keys.length > 1) {
      for (const it of receipts) fail(it.path, 'drop one key file (a .pem or a trusted-keys.json), not ' + keys.length);
    } else {
      const trust = trustArgs(keys, legacy);
      const links = receipts.filter(i => i.kind === 'link');
      if (links.length >= 2 && links.length === receipts.length) {
        const seq = i => (Number.isSafeInteger(i.statement.seq) ? i.statement.seq : Infinity);
        const ordered = [...links].sort((a, b) => seq(a) - seq(b) || byName(a, b));
        runs.push({ title: 'Chain of ' + ordered.length + ' links', argv: ['chain', ...ordered.map(i => i.path), ...trust] });
      } else {
        for (const it of [...receipts].sort(byName)) runs.push({ title: 'Receipt ' + it.path, argv: ['receipt', it.path, ...trust] });
      }
    }
  } else if (!blu4.length) {
    for (const k of keys) notes.push({ path: k.path, reason: 'a key; now drop the receipt or chain it should check', key: true });
  }

  for (const it of items.filter(i => i.kind === 'catalog')) {
    fail(it.path, 'an ATL4S catalog; this page does not check catalogs, and the key built into it is for receipts ' +
      'only. Run: predator-verify catalog ' + shellQuote(it.path) + ' --trust <catalog trust file>');
  }
  for (const it of items.filter(i => i.kind === 'catalogtrust')) {
    skip(it.path, 'an ATL4S catalog trust file; this page does not check catalogs');
  }
  for (const it of items.filter(i => i.kind === 'other')) skip(it.path, 'not a receipt, chain link, BLU4 object or key; not checked');
  // The built-in key vouches for receipts and chain links, nothing else.
  if (runs.some(r => r.argv.includes(BUILTIN) && r.argv[0] !== 'receipt' && r.argv[0] !== 'chain')) {
    throw new Error('the built-in key reached a ' + runs.find(r => r.argv.includes(BUILTIN)).argv[0] + ' run');
  }
  return { runs, notes };
}

// ---------- running and showing ----------

function reasonOf(result) {
  for (const line of result.out) {
    const m = / FAIL \| (.*)$/.exec(line);
    if (m) return m[1];
  }
  const v = result.out.find(l => l.startsWith('Verdict FAIL ('));
  if (v) return v.slice('Verdict FAIL ('.length, -1);
  return (result.err && result.err[0]) || 'the check did not pass';
}

function shellQuote(arg) {
  return /^[A-Za-z0-9_./@:=+-]+$/.test(arg) ? arg : "'" + arg.replace(/'/g, "'\\''") + "'";
}

function commandLine(argv) {
  return 'predator-verify ' + argv.map(a => (a === BUILTIN ? 'docs/research/trusted-keys.json' : a)).map(shellQuote).join(' ');
}

// What a PASS rests on, read from the run itself: the keys its PASS lines name, and where they came from. A PASS under
// the key built into this page must never read like a PASS under a key the reader chose.
function keysUsed(result) {
  const seen = new Map();
  for (const line of result.out) {
    const m = / PASS \| .* \| key (.+) (sha256:[0-9a-f]{64})$/.exec(line);
    if (m) seen.set(m[2], m[1]);
  }
  return [...seen].map(([fingerprint, name]) => ({ name, fingerprint }));
}

function basisOf(r) {
  const argv = r.argv;
  const named = keys => keys.map(k => k.name + ' ' + k.fingerprint).join(', ');
  const used = keysUsed(r.result);
  if (argv[0] === 'blu4') return 'the signers named in your ' + argv[argv.indexOf('--trust') + 1];
  if (argv.includes(BUILTIN)) return 'the key published in this page: ' + named(used);
  const pem = argv.indexOf('--trusted-key');
  if (pem >= 0) return 'your key ' + argv[pem + 1] + ' ' + used.map(k => k.fingerprint).join(', ');
  const file = argv.indexOf('--trusted');
  if (file >= 0) return 'your key ' + named(used) + ' from ' + argv[file + 1];
  // `repo` with no key dropped trusts the dropped folder's own docs/research/trusted-keys.json, never the page's.
  return named(used) + ' from ' + (argv[1] === '.' ? '' : argv[1] + '/') + 'docs/research/trusted-keys.json in your folder';
}

function passReason(results) {
  return 'under ' + [...new Set(results.map(basisOf))].join('; ');
}

const state = { items: [], legacy: false, busy: false };

async function check() {
  if (!state.items.length) return;
  const files = {};
  for (const it of state.items) if (it.bytes) files[it.path] = it.bytes;
  files[BUILTIN] = fromBase64(DATA.publishedKeys);
  const fs = memoryFs(files);
  const { runs, notes } = await plan(state.items, { legacy: state.legacy });
  const results = [];
  for (const r of runs) results.push({ ...r, result: await run(r.argv, { fs }) });
  show(results, notes);
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(results, notes) {
  const seconds = (performance.now() / 1000).toFixed(1);
  const failedRun = results.find(r => r.result.code !== 0);
  const failedNote = notes.find(n => n.fail);
  const pass = results.length > 0 && !failedRun && !failedNote;
  const box = $('result');
  box.replaceChildren();
  if (!results.length && !failedNote && notes.some(n => n.key)) {
    box.className = 'result wait';
    box.append(el('p', 'reason', 'Got the key. Now drop the receipt, chain or folder it should check, together with the key.'));
    box.hidden = false;
    return;
  }
  box.className = 'result ' + (pass ? 'pass' : 'fail');

  const head = el('div', 'verdict');
  head.append(el('span', 'word', pass ? 'PASS' : 'FAIL'));
  let reason;
  if (pass) {
    reason = passReason(results);
  } else if (failedRun) {
    reason = reasonOf(failedRun.result);
    if (reason === LEGACY_REASON && !state.legacy) reason = 'older Ed25519 receipt with no algorithm label, not accepted unless you allow it';
  } else if (failedNote) {
    reason = failedNote.path + ': ' + failedNote.reason;
  } else {
    reason = 'nothing here is a receipt, a chain or a BLU4 object, so nothing was checked';
  }
  head.append(el('span', 'reason', reason));
  box.append(head);
  box.append(el('p', 'timing', 'Verdict ' + seconds + ' s after this page was opened.'));

  if (failedRun && reasonOf(failedRun.result) === LEGACY_REASON && !state.legacy) {
    const p = el('p', 'hint', 'This is an older Ed25519 receipt with no algorithm label (the published ATL4S ' +
      'receipts are like this). The command-line verifier needs --legacy-ed25519 to accept one; so does this page.');
    const b = el('button', 'act', 'Accept legacy Ed25519 and check again');
    b.id = 'accept-legacy';
    b.addEventListener('click', () => {
      $('legacy').checked = true;
      state.legacy = true;
      check();
    });
    p.append(' ', b);
    box.append(p);
  }
  if (results.some(r => r.argv.includes(BUILTIN))) {
    box.append(el('p', 'hint', 'You did not drop a key, so ' + (pass ? 'this PASS rests on' : 'the page checked against') +
      ' the key built into this page: the one the Predator repository publishes in docs/research/trusted-keys.json (' +
      DATA.publishedKeyNames + '). That is not a key you chose. It is used for receipts only, never for BLU4 objects ' +
      'or catalogs. Drop your own .pem or trusted-keys file to check under your key.'));
  }

  for (const r of results) {
    const block = el('div', 'run');
    block.append(el('h3', '', r.title));
    block.append(el('pre', 'lines', [...r.result.out, ...(r.result.err || [])].join('\n')));
    const cmd = el('p', 'cmd');
    cmd.append('Same check on the command line: ', el('code', '', commandLine(r.argv)));
    block.append(cmd);
    box.append(block);
  }
  if (notes.length) {
    const block = el('div', 'run');
    block.append(el('h3', '', 'Other files'));
    block.append(el('pre', 'lines', notes.map(n => n.path + (n.fail ? ' FAIL | ' : ' SKIP | ') + n.reason).join('\n')));
    box.append(block);
  }
  box.append(el('p', 'note', 'A PASS means the signatures and chain links verify under the keys you trust. ' +
    'It says nothing about what the receipt describes: not severity, not exploitability, not an advantage.'));
  box.hidden = false;
  box.focus();
}

async function readEntry(entry, acc) {
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    acc.push({ path: normalizePath(entry.fullPath), file });
  } else if (entry.isDirectory) {
    const reader = entry.createReader();
    for (;;) {
      const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
      if (!batch.length) break;
      for (const e of batch) await readEntry(e, acc);
    }
  }
}

async function load(fileRecords) {
  const items = [];
  const taken = new Set();
  for (const { path, file } of fileRecords) {
    let p = normalizePath(path) || file.name;
    for (let n = 2; taken.has(p); n += 1) p = normalizePath(path) + ' (' + n + ')';
    taken.add(p);
    if (file.size > MAX_FILE) {
      items.push({ path: p, kind: 'toolarge' });
      continue;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const c = classify(p, bytes);
    // A private key is never kept, not even in memory for this check.
    items.push(c.kind === 'private' ? { path: p, kind: 'private' } : { path: p, bytes, ...c });
  }
  state.items = items;
  $('dropped').textContent = items.length === 1 ? '1 file: ' + items[0].path : items.length + ' files';
  await check();
}

// ---------- self-test: the shells' fixture set and the BLU4 vectors, run in this page ----------

async function selfTest() {
  const out = [];
  let ok = 0;
  const fs = memoryFs(decodeMap(DATA.fixtures));
  const { cases } = JSON.parse(new TextDecoder().decode(fromBase64(DATA.fixtures['cases.json'])));
  for (const c of cases) {
    const r = await run(c.argv, { fs });
    const same = r.code === c.exit && r.out.length === c.out.length && r.out.every((l, i) => l === c.out[i]);
    if (same) ok += 1;
    out.push((same ? 'ok ' : 'MISMATCH ') + c.name);
  }
  let blu4ok = 0;
  const bfs = memoryFs(decodeMap(DATA.blu4.files));
  for (const b of DATA.blu4.runs) {
    const r = await run(['blu4', '--trust', 'trust.json', ...b.files], { fs: bfs });
    const lines = r.out;
    const same = r.code === b.code && (b.code === 0 || (lines.length >= 2 && lines[lines.length - 2].endsWith(' FAIL | ' + b.reason)));
    if (same) blu4ok += 1;
    out.push((same ? 'ok ' : 'MISMATCH ') + 'blu4 ' + b.name);
  }
  const pass = ok === cases.length && blu4ok === DATA.blu4.runs.length;
  out.push('Fixtures ' + ok + '/' + cases.length);
  out.push('BLU4 runs ' + blu4ok + '/' + DATA.blu4.runs.length);
  out.push('Built from AetherAi4/Predator ' + BUILD.commit);
  out.push(pass ? 'Verdict PASS (fixture self-test)' : 'Verdict FAIL');
  return { pass, out, fixtures: [ok, cases.length], blu4: [blu4ok, DATA.blu4.runs.length] };
}

// ---------- start ----------

async function ed25519Works() {
  try {
    const der = fromBase64('MCowBQYDK2VwAyEAP9ya4Yf/ko8sXuVIcCh+EvFvdcsXSXzT6cp2K6a/rz0=');
    await crypto.subtle.importKey('spki', der, { name: 'Ed25519' }, false, ['verify']);
    return true;
  } catch {
    return false;
  }
}

async function start() {
  setCrypto({ subtle: crypto.subtle, mlDsa65: PredatorMlDsa.ml_dsa65 });
  $('build').textContent = BUILD.commit;
  $('mldsa').textContent = BUILD.mlDsa;
  // A hook for the page's own headless tests, which drive it with no network either.
  window.predatorVerify = {
    run: (argv, files) => run(argv, { fs: memoryFs(decodeMap(files)) }),
    selfTest,
    build: BUILD,
  };
  if (!globalThis.crypto || !crypto.subtle || !(await ed25519Works())) {
    $('unsupported').hidden = false;
    $('drop').hidden = true;
    document.body.dataset.ready = 'unsupported';
    return;
  }
  const zone = $('drop');
  zone.addEventListener('dragover', e => {
    e.preventDefault();
    zone.classList.add('over');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', async e => {
    e.preventDefault();
    zone.classList.remove('over');
    const records = [];
    const entries = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    if (entries.length) {
      for (const entry of entries) await readEntry(entry, records);
    } else {
      for (const f of e.dataTransfer.files) records.push({ path: f.name, file: f });
    }
    await load(records);
  });
  // Dropping a file anywhere else must not make the browser open it in place of the page.
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => e.preventDefault());
  for (const id of ['files', 'folder']) {
    $(id).addEventListener('change', async e => {
      const records = [...e.target.files].map(f => ({ path: f.webkitRelativePath || f.name, file: f }));
      e.target.value = '';
      await load(records);
    });
  }
  $('legacy').addEventListener('change', e => {
    state.legacy = e.target.checked;
    check();
  });
  $('selftest').addEventListener('click', async () => {
    const box = $('selftest-out');
    box.hidden = false;
    box.textContent = 'Running…';
    const r = await selfTest();
    box.textContent = r.out.slice(-4).join('\n');
    box.className = 'lines ' + (r.pass ? 'pass' : 'fail');
  });
  document.body.dataset.ready = 'yes';
}

start();
