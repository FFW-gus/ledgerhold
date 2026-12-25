import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Address, Keypair, scValToNative } from '@stellar/stellar-sdk';
import { address, contractError, read, server, u32 } from '../app/stellar.mjs';

const proofPath = process.argv[2] ?? new URL('../docs/testnet-proof.json', import.meta.url);
const proof = JSON.parse(await readFile(proofPath, 'utf8'));
assert.equal(proof.network, 'testnet');

const methods = {
  register: 'register_vendor', fund: 'fund_invoice', approveV1: 'approve', rotation: 'rotate_vendor',
  staleSettlement: 'settle', approveV2: 'approve', settlement: 'settle',
};
const onChain = proof.receipts.filter(item => item.hash);
assert.equal(onChain.length, 9);
for (const item of onChain) {
  const found = await server.getTransaction(item.hash);
  if (found.status === 'NOT_FOUND') throw new Error(`RPC no longer has ${item.name} (${item.hash}). See the explorer or rerun the scenario.`);
  assert.equal(found.status, item.name === 'staleSettlement' ? 'FAILED' : 'SUCCESS');
  assert.equal(found.ledger, item.ledger);
  if (item.name === 'deployment') assert.equal(scValToNative(found.returnValue), proof.contract);
  if (item.name === 'upload') assert.equal(Buffer.from(scValToNative(found.returnValue)).toString('hex'), proof.wasmHash);
  if (methods[item.name]) {
    const operation = found.envelopeXdr.v1.tx.operations[0];
    const invocation = operation.body.invokeHostFunctionOp.hostFunction.invokeContract;
    assert.equal(invocation.functionName.asStringOrBytes(), methods[item.name]);
    assert.equal(Address.fromScAddress(invocation.contractAddress).toString(), proof.contract);
    if (item.name === 'staleSettlement' || item.name === 'settlement') {
      assert.deepEqual(invocation.args.map(scValToNative), [proof.invoiceId, item.name === 'staleSettlement' ? 1 : 2]);
    }
  }
  if (item.name === 'staleSettlement') assert.equal(contractError(found.diagnosticEventsXdr, proof.contract), 12);
  console.log(`${found.status} ${item.name} · ledger ${found.ledger} · ${item.hash}`);
}

const source = Keypair.fromPublicKey(proof.accounts.treasury);
const publicBalance = target => read(source, proof.asset, 'balance', address(target));
const [invoice, vault, original, replacement] = await Promise.all([
  read(source, proof.contract, 'invoice', u32(proof.invoiceId)),
  publicBalance(proof.contract), publicBalance(proof.accounts.original), publicBalance(proof.accounts.replacement),
]);
assert.deepEqual(invoice.status, ['Paid']);
assert.equal(invoice.amount, 250_000_000n);
assert.deepEqual(invoice.approval, ['Approved', { amount: invoice.amount, recipient: proof.accounts.replacement, version: 2 }]);
assert.equal(vault, 0n);
assert.equal(original, BigInt(proof.baseline.original));
assert.equal(replacement - BigInt(proof.baseline.replacement), invoice.amount);
console.log(`Verified ${proof.contract}: paid once, exactly 25 XLM to the v2 recipient.`);
