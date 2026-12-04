#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// predator-verify core (Node shell). The Python core in tools/verify_core/ must
// produce byte-identical output on the shared fixture set in
// tools/verify-fixtures/. Change both together; see tools/verify-core/SPEC.md.
// No network code lives in this file. Nothing here fetches anything, ever.
import { createHash, createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { lstatSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CORE_VERSION = '0.1.0';

// The single-file build replaces the line between these markers with the
// vendored fixture set and vendor record. Leave the null line exactly as is.
// @@EMBED-BEGIN
const EMBEDDED = null;
// @@EMBED-END

const MAX_DEPTH = 64;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const SIG_HEX = /^[0-9a-fA-F]{128}$/;
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const P = (1n << 255n) - 19n;
const L = (1n << 252n) + 27742317777372353535851937790883648493n;
const LEGACY = 'legacy-ed25519';
const ALG = 'ed25519';
const ATLAS_SCHEMA = 'atlas.delivery-client-receipt/v1';
const LINK_SCHEMA = 'predator.chain-link/v1';
const TRUST_SCHEMA = 'predator.trusted-keys/v1';
const PASS_NOTE = 'Verdict PASS (integrity only: signatures and chain links verify under the trusted keys)';

export const USAGE = [
  'predator-verify ' + CORE_VERSION,
  'Usage:',
  '  predator-verify receipt <file> (--trusted-key PEM | --trusted JSON) [--legacy-ed25519]',
  '  predator-verify chain <files...> (--trusted-key PEM | --trusted JSON) [--legacy-ed25519]',
  '  predator-verify repo [path] [--staged] [--trusted-key PEM | --trusted JSON] [--legacy-ed25519]',
  '  predator-verify fixtures',
  'Every command also accepts --offline, which asserts what is always true: no network access.',
  'Exit 0 only when every check passes. 1 means a check failed. 2 means the command was malformed.',
  'PASS means signature and chain integrity under the keys you trust.',
  'It is not a claim about severity, exploitability or advantage.',
];

// ---------- small helpers ----------

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonempty = v => typeof v === 'string' && v.length > 0;
const isDigest = v => typeof v === 'string' && DIGEST.test(v);
const isSafeInt = v => Number.isSafeInteger(v);
const sha256hex = bytes => createHash('sha256').update(bytes).digest('hex');

export function compareCodePoints(left, right) {
  const a = Array.from(left);
  const b = Array.from(right);
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    if (a[i] !== b[i]) return a[i].codePointAt(0) - b[i].codePointAt(0);
  }
  return a.length - b.length;
}

export function quote(value) {
  return JSON.stringify(value).replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (isObject(value)) {
    return '{' + Object.keys(value).sort(compareCodePoints)
      .map(k => quote(k) + ':' + canonicalJson(value[k])).join(',') + '}';
  }
  return quote(value);
}

class Refusal extends Error {}
const refuse = reason => { throw new Refusal(reason); };

// ---------- strict JSON ----------

function decodeUtf8(bytes) {
  try {
    // ignoreBOM keeps a leading BOM in the text, so JSON parsing refuses it
    // the same way the Python shell does.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return refuse('file is not valid UTF-8');
  }
}

function checkDepth(text) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (const ch of text) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
    } else if (ch === '{' || ch === '[') {
      depth += 1;
      if (depth > MAX_DEPTH) refuse('JSON nesting too deep');
    } else if (ch === '}' || ch === ']') {
      depth -= 1;
    }
  }
}

function parseLoose(text) {
  checkDepth(text);
  try {
    return JSON.parse(text);
  } catch {
    return refuse('invalid JSON');
  }
}

// JSON.parse keeps the last of duplicate members and collapses 1 and 1.0.
// Scan the source tokens so a signed value means exactly one thing.
const TOKEN = /"(?:[^"\\\n]|\\.)*"|[{}[\]]|-?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/g;
const MEMBER_SEP = /[ \t\r\n]*:/y;

export function parseStrict(text) {
  const value = parseLoose(text);
  const containers = [];
  for (const token of text.matchAll(TOKEN)) {
    const raw = token[0];
    switch (raw[0]) {
      case '{': containers.push(new Set()); break;
      case '[': containers.push(null); break;
      case '}': case ']': containers.pop(); break;
      case '"': {
        MEMBER_SEP.lastIndex = token.index + raw.length;
        if (!MEMBER_SEP.test(text)) break;
        const members = containers.at(-1);
        const key = JSON.parse(raw);
        if (members.has(key)) refuse('duplicate JSON object key');
        members.add(key);
        break;
      }
      default:
        if (!/^-?[0-9]+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
          refuse('JSON numbers must be safe integers');
        }
    }
  }
  return value;
}

