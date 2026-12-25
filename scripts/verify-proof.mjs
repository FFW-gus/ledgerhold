import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stdin } from 'node:process';
import { Address, Keypair, scValToNative } from '@stellar/stellar-sdk';
import { address, assetId, contractError, read, server, u32 } from '../app/stellar.mjs';

const methods = new Map([
  ['upload', null], ['deployment', null], ['register', 'register_vendor'], ['fund', 'fund_invoice'],
  ['approveV1', 'approve'], ['rotation', 'rotate_vendor'], ['staleSettlement', 'settle'],
  ['approveV2', 'approve'], ['settlement', 'settle'],
]);

async function readStdin() {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stdin) {
    bytes += chunk.length;
    if (bytes > 256 * 1024) throw new Error('Proof exceeds 256 KiB');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function verify(proof) {
  assert.equal(proof.network, 'testnet');
  assert.equal(proof.asset, assetId);
  const onChain = proof.receipts.filter(item => item.hash);
  assert.deepEqual(onChain.map(item => item.name), [...methods.keys()]);
  assert.equal(new Set(onChain.map(item => item.hash)).size, methods.size);
  for (const item of onChain) {
    assert(typeof item.hash === 'string' && /^[a-f0-9]{64}$/.test(item.hash));
    const found = await server.getTransaction(item.hash);
    assert.equal(found.status, item.name === 'staleSettlement' ? 'FAILED' : 'SUCCESS');
    assert.equal(found.ledger, item.ledger);
    if (item.name === 'deployment') assert.equal(scValToNative(found.returnValue), proof.contract);
    if (item.name === 'upload') assert.equal(Buffer.from(scValToNative(found.returnValue)).toString('hex'), proof.wasmHash);
    const method = methods.get(item.name);
    if (method) {
      const operation = found.envelopeXdr.v1.tx.operations[0];
      const invocation = operation.body.invokeHostFunctionOp.hostFunction.invokeContract;
      assert.equal(invocation.functionName.asStringOrBytes(), method);
      assert.equal(Address.fromScAddress(invocation.contractAddress).toString(), proof.contract);
      if (item.name === 'staleSettlement' || item.name === 'settlement') {
        assert.deepEqual(invocation.args.map(scValToNative), [proof.invoiceId, item.name === 'staleSettlement' ? 1 : 2]);
      }
    }
    if (item.name === 'staleSettlement') assert.equal(contractError(found.diagnosticEventsXdr, proof.contract), 12);
  }

  const source = Keypair.fromPublicKey(proof.accounts.treasury);
  const publicBalance = target => read(source, assetId, 'balance', address(target));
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
}

const fromStdin = process.argv.length === 3 && process.argv[2] === '--stdin';
if (process.argv.length !== 2 && !fromStdin) {
  console.error('Usage: node scripts/verify-proof.mjs [--stdin]');
  process.exitCode = 1;
} else {
  try {
    const text = fromStdin ? await readStdin() : await readFile(new URL('../docs/testnet-proof.json', import.meta.url), 'utf8');
    await verify(JSON.parse(text.replace(/^\uFEFF/, '')));
    console.log('Verified nine Testnet receipts, StaleApproval (12), and exactly 25 XLM paid once to v2.');
  } catch {
    console.error('Proof verification failed. Check the proof JSON, Testnet connectivity, and RPC history.');
    process.exitCode = 1;
  }
}
