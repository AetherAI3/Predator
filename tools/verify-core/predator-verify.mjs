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
  '  predator-verify blu4 <files...> --trust JSON   (BLU4 contract v1 objects, oldest first)',
  '  predator-verify blu4-why <files...> --trust JSON   (explain each hold and would-hold in those objects)',
  '  predator-verify catalog <file> --trust JSON [--at MS] [--min-generation N]   (ATL4S catalog v1)',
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
  if (edPointSmallOrder(der.subarray(12))) refuse('trusted key is a small-order Ed25519 point');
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

// ---------- BLU4 contract v1 ----------
// docs/research/blu4-contract-v1.md. Byte rules reused from ATL4S v2: canonical
// JSON, schema + NUL + statement as the signed message, base64url, DER SPKI.

export const BLU4_TRUST = 'blu4.trust/v1';
const OBS = 'blu4.observation/v1';
const HOLD = 'blu4.hold/v1';
const WOULD = 'blu4.would-hold/v1';
const CAP = 'blu4.capability/v1';
const ACT = 'blu4.action/v1';
const REC = 'blu4.recovery/v1';
const ANS = 'blu4.answer/v1';
// Promotion ladder (docs/research/blu4-promotion-ladder-v1.md). Additive: the six objects above are unchanged.
const POLICY = 'blu4.promotion-policy/v1';
const PROMO = 'blu4.promotion/v1';
const DEMO = 'blu4.demotion/v1';
const RUNGS = ['observe', 'would-hold', 'hold'];
const DAY_MS = 86400000;
const PPM = 1000000;
const BLU4_HYBRID = [CAP, POLICY, PROMO];
const BLU4_LIMIT = 32768;
const BLU4_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,127}$/;
const BLU4_PAIR_DOMAIN = Buffer.from('blu4.key-pair/v1\0', 'ascii');
const BLU4_PLANES = ['edge', 'host', 'route', 'app'];
const ED = 'Ed25519';
const ML = 'ML-DSA-65';
const BLU4_ALG = {
  [ED]: { der: 44, sig: 64, prefix: Buffer.from('302a300506032b6570032100', 'hex') },
  [ML]: { der: 1974, sig: 3309, prefix: Buffer.from('308207b2300b0609608648016503040312038207a100', 'hex') },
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
  [ANS]: [...COMMON, 'incident_id', 'host_id', 'rule_id', 'answer', 'at_ms'],
  [POLICY]: ['schema', 'issuer', 'issuer_key_fingerprint', 'audience', 'policy_id', 'written_at_ms',
    'min_would_hold_days', 'min_operator_decided', 'min_agreement_ppm', 'parent', 'generation'],
  [PROMO]: ['schema', 'issuer', 'issuer_key_fingerprint', 'audience', 'rule_id', 'rule_digest', 'from_rung',
    'to_rung', 'policy', 'replay_report', 'would_hold_report', 'would_hold_days', 'operator_agreed',
    'operator_disagreed', 'parent', 'generation', 'at_ms'],
  [DEMO]: [...COMMON, 'rule_id', 'rule_digest', 'from_rung', 'to_rung', 'reason', 'false_hold', 'verdict', 'at_ms'],
};
const BLU4_ROLE = { [OBS]: 'sensor', [HOLD]: 'receiver', [WOULD]: 'receiver', [CAP]: 'owner',
  [ACT]: 'receiver', [REC]: 'receiver', [ANS]: 'operator', [POLICY]: 'owner', [PROMO]: 'owner', [DEMO]: 'receiver' };
const BLU4_PARENTS = { [OBS]: [OBS], [HOLD]: [OBS], [WOULD]: [OBS], [CAP]: [CAP], [ACT]: [HOLD, REC],
  [REC]: [ACT], [ANS]: [HOLD, WOULD], [POLICY]: [POLICY], [PROMO]: [PROMO, DEMO], [DEMO]: [PROMO] };
const BLU4_ROLES = ['owner', 'receiver', 'sensor', 'operator'];
const BLU4_PASS = 'Verdict PASS (BLU4: signatures, parents, generations and capability scope verify under the trusted keys)';

const isId = v => typeof v === 'string' && BLU4_ID.test(v);
const isTime = v => Number.isSafeInteger(v) && v >= 0;
const isGeneration = v => Number.isSafeInteger(v) && v >= 1;
const isDigestOrNull = v => v === null || isDigest(v);
const sameMembers = (value, fields) => isObject(value) && Object.keys(value).length === fields.length &&
  fields.every(f => Object.hasOwn(value, f));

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
  const bytes = Buffer.from(text, 'base64url');
  if (bytes.length !== length || bytes.toString('base64url') !== text) {
    refuse('invalid base64url or length for ' + label);
  }
  return bytes;
}