// ---------- keys ----------

function edPointBytesCanonical(bytes32) {
  // y (low 255 bits, little endian) must be below p, as RFC 8032 requires.
  let y = 0n;
  for (let i = 31; i >= 0; i -= 1) y = (y << 8n) | BigInt(i === 31 ? bytes32[i] & 0x7f : bytes32[i]);
  return y < P;
}

function scalarBelowOrder(bytes32) {
  let s = 0n;
  for (let i = 31; i >= 0; i -= 1) s = (s << 8n) | BigInt(bytes32[i]);
  return s < L;
}

export function keyFromPem(text) {
  const m = /^-----BEGIN PUBLIC KEY-----\r?\n([0-9A-Za-z+/=\r\n]+?)\r?\n-----END PUBLIC KEY-----[\r\n]*$/.exec(text);
  if (!m) refuse('trusted key is not an Ed25519 public key PEM');
  const b64 = m[1].replace(/[\r\n]/g, '');
  if (b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) {
    refuse('trusted key is not an Ed25519 public key PEM');
  }
  const der = Buffer.from(b64, 'base64');
  if (der.length !== 44 || !der.subarray(0, 12).equals(SPKI_PREFIX)) {
    refuse('trusted key is not an Ed25519 public key PEM');
  }
  if (!edPointBytesCanonical(der.subarray(12))) refuse('trusted key is not a canonical Ed25519 point');
  return {
    der,
    raw: der.subarray(12),
    fingerprint: 'sha256:' + sha256hex(der),
    key: createPublicKey({ key: der, format: 'der', type: 'spki' }),
  };
}

function readBytes(path, what) {
  try {
    return readFileSync(path);
  } catch {
    return refuse('cannot read ' + what);
  }
}

export function loadTrust({ trustedKey, trusted }, cwd) {
  if (trustedKey !== undefined) {
    const text = decodeUtf8(readBytes(resolve(cwd, trustedKey), 'trusted key file'));
    return { source: 'key ' + trustedKey, keys: [{ name: 'trusted-key', ...keyFromPem(text) }] };
  }
  const doc = parseStrict(decodeUtf8(readBytes(resolve(cwd, trusted), 'trusted keys file')));
  if (!isObject(doc) || doc.schema !== TRUST_SCHEMA || !Array.isArray(doc.keys) || doc.keys.length === 0) {
    refuse('trusted keys file must have schema ' + TRUST_SCHEMA + ' and a nonempty keys array');
  }
  const names = new Set();
  const keys = doc.keys.map(entry => {
    if (!isObject(entry) || !isNonempty(entry.name) || typeof entry.public_key_pem !== 'string') {
      refuse('each trusted key needs a nonempty name and a public_key_pem');
    }
    if (names.has(entry.name)) refuse('duplicate trusted key name ' + quote(entry.name));
    names.add(entry.name);
    const k = keyFromPem(entry.public_key_pem);
    if (entry.fingerprint !== undefined && entry.fingerprint !== k.fingerprint) {
      refuse('fingerprint mismatch for trusted key ' + quote(entry.name));
    }
    return { name: entry.name, ...k };
  });
  return { source: 'file ' + trusted, keys };
}

// ---------- receipts ----------

function checkAtlas(s) {
  if (!isNonempty(s.operation) || !isNonempty(s.challenge)) refuse('expected a nonempty operation and challenge');
  if (!isDigest(s.plan_digest) || !isDigest(s.package_digest)) refuse('expected SHA-256 plan and package digests');
  const apply = s.apply_generation;
  const rollback = Object.hasOwn(s, 'rollback_generation') ? s.rollback_generation : undefined;
  if (!isSafeInt(apply) || apply < 1 || (rollback !== null && (!isSafeInt(rollback) || rollback <= apply))) {
    refuse('invalid apply or rollback generation');
  }
  const t = s.offline_trust;
  if (!isObject(t) || !isSafeInt(t.sequence) || t.sequence < 0 || !isDigest(t.snapshot_digest)) {
    refuse('invalid offline trust snapshot');
  }
  if (!Array.isArray(s.verified_checks) || !s.verified_checks.every(isNonempty)) {
    refuse('verified_checks must be an array of nonempty strings');
  }
}

