// SPDX-License-Identifier: MIT
import { createHash, createPublicKey, verify } from 'node:crypto';
import { closeSync, openSync, readSync } from 'node:fs';
import { parseArgs } from 'node:util';

export const receiptSchema = 'atlas.delivery-client-receipt/v2';
export const reviewSchema = 'atlas.delivery-client-receipt-review/v2';
export const mlContext = Buffer.from(receiptSchema, 'ascii');
const messageDomain = Buffer.from(receiptSchema + '\0', 'ascii');
const pairDomain = Buffer.from(receiptSchema + '/key-pair\0', 'ascii');
const inputLimit = 32_768;
const identity = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,127}$/;
const challenge = /^[0-9a-f]{64}$/;
const digest = /^sha256:[0-9a-f]{64}$/;
const algorithms = [
  { id: 'Ed25519', type: 'ed25519', derBytes: 44, sigBytes: 64, prefix: '302a300506032b6570032100' },
  { id: 'ML-DSA-65', type: 'ml-dsa-65', derBytes: 1974, sigBytes: 3309,
    prefix: '308207b2300b0609608648016503040312038207a100', context: mlContext },
];
const algorithmIds = algorithms.map(({ id }) => id);
const reviewBindings = [
  'issuer', 'issuer_key_pair_fingerprint', 'audience', 'challenge', 'operation', 'plan_digest', 'package_digest',
];

function requireShape(value, fields, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== fields.length || !fields.every(field => Object.hasOwn(value, field))) {
    throw new Error('Invalid ' + label + ' members.');
  }
}

function isText(value) {
  return typeof value === 'string' && value.length > 0 && value.isWellFormed();
}

function matches(value, pattern) {
  return typeof value === 'string' && pattern.test(value);
}

function requireBindings(value, label) {
  if (!matches(value.issuer, identity) || !matches(value.audience, identity) ||
      !matches(value.challenge, challenge) || !isText(value.operation) ||
      ![value.issuer_key_pair_fingerprint, value.plan_digest, value.package_digest].every(item => matches(item, digest))) {
    throw new Error('Invalid issuer, audience, challenge, operation, or digest in ' + label + '.');
  }
}

function validateReceipt(receipt) {
  requireShape(receipt, ['statement', 'signatures'], 'v2 receipt');
  requireShape(receipt.signatures, algorithmIds, 'v2 signatures');
  const { statement } = receipt;
  requireShape(statement, [
    'schema', ...reviewBindings, 'apply_generation', 'rollback_generation', 'offline_trust', 'verified_checks',
  ], 'v2 statement');
  if (statement.schema !== receiptSchema) throw new Error('Unsupported receipt schema.');
  requireBindings(statement, 'v2 statement');

  const { apply_generation: apply, rollback_generation: rollback, offline_trust: trust } = statement;
  requireShape(trust, ['sequence', 'snapshot_digest'], 'offline trust');
  if (!Number.isSafeInteger(apply) || apply < 1 ||
      (rollback !== null && (!Number.isSafeInteger(rollback) || rollback <= apply))) {
    throw new Error('Invalid apply or rollback generation.');
  }
  if (!Number.isSafeInteger(trust.sequence) || trust.sequence < 0 || !matches(trust.snapshot_digest, digest)) {
    throw new Error('Invalid offline trust snapshot.');
  }
  if (!Array.isArray(statement.verified_checks) || !statement.verified_checks.every(isText)) {
    throw new Error('Invalid verified checks.');
  }
  for (const { id } of algorithms) {
    if (typeof receipt.signatures[id] !== 'string') throw new Error('Invalid ' + id + ' signature.');
  }
}

function validateReview(review) {
  requireShape(review, ['schema', ...reviewBindings, 'outcome', 'public_keys'], 'reviewer record');
  if (review.schema !== reviewSchema) throw new Error('Unsupported reviewer schema.');
  requireBindings(review, 'reviewer record');
  requireShape(review.public_keys, algorithmIds, 'reviewer public keys');
  if (!['APPLIED', 'ROLLED_BACK'].includes(review.outcome)) throw new Error('Invalid reviewer outcome.');
  for (const { id } of algorithms) {
    if (typeof review.public_keys[id] !== 'string') throw new Error('Invalid ' + id + ' public key.');
  }
}

function quote(value) {
  return JSON.stringify(value).replace(/[^\x20-\x7e]/g, char =>
    '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
}

// All member names in the closed profile are ASCII. Validation precedes
// re-encoding, so untrusted inputs cannot introduce deep or arbitrary shapes.
export function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => quote(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  }
  return quote(value);
}

