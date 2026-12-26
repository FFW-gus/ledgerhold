import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Account, Keypair, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { createHash } from 'node:crypto';
const proof = JSON.parse(await readFile(new URL('../docs/fleet-proof.json', import.meta.url)));

test('commitments cover the exact signed envelope, not only the transaction body', async () => {
  const { envelopeDigest } = await import('../app/stellar.mjs');
  assert.equal(typeof envelopeDigest, 'function');
  const key = Keypair.random();
  const tx = new TransactionBuilder(new Account(key.publicKey(), '1'), {
    fee: '100',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.manageData({ name: 'demo', value: 'test' }))
    .setTimeout(30)
    .build();
  const unsigned = envelopeDigest(tx.toEnvelope());
  tx.sign(key);
  const signed = envelopeDigest(tx.toEnvelope());
  assert.notDeepEqual(signed, unsigned);
  assert.deepEqual(signed, createHash('sha256').update(Buffer.from(tx.toXdr(), 'base64')).digest());
});
test('the replay and proof agree on commissions, release hashes and held funds', async () => {
  const { validateFleet } = await import('./fleet-proof.mjs').catch(() => ({}));
  assert.equal(typeof validateFleet, 'function');
  assert.doesNotThrow(() => validateFleet(proof));
  for (const edit of [
    (p) => {
      p.observations.shortfall.balances.supplier = '1240000000';
    },
    (p) => {
      p.observations.control.balances.fees = '1000000000';
    },
    (p) => {
      p.observations.upgrade.hashes[1] = p.hashes.processor_v1;
    },
    (p) => {
      p.snapshot.invoices[1].status = 'Paid';
    },
    (p) => {
      p.receipts.find((r) => r.name === 'shortfall').code = 12;
    },
    (p) => {
      p.receipts[4].hash = p.receipts[2].hash;
    },
    (p) => {
      p.receipts.reverse();
    },
    (p) => {
      p.accounts.supplier = p.accounts.fees;
    },
    (p) => {
      p.checkpoints.control = 11;
    },
    (p) => {
      p.receipts.find((r) => r.name === 'witnessV2').ledger = p.receipts.find(
        (r) => r.name === 'enableFee',
      ).ledger;
    },
    (p) => {
      p.network = 'mainnet';
    },
  ]) {
    const changed = structuredClone(proof);
    edit(changed);
    assert.throws(() => validateFleet(changed));
  }
});