function checkLink(s) {
  if (!isNonempty(s.chain_id) || !isNonempty(s.subject)) refuse('expected a nonempty chain_id and subject');
  if (!isSafeInt(s.seq) || s.seq < 0) refuse('seq must be a nonnegative safe integer');
  if (!Object.hasOwn(s, 'prev') || (s.prev !== null && !isDigest(s.prev))) {
    refuse('prev must be null or a SHA-256 digest');
  }
  if (!isDigest(s.payload_digest)) refuse('expected a SHA-256 payload_digest');
}

const SCHEMAS = { [ATLAS_SCHEMA]: checkAtlas, [LINK_SCHEMA]: checkLink };

export function looksLikeEnvelope(value) {
  if (!isObject(value)) return false;
  const keys = Object.keys(value).sort().join(',');
  return keys === 'signature,statement' || keys === 'alg,signature,statement';
}

// Returns { ok, reason?, schema, alg, fingerprint, keyName, statement, digest }.
export function verifyReceiptBytes(bytes, trust, { legacy = false } = {}) {
  try {
    const envelope = parseStrict(decodeUtf8(bytes));
    if (isObject(envelope) && isObject(envelope.signatures) && isObject(envelope.statement)) {
      refuse('hybrid receipt (Ed25519 + ML-DSA): use the strict v2 verifier, node tools/verify-atlas-receipt.mjs --strict');
    }
    if (!looksLikeEnvelope(envelope) || !isObject(envelope.statement)) {
      refuse('expected a receipt envelope with a statement object and a signature');
    }
    let alg = LEGACY;
    if (Object.hasOwn(envelope, 'alg')) {
      if (envelope.alg !== ALG) refuse('unsupported signature algorithm ' + quote(envelope.alg));
      alg = ALG;
    } else if (!legacy) {
      refuse('legacy Ed25519 receipt without an alg label; pass --legacy-ed25519 to accept it');
    }
    if (typeof envelope.signature !== 'string' || !SIG_HEX.test(envelope.signature)) {
      refuse('signature must be 64 bytes in hex');
    }
    const s = envelope.statement;
    const check = SCHEMAS[s.schema];
    if (typeof s.schema !== 'string' || !Object.hasOwn(SCHEMAS, s.schema)) refuse('unsupported statement schema');
    check(s);
    const message = Buffer.from(canonicalJson(s), 'utf8');
    const sig = Buffer.from(envelope.signature, 'hex');
    const digest = 'sha256:' + sha256hex(Buffer.from(canonicalJson(envelope), 'utf8'));
    if (scalarBelowOrder(sig.subarray(32))) {
      for (const k of trust.keys) {
        if (cryptoVerify(null, message, k.key, sig)) {
          return { ok: true, schema: s.schema, alg, fingerprint: k.fingerprint, keyName: k.name, statement: s, digest };
        }
      }
    }
    return refuse('signature does not verify under any trusted key');
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, reason: error.message };
    throw error;
  }
}

function passLine(name, r) {
  return name + ' PASS | ' + r.schema + ' | ' + r.alg + ' | key ' + r.keyName + ' ' + r.fingerprint;
}

// ---------- commands ----------

function cmdReceipt(opts, cwd) {
  const out = [];
  const trust = loadTrust(opts, cwd);
  out.push('Trusted ' + trust.source + ' (' + trust.keys.length + (trust.keys.length === 1 ? ' key)' : ' keys)'));
  const name = opts.positional[0];
  let bytes;
  try {
    bytes = readFileSync(resolve(cwd, name));
  } catch {
    out.push(name + ' FAIL | cannot read file');
    out.push('Verdict FAIL');
    return { code: 1, out };
  }
  const r = verifyReceiptBytes(bytes, trust, opts);
  out.push(r.ok ? passLine(name, r) : name + ' FAIL | ' + r.reason);
  out.push(r.ok ? PASS_NOTE : 'Verdict FAIL');
  return { code: r.ok ? 0 : 1, out };
}

