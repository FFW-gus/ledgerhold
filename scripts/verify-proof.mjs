import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stdin } from 'node:process';
import { Address, Keypair, scValToNative, StrKey } from '@stellar/stellar-sdk';
import { address, assetId, contractError, envelopeDigest, read, server, u32 } from '../app/stellar.mjs';
import { verifyFleet } from './fleet-proof.mjs';

const methods = new Map([
  ['upload', null],
  ['deployment', null],
  ['register', 'register_vendor'],
  ['fund', 'fund_invoice'],
  ['approveV1', 'approve'],
  ['rotation', 'rotate_vendor'],
  ['staleSettlement', 'settle'],
  ['approveV2', 'approve'],
  ['settlement', 'settle'],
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
  const onChain = proof.receipts.filter((item) => item.hash);
  assert.deepEqual(
    onChain.map((item) => item.name),
    [...methods.keys()],
  );
  assert.equal(new Set(onChain.map((item) => item.hash)).size, methods.size);
  for (const item of onChain) {
    assert(typeof item.hash === 'string' && /^[a-f0-9]{64}$/.test(item.hash));
    const found = await server.getTransaction(item.hash);
    assert.equal(found.status, item.name === 'staleSettlement' ? 'FAILED' : 'SUCCESS');
    assert.equal(found.ledger, item.ledger);
    if (item.name === 'deployment') assert.equal(scValToNative(found.returnValue), proof.contract);
    if (item.name === 'upload')
      assert.equal(Buffer.from(scValToNative(found.returnValue)).toString('hex'), proof.wasmHash);
    const method = methods.get(item.name);
    if (method) {
      const operation = found.envelopeXdr.v1.tx.operations[0];
      const invocation = operation.body.invokeHostFunctionOp.hostFunction.invokeContract;
      assert.equal(invocation.functionName.asStringOrBytes(), method);
      assert.equal(Address.fromScAddress(invocation.contractAddress).toString(), proof.contract);
      if (item.name === 'staleSettlement' || item.name === 'settlement') {
        assert.deepEqual(invocation.args.map(scValToNative), [
          proof.invoiceId,
          item.name === 'staleSettlement' ? 1 : 2,
        ]);
      }
    }
    if (item.name === 'staleSettlement')
      assert.equal(contractError(found.diagnosticEventsXdr, proof.contract), 12);
  }

  const source = Keypair.fromPublicKey(proof.accounts.treasury);
  const publicBalance = (target) => read(source, assetId, 'balance', address(target));
  const [invoice, vault, original, replacement] = await Promise.all([
    read(source, proof.contract, 'invoice', u32(proof.invoiceId)),
    publicBalance(proof.contract),
    publicBalance(proof.accounts.original),
    publicBalance(proof.accounts.replacement),
  ]);
  assert.deepEqual(invoice.status, ['Paid']);
  assert.equal(invoice.amount, 250_000_000n);
  assert.deepEqual(invoice.approval, [
    'Approved',
    { amount: invoice.amount, recipient: proof.accounts.replacement, version: 2 },
  ]);
  assert.equal(vault, 0n);
  assert.equal(original, BigInt(proof.baseline.original));
  assert.equal(replacement - BigInt(proof.baseline.replacement), invoice.amount);
}

async function verifyPolicy(proof) {
  const expected = new Map([
    ['accounts', null], ['upload0', null], ['upload1', null], ['upload2', null], ['upload3', null],
    ['vault', null], ['manager', null], ['spawn', 'spawn'], ['register', 'register_vendor'],
    ['reserve', 'fund_routed'], ['approve', 'approve_routed'], ['beforeCodeCycle', null],
    ['v2', 'upgrade'], ['v1Again', 'upgrade'], ['sameCodeAfterCycle', 'settle_routed'],
    ['approveGen3', 'approve_routed'], ['beforeAddressCycle', null], ['addressB', 'rotate_vendor'],
    ['addressA', 'rotate_vendor'], ['sameAddressAfterCycle', 'settle_routed'],
    ['approveCurrent', 'approve_routed'], ['settle', 'settle_routed'],
    ['reserveRefund', 'fund_routed'], ['refund', 'cancel'],
  ]);
  const refusals = new Map([['sameCodeAfterCycle', 16], ['sameAddressAfterCycle', 12]]);
  const stamps = new Map([
    ['beforeCodeCycle', ['codeCycle', 'sameCodeAfterCycle']],
    ['beforeAddressCycle', ['addressCycle', 'sameAddressAfterCycle']],
  ]);
  const contracts = new Map([['vault', proof.contract], ['manager', proof.manager], ['spawn', proof.processor]]);
  const results = new Map();
  const receipts = proof.receipts.filter((entry) => entry.hash);
  assert.equal(proof.network, 'testnet');
  assert.deepEqual(receipts.map(({ name }) => name), [...expected.keys()]);
  assert.equal(new Set(receipts.map(({ hash }) => hash)).size, expected.size);
  for (const { name, hash, ledger } of receipts) {
    assert.match(hash, /^[a-f0-9]{64}$/);
    const result = await server.getTransaction(hash);
    assert.equal(result.txHash, hash);
    assert.equal(result.ledger, ledger);
    assert.equal(result.status, refusals.has(name) ? 'FAILED' : 'SUCCESS');
    const operation = result.envelopeXdr.v1.tx.operations[0];
    if (expected.get(name)) {
      const call = operation.body.invokeHostFunctionOp.hostFunction.invokeContract;
      assert.equal(call.functionName.asStringOrBytes(), expected.get(name));
      const target = ['spawn', 'v2', 'v1Again'].includes(name) ? proof.manager : proof.contract;
      assert.equal(Address.fromScAddress(call.contractAddress).toString(), target);
    }
    if (contracts.has(name)) assert.equal(scValToNative(result.returnValue), contracts.get(name));
    if (refusals.has(name)) {
      assert.equal(contractError(result.diagnosticEventsXdr, proof.contract), refusals.get(name));
    }
    results.set(name, result);
  }
  for (const [name, [label, target]] of stamps) {
    const stamp = results.get(name);
    const payout = results.get(target);
    const data = stamp.envelopeXdr.v1.tx.operations[0].body.manageDataOp;
    assert.equal(data.dataName.asStringOrBytes(), 'LedgerHold/' + label);
    assert.deepEqual(Buffer.from(data.dataValue.value), Buffer.from(envelopeDigest(payout.envelopeXdr)));
    assert(stamp.ledger < payout.ledger);
  }
  assert(results.get('beforeCodeCycle').ledger < results.get('v2').ledger);
  assert(results.get('v1Again').ledger < results.get('sameCodeAfterCycle').ledger);
  assert(results.get('beforeAddressCycle').ledger < results.get('addressB').ledger);
  assert(results.get('addressA').ledger < results.get('sameAddressAfterCycle').ledger);
  const sourceAccount = results.get('accounts').envelopeXdr.v1.tx.sourceAccount.ed25519.value;
  const treasury = Keypair.fromPublicKey(StrKey.encodeEd25519PublicKey(sourceAccount));
  const [paid, cancelled, reserved, generation] = await Promise.all([
    read(treasury, proof.contract, 'invoice', u32(7001)),
    read(treasury, proof.contract, 'invoice', u32(7002)),
    read(treasury, assetId, 'balance', address(proof.contract)),
    read(treasury, proof.manager, 'generation', address(proof.processor)),
  ]);
  assert.deepEqual(paid.status, ['Paid']);
  assert.deepEqual(cancelled.status, ['Cancelled']);
  assert.equal(reserved, 0n);
  assert.equal(generation, 3);
}

const fromStdin = process.argv.length === 3 && process.argv[2] === '--stdin';
if (process.argv.length !== 2 && !fromStdin) {
  console.error('Usage: node scripts/verify-proof.mjs [--stdin]');
  process.exitCode = 1;
} else {
  try {
    const texts = fromStdin
      ? [await readStdin()]
      : [
          await readFile(new URL('../docs/fleet-proof.json', import.meta.url), 'utf8'),
          await readFile(new URL('../docs/direct-proof.json', import.meta.url), 'utf8'),
          await readFile(new URL('../docs/policy-proof.json', import.meta.url), 'utf8'),
        ];
    for (const text of texts) {
      const proof = JSON.parse(text.replace(/^\uFEFF/, ''));
      if (proof.mode === 'fleet') {
        await verifyFleet(proof);
        console.log(
          'Verified 31 Testnet receipts including three signed orders timestamped before changes, both upgrade refusals, the reverted 24 + 1 split, exact payout and duplicate rejection.',
        );
      } else if (proof.processor) {
        await verifyPolicy(proof);
        console.log('Verified 24 Testnet regression receipts including both version cycles and cancellation.');
      } else {
        await verify(proof);
        console.log(
          'Verified nine direct Testnet receipts, StaleApproval (12), and exactly 25 XLM paid once to v2.',
        );
      }
    }
  } catch {
    console.error('Proof verification failed. Check the proof JSON, Testnet connectivity, and RPC history.');
    process.exitCode = 1;
  }
}
