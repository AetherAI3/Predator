// SPDX-License-Identifier: MIT
// predator-verify, browser port. Same rules and the same output lines as the Node shell in
// tools/verify-core/predator-verify.mjs and the Python shell in tools/verify_core/; see
// tools/verify-core/SPEC.md. Change a rule there first, then here, and rerun the page tests.
//
// Differences from the shells, all forced by the browser:
// - Files come from a virtual file system (`fs` below) built from what the reader dropped.
// - Ed25519 is the browser's own crypto.subtle; ML-DSA-65 is the vendored pure-JS bundle.
// - `repo --staged` needs git, so the page refuses it.
// No network code lives in this file. The page's Content-Security-Policy forbids it anyway.

export const CORE_VERSION = '0.1.0';
export const PORT_OF = 'tools/verify-core/predator-verify.mjs';

const MAX_DEPTH = 64;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const SIG_HEX = /^[0-9a-fA-F]{128}$/;
const SPKI_PREFIX = hexToBytes('302a300506032b6570032100');
const P = (1n << 255n) - 19n;
const L = (1n << 252n) + 27742317777372353535851937790883648493n;
const LEGACY = 'legacy-ed25519';
const ALG = 'ed25519';
const ATLAS_SCHEMA = 'atlas.delivery-client-receipt/v1';
const LINK_SCHEMA = 'predator.chain-link/v1';
export const TRUST_SCHEMA = 'predator.trusted-keys/v1';
export const LEGACY_REASON = 'legacy Ed25519 receipt without an alg label; pass --legacy-ed25519 to accept it';
const PASS_NOTE = 'Verdict PASS (integrity only: signatures and chain links verify under the trusted keys)';

// ---------- the two crypto providers, set once by the page or a test ----------

let SUBTLE = null;
let ML_DSA_65 = null;
export function setCrypto({ subtle, mlDsa65 }) {
  SUBTLE = subtle;
  ML_DSA_65 = mlDsa65;
}

// ---------- bytes ----------

const ENC = new TextEncoder();
const utf8 = text => ENC.encode(text);