function cmdChain(opts, cwd) {
  const out = [];
  const trust = loadTrust(opts, cwd);
  out.push('Trusted ' + trust.source + ' (' + trust.keys.length + (trust.keys.length === 1 ? ' key)' : ' keys)'));
  const results = [];
  let ok = true;
  for (const name of opts.positional) {
    let r;
    try {
      r = verifyReceiptBytes(readFileSync(resolve(cwd, name)), trust, opts);
    } catch (error) {
      if (error && error.code === undefined) throw error;
      r = { ok: false, reason: 'cannot read file' };
    }
    if (r.ok && r.schema !== LINK_SCHEMA) r = { ok: false, reason: 'not a chain link (schema ' + r.schema + ')' };
    out.push(r.ok ? passLine(name, r) : name + ' FAIL | ' + r.reason);
    ok &&= r.ok;
    results.push(r);
  }
  if (!ok) {
    out.push('Chain FAIL | not every link verified');
    out.push('Verdict FAIL');
    return { code: 1, out };
  }
  const first = results[0].statement;
  const problems = [];
  results.forEach((r, i) => {
    const s = r.statement;
    if (s.chain_id !== first.chain_id) problems.push('link ' + i + ': chain_id differs from link 0');
    if (s.seq !== i) problems.push('link ' + i + ': seq is ' + s.seq + ', expected ' + i);
    if (i === 0 && s.prev !== null) problems.push('link 0: prev must be null');
    if (i > 0 && s.prev !== results[i - 1].digest) {
      problems.push('link ' + i + ': prev does not match the digest of link ' + (i - 1));
    }
  });
  for (const p of problems) out.push('Chain FAIL | ' + p);
  if (problems.length) {
    out.push('Verdict FAIL');
    return { code: 1, out };
  }
  out.push('Chain PASS | ' + quote(first.chain_id) + ' | ' + results.length +
    (results.length === 1 ? ' link' : ' links') + ' | head ' + results.at(-1).digest);
  out.push(PASS_NOTE);
  return { code: 0, out };
}

function walkJson(dir, rel, acc) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return acc;
  }
  for (const name of entries) {
    const full = join(dir, name);
    const relPath = rel ? rel + '/' + name : name;
    const st = lstatSync(full);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) walkJson(full, relPath, acc);
    else if (st.isFile() && name.endsWith('.json')) acc.push(relPath);
  }
  return acc;
}

function git(root, args) {
  const r = spawnSync('git', ['-C', root, ...args], { maxBuffer: 1 << 28 });
  if (r.error || r.status !== 0) refuse('git ' + args[0] + ' failed in ' + root);
  return r.stdout;
}

function cmdRepo(opts, cwd) {
  const out = [];
  const rootArg = opts.positional[0] ?? '.';
  const root = resolve(cwd, rootArg);
  const research = 'docs/research';
  if (opts.trustedKey === undefined && opts.trusted === undefined) {
    opts = { ...opts, trusted: join(root, research, 'trusted-keys.json') };
    try {
      lstatSync(opts.trusted);
    } catch {
      refuse('no trusted keys: pass --trusted or --trusted-key, or add docs/research/trusted-keys.json');
    }
  }
  const trust = loadTrust(opts, cwd);
  const source = opts.trusted && opts.trusted === join(root, research, 'trusted-keys.json')
    ? 'file docs/research/trusted-keys.json' : trust.source;
  out.push('Trusted ' + source + ' (' + trust.keys.length + (trust.keys.length === 1 ? ' key)' : ' keys)'));

  let items;
  if (opts.staged) {
    const prefix = git(root, ['rev-parse', '--show-prefix']).toString('utf8').trim();
    const want = prefix + research + '/';
    items = git(root, ['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR'])
      .toString('utf8').split('\0')
      .filter(p => p.startsWith(want) && p.endsWith('.json'))
      .map(p => ({ rel: p.slice(prefix.length), read: () => git(root, ['show', ':' + p]) }));
  } else {
    let st;
    try {
      st = lstatSync(join(root, research));
    } catch {
      st = null;
    }
    if (!st || !st.isDirectory()) refuse('no docs/research directory under ' + rootArg);
    items = walkJson(join(root, research), '', []).map(r => ({
      rel: research + '/' + r,
      read: () => readFileSync(join(root, research, ...r.split('/'))),
    }));
  }
  items.sort((a, b) => compareCodePoints(a.rel, b.rel));

  let passed = 0;
  let skipped = 0;
  let failed = 0;
  for (const item of items) {
    let bytes;
    try {
      bytes = item.read();
    } catch (error) {
      if (error instanceof Refusal) throw error;
      out.push(item.rel + ' FAIL | cannot read file');
      failed += 1;
      continue;
    }
    let value;
    try {
      value = parseLoose(decodeUtf8(bytes));
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      out.push(item.rel + ' FAIL | ' + error.message);
      failed += 1;
      continue;
    }
    if (!looksLikeEnvelope(value)) {
      out.push(item.rel + ' SKIP | not a receipt');
      skipped += 1;
      continue;
    }
    const r = verifyReceiptBytes(bytes, trust, opts);
    out.push(r.ok ? passLine(item.rel, r) : item.rel + ' FAIL | ' + r.reason);
    if (r.ok) passed += 1;
    else failed += 1;
  }
  const summary = passed + ' verified, ' + failed + ' failed, ' + skipped + ' skipped';
  if (failed > 0 || (passed === 0 && !opts.staged)) {
    out.push('Repo FAIL | ' + (failed > 0 ? summary : 'no receipts found'));
    out.push('Verdict FAIL');
    return { code: 1, out };
  }
  out.push('Repo PASS | ' + (passed === 0 ? 'no staged receipts under docs/research' : summary));
  out.push(PASS_NOTE);
  return { code: 0, out };
}

