// SPDX-License-Identifier: MIT
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const evidence = new URL('../docs/research/atlas-delivery-evidence/', import.meta.url);
const demoKeyDer = 'MCowBQYDK2VwAyEAP9ya4Yf/ko8sXuVIcCh+EvFvdcsXSXzT6cp2K6a/rz0=';
const schema = 'atlas.delivery-client-receipt/v1';
const digestPattern = /^sha256:[0-9a-f]{64}$/;
const outcomes = ['APPLIED', 'ROLLED_BACK'];
const usage = [
  'node tools/verify-atlas-receipt.mjs --demo',
  'node tools/verify-atlas-receipt.mjs --receipt FILE --trusted-key PEM',
  '  --expected-plan sha256:HEX --expected-package sha256:HEX',
  '  --expected-outcome APPLIED|ROLLED_BACK --challenge CHALLENGE',
].join('\n');

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonemptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function isDigest(value) {
  return typeof value === 'string' && digestPattern.test(value);
}

function readInput(path, label) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path));
  } catch (error) {
    throw new Error('Cannot read ' + label + ' as UTF-8: ' + error.message);
  }
}

function parseReceipt(text) {
  let receipt;
  try {
    receipt = JSON.parse(text);
  } catch {
    throw new Error('Malformed receipt: invalid JSON.');
  }

  // JSON.parse discards duplicate members and collapses 1 and 1.0 to one
  // value. Check the source tokens before treating the parsed values as signed.
  const containers = [];
  const memberSeparator = /[ \t\r\n]*:/y;
  for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]]|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi)) {
    const raw = token[0];
    switch (raw[0]) {
      case '{':
        containers.push(new Set());
        break;
      case '[':
        containers.push(null);
        break;
      case '}':
      case ']':
        containers.pop();
        break;
      case '"': {
        memberSeparator.lastIndex = token.index + raw.length;
        if (!memberSeparator.test(text)) break;
        const members = containers.at(-1);
        const key = JSON.parse(raw);
        if (members.has(key)) throw new Error('Malformed receipt: duplicate JSON object key.');
        members.add(key);
        break;
      }
      default:
        if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
          throw new Error('Malformed receipt: JSON numbers must be safe integers.');
        }
    }
  }

  if (!isObject(receipt) || !isObject(receipt.statement) || Object.keys(receipt).length !== 2) {
    throw new Error('Malformed receipt: expected a statement and signature envelope.');
  }
  if (typeof receipt.signature !== 'string' || !/^[0-9a-f]{128}$/i.test(receipt.signature)) {
    throw new Error('Malformed receipt: expected a 64-byte Ed25519 signature in hex.');
  }

  const statement = receipt.statement;
  if (statement.schema !== schema) throw new Error('Malformed receipt: unsupported statement schema.');
  if (!isNonemptyString(statement.operation) || !isNonemptyString(statement.challenge)) {
    throw new Error('Malformed receipt: expected a nonempty operation and challenge.');
  }
  if (!isDigest(statement.plan_digest) || !isDigest(statement.package_digest)) {
    throw new Error('Malformed receipt: expected SHA-256 plan and package digests.');
  }
  const { apply_generation: apply, rollback_generation: rollback, offline_trust: trust } = statement;
  if (!Number.isSafeInteger(apply) || apply < 1 ||
      (rollback !== null && (!Number.isSafeInteger(rollback) || rollback <= apply))) {
    throw new Error('Malformed receipt: invalid apply or rollback generation.');
  }
  if (!isObject(trust) || !Number.isSafeInteger(trust.sequence) ||
      trust.sequence < 0 || !isDigest(trust.snapshot_digest)) {
    throw new Error('Malformed receipt: invalid offline trust snapshot.');
  }
  if (!Array.isArray(statement.verified_checks) || !statement.verified_checks.every(isNonemptyString)) {
    throw new Error('Malformed receipt: verified_checks must be an array of nonempty strings.');
  }
  return receipt;
}

function compareKeys(left, right) {
  const a = Array.from(left);
  const b = Array.from(right);
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    if (a[i] !== b[i]) return a[i].codePointAt(0) - b[i].codePointAt(0);
  }
  return a.length - b.length;
}

function quote(value) {
  return JSON.stringify(value).replace(/[^\x20-\x7e]/g, character =>
    '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
}

function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (isObject(value)) {
    // Emit directly so JavaScript cannot reorder integer-looking object keys.
    const entries = Object.keys(value).sort(compareKeys).map(key => quote(key) + ':' + canonicalJson(value[key]));
    return '{' + entries.join(',') + '}';
  }
  return quote(value);
}