export function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function bytesToHex(bytes) {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

function concatBytes(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

export async function sha256hex(bytes) {
  return bytesToHex(new Uint8Array(await SUBTLE.digest('SHA-256', bytes)));
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

// Decodes like Node's Buffer.from(text, 'base64' | 'base64url'): padding ends the data, trailing
// bits that do not fill a byte are dropped. Callers validate the alphabet first.
function b64decode(text, alphabet) {
  const out = [];
  let bits = 0;
  let value = 0;
  for (const ch of text) {
    if (ch === '=') break;
    const v = alphabet.indexOf(ch);
    if (v < 0) continue;
    value = (value << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

function b64urlEncode(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const chars = i + 2 < bytes.length ? 4 : i + 1 < bytes.length ? 3 : 2;
    for (let j = 0; j < chars; j += 1) s += B64URL[(n >> (18 - 6 * j)) & 63];
  }
  return s;
}

// ---------- small helpers ----------

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonempty = v => typeof v === 'string' && v.length > 0;
const isDigest = v => typeof v === 'string' && DIGEST.test(v);
const isSafeInt = v => Number.isSafeInteger(v);
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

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

export class Refusal extends Error {}
const refuse = reason => { throw new Refusal(reason); };

// ---------- virtual file system ----------
// Paths are '/'-separated and relative to the root of what was dropped. '' is the root.

export function normalizePath(path) {
  const parts = [];
  for (const part of String(path).split(/[\\/]+/)) {
    if (part === '' || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

export const joinPath = (...parts) => normalizePath(parts.filter(p => p !== '').join('/'));
const resolvePath = (cwd, path) => (String(path).startsWith('/') ? normalizePath(path) : joinPath(cwd, path));

// Builds the fs the commands read from: { 'a/b.json': Uint8Array, ... }.
export function memoryFs(files) {
  const map = new Map();
  for (const [path, bytes] of Object.entries(files)) map.set(normalizePath(path), bytes);
  const isDir = path => {
    const p = normalizePath(path);
    if (p === '') return true;
    for (const k of map.keys()) if (k.startsWith(p + '/')) return true;
    return false;
  };
  return {
    read: path => map.get(normalizePath(path)) ?? null,
    isFile: path => map.has(normalizePath(path)),
    isDir,
    exists: path => map.has(normalizePath(path)) || isDir(path),
    list(path) {
      const p = normalizePath(path);
      if (!isDir(p)) return null;
      const prefix = p === '' ? '' : p + '/';
      const seen = new Map();
      for (const k of map.keys()) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        const slash = rest.indexOf('/');
        const name = slash === -1 ? rest : rest.slice(0, slash);
        if (!seen.has(name)) seen.set(name, slash !== -1);
      }
      return [...seen].map(([name, dir]) => ({ name, dir }));
    },
  };
}

// ---------- strict JSON ----------

function decodeUtf8(bytes) {
  try {
    // ignoreBOM keeps a leading BOM in the text, so JSON parsing refuses it like the shells do.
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
        const members = containers[containers.length - 1];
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

// ---------- keys and Ed25519 ----------

function edPointBytesCanonical(bytes32) {
  let y = 0n;
  for (let i = 31; i >= 0; i -= 1) y = (y << 8n) | BigInt(i === 31 ? bytes32[i] & 0x7f : bytes32[i]);
  return y < P;
}

// The canonical encodings of the eight points whose order divides 8 (two of them have a second
// accepted spelling). Under such a key a signature nobody made can satisfy the equation, and
// crypto libraries disagree on whether to load one, so every shell refuses them by name.
// tools/verify_core/test_verify_core.py recomputes this list from the curve arithmetic.
const ED25519_SMALL_ORDER = new Set([
  '0000000000000000000000000000000000000000000000000000000000000000',
  '0000000000000000000000000000000000000000000000000000000000000080',
  '0100000000000000000000000000000000000000000000000000000000000000',
  '0100000000000000000000000000000000000000000000000000000000000080',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa',
  'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
]);

function edPointSmallOrder(bytes32) {
  let hex = '';
  for (const byte of bytes32) hex += byte.toString(16).padStart(2, '0');
  return ED25519_SMALL_ORDER.has(hex);
}

function scalarBelowOrder(bytes32) {
  let s = 0n;
  for (let i = 31; i >= 0; i -= 1) s = (s << 8n) | BigInt(bytes32[i]);
  return s < L;
}

// The shells load a key without checking it is on the curve, and verification then fails. A browser
// may refuse to import such a key instead; both end as "does not verify".
async function importEd25519(der) {
  try {
    return await SUBTLE.importKey('spki', der, { name: 'Ed25519' }, false, ['verify']);
  } catch {
    return null;
  }
}

async function ed25519Verify(cryptoKey, message, signature) {
  if (cryptoKey === null) return false;
  try {
    return await SUBTLE.verify({ name: 'Ed25519' }, cryptoKey, signature, message);
  } catch {
    return false;
  }
}

export async function keyFromPem(text) {
  const m = /^-----BEGIN PUBLIC KEY-----\r?\n([0-9A-Za-z+/=\r\n]+?)\r?\n-----END PUBLIC KEY-----[\r\n]*$/.exec(text);
  if (!m) refuse('trusted key is not an Ed25519 public key PEM');
  const b64 = m[1].replace(/[\r\n]/g, '');
  if (b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) {
    refuse('trusted key is not an Ed25519 public key PEM');
  }
  const der = b64decode(b64, B64);
  if (der.length !== 44 || !sameBytes(der.subarray(0, 12), SPKI_PREFIX)) {
    refuse('trusted key is not an Ed25519 public key PEM');
  }
  if (!edPointBytesCanonical(der.subarray(12))) refuse('trusted key is not a canonical Ed25519 point');
  if (edPointSmallOrder(der.subarray(12))) refuse('trusted key is a small-order Ed25519 point');
  return { der, raw: der.subarray(12), fingerprint: 'sha256:' + await sha256hex(der), key: await importEd25519(der) };
}

function readBytes(fs, path, what) {
  const bytes = fs.read(path);
  return bytes === null ? refuse('cannot read ' + what) : bytes;
}

export async function loadTrust({ trustedKey, trusted }, cwd, fs) {
  if (trustedKey !== undefined) {
    const text = decodeUtf8(readBytes(fs, resolvePath(cwd, trustedKey), 'trusted key file'));
    return { source: 'key ' + trustedKey, keys: [{ name: 'trusted-key', ...await keyFromPem(text) }] };
  }
  const doc = parseStrict(decodeUtf8(readBytes(fs, resolvePath(cwd, trusted), 'trusted keys file')));
  if (!isObject(doc) || doc.schema !== TRUST_SCHEMA || !Array.isArray(doc.keys) || doc.keys.length === 0) {
    refuse('trusted keys file must have schema ' + TRUST_SCHEMA + ' and a nonempty keys array');
  }
  const names = new Set();
  const keys = [];
  for (const entry of doc.keys) {
    if (!isObject(entry) || !isNonempty(entry.name) || typeof entry.public_key_pem !== 'string') {
      refuse('each trusted key needs a nonempty name and a public_key_pem');
    }
    if (names.has(entry.name)) refuse('duplicate trusted key name ' + quote(entry.name));
    names.add(entry.name);
    const k = await keyFromPem(entry.public_key_pem);
    if (entry.fingerprint !== undefined && entry.fingerprint !== k.fingerprint) {
      refuse('fingerprint mismatch for trusted key ' + quote(entry.name));
    }
    keys.push({ name: entry.name, ...k });
  }
  return { source: 'file ' + trusted, keys };
}

// ---------- receipts ----------

function checkAtlas(s) {
  if (!isNonempty(s.operation) || !isNonempty(s.challenge)) refuse('expected a nonempty operation and challenge');
  if (!isDigest(s.plan_digest) || !isDigest(s.package_digest)) refuse('expected SHA-256 plan and package digests');
  const apply = s.apply_generation;
  const rollback = hasOwn(s, 'rollback_generation') ? s.rollback_generation : undefined;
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
  if (!hasOwn(s, 'prev') || (s.prev !== null && !isDigest(s.prev))) {
    refuse('prev must be null or a SHA-256 digest');
  }
  if (!isDigest(s.payload_digest)) refuse('expected a SHA-256 payload_digest');
}

const SCHEMAS = { [ATLAS_SCHEMA]: checkAtlas, [LINK_SCHEMA]: checkLink };
export const KNOWN_RECEIPT_SCHEMAS = Object.keys(SCHEMAS);

export function looksLikeEnvelope(value) {
  if (!isObject(value)) return false;
  const keys = Object.keys(value).sort().join(',');
  return keys === 'signature,statement' || keys === 'alg,signature,statement';
}

export async function verifyReceiptBytes(bytes, trust, { legacy = false } = {}) {
  try {
    const envelope = parseStrict(decodeUtf8(bytes));
    if (isObject(envelope) && isObject(envelope.statement) && typeof envelope.statement.schema === 'string' &&
        envelope.statement.schema.startsWith('blu4.')) {
      refuse('BLU4 object: use predator-verify blu4 --trust JSON');
    }
    if (isObject(envelope) && isObject(envelope.signatures) && isObject(envelope.statement)) {
      refuse('hybrid receipt (Ed25519 + ML-DSA): use the strict v2 verifier, node tools/verify-atlas-receipt.mjs --strict');
    }
    if (!looksLikeEnvelope(envelope) || !isObject(envelope.statement)) {
      refuse('expected a receipt envelope with a statement object and a signature');
    }
    let alg = LEGACY;
    if (hasOwn(envelope, 'alg')) {
      if (envelope.alg !== ALG) refuse('unsupported signature algorithm ' + quote(envelope.alg));
      alg = ALG;
    } else if (!legacy) {
      refuse(LEGACY_REASON);
    }
    if (typeof envelope.signature !== 'string' || !SIG_HEX.test(envelope.signature)) {
      refuse('signature must be 64 bytes in hex');
    }
    const s = envelope.statement;
    if (typeof s.schema !== 'string' || !hasOwn(SCHEMAS, s.schema)) refuse('unsupported statement schema');
    SCHEMAS[s.schema](s);
    const message = utf8(canonicalJson(s));
    const sig = hexToBytes(envelope.signature.toLowerCase());
    const digest = 'sha256:' + await sha256hex(utf8(canonicalJson(envelope)));
    if (scalarBelowOrder(sig.subarray(32))) {
      for (const k of trust.keys) {
        if (await ed25519Verify(k.key, message, sig)) {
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

// ---------- BLU4 contract v1 ----------

export const BLU4_TRUST = 'blu4.trust/v1';
const OBS = 'blu4.observation/v1';
const HOLD = 'blu4.hold/v1';
const WOULD = 'blu4.would-hold/v1';
const CAP = 'blu4.capability/v1';
const ACT = 'blu4.action/v1';
const REC = 'blu4.recovery/v1';
const BLU4_LIMIT = 32768;
const BLU4_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,127}$/;
const BLU4_PAIR_DOMAIN = utf8('blu4.key-pair/v1\0');
const BLU4_PLANES = ['edge', 'host', 'route', 'app'];
const ED = 'Ed25519';
const ML = 'ML-DSA-65';
const BLU4_ALG = {
  [ED]: { der: 44, sig: 64, prefix: hexToBytes('302a300506032b6570032100') },
  [ML]: { der: 1974, sig: 3309, prefix: hexToBytes('308207b2300b0609608648016503040312038207a100') },
};
const ACTION_KIND = { hold: 'operation', alert: 'destination', revoke_token: 'token',
  isolate_host: 'host', rotate_route: 'route_profile' };
const MAX_LIFETIME_MS = 604800000;
const COMMON = ['schema', 'signer', 'signer_key_fingerprint', 'parent', 'generation'];
const BLU4_FIELDS = {
  [OBS]: [...COMMON, 'observation_id', 'host_id', 'plane', 'rule_id', 'state', 'at_ms', 'facts_digest'],
  [HOLD]: [...COMMON, 'incident_id', 'host_id', 'rule_id', 'evidence', 'at_ms'],
  [WOULD]: [...COMMON, 'incident_id', 'host_id', 'rule_id', 'evidence', 'at_ms'],
  [CAP]: ['schema', 'issuer', 'issuer_key_fingerprint', 'audience', 'revocation_id', 'not_before_ms',
    'expires_at_ms', 'max_distinct_hosts', 'max_distinct_tokens', 'minimum_independent_planes', 'scope',
    'parent', 'generation'],
  [ACT]: [...COMMON, 'incident_id', 'action', 'target', 'trigger', 'capability', 'operator_command',
    'effect_id', 'from_state', 'to_state', 'at_ms'],
  [REC]: [...COMMON, 'incident_id', 'action', 'target', 'trigger', 'capability', 'operator_command',
    'evidence', 'effect_id', 'from_state', 'to_state', 'at_ms'],
};
export const BLU4_SCHEMAS = Object.keys(BLU4_FIELDS);
const BLU4_ROLE = { [OBS]: 'sensor', [HOLD]: 'receiver', [WOULD]: 'receiver', [CAP]: 'owner',
  [ACT]: 'receiver', [REC]: 'receiver' };
const BLU4_PARENTS = { [OBS]: [OBS], [HOLD]: [OBS], [WOULD]: [OBS], [CAP]: [CAP], [ACT]: [HOLD, REC],
  [REC]: [ACT] };
const BLU4_PASS = 'Verdict PASS (BLU4: signatures, parents, generations and capability scope verify under the trusted keys)';

const isId = v => typeof v === 'string' && BLU4_ID.test(v);
const isTime = v => Number.isSafeInteger(v) && v >= 0;
const isGeneration = v => Number.isSafeInteger(v) && v >= 1;
const isDigestOrNull = v => v === null || isDigest(v);
const sameMembers = (value, fields) => isObject(value) && Object.keys(value).length === fields.length &&
  fields.every(f => hasOwn(value, f));

function isDigestSet(v, min) {
  if (!Array.isArray(v) || v.length < min || v.length > 16 || !v.every(isDigest)) return false;
  return v.every((d, i) => i === 0 || v[i - 1] < d);
}

function isTarget(t) {
  return sameMembers(t, ['host_id', 'resource_kind', 'resource_id', 'resource_generation']) &&
    isId(t.host_id) && isId(t.resource_kind) && isId(t.resource_id) && isGeneration(t.resource_generation);
}

function decodeB64url(text, length, label) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]*$/.test(text)) refuse('invalid base64url or length for ' + label);
  const bytes = b64decode(text, B64URL);
  if (bytes.length !== length || b64urlEncode(bytes) !== text) {
    refuse('invalid base64url or length for ' + label);
  }
  return bytes;
}

export async function blu4KeyFingerprint(ders) {
  const parts = [BLU4_PAIR_DOMAIN];
  for (const der of ders) {
    const length = new Uint8Array(4);
    new DataView(length.buffer).setUint32(0, der.length);
    parts.push(length, der);
  }
  return 'sha256:' + await sha256hex(concatBytes(parts));
}

export async function loadBlu4Trust(path, cwd, fs) {
  const doc = parseStrict(decodeUtf8(readBytes(fs, resolvePath(cwd, path), 'trust file')));
  if (!sameMembers(doc, ['schema', 'keys']) || doc.schema !== BLU4_TRUST || !Array.isArray(doc.keys) ||
      doc.keys.length === 0) {
    refuse('trust file must have exactly schema ' + BLU4_TRUST + ' and a nonempty keys array');
  }
  const byId = new Map();
  for (const entry of doc.keys) {
    if (!sameMembers(entry, ['id', 'role', 'plane', 'public_keys', 'key_fingerprint']) || !isId(entry.id) ||
        !['owner', 'receiver', 'sensor'].includes(entry.role) ||
        (entry.role === 'sensor' ? !BLU4_PLANES.includes(entry.plane) : entry.plane !== null)) {
      refuse('invalid trust key entry');
    }
    if (byId.has(entry.id)) refuse('duplicate trust key id ' + quote(entry.id));
    const algs = entry.role === 'owner' ? [ED, ML] : [ED];
    if (!sameMembers(entry.public_keys, algs)) refuse('invalid public keys for ' + quote(entry.id));
    const ders = algs.map(alg => {
      const der = decodeB64url(entry.public_keys[alg], BLU4_ALG[alg].der, alg + ' public key');
      if (!sameBytes(der.subarray(0, BLU4_ALG[alg].prefix.length), BLU4_ALG[alg].prefix)) {
        refuse('invalid public keys for ' + quote(entry.id));
      }
      return der;
    });
    if (!edPointBytesCanonical(ders[0].subarray(12)) || edPointSmallOrder(ders[0].subarray(12))) refuse('invalid public keys for ' + quote(entry.id));
    const fingerprint = await blu4KeyFingerprint(ders);
    if (entry.key_fingerprint !== fingerprint) refuse('trust key fingerprint mismatch for ' + quote(entry.id));
    byId.set(entry.id, { id: entry.id, role: entry.role, plane: entry.plane, ders, fingerprint,
      ed: await importEd25519(ders[0]) });
  }
  return { source: path, byId };
}

function checkBlu4Statement(s) {
  const bad = member => refuse('invalid ' + member);
  const signerKey = s.schema === CAP ? 'issuer' : 'signer';
  if (!isId(s[signerKey])) bad(signerKey);
  if (!isDigest(s[signerKey + '_key_fingerprint'])) bad(signerKey + '_key_fingerprint');
  if (!isDigestOrNull(s.parent)) bad('parent');
  if (!isGeneration(s.generation)) bad('generation');
  if (s.schema === OBS) {
    for (const m of ['observation_id', 'host_id', 'rule_id']) if (!isId(s[m])) bad(m);
    if (!BLU4_PLANES.includes(s.plane)) bad('plane');
    if (!['firing', 'quiet', 'healthy'].includes(s.state)) bad('state');
    if (!isTime(s.at_ms)) bad('at_ms');
    if (!isDigest(s.facts_digest)) bad('facts_digest');
  } else if (s.schema === HOLD || s.schema === WOULD) {
    for (const m of ['incident_id', 'host_id', 'rule_id']) if (!isId(s[m])) bad(m);
    if (!isDigestSet(s.evidence, 1)) bad('evidence');
    if (!isTime(s.at_ms)) bad('at_ms');
  } else if (s.schema === CAP) {
    for (const m of ['audience', 'revocation_id']) if (!isId(s[m])) bad(m);
    if (!isTime(s.not_before_ms) || !isTime(s.expires_at_ms) || s.expires_at_ms <= s.not_before_ms ||
        s.expires_at_ms - s.not_before_ms > MAX_LIFETIME_MS) {
      refuse('invalid capability validity window');
    }
    const scope = s.scope;
    if (!Array.isArray(scope) || scope.length < 1 || scope.length > 64) bad('scope');
    const seen = new Set();
    for (const e of scope) {
      if (!sameMembers(e, ['action', 'host_id', 'resource_kind', 'resource_id', 'resource_generation']) ||
          !hasOwn(ACTION_KIND, e.action) || ACTION_KIND[e.action] !== e.resource_kind ||
          !isId(e.host_id) || !isId(e.resource_id) || !isGeneration(e.resource_generation) ||
          (e.action === 'isolate_host' && e.resource_id !== e.host_id)) {
        bad('scope');
      }
      const identity = e.host_id + '\0' + e.resource_kind + '\0' + e.resource_id;
      if (seen.has(identity)) bad('scope');
      seen.add(identity);
    }
    if (scope.filter(e => e.action === 'isolate_host').length > 1) bad('scope');
    const hosts = new Set(scope.map(e => e.host_id)).size;
    const tokens = scope.filter(e => e.action === 'revoke_token').length;
    const limits = [['max_distinct_hosts', 1, hosts], ['max_distinct_tokens', tokens ? 1 : 0, tokens],
      ['minimum_independent_planes', 2, BLU4_PLANES.length]];
    for (const [m, lo, hi] of limits) {
      if (!Number.isSafeInteger(s[m]) || s[m] < lo || s[m] > hi) refuse('invalid capability limit ' + m);
    }
  } else {
    if (!isId(s.incident_id)) bad('incident_id');
    if (!hasOwn(ACTION_KIND, s.action)) bad('action');
    if (!isTarget(s.target) || ACTION_KIND[s.action] !== s.target.resource_kind) bad('target');
    const triggers = s.schema === ACT ? ['hold', 'operator'] : ['recovery', 'operator'];
    if (!triggers.includes(s.trigger)) bad('trigger');
    const operator = s.trigger === 'operator';
    if (operator ? s.capability !== null : !isDigest(s.capability)) bad('capability');
    if (operator ? !isDigest(s.operator_command) : s.operator_command !== null) bad('operator_command');
    if (s.schema === REC && (operator ? !(Array.isArray(s.evidence) && s.evidence.length === 0)
      : !isDigestSet(s.evidence, 1))) {
      bad('evidence');
    }
    if (!isDigest(s.effect_id)) bad('effect_id');
    if (!isId(s.from_state)) bad('from_state');
    if (!isId(s.to_state) || s.to_state === s.from_state) bad('to_state');
    if (!isTime(s.at_ms)) bad('at_ms');
  }
}

function verifyMlDsa(der, message, context, signature) {
  if (!ML_DSA_65) refuse('ML-DSA-65 verification is not available in this runtime');
  try {
    return ML_DSA_65.verify(signature, message, der.subarray(BLU4_ALG[ML].prefix.length), { context });
  } catch {
    return false;
  }
}

export async function verifyBlu4Bytes(bytes, trust) {
  if (bytes.length > BLU4_LIMIT) refuse('object exceeds 32768 bytes');
  const envelope = parseStrict(decodeUtf8(bytes));
  if (!sameMembers(envelope, ['signatures', 'statement']) || !isObject(envelope.signatures) ||
      !isObject(envelope.statement)) {
    refuse('not a BLU4 envelope (expected exactly signatures and statement)');
  }
  const s = envelope.statement;
  if (typeof s.schema !== 'string' || !hasOwn(BLU4_FIELDS, s.schema)) refuse('unsupported BLU4 schema');
  if (!sameMembers(s, BLU4_FIELDS[s.schema])) refuse('unexpected or missing statement members');
  checkBlu4Statement(s);
  if (!sameBytes(bytes, utf8(canonicalJson(envelope)))) refuse('noncanonical JSON');
  const hybrid = s.schema === CAP;
  const algs = hybrid ? [ED, ML] : [ED];
  if (!sameMembers(envelope.signatures, algs)) {
    refuse(hybrid ? 'signatures must be exactly Ed25519 and ML-DSA-65' : 'signatures must be exactly Ed25519');
  }
  const signerId = hybrid ? s.issuer : s.signer;
  const key = trust.byId.get(signerId);
  if (!key) refuse('unknown signer ' + quote(signerId));
  if (key.role !== BLU4_ROLE[s.schema]) refuse('signer role ' + key.role + ' may not sign ' + s.schema);
  const claimed = hybrid ? s.issuer_key_fingerprint : s.signer_key_fingerprint;
  if (claimed !== key.fingerprint) refuse('signer key fingerprint does not match the trusted key');
  if (s.schema === OBS && s.plane !== key.plane) refuse('observation plane does not match the enrolled plane');
  const message = concatBytes([utf8(s.schema + '\0'), utf8(canonicalJson(s))]);
  const edSig = decodeB64url(envelope.signatures[ED], 64, 'Ed25519 signature');
  if (!scalarBelowOrder(edSig.subarray(32)) || !await ed25519Verify(key.ed, message, edSig)) {
    refuse('Ed25519 signature does not verify');
  }
  if (hybrid) {
    const mlSig = decodeB64url(envelope.signatures[ML], 3309, 'ML-DSA-65 signature');
    if (!verifyMlDsa(key.ders[1], message, utf8(s.schema), mlSig)) {
      refuse('ML-DSA-65 signature does not verify');
    }
  }
  return { statement: s, schema: s.schema, role: key.role, signer: signerId,
    profile: hybrid ? 'ed25519+ml-dsa-65' : 'ed25519',
    digest: 'sha256:' + await sha256hex(bytes) };
}

function capabilityAt(cap, at, label) {
  if (at < cap.not_before_ms) refuse('capability is not yet valid at the ' + label + ' time');
  if (at >= cap.expires_at_ms) refuse('capability expired before the ' + label + ' time');
}

function checkBlu4Links(r, seen) {
  const s = r.statement;
  if (seen.has(r.digest)) refuse('object appears twice in this run');
  if (s.parent === null) {
    if (s.schema === HOLD || s.schema === WOULD || s.schema === REC ||
        (s.schema === ACT && s.trigger !== 'operator')) {
      refuse('a root is not allowed for ' + s.schema);
    }
  } else {
    const parent = seen.get(s.parent);
    if (!parent) refuse('parent is not an earlier object in this run');
    const p = parent.statement;
    if (!BLU4_PARENTS[s.schema].includes(p.schema)) refuse('parent kind ' + p.schema + ' is not allowed for ' + s.schema);
    if (s.generation <= p.generation) refuse('generation does not rise above the parent');
    if ((s.schema === OBS || s.schema === CAP) && parent.signer !== r.signer) refuse('parent has a different signer');
    if (s.schema === ACT || s.schema === REC) {
      if (parent.signer !== r.signer) refuse('parent has a different signer');
      if (p.incident_id !== s.incident_id) refuse('parent has a different incident_id');
    }
  }
  if (s.schema === HOLD || s.schema === WOULD) {
    if (!s.evidence.includes(s.parent)) refuse('evidence must include the parent');
    for (const d of s.evidence) {
      const e = seen.get(d);
      if (!e || e.schema !== OBS) refuse('evidence names an object that is not an earlier observation');
      if (e.statement.host_id !== s.host_id || e.statement.rule_id !== s.rule_id) {
        refuse('evidence observation is for another host or rule');
      }
      if (e.statement.at_ms > s.at_ms) refuse('evidence observation is dated after the hold');
    }
  }
  if (s.schema === ACT && s.trigger === 'hold') {
    const hold = seen.get(s.parent);
    if (hold.schema !== HOLD) refuse('a hold-triggered action needs a hold as its parent');
    const capability = seen.get(s.capability);
    if (!capability || capability.schema !== CAP) refuse('capability is not an earlier capability in this run');
    const c = capability.statement;
    if (c.audience !== r.signer) refuse('capability is for another receiver');
    capabilityAt(c, s.at_ms, 'action');
    const inScope = c.scope.some(e => e.action === s.action && e.host_id === s.target.host_id &&
      e.resource_kind === s.target.resource_kind && e.resource_id === s.target.resource_id &&
      e.resource_generation === s.target.resource_generation);
    if (!inScope) refuse('action and target are outside the capability scope');
    if (s.target.host_id !== hold.statement.host_id) refuse('target host differs from the hold');
    const planes = new Set(hold.statement.evidence.map(d => seen.get(d).statement.plane)).size;
    if (planes < c.minimum_independent_planes) {
      refuse('independent plane count is ' + planes + '; the capability requires ' + c.minimum_independent_planes);
    }
  }
  if (s.schema === REC) {
    const p = seen.get(s.parent).statement;
    if (s.action !== p.action || canonicalJson(s.target) !== canonicalJson(p.target)) {
      refuse('recovery action or target differs from its parent');
    }
    if (s.from_state !== p.to_state || s.to_state !== p.from_state) {
      refuse('recovery states are not the parent states swapped');
    }
    if (s.trigger === 'recovery') {
      if (s.capability !== p.capability) refuse('recovery capability differs from its parent');
      const capability = seen.get(s.capability);
      if (!capability) refuse('capability is not an earlier capability in this run');
      capabilityAt(capability.statement, s.at_ms, 'recovery');
    }
  }
}

async function cmdBlu4(opts, cwd, fs) {
  const trust = await loadBlu4Trust(opts.trust, cwd, fs);
  const out = ['Trusted BLU4 file ' + opts.trust + ' (' + trust.byId.size + (trust.byId.size === 1 ? ' key)' : ' keys)')];
  const seen = new Map();
  const order = [];
  for (const name of opts.positional) {
    try {
      const bytes = fs.read(resolvePath(cwd, name));
      if (bytes === null) refuse('cannot read file');
      const r = await verifyBlu4Bytes(bytes, trust);
      checkBlu4Links(r, seen);
      seen.set(r.digest, r);
      order.push(r);
      out.push(name + ' PASS | ' + r.schema + ' | ' + r.profile + ' | ' + r.role + ' ' + r.signer + ' | ' + r.digest);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      out.push(name + ' FAIL | ' + error.message);
      out.push('Verdict FAIL');
      return { code: 1, out };
    }
  }
  const parents = new Set(order.map(r => r.statement.parent));
  out.push('Heads ' + order.filter(r => !parents.has(r.digest)).map(r => r.digest).join(' '));
  out.push(BLU4_PASS);
  return { code: 0, out };
}

// ---------- commands ----------

const trustLine = trust => 'Trusted ' + trust.source + ' (' + trust.keys.length +
  (trust.keys.length === 1 ? ' key)' : ' keys)');

async function cmdReceipt(opts, cwd, fs) {
  const trust = await loadTrust(opts, cwd, fs);
  const out = [trustLine(trust)];
  const name = opts.positional[0];
  const bytes = fs.read(resolvePath(cwd, name));
  if (bytes === null) {
    out.push(name + ' FAIL | cannot read file');
    out.push('Verdict FAIL');
    return { code: 1, out };
  }
  const r = await verifyReceiptBytes(bytes, trust, opts);
  out.push(r.ok ? passLine(name, r) : name + ' FAIL | ' + r.reason);
  out.push(r.ok ? PASS_NOTE : 'Verdict FAIL');
  return { code: r.ok ? 0 : 1, out };
}

async function cmdChain(opts, cwd, fs) {
  const trust = await loadTrust(opts, cwd, fs);
  const out = [trustLine(trust)];
  const results = [];
  let ok = true;
  for (const name of opts.positional) {
    const bytes = fs.read(resolvePath(cwd, name));
    let r = bytes === null ? { ok: false, reason: 'cannot read file' } : await verifyReceiptBytes(bytes, trust, opts);
    if (r.ok && r.schema !== LINK_SCHEMA) r = { ok: false, reason: 'not a chain link (schema ' + r.schema + ')' };
    out.push(r.ok ? passLine(name, r) : name + ' FAIL | ' + r.reason);
    ok = ok && r.ok;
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
    (results.length === 1 ? ' link' : ' links') + ' | head ' + results[results.length - 1].digest);
  out.push(PASS_NOTE);
  return { code: 0, out };
}

function walkJson(fs, dir, rel, acc) {
  const entries = fs.list(dir);
  if (entries === null) return acc;
  for (const { name, dir: isDir } of entries) {
    const relPath = rel ? rel + '/' + name : name;
    if (isDir) walkJson(fs, joinPath(dir, name), relPath, acc);
    else if (name.endsWith('.json')) acc.push(relPath);
  }
  return acc;
}

async function cmdRepo(opts, cwd, fs) {
  const out = [];
  const rootArg = opts.positional[0] ?? '.';
  const root = resolvePath(cwd, rootArg);
  const research = 'docs/research';
  const defaultTrust = joinPath(root, research, 'trusted-keys.json');
  if (opts.trustedKey === undefined && opts.trusted === undefined) {
    opts = { ...opts, trusted: '/' + defaultTrust };
    if (!fs.exists(defaultTrust)) {
      refuse('no trusted keys: pass --trusted or --trusted-key, or add docs/research/trusted-keys.json');
    }
  }
  const trust = await loadTrust(opts, cwd, fs);
  const source = opts.trusted === '/' + defaultTrust ? 'file docs/research/trusted-keys.json' : trust.source;
  out.push('Trusted ' + source + ' (' + trust.keys.length + (trust.keys.length === 1 ? ' key)' : ' keys)'));

  const base = joinPath(root, research);
  if (!fs.isDir(base) || fs.isFile(base)) refuse('no docs/research directory under ' + rootArg);
  const items = walkJson(fs, base, '', []).map(r => ({ rel: research + '/' + r, path: joinPath(base, r) }));
  items.sort((a, b) => compareCodePoints(a.rel, b.rel));

  let passed = 0;
  let skipped = 0;
  let failed = 0;
  for (const item of items) {
    const bytes = fs.read(item.path);
    if (bytes === null) {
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
    const r = await verifyReceiptBytes(bytes, trust, opts);
    out.push(r.ok ? passLine(item.rel, r) : item.rel + ' FAIL | ' + r.reason);
    if (r.ok) passed += 1;
    else failed += 1;
  }
  const summary = passed + ' verified, ' + failed + ' failed, ' + skipped + ' skipped';
  if (failed > 0 || passed === 0) {
    out.push('Repo FAIL | ' + (failed > 0 ? summary : 'no receipts found'));
    out.push('Verdict FAIL');
    return { code: 1, out };
  }
  out.push('Repo PASS | ' + summary);
  out.push(PASS_NOTE);
  return { code: 0, out };
}

// ---------- argument parsing, as in the shells ----------

const COMMANDS = ['receipt', 'chain', 'repo', 'blu4'];
export const USAGE = [
  'predator-verify ' + CORE_VERSION + ' (browser page)',
  'Usage:',
  '  predator-verify receipt <file> (--trusted-key PEM | --trusted JSON) [--legacy-ed25519]',
  '  predator-verify chain <files...> (--trusted-key PEM | --trusted JSON) [--legacy-ed25519]',
  '  predator-verify repo [path] [--trusted-key PEM | --trusted JSON] [--legacy-ed25519]',
  '  predator-verify blu4 <files...> --trust JSON   (BLU4 contract v1 objects, oldest first)',
];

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
    if (flag === '--trusted-key' || flag === '--trusted' || flag === '--trust') {
      const value = inline ?? rest[++i];
      if (!isNonempty(value)) return { error: flag + ' needs a value' };
      opts[{ '--trusted': 'trusted', '--trusted-key': 'trustedKey', '--trust': 'trust' }[flag]] = value;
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

// run(argv, { fs, cwd }) -> { code, out, err? }, the same contract as the shells' run().
export async function run(argv, { fs, cwd = '' } = {}) {
  if (!SUBTLE) throw new Error('setCrypto was not called');
  if (argv.length === 0) return { code: 2, out: [], err: USAGE };
  if (!COMMANDS.includes(argv[0])) return usageError('unknown command ' + quote(argv[0]));
  const { opts, error } = parseArgv(argv);
  if (error) return usageError(error);
  const c = opts.command;
  const hasTrust = opts.trusted !== undefined || opts.trustedKey !== undefined;
  if (opts.staged) return usageError('--staged reads git, which a browser page cannot; use the command-line verifier');
  if (c === 'receipt' && opts.positional.length !== 1) return usageError('receipt takes exactly one file');
  if (c === 'chain' && opts.positional.length < 1) return usageError('chain takes one or more files, oldest first');
  if (c === 'repo' && opts.positional.length > 1) return usageError('repo takes at most one path');
  if ((c === 'receipt' || c === 'chain') && !hasTrust) return usageError(c + ' needs --trusted-key or --trusted');
  if (opts.trust !== undefined && c !== 'blu4') return usageError('--trust applies to blu4 only');
  if (c === 'blu4' && (hasTrust || opts.legacy || opts.staged)) {
    return usageError('blu4 takes --trust, not --trusted-key, --trusted, --legacy-ed25519 or --staged');
  }
  if (c === 'blu4' && (opts.trust === undefined || opts.positional.length < 1)) {
    return usageError('blu4 needs --trust and one or more files, oldest first');
  }
  cwd = normalizePath(cwd);
  try {
    if (c === 'receipt') return await cmdReceipt(opts, cwd, fs);
    if (c === 'chain') return await cmdChain(opts, cwd, fs);
    if (c === 'repo') return await cmdRepo(opts, cwd, fs);
    return await cmdBlu4(opts, cwd, fs);
  } catch (error) {
    if (error instanceof Refusal) return { code: 1, out: ['Verdict FAIL (' + error.message + ')'] };
    throw error;
  }
}