// ---------- vendoring and fixtures ----------

const here = () => dirname(fileURLToPath(import.meta.url));

function stripEmbed(text) {
  return text.replace(/(\/\/ @@EMBED-BEGIN\r?\n)[\s\S]*?(\r?\n\/\/ @@EMBED-END)/, '$1const EMBEDDED = null;$2');
}

function findFirst(candidates) {
  for (const c of candidates) {
    try {
      lstatSync(c);
      return c;
    } catch {
      // try the next location
    }
  }
  return null;
}

function vendorStatus() {
  if (EMBEDDED) {
    const self = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    const coreOk = sha256hex(Buffer.from(stripEmbed(self), 'utf8')) === EMBEDDED.vendor.files['core/predator-verify.mjs'];
    const fixturesOk = Object.entries(EMBEDDED.fixtures).every(([rel, b64]) =>
      EMBEDDED.vendor.files['fixtures/' + rel] === sha256hex(Buffer.from(b64, 'base64')));
    return { commit: EMBEDDED.vendor.source_commit, state: coreOk && fixturesOk ? 'MATCH' : 'MISMATCH' };
  }
  const vendorPath = findFirst([join(here(), '..', 'vendor.json'), join(here(), 'vendor.json')]);
  if (!vendorPath) return { commit: 'working tree (not vendored)', state: 'NOT VENDORED' };
  let record;
  try {
    record = JSON.parse(readFileSync(vendorPath, 'utf8'));
  } catch {
    return { commit: 'unknown', state: 'MISMATCH' };
  }
  const base = dirname(vendorPath);
  let ok = isObject(record.files) && Object.keys(record.files).length > 0;
  for (const [rel, digest] of Object.entries(record.files ?? {})) {
    try {
      if (sha256hex(readFileSync(join(base, ...rel.split('/')))) !== digest) ok = false;
    } catch {
      ok = false;
    }
  }
  return { commit: String(record.source_commit), state: ok ? 'MATCH' : 'MISMATCH' };
}

function fixtureDir() {
  if (EMBEDDED) {
    const dir = mkdtempSync(join(tmpdir(), 'predator-verify-fixtures-'));
    for (const [rel, b64] of Object.entries(EMBEDDED.fixtures)) {
      const target = join(dir, ...rel.split('/'));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, Buffer.from(b64, 'base64'));
    }
    return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  }
  const dir = findFirst([join(here(), '..', 'fixtures'), join(here(), '..', 'verify-fixtures', 'set')]);
  if (!dir) refuse('fixture set not found next to the core');
  return { dir, cleanup: () => {} };
}

function cmdFixtures() {
  const out = [];
  const { dir, cleanup } = fixtureDir();
  try {
    const cases = parseStrict(decodeUtf8(readFileSync(join(dir, 'cases.json')))).cases;
    let passed = 0;
    for (const c of cases) {
      const r = run(c.argv, { cwd: dir });
      const same = r.code === c.exit && r.out.length === c.out.length && r.out.every((l, i) => l === c.out[i]);
      if (same) {
        passed += 1;
        out.push('ok ' + c.name);
      } else {
        out.push('MISMATCH ' + c.name + ' (exit ' + r.code + ', expected ' + c.exit + ')');
        const i = r.out.findIndex((l, j) => l !== c.out[j]);
        const at = i === -1 ? Math.min(r.out.length, c.out.length) : i;
        out.push('  expected: ' + (c.out[at] ?? '<end>'));
        out.push('  actual:   ' + (r.out[at] ?? '<end>'));
      }
    }
    const v = vendorStatus();
    out.push('Fixtures ' + passed + '/' + cases.length);
    out.push('Core source ' + v.commit);
    out.push('Core digest ' + v.state);
    const ok = passed === cases.length && v.state !== 'MISMATCH';
    out.push(ok ? 'Verdict PASS (fixture self-test)' : 'Verdict FAIL');
    return { code: ok ? 0 : 1, out };
  } finally {
    cleanup();
  }
}