export function blu4KeyFingerprint(ders) {
  const hash = createHash('sha256').update(BLU4_PAIR_DOMAIN);
  for (const der of ders) {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(der.length);
    hash.update(length).update(der);
  }
  return 'sha256:' + hash.digest('hex');
}

export function loadBlu4Trust(path, cwd) {
  const doc = parseStrict(decodeUtf8(readBytes(resolve(cwd, path), 'trust file')));
  if (!sameMembers(doc, ['schema', 'keys']) || doc.schema !== BLU4_TRUST || !Array.isArray(doc.keys) ||
      doc.keys.length === 0) {
    refuse('trust file must have exactly schema ' + BLU4_TRUST + ' and a nonempty keys array');
  }
  const byId = new Map();
  for (const entry of doc.keys) {
    if (!sameMembers(entry, ['id', 'role', 'plane', 'public_keys', 'key_fingerprint']) || !isId(entry.id) ||
        !BLU4_ROLES.includes(entry.role) ||
        (entry.role === 'sensor' ? !BLU4_PLANES.includes(entry.plane) : entry.plane !== null)) {
      refuse('invalid trust key entry');
    }
    if (byId.has(entry.id)) refuse('duplicate trust key id ' + quote(entry.id));
    const algs = entry.role === 'owner' ? [ED, ML] : [ED];
    if (!sameMembers(entry.public_keys, algs)) refuse('invalid public keys for ' + quote(entry.id));
    const ders = algs.map(alg => {
      const der = decodeB64url(entry.public_keys[alg], BLU4_ALG[alg].der, alg + ' public key');
      if (!der.subarray(0, BLU4_ALG[alg].prefix.length).equals(BLU4_ALG[alg].prefix)) {
        refuse('invalid public keys for ' + quote(entry.id));
      }
      return der;
    });
    if (!edPointBytesCanonical(ders[0].subarray(12)) || edPointSmallOrder(ders[0].subarray(12))) refuse('invalid public keys for ' + quote(entry.id));
    const fingerprint = blu4KeyFingerprint(ders);
    if (entry.key_fingerprint !== fingerprint) refuse('trust key fingerprint mismatch for ' + quote(entry.id));
    byId.set(entry.id, { id: entry.id, role: entry.role, plane: entry.plane, ders, fingerprint,
      ed: createPublicKey({ key: ders[0], format: 'der', type: 'spki' }) });
  }
  return { source: path, byId };
}

function checkBlu4Statement(s) {
  const fields = BLU4_FIELDS[s.schema];
  const bad = member => refuse('invalid ' + member);
  const signerKey = BLU4_HYBRID.includes(s.schema) ? 'issuer' : 'signer';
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
  } else if (s.schema === ANS) {
    for (const m of ['incident_id', 'host_id', 'rule_id']) if (!isId(s[m])) bad(m);
    if (!['agree', 'disagree'].includes(s.answer)) bad('answer');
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
          !Object.hasOwn(ACTION_KIND, e.action) || ACTION_KIND[e.action] !== e.resource_kind ||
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
  } else if (s.schema === POLICY) {
    for (const m of ['audience', 'policy_id']) if (!isId(s[m])) bad(m);
    if (!isTime(s.written_at_ms)) bad('written_at_ms');
    // Promotion to hold always rests on time in would-hold and on operator decisions.
    if (!isGeneration(s.min_would_hold_days)) bad('min_would_hold_days');
    if (!isGeneration(s.min_operator_decided)) bad('min_operator_decided');
    if (!Number.isSafeInteger(s.min_agreement_ppm) || s.min_agreement_ppm < 0 || s.min_agreement_ppm > PPM) {
      bad('min_agreement_ppm');
    }
  } else if (s.schema === PROMO) {
    for (const m of ['audience', 'rule_id']) if (!isId(s[m])) bad(m);
    if (!isDigest(s.rule_digest)) bad('rule_digest');
    const step = RUNGS.indexOf(s.from_rung);
    if (step < 0 || step > 1) bad('from_rung');
    if (s.to_rung !== RUNGS[step + 1]) bad('to_rung');
    if (!isDigest(s.policy)) bad('policy');
    if (!isDigest(s.replay_report)) bad('replay_report');
    for (const m of ['would_hold_days', 'operator_agreed', 'operator_disagreed']) if (!isTime(s[m])) bad(m);
    if (s.to_rung === 'would-hold') {
      // A rule entering would-hold has no would-hold record yet.
      if (s.would_hold_report !== null) bad('would_hold_report');
      for (const m of ['would_hold_days', 'operator_agreed', 'operator_disagreed']) if (s[m] !== 0) bad(m);
    } else if (!isDigest(s.would_hold_report)) {
      bad('would_hold_report');
    }
    if (!isTime(s.at_ms)) bad('at_ms');
  } else if (s.schema === DEMO) {
    if (!isId(s.rule_id)) bad('rule_id');
    if (!isDigest(s.rule_digest)) bad('rule_digest');
    if (s.from_rung !== 'hold') bad('from_rung');
    if (s.to_rung !== 'would-hold') bad('to_rung');
    if (s.reason !== 'FALSE_HOLD') bad('reason');
    if (!isDigest(s.false_hold)) bad('false_hold');
    if (!isDigest(s.verdict)) bad('verdict');
    if (!isTime(s.at_ms)) bad('at_ms');
  } else {
    if (!isId(s.incident_id)) bad('incident_id');
    if (!Object.hasOwn(ACTION_KIND, s.action)) bad('action');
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
  return fields;
}

