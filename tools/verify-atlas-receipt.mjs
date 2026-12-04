// SPDX-License-Identifier: MIT
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { runStrictV2 } from './atlas-receipt-v2.mjs';

const evidence = new URL('../docs/research/atlas-delivery-evidence/', import.meta.url);
const demoKeyDer = 'MCowBQYDK2VwAyEAP9ya4Yf/ko8sXuVIcCh+EvFvdcsXSXzT6cp2K6a/rz0=';
const schema = 'atlas.delivery-client-receipt/v1';
const digestPattern = /^sha256:[0-9a-f]{64}$/;
const outcomes = ['APPLIED', 'ROLLED_BACK'];
const usage = [
  'node tools/verify-atlas-receipt.mjs --strict --receipt FILE --expectations FILE',
  'node tools/verify-atlas-receipt.mjs --strict --legacy-v1 [legacy options]',
  'node tools/verify-atlas-receipt.mjs --demo',
  'node tools/verify-atlas-receipt.mjs --receipt FILE --trusted-key PEM',
  '  --expected-plan sha256:HEX --expected-package sha256:HEX',
  '  --expected-outcome APPLIED|ROLLED_BACK --challenge CHALLENGE',
  'node tools/verify-atlas-receipt.mjs --expectations FILE --trusted-key PEM',
  '  --apply-receipt FILE --rollback-receipt FILE',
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

function parseJson(text, label) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('Malformed ' + label + ': invalid JSON.');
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
        if (members.has(key)) throw new Error('Malformed ' + label + ': duplicate JSON object key.');
        members.add(key);
        break;
      }
      default:
        if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
          throw new Error('Malformed ' + label + ': JSON numbers must be safe integers.');
        }
    }
  }
  return value;
}

function parseReceipt(text) {
  const receipt = parseJson(text, 'receipt');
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

function readTrustedKey(path, expectedPemDigest) {
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    throw new Error('Cannot read trusted public key: ' + error.message);
  }
  if (expectedPemDigest && 'sha256:' + createHash('sha256').update(bytes).digest('hex') !== expectedPemDigest) {
    throw new Error('The trusted public key PEM digest does not match the reviewer enrollment record.');
  }
  let key;
  try {
    const pem = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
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

function reportReceipt({ statement, valid, outcome }, trusted, options) {
  console.log('Key fingerprint ' + trusted.fingerprint);
  console.log('Signature ' + (valid ? 'VALID' : 'INVALID (Ed25519 verification failed for the trusted key)'));

  const checks = [
    ['Plan digest', statement.plan_digest, options['expected-plan']],
    ['Package digest', statement.package_digest, options['expected-package']],
    ['Outcome', outcome, options['expected-outcome']],
    ['Challenge', statement.challenge, options.challenge],
  ];
  if (options['expected-operation'] !== undefined) {
    checks.push(['Operation', statement.operation, options['expected-operation']]);
  }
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

function runPair(options) {
  const expected = parseJson(readInput(options.expectations, 'reviewer expectations'), 'reviewer expectations');
  if (!isObject(expected) || !isNonemptyString(expected.operation) ||
      !isDigest(expected.plan_digest) || !isDigest(expected.package_digest) ||
      !isDigest(expected.client_key_pem_sha256) || !isObject(expected.requests)) {
    throw new Error('Malformed reviewer expectations: expected operation, plan, package, enrollment digest, and requests.');
  }

  const phases = ['apply', 'rollback'];
  const requests = phases.map((phase, i) => {
    const request = expected.requests[phase];
    if (!isObject(request) || request.outcome !== outcomes[i] || !isNonemptyString(request.challenge) ||
        request.plan_digest !== expected.plan_digest || request.package_digest !== expected.package_digest) {
      throw new Error('Reviewer ' + phase + ' request must agree with the approved plan, package, and outcome and include a challenge.');
    }
    return request;
  });
  if (requests[0].challenge === requests[1].challenge) {
    throw new Error('Reviewer apply and rollback challenges must be distinct.');
  }

  const trusted = readTrustedKey(options['trusted-key'], expected.client_key_pem_sha256);
  const results = phases.map(phase => verifyReceipt(options[phase + '-receipt'], trusted));
  const verdicts = results.map((result, i) => {
    console.log(phases[i] === 'apply' ? 'Apply receipt' : 'Rollback receipt');
    return reportReceipt(result, trusted, {
      'expected-plan': expected.plan_digest,
      'expected-package': expected.package_digest,
      'expected-outcome': requests[i].outcome,
      'expected-operation': expected.operation,
      challenge: requests[i].challenge,
    });
  });
  const accepted = verdicts.every(Boolean);
  const sameGeneration = results[0].statement.apply_generation === results[1].statement.apply_generation;
  if (accepted) {
    console.log('Apply generation ' + (sameGeneration ? 'MATCH' : 'MISMATCH between receipts'));
  }
  const passed = accepted && sameGeneration;
  console.log('Receipt pair verdict ' + (passed ? 'PASS' : 'FAIL'));
  return passed;
}

function main(args) {
  const { values, tokens } = parseArgs({
    args,
    options: {
      demo: { type: 'boolean' },
      help: { type: 'boolean' },
      receipt: { type: 'string' },
      'trusted-key': { type: 'string' },
      'expected-plan': { type: 'string' },
      'expected-package': { type: 'string' },
      'expected-outcome': { type: 'string' },
      challenge: { type: 'string' },
      expectations: { type: 'string' },
      'apply-receipt': { type: 'string' },
      'rollback-receipt': { type: 'string' },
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
  const pairOptions = ['expectations', 'apply-receipt', 'rollback-receipt'];
  if (pairOptions.some(name => values[name] !== undefined)) {
    const required = [...pairOptions, 'trusted-key'];
    if (tokens.length !== required.length || !required.every(name => isNonemptyString(values[name]))) {
      throw new Error('Provide --expectations, --apply-receipt, --rollback-receipt, and --trusted-key for a receipt pair.');
    }
    return runPair(values);
  }
  for (const name of ['receipt', 'trusted-key', 'expected-plan', 'expected-package', 'expected-outcome', 'challenge']) {
    if (!isNonemptyString(values[name])) throw new Error('Provide --' + name + ' (see --help).');
  }
  if (!isDigest(values['expected-plan']) || !isDigest(values['expected-package'])) {
    throw new Error('Expected digests must use sha256: followed by 64 lowercase hex digits.');
  }
  if (!outcomes.includes(values['expected-outcome'])) {
    throw new Error('Expected outcome must be APPLIED or ROLLED_BACK.');
  }
  const trusted = readTrustedKey(values['trusted-key']);
  return reportReceipt(verifyReceipt(values.receipt, trusted), trusted, values);
}

function run(args) {
  if (args[0] !== '--strict') return main(args);
  if (args[1] === '--legacy-v1') {
    console.log('Mode LEGACY_V1 (Ed25519 only)');
    return main(args.slice(2));
  }
  return runStrictV2(args.slice(1));
}

try {
  if (!run(process.argv.slice(2))) process.exitCode = 1;
} catch (error) {
  console.error('Verdict FAIL (' + error.message + ')');
  process.exitCode = 1;
}