function readTrustedKey(path) {
  const pem = readInput(path, 'trusted public key');
  let key;
  try {
    if (!/^-----BEGIN PUBLIC KEY-----\r?\n[0-9a-z+/=\s]+\r?\n-----END PUBLIC KEY-----\s*$/i.test(pem)) {
      throw new Error();
    }
    key = createPublicKey(pem);
  } catch {
    throw new Error('Invalid trusted public key: expected a PEM public key.');
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error('Invalid trusted public key: expected Ed25519.');
  }
  const der = key.export({ type: 'spki', format: 'der' });
  return { key, der, fingerprint: 'sha256:' + createHash('sha256').update(der).digest('hex') };
}

function verifyReceipt(path, { key }) {
  const { statement, signature } = parseReceipt(readInput(path, 'receipt'));
  const valid = verify(null, Buffer.from(canonicalJson(statement), 'utf8'), key, Buffer.from(signature, 'hex'));
  const outcome = statement.rollback_generation === null ? 'APPLIED' : 'ROLLED_BACK';
  return { statement, valid, outcome };
}

function runDemo() {
  const trusted = readTrustedKey(new URL('client-public.pem', evidence));
  if (trusted.der.toString('base64') !== demoKeyDer) {
    throw new Error('The bundled public key does not match the enrolled demo key fingerprint.');
  }
  let passed = true;
  for (const [file, expectedOutcome] of [['apply.json', 'APPLIED'], ['rollback.json', 'ROLLED_BACK']]) {
    try {
      const { statement, valid, outcome } = verifyReceipt(new URL(file, evidence), trusted);
      if (!valid) throw new Error('Invalid Ed25519 signature for the enrolled demo key.');
      if (outcome !== expectedOutcome) throw new Error('Expected ' + expectedOutcome + ', recorded ' + outcome + '.');
      const generation = outcome === 'APPLIED'
        ? 'apply generation ' + statement.apply_generation
        : 'rollback generation ' + statement.rollback_generation;
      console.log(file + ' ' + outcome + ' | operation ' + quote(statement.operation) + ' | ' + generation);
      console.log('  Key fingerprint ' + trusted.fingerprint);
      console.log('  Plan digest ' + statement.plan_digest);
      console.log('  Package digest ' + statement.package_digest);
      console.log('  Verdict PASS (historical signature verified)');
    } catch (error) {
      console.error(file + ' verdict FAIL (' + error.message + ')');
      passed = false;
    }
  }
  return passed;
}

function runFresh(options) {
  const trusted = readTrustedKey(options['trusted-key']);
  const { statement, valid, outcome } = verifyReceipt(options.receipt, trusted);
  console.log('Key fingerprint ' + trusted.fingerprint);
  console.log('Signature ' + (valid ? 'VALID' : 'INVALID (Ed25519 verification failed for the trusted key)'));

  const checks = [
    ['Plan digest', statement.plan_digest, options['expected-plan']],
    ['Package digest', statement.package_digest, options['expected-package']],
    ['Outcome', outcome, options['expected-outcome']],
    ['Challenge', statement.challenge, options.challenge],
  ];
  if (!valid) {
    console.log('Expectations SKIPPED (invalid signature): ' + checks.map(([label]) => label).join(', '));
    console.log('Verdict FAIL');
    return false;
  }
  console.log('Operation ' + quote(statement.operation));
  let passed = true;
  for (const [label, actual, expected] of checks) {
    if (actual === expected) {
      console.log(label + ' MATCH');
    } else {
      console.log(label + ' MISMATCH (expected ' + quote(expected) + ', signed ' + quote(actual) + ')');
      passed = false;
    }
  }
  console.log('Verdict ' + (passed ? 'PASS' : 'FAIL'));
  return passed;
}

function main() {
  const { values, tokens } = parseArgs({
    options: {
      demo: { type: 'boolean' },
      help: { type: 'boolean' },
      receipt: { type: 'string' },
      'trusted-key': { type: 'string' },
      'expected-plan': { type: 'string' },
      'expected-package': { type: 'string' },
      'expected-outcome': { type: 'string' },
      challenge: { type: 'string' },
    },
    tokens: true,
  });
  if (tokens.length !== Object.keys(values).length) throw new Error('Options must be supplied once.');
  if (values.help && tokens.length === 1) {
    console.log(usage);
    return true;
  }
  if (values.demo && tokens.length === 1) return runDemo();
  if (values.help || values.demo) throw new Error('Use --help or --demo on its own.');
  for (const name of ['receipt', 'trusted-key', 'expected-plan', 'expected-package', 'expected-outcome', 'challenge']) {
    if (!isNonemptyString(values[name])) throw new Error('Provide --' + name + ' (see --help).');
  }
  if (!isDigest(values['expected-plan']) || !isDigest(values['expected-package'])) {
    throw new Error('Expected digests must use sha256: followed by 64 lowercase hex digits.');
  }
  if (!outcomes.includes(values['expected-outcome'])) {
    throw new Error('Expected outcome must be APPLIED or ROLLED_BACK.');
  }
  return runFresh(values);
}

try {
  if (!main()) process.exitCode = 1;
} catch (error) {
  console.error('Verdict FAIL (' + error.message + ')');
  process.exitCode = 1;
}