let mlDsaAvailable;
function verifyMlDsa(der, message, context, signature) {
  let key;
  try {
    key = createPublicKey({ key: der, format: 'der', type: 'spki' });
  } catch {
    key = null;
  }
  const [major, minor] = process.versions.node.split('.').map(Number);
  mlDsaAvailable = key !== null && key.asymmetricKeyType === 'ml-dsa-65' &&
    (major > 24 || (major === 24 && minor >= 18));
  if (!mlDsaAvailable) refuse('ML-DSA-65 verification is not available in this runtime');
  return cryptoVerify(null, message, { key, context }, signature);
}

// Verifies one envelope on its own: bytes, shape, signer role, key, signatures.
export function verifyBlu4Bytes(bytes, trust) {
  if (bytes.length > BLU4_LIMIT) refuse('object exceeds 32768 bytes');
  const envelope = parseStrict(decodeUtf8(bytes));
  if (!sameMembers(envelope, ['signatures', 'statement']) || !isObject(envelope.signatures) ||
      !isObject(envelope.statement)) {
    refuse('not a BLU4 envelope (expected exactly signatures and statement)');
  }
  const s = envelope.statement;
  if (typeof s.schema !== 'string' || !Object.hasOwn(BLU4_FIELDS, s.schema)) refuse('unsupported BLU4 schema');
  if (!sameMembers(s, BLU4_FIELDS[s.schema])) refuse('unexpected or missing statement members');
  checkBlu4Statement(s);
  if (!bytes.equals(Buffer.from(canonicalJson(envelope), 'ascii'))) refuse('noncanonical JSON');
  const hybrid = BLU4_HYBRID.includes(s.schema);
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
  const message = Buffer.concat([Buffer.from(s.schema + '\0', 'ascii'), Buffer.from(canonicalJson(s), 'ascii')]);
  const edSig = decodeB64url(envelope.signatures[ED], 64, 'Ed25519 signature');
  if (!scalarBelowOrder(edSig.subarray(32)) || !cryptoVerify(null, message, key.ed, edSig)) {
    refuse('Ed25519 signature does not verify');
  }
  if (hybrid) {
    const mlSig = decodeB64url(envelope.signatures[ML], 3309, 'ML-DSA-65 signature');
    if (!verifyMlDsa(key.ders[1], message, Buffer.from(s.schema, 'ascii'), mlSig)) {
      refuse('ML-DSA-65 signature does not verify');
    }
  }
  return { statement: s, schema: s.schema, role: key.role, signer: signerId,
    profile: hybrid ? 'ed25519+ml-dsa-65' : 'ed25519',
    digest: 'sha256:' + sha256hex(bytes) };
}

function capabilityAt(cap, at, label) {
  if (at < cap.not_before_ms) refuse('capability is not yet valid at the ' + label + ' time');
  if (at >= cap.expires_at_ms) refuse('capability expired before the ' + label + ' time');
}