// ---------- argument parsing ----------

const COMMANDS = ['receipt', 'chain', 'repo', 'fixtures'];

function usageError(message) {
  return { code: 2, out: [], err: ['Usage error: ' + message, ...USAGE] };
}

export function parseArgv(argv) {
  const [command, ...rest] = argv;
  const opts = { command, positional: [], legacy: false, offline: false, staged: false };
  const seen = new Set();
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (a === '--') {
      opts.positional.push(...rest.slice(i + 1));
      break;
    }
    if (!a.startsWith('--')) {
      opts.positional.push(a);
      continue;
    }
    const [flag, inline] = a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, undefined];
    if (seen.has(flag)) return { error: flag + ' given more than once' };
    seen.add(flag);
    if (flag === '--trusted-key' || flag === '--trusted') {
      const value = inline ?? rest[++i];
      if (!isNonempty(value)) return { error: flag + ' needs a value' };
      opts[flag === '--trusted' ? 'trusted' : 'trustedKey'] = value;
    } else if (flag === '--legacy-ed25519' || flag === '--offline' || flag === '--staged') {
      if (inline !== undefined) return { error: flag + ' takes no value' };
      opts[{ '--legacy-ed25519': 'legacy', '--offline': 'offline', '--staged': 'staged' }[flag]] = true;
    } else {
      return { error: 'unknown option ' + flag };
    }
  }
  if (opts.trusted !== undefined && opts.trustedKey !== undefined) {
    return { error: 'use --trusted-key or --trusted, not both' };
  }
  return { opts };
}

export function run(argv, { cwd = process.cwd() } = {}) {
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h' || argv[0] === 'help') {
    return argv.length <= 1 ? { code: argv.length === 0 ? 2 : 0, out: argv.length ? USAGE : [], err: argv.length ? [] : USAGE } : usageError('help takes no arguments');
  }
  if (argv[0] === '--version') return argv.length === 1 ? { code: 0, out: ['predator-verify ' + CORE_VERSION] } : usageError('--version takes no arguments');
  if (!COMMANDS.includes(argv[0])) return usageError('unknown command ' + quote(argv[0]));
  const { opts, error } = parseArgv(argv);
  if (error) return usageError(error);
  const c = opts.command;
  const hasTrust = opts.trusted !== undefined || opts.trustedKey !== undefined;
  if (opts.staged && c !== 'repo') return usageError('--staged applies to repo only');
  if (c === 'receipt' && opts.positional.length !== 1) return usageError('receipt takes exactly one file');
  if (c === 'chain' && opts.positional.length < 1) return usageError('chain takes one or more files, oldest first');
  if (c === 'repo' && opts.positional.length > 1) return usageError('repo takes at most one path');
  if (c === 'fixtures' && (opts.positional.length || hasTrust || opts.legacy || opts.staged)) {
    return usageError('fixtures takes no arguments');
  }
  if ((c === 'receipt' || c === 'chain') && !hasTrust) return usageError(c + ' needs --trusted-key or --trusted');
  try {
    if (c === 'receipt') return cmdReceipt(opts, cwd);
    if (c === 'chain') return cmdChain(opts, cwd);
    if (c === 'repo') return cmdRepo(opts, cwd);
    return cmdFixtures();
  } catch (error) {
    if (error instanceof Refusal) return { code: 1, out: ['Verdict FAIL (' + error.message + ')'] };
    throw error;
  }
}

export function main(argv = process.argv.slice(2)) {
  let r;
  try {
    r = run(argv);
  } catch (error) {
    r = { code: 1, out: ['Verdict FAIL (internal error: ' + (error && error.message) + ')'] };
  }
  if (r.out.length) process.stdout.write(r.out.join('\n') + '\n');
  if (r.err && r.err.length) process.stderr.write(r.err.join('\n') + '\n');
  process.exitCode = r.code;
  return r.code;
}

const invokedDirectly = (() => {
  try {
    return realpathSync(resolve(process.argv[1] ?? '')) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (invokedDirectly) main();
