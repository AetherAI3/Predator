// SPDX-License-Identifier: MIT
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson, mlContext, pairFingerprint, receiptSchema, reviewSchema, signedMessage } from './atlas-receipt-v2.mjs';

export function makeNodeFixture(outcome = 'APPLIED') {
  const ed = generateKeyPairSync('ed25519');
  const ml = generateKeyPairSync('ml-dsa-65');
  const edDer = ed.publicKey.export({ type: 'spki', format: 'der' });
  const mlDer = ml.publicKey.export({ type: 'spki', format: 'der' });
  const bindings = {
    audience: 'fixture:atlas-reviewer',
    challenge: randomBytes(32).toString('hex'),
    issuer: 'fixture:node-client',
    issuer_key_pair_fingerprint: pairFingerprint(edDer, mlDer),
    operation: 'audit-log/fixture-v2-é-🐈',
    package_digest: 'sha256:' + '2'.repeat(64),
    plan_digest: 'sha256:' + '3'.repeat(64),
  };
  const statement = {
    ...bindings,
    apply_generation: 3,
    rollback_generation: outcome === 'ROLLED_BACK' ? 4 : null,
    offline_trust: { sequence: 7, snapshot_digest: 'sha256:' + '4'.repeat(64) },
    schema: receiptSchema,
    verified_checks: ['fixture-check', 'quote:" slash:\\ controls:\t\n\u007f'],
  };
  const review = {
    ...bindings,
    outcome,
    public_keys: { Ed25519: edDer.toString('base64url'), 'ML-DSA-65': mlDer.toString('base64url') },
    schema: reviewSchema,
  };

  function signStatement(value, context = mlContext) {
    const message = signedMessage(value);
    return {
      statement: value,
      signatures: {
        Ed25519: sign(null, message, ed.privateKey).toString('base64url'),
        'ML-DSA-65': sign(null, message, { key: ml.privateKey, context }).toString('base64url'),
      },
    };
  }

  return { statement, review, signStatement };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = process.argv[2];
  if (process.argv.length !== 3 || !directory) throw new Error('Provide an existing fixture output directory.');
  const { statement, review, signStatement } = makeNodeFixture('ROLLED_BACK');
  const prefix = join(directory, 'node');
  writeFileSync(prefix + '.receipt.json', canonicalJson(signStatement(statement)));
  writeFileSync(prefix + '.review.json', canonicalJson(review));
}