// Checks one verified object against the objects already accepted in this run.
function checkBlu4Links(r, seen) {
  const s = r.statement;
  if (seen.has(r.digest)) refuse('object appears twice in this run');
  if (s.parent === null) {
    if (s.schema === HOLD || s.schema === WOULD || s.schema === REC || s.schema === ANS || s.schema === DEMO ||
        (s.schema === ACT && s.trigger !== 'operator') || (s.schema === PROMO && s.from_rung !== 'observe')) {
      refuse('a root is not allowed for ' + s.schema);
    }
  } else {
    const parent = seen.get(s.parent);
    if (!parent) refuse('parent is not an earlier object in this run');
    const p = parent.statement;
    if (!BLU4_PARENTS[s.schema].includes(p.schema)) refuse('parent kind ' + p.schema + ' is not allowed for ' + s.schema);
    if (s.generation <= p.generation) refuse('generation does not rise above the parent');
    if ((s.schema === OBS || s.schema === CAP || s.schema === POLICY) && parent.signer !== r.signer) {
      refuse('parent has a different signer');
    }
    if (s.schema === POLICY && p.audience !== s.audience) refuse('parent has a different audience');
    if (s.schema === ACT || s.schema === REC) {
      if (parent.signer !== r.signer) refuse('parent has a different signer');
      if (p.incident_id !== s.incident_id) refuse('parent has a different incident_id');
    }
    if (s.schema === ANS) {
      if (p.incident_id !== s.incident_id || p.host_id !== s.host_id || p.rule_id !== s.rule_id) {
        refuse('answer names another incident, host or rule than its decision');
      }
      if (s.at_ms < p.at_ms) refuse('answer is dated before its decision');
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
  if (s.schema === PROMO || s.schema === DEMO) checkLadderLinks(r, seen);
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

// Promotion ladder: one rule moves observe -> would-hold -> hold only on owner-signed evidence,
// and falls back to would-hold on a receiver-signed demotion that names the false hold.
function checkLadderLinks(r, seen) {
  const s = r.statement;
  const receiver = s.schema === PROMO ? s.audience : r.signer;
  let since = null;
  if (s.parent !== null) {
    const parent = seen.get(s.parent);
    const p = parent.statement;
    if (p.rule_id !== s.rule_id || p.rule_digest !== s.rule_digest) refuse('parent is for another rule');
    if ((p.schema === PROMO ? p.audience : parent.signer) !== receiver) refuse('parent is for another receiver');
    if (p.to_rung !== s.from_rung) refuse('from_rung is not the rung the parent left the rule on');
    if (p.at_ms > s.at_ms) refuse('parent is dated after this record');
    since = p.at_ms;
  }
  if (s.schema === PROMO) {
    const policy = seen.get(s.policy);
    if (!policy || policy.schema !== POLICY) refuse('policy is not an earlier promotion policy in this run');
    const t = policy.statement;
    if (policy.signer !== r.signer || t.audience !== s.audience) refuse('policy is for another owner or receiver');
    if (t.written_at_ms >= s.at_ms) refuse('promotion policy was not written before the promotion');
    if (s.to_rung === 'hold') {
      const decided = s.operator_agreed + s.operator_disagreed;
      if (s.would_hold_days > Math.floor((s.at_ms - since) / DAY_MS)) {
        refuse('would_hold_days exceeds the time since the rule entered would-hold');
      }
      if (s.would_hold_days < t.min_would_hold_days) refuse('would_hold_days is below the policy threshold');
      if (decided < t.min_operator_decided) refuse('operator decisions are below the policy threshold');
      if (BigInt(s.operator_agreed) * BigInt(PPM) < BigInt(t.min_agreement_ppm) * BigInt(decided)) {
        refuse('operator agreement share is below the policy threshold');
      }
    }
  } else {
    const p = seen.get(s.parent).statement;
    if (p.schema !== PROMO || p.to_rung !== 'hold') refuse('a demotion needs a promotion to hold as its parent');
    const hold = seen.get(s.false_hold);
    if (!hold || hold.schema !== HOLD) refuse('false_hold is not an earlier hold in this run');
    if (hold.signer !== r.signer || hold.statement.rule_id !== s.rule_id) {
      refuse('false_hold is for another receiver or rule');
    }
    if (hold.statement.at_ms < p.at_ms || hold.statement.at_ms > s.at_ms) {
      refuse('false_hold was not made while the rule was at hold');
    }
  }
}

// Verifies the files oldest first.
function blu4Run(opts, cwd) {
  const trust = loadBlu4Trust(opts.trust, cwd);
  const out = ['Trusted BLU4 file ' + opts.trust + ' (' + trust.byId.size + (trust.byId.size === 1 ? ' key)' : ' keys)')];
  const seen = new Map();
  const order = [];
  for (const name of opts.positional) {
    try {
      let bytes;
      try {
        bytes = readFileSync(resolve(cwd, name));
      } catch {
        refuse('cannot read file');
      }
      const r = verifyBlu4Bytes(bytes, trust);
      checkBlu4Links(r, seen);
      r.name = name;
      seen.set(r.digest, r);
      order.push(r);
      out.push(name + ' PASS | ' + r.schema + ' | ' + r.profile + ' | ' + r.role + ' ' + r.signer + ' | ' + r.digest);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      out.push(name + ' FAIL | ' + error.message);
      out.push('Verdict FAIL');
      return { ok: false, out, order, seen };
    }
  }
  return { ok: true, out, order, seen };
}

function cmdBlu4(opts, cwd) {
  const { ok, out, order } = blu4Run(opts, cwd);
  if (!ok) return { code: 1, out };
  const parents = new Set(order.map(r => r.statement.parent));
  out.push('Heads ' + order.filter(r => !parents.has(r.digest)).map(r => r.digest).join(' '));
  out.push(BLU4_PASS);
  return { code: 0, out };
}

// ---------- BLU4 why view ----------
// docs/research/blu4-why-v1.md. Rebuilt from verified objects only: no receiver state,
// no clock, no network. Mirrors the Python shell line for line.

const WHY_PASS = 'Verdict PASS (why view rebuilt from verified objects only; it explains the records, ' +
  'not whether the traffic was an attack)';
const ISO_LIMIT_MS = 253402300799999;

export function whyTime(ms) {
  if (ms > ISO_LIMIT_MS) return String(ms) + ' ms';
  return new Date(ms).toISOString();
}

export function whyOffset(ms, decided) {
  const d = ms - decided;
  if (d === 0) return 'at the decision';
  const a = Math.abs(d);
  return Math.floor(a / 1000) + '.' + String(a % 1000).padStart(3, '0') + ' s ' + (d < 0 ? 'before' : 'after');
}

function obsLine(r, decided, note) {
  const s = r.statement;
  const line = '    ' + s.plane + ' | ' + r.signer + ' | ' + s.state + ' | ' + whyTime(s.at_ms) + ' | ' +
    whyOffset(s.at_ms, decided) + ' | ' + r.digest;
  return line + (note ? ' | ' + note : '');
}

// The latest answer per operator: highest generation, then latest at_ms, then highest digest.
function answerOutranks(a, b) {
  if (a.statement.generation !== b.statement.generation) return a.statement.generation > b.statement.generation;
  if (a.statement.at_ms !== b.statement.at_ms) return a.statement.at_ms > b.statement.at_ms;
  return a.digest > b.digest;
}

function standingAnswers(answers) {
  const standing = new Map();
  for (const a of answers) {
    const prev = standing.get(a.signer);
    if (!prev || answerOutranks(a, prev)) standing.set(a.signer, a);
  }
  return [...standing.keys()].sort(compareCodePoints).map(k => standing.get(k));
}

function answerVerdict(answers) {
  const values = new Set(standingAnswers(answers).map(a => a.statement.answer));
  if (values.size === 0) return 'none';
  return values.size === 1 ? [...values][0] : 'split';
}

export function whyLines(order) {
  const out = [];
  const decisions = order.filter(r => r.schema === HOLD || r.schema === WOULD);
  const totals = { decisions: decisions.length, answered: 0, agree: 0, disagree: 0, split: 0 };
  decisions.forEach((d, i) => {
    const s = d.statement;
    const decided = s.at_ms;
    const kind = d.schema === HOLD ? 'hold' : 'would-hold';
    const verb = d.schema === HOLD ? 'held' : 'would have held';
    out.push('');
    out.push('Decision ' + (i + 1) + ' of ' + decisions.length + ' | ' + kind + ' | ' + d.digest);
    out.push('  Receiver ' + d.signer + ' ' + verb + ' host ' + s.host_id + ' for rule ' + s.rule_id +
      ' (incident ' + s.incident_id + ') at ' + whyTime(decided) + '.');
    const evidence = order.filter(r => s.evidence.includes(r.digest));
    const planes = [...new Set(evidence.map(r => r.statement.plane))].sort(compareCodePoints);
    out.push('  Evidence: ' + evidence.length + (evidence.length === 1 ? ' observation' : ' observations') +
      ' from ' + planes.length + (planes.length === 1 ? ' plane (' : ' planes (') + planes.join(', ') + ')');
    for (const r of evidence) out.push(obsLine(r, decided, r.digest === s.parent ? 'trigger' : ''));
    const citedSigners = new Set(evidence.map(r => r.signer));
    const same = order.filter(r => r.schema === OBS && r.statement.host_id === s.host_id &&
      r.statement.rule_id === s.rule_id);
    const latest = new Map();
    for (const r of same) {
      if (!s.evidence.includes(r.digest) && !citedSigners.has(r.signer) && r.statement.at_ms <= decided) {
        const prev = latest.get(r.signer);
        if (!prev || r.statement.generation > prev.statement.generation) latest.set(r.signer, r);
      }
    }
    const latestSet = new Set(latest.values());
    const uncited = order.filter(r => latestSet.has(r));
    out.push('  Not cited, same host and rule, up to the decision: ' + (uncited.length ? String(uncited.length) : 'none'));
    for (const r of uncited) out.push(obsLine(r, decided, ''));
    const withdrawnSet = new Set();
    for (const e of evidence) {
      const es = e.statement;
      if (es.state !== 'firing') continue;
      const later = same.filter(r => r.signer === e.signer && (r.statement.state === 'quiet' ||
        r.statement.state === 'healthy') && r.statement.generation > es.generation && r.statement.at_ms >= es.at_ms);
      if (later.length) {
        withdrawnSet.add(later.reduce((m, r) => (r.statement.generation < m.statement.generation ? r : m)));
      }
    }
    const withdrawn = order.filter(r => withdrawnSet.has(r));
    out.push('  Withdrawn later by the same sensor: ' + (withdrawn.length ? String(withdrawn.length) : 'none'));
    for (const r of withdrawn) {
      const when = r.statement.at_ms < decided ? 'before the decision' : 'after the decision';
      out.push(obsLine(r, decided, 'withdrew ' + when));
    }
    if (d.schema === HOLD) {
      const effects = [];
      const frontier = new Set([d.digest]);
      for (const r of order) {
        if ((r.schema === ACT || r.schema === REC) && frontier.has(r.statement.parent)) {
          effects.push(r);
          frontier.add(r.digest);
        }
      }
      out.push('  Effects: ' + (effects.length ? String(effects.length) : 'none'));
      for (const r of effects) {
        const es = r.statement;
        out.push('    ' + (r.schema === ACT ? 'action' : 'recovery') + ' | ' + es.action + ' | ' + es.from_state +
          ' -> ' + es.to_state + ' | ' + whyTime(es.at_ms) + ' | ' + whyOffset(es.at_ms, decided) + ' | ' + r.digest);
      }
    }
    const answers = order.filter(r => r.schema === ANS && r.statement.parent === d.digest);
    out.push('  Operator answers: ' + (answers.length ? String(answers.length) : 'none'));
    const standing = new Set(standingAnswers(answers));
    for (const r of answers) {
      const a = r.statement;
      out.push('    ' + a.answer + ' | ' + r.signer + ' | ' + whyTime(a.at_ms) + ' | ' + whyOffset(a.at_ms, decided) +
        ' | ' + r.digest + (standing.has(r) ? ' | standing' : ' | superseded'));
    }
    const verdict = answerVerdict(answers);
    out.push('  Operator verdict: ' + verdict);
    if (verdict !== 'none') {
      totals.answered += 1;
      totals[verdict] += 1;
    }
  });
  return { lines: out, totals };
}

function cmdBlu4Why(opts, cwd) {
  const { ok, out, order } = blu4Run(opts, cwd);
  if (!ok) return { code: 1, out };
  const { lines, totals: t } = whyLines(order);
  out.push(...lines);
  out.push('');
  out.push('Decisions ' + t.decisions + ' | with an operator answer ' + t.answered + ' | agree ' + t.agree +
    ' | disagree ' + t.disagree + ' | split ' + t.split);
  out.push(WHY_PASS);
  return { code: 0, out };
}

// ---------- ATL4S catalog v1 ----------
// docs/research/atl4s-catalog-v1.md. Mirrors the Python shell check for check. Byte
// rules reused from ATL4S v2; the BLU4 helpers above already implement them.

export const CATALOG = 'atlas.delivery-catalog/v1';
const CATALOG_TRUST = 'atlas.delivery-catalog-trust/v1';
const CATALOG_PAIR_DOMAIN = Buffer.from(CATALOG + '/key-pair\0', 'ascii');
const CATALOG_FIELDS = ['schema', 'issuer', 'issuer_key_fingerprint', 'audience', 'generation', 'issued_at_ms',
  'expires_at_ms', 'packages'];
const CATALOG_PACKAGE = ['name', 'path', 'package_digest', 'size', 'suite', 'generation', 'sender_sha256',
  'recipient_sha256'];
const CATALOG_SUITES = ['v1', 'cnsa2', 'slh192'];
const CATALOG_PATH = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}){0,7}$/;
const CATALOG_MAX_SIZE = 16777216;

export function catalogPairFingerprint(ders) {
  const hash = createHash('sha256').update(CATALOG_PAIR_DOMAIN);
  for (const der of ders) {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(der.length);
    hash.update(length).update(der);
  }
  return 'sha256:' + hash.digest('hex');
}

export function loadCatalogTrust(path, cwd) {
  const bytes = readBytes(resolve(cwd, path), 'trust file');
  const doc = parseStrict(decodeUtf8(bytes));
  if (!sameMembers(doc, ['schema', 'issuer', 'audience', 'public_keys', 'key_pair_fingerprint']) ||
      doc.schema !== CATALOG_TRUST || !isId(doc.issuer) || !isId(doc.audience) ||
      !sameMembers(doc.public_keys, [ED, ML])) {
    refuse('trust file must be exactly an ' + CATALOG_TRUST + ' record');
  }
  if (!bytes.equals(Buffer.from(canonicalJson(doc), 'ascii'))) refuse('trust file is not canonical JSON');
  const ders = [ED, ML].map(alg => {
    const der = decodeB64url(doc.public_keys[alg], BLU4_ALG[alg].der, alg + ' public key');
    if (!der.subarray(0, BLU4_ALG[alg].prefix.length).equals(BLU4_ALG[alg].prefix)) refuse('invalid ' + alg + ' public key');
    return der;
  });
  if (!edPointBytesCanonical(ders[0].subarray(12)) || edPointSmallOrder(ders[0].subarray(12))) refuse('invalid Ed25519 public key');
  const fingerprint = catalogPairFingerprint(ders);
  if (doc.key_pair_fingerprint !== fingerprint) refuse('trust key-pair fingerprint mismatch');
  return { issuer: doc.issuer, audience: doc.audience, ders, fingerprint,
    ed: createPublicKey({ key: ders[0], format: 'der', type: 'spki' }) };
}

function checkCatalogStatement(s) {
  for (const m of ['issuer', 'audience']) if (!isId(s[m])) refuse('invalid ' + m);
  if (!isDigest(s.issuer_key_fingerprint)) refuse('invalid issuer_key_fingerprint');
  if (!isGeneration(s.generation)) refuse('invalid generation');
  if (!isTime(s.issued_at_ms) || !isTime(s.expires_at_ms) || !(s.expires_at_ms - s.issued_at_ms > 0) ||
      s.expires_at_ms - s.issued_at_ms > MAX_LIFETIME_MS) {
    refuse('invalid validity window');
  }
  const packages = s.packages;
  if (!Array.isArray(packages) || packages.length < 1 || packages.length > 32) refuse('invalid packages');
  const names = new Set();
  for (const p of packages) {
    if (!sameMembers(p, CATALOG_PACKAGE)) refuse('invalid package members');
    if (!isId(p.name)) refuse('invalid package name');
    if (names.has(p.name)) refuse('duplicate package name ' + quote(p.name));
    names.add(p.name);
    if (typeof p.path !== 'string' || !CATALOG_PATH.test(p.path)) refuse('invalid package path');
    if (!Number.isSafeInteger(p.size) || p.size < 1 || p.size > CATALOG_MAX_SIZE) refuse('invalid package size');
    if (typeof p.suite !== 'string' || !CATALOG_SUITES.includes(p.suite)) refuse('invalid package suite');
    if (!isGeneration(p.generation)) refuse('invalid package generation');
    for (const m of ['package_digest', 'sender_sha256', 'recipient_sha256']) {
      if (!isDigest(p[m])) refuse('invalid package ' + m);
    }
  }
}

// Rules 1-5 of the catalog contract: bytes, shape, keys, both signatures, audience, time.
export function verifyCatalogBytes(bytes, trust, at, minGeneration) {
  if (bytes.length > BLU4_LIMIT) refuse('catalog exceeds 32768 bytes');
  const envelope = parseStrict(decodeUtf8(bytes));
  if (!sameMembers(envelope, ['signatures', 'statement']) || !isObject(envelope.signatures) ||
      !isObject(envelope.statement)) {
    refuse('not a catalog envelope (expected exactly signatures and statement)');
  }
  const s = envelope.statement;
  if (s.schema !== CATALOG) refuse('unsupported catalog schema');
  if (!sameMembers(s, CATALOG_FIELDS)) refuse('unexpected or missing statement members');
  checkCatalogStatement(s);
  if (!bytes.equals(Buffer.from(canonicalJson(envelope), 'ascii'))) refuse('noncanonical JSON');
  if (!sameMembers(envelope.signatures, [ED, ML])) refuse('signatures must be exactly Ed25519 and ML-DSA-65');
  if (s.issuer !== trust.issuer) refuse('catalog issuer does not match the trust record');
  if (s.issuer_key_fingerprint !== trust.fingerprint) refuse('issuer key fingerprint does not match the trusted pair');
  const message = Buffer.concat([Buffer.from(CATALOG + '\0', 'ascii'), Buffer.from(canonicalJson(s), 'ascii')]);
  const edSig = decodeB64url(envelope.signatures[ED], 64, 'Ed25519 signature');
  if (!scalarBelowOrder(edSig.subarray(32)) || !cryptoVerify(null, message, trust.ed, edSig)) {
    refuse('Ed25519 signature does not verify');
  }
  const mlSig = decodeB64url(envelope.signatures[ML], 3309, 'ML-DSA-65 signature');
  if (!verifyMlDsa(trust.ders[1], message, Buffer.from(CATALOG, 'ascii'), mlSig)) {
    refuse('ML-DSA-65 signature does not verify');
  }
  if (s.audience !== trust.audience) refuse('catalog audience does not match the trust record');
  if (at < s.issued_at_ms) refuse('catalog is not yet valid at the given time');
  if (at >= s.expires_at_ms) refuse('catalog expired before the given time');
  if (minGeneration !== undefined && s.generation < minGeneration) {
    refuse('generation ' + s.generation + ' is lower than ' + minGeneration);
  }
  return { statement: s, snapshot: 'sha256:' + sha256hex(bytes) };
}

function cmdCatalog(opts, cwd, nowMs) {
  const trust = loadCatalogTrust(opts.trust, cwd);
  const out = ['Trusted catalog issuer ' + trust.issuer + ' ' + trust.fingerprint + ' from ' + opts.trust];
  const name = opts.positional[0];
  const at = opts.at ?? nowMs;
  let result;
  try {
    let bytes;
    try {
      bytes = readFileSync(resolve(cwd, name));
    } catch {
      refuse('cannot read file');
    }
    result = verifyCatalogBytes(bytes, trust, at, opts.minGeneration);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return { code: 1, out: [...out, name + ' FAIL | ' + error.message, 'Verdict FAIL'] };
  }
  const s = result.statement;
  const count = s.packages.length;
  out.push(name + ' PASS | ' + CATALOG + ' | ed25519+ml-dsa-65 | issuer ' + s.issuer + ' | generation ' +
    s.generation + ' | ' + count + (count === 1 ? ' package' : ' packages') + ' | ' + result.snapshot);
  for (const p of s.packages) {
    out.push('Package ' + p.name + ' | ' + p.suite + ' | generation ' + p.generation + ' | ' + p.size + ' bytes | ' +
      p.package_digest);
  }
  const when = opts.at !== undefined ? 'at ' + opts.at : 'now';
  out.push('Verdict PASS (catalog: both signatures verify under the trusted pair and it is valid ' + when + ')');
  return { code: 0, out };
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

const COMMANDS = ['receipt', 'chain', 'repo', 'fixtures', 'blu4', 'blu4-why', 'catalog'];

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
    } else if (flag === '--at' || flag === '--min-generation') {
      const value = inline ?? rest[++i];
      if (typeof value !== 'string' || !/^(?:0|[1-9][0-9]{0,15})$/.test(value) || Number(value) > Number.MAX_SAFE_INTEGER) {
        return { error: flag + ' needs a whole number from 0 to 9007199254740991' };
      }
      opts[flag === '--at' ? 'at' : 'minGeneration'] = Number(value);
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
  if (opts.trust !== undefined && c !== 'blu4' && c !== 'blu4-why' && c !== 'catalog') {
    return usageError('--trust applies to blu4, blu4-why and catalog only');
  }
  if ((opts.at !== undefined || opts.minGeneration !== undefined) && c !== 'catalog') {
    return usageError('--at and --min-generation apply to catalog only');
  }
  if (c === 'catalog' && (hasTrust || opts.legacy || opts.staged)) {
    return usageError('catalog takes --trust, not --trusted-key, --trusted, --legacy-ed25519 or --staged');
  }
  if (c === 'catalog' && (opts.trust === undefined || opts.positional.length !== 1)) {
    return usageError('catalog needs --trust and exactly one file');
  }
  if ((c === 'blu4' || c === 'blu4-why') && (hasTrust || opts.legacy || opts.staged)) {
    return usageError(c + ' takes --trust, not --trusted-key, --trusted, --legacy-ed25519 or --staged');
  }
  if ((c === 'blu4' || c === 'blu4-why') && (opts.trust === undefined || opts.positional.length < 1)) {
    return usageError(c + ' needs --trust and one or more files, oldest first');
  }
  try {
    if (c === 'receipt') return cmdReceipt(opts, cwd);
    if (c === 'chain') return cmdChain(opts, cwd);
    if (c === 'repo') return cmdRepo(opts, cwd);
    if (c === 'blu4') return cmdBlu4(opts, cwd);
    if (c === 'blu4-why') return cmdBlu4Why(opts, cwd);
    if (c === 'catalog') return cmdCatalog(opts, cwd, Date.now());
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