export function signedMessage(statement) {
  return Buffer.concat([messageDomain, Buffer.from(canonicalJson(statement), 'ascii')]);
}

export function pairFingerprint(edDer, mlDer) {
  const hash = createHash('sha256').update(pairDomain);
  for (const der of [edDer, mlDer]) {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(der.length);
    hash.update(length).update(der);
  }
  return 'sha256:' + hash.digest('hex');
}

function readCanonical(path, label, validate) {
  const bytes = Buffer.alloc(inputLimit + 1);
  const file = openSync(path, 'r');
  let size = 0;
  try {
    while (size < bytes.length) {
      const count = readSync(file, bytes, size, bytes.length - size, null);
      if (count === 0) break;
      size += count;
    }
  } finally {
    closeSync(file);
  }
  if (size > inputLimit) throw new Error(label + ' exceeds 32768 bytes.');
  const input = bytes.subarray(0, size);
  let value;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input));
  } catch {
    throw new Error('Invalid UTF-8 JSON in ' + label + '.');
  }
  validate(value);
  // Exact byte equality rejects every duplicate, including escaped aliases,
  // even when JSON.parse collapses duplicates to the same final value.
  if (!input.equals(Buffer.from(canonicalJson(value), 'ascii'))) {
    throw new Error('Noncanonical JSON or duplicate key in ' + label + '.');
  }
  return value;
}

function decodeBase64url(text, length, label) {
  const bytes = Buffer.from(text, 'base64url');
  if (bytes.length !== length || bytes.toString('base64url') !== text) {
    throw new Error('Invalid base64url or byte length for ' + label + '.');
  }
  return bytes;
}

function readPublicKey(der, { id, type, prefix }) {
  if (!der.subarray(0, prefix.length / 2).equals(Buffer.from(prefix, 'hex'))) {
    throw new Error('Invalid DER SPKI for ' + id + '.');
  }
  let key;
  try {
    key = createPublicKey({ key: der, format: 'der', type: 'spki' });
  } catch {
    throw new Error('Cannot import ' + id + ' public key. Use a Node runtime with both signature algorithms.');
  }
  if (key.asymmetricKeyType !== type || !key.export({ format: 'der', type: 'spki' }).equals(der)) {
    throw new Error('Invalid DER SPKI for ' + id + '.');
  }
  return key;
}

export function runStrictV2(args) {
  const { values, tokens } = parseArgs({
    args,
    options: { receipt: { type: 'string' }, expectations: { type: 'string' } },
    tokens: true,
  });
  if (tokens.length !== 2 || !values.receipt || !values.expectations) {
    throw new Error('Strict v2 requires --receipt FILE and --expectations FILE, each supplied once.');
  }
  // Older Node releases can accept an options object without applying its
  // context. Refuse them before invoking the ML-DSA provider.
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 24 || (major === 24 && minor < 18)) {
    throw new Error('Strict v2 requires Node.js 24.18.0 or newer with ML-DSA context support.');
  }
  const review = readCanonical(values.expectations, 'reviewer record', validateReview);
  const { statement, signatures } = readCanonical(values.receipt, 'receipt', validateReceipt);
  const der = algorithms.map(({ id, derBytes }) => decodeBase64url(review.public_keys[id], derBytes, id + ' key'));
  const fingerprint = pairFingerprint(...der);
  if (fingerprint !== review.issuer_key_pair_fingerprint) {
    throw new Error('Reviewer issuer key-pair fingerprint mismatch.');
  }

  const message = signedMessage(statement);
  for (const [index, algorithm] of algorithms.entries()) {
    const { id, sigBytes, context } = algorithm;
    const key = readPublicKey(der[index], algorithm);
    const signature = decodeBase64url(signatures[id], sigBytes, id + ' signature');
    if (!verify(null, message, context ? { key, context } : key, signature)) {
      throw new Error('Invalid ' + id + ' signature for the enrolled issuer.');
    }
  }
  for (const field of reviewBindings) {
    if (statement[field] !== review[field]) throw new Error('Reviewer expectation mismatch for ' + field + '.');
  }
  const outcome = statement.rollback_generation === null ? 'APPLIED' : 'ROLLED_BACK';
  if (outcome !== review.outcome) throw new Error('Reviewer expectation mismatch for outcome.');
  console.log(JSON.stringify({ verdict: 'PASS', schema: receiptSchema, outcome, issuer: statement.issuer,
    issuer_key_pair_fingerprint: fingerprint, verified_signatures: algorithmIds }));
  return true;
}
