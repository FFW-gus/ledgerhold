import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Address, Keypair, scValToNative, StrKey } from '@stellar/stellar-sdk';
import { decodeFunctionData, erc20Abi } from 'viem';
import { address, contractError, read, server } from '../app/stellar.mjs';
import {
  amount,
  asset,
  awaitAttestation,
  burnToken,
  cctpAbi,
  evm,
  messenger,
  minter,
  sourceAmount,
  stellarPayload,
  transmitter,
} from './wild-cctp.mjs';

const expectedCalls = {
  approveOld: ['approver', 'approve', (p) => [1, p.accounts.old, amount]],
  rotated: ['editor', 'rotate', (p) => [1, p.accounts.replacement]],
  received: ['treasury', 'receive', (p) => [p.arrival.message, p.arrival.attestation]],
  stale: ['operator', 'settle', () => [1], 4],
  approveNew: ['approver', 'approve', (p) => [2, p.accounts.replacement, amount]],
  paid: ['operator', 'settle', () => [2]],
  duplicate: ['operator', 'settle', () => [2], 5],
};
const callNames = Object.keys(expectedCalls);
const expectedReceipts = ['upload', 'deployment', 'oldTrust', 'newTrust', ...callNames];
const normalize = (value) =>
  value instanceof Uint8Array ? '0x' + Buffer.from(value).toString('hex') : value;

function checkEnvelope(p, name, result) {
  const [role, method, args, expectedCode] = expectedCalls[name];
  const tx = result.envelopeXdr.v1.tx;
  assert.equal(StrKey.encodeEd25519PublicKey(tx.sourceAccount.ed25519.value), p.accounts[role]);
  assert.equal(tx.operations.length, 1);
  assert.equal(tx.operations[0].sourceAccount ?? null, null);
  const invocation = tx.operations[0].body.invokeHostFunctionOp.hostFunction.invokeContract;
  assert.equal(invocation.functionName.asStringOrBytes(), method);
  assert.equal(Address.fromScAddress(invocation.contractAddress).toString(), p.contract);
  assert.deepEqual(
    invocation.args.map((value) => normalize(scValToNative(value))),
    args(p),
  );
  if (expectedCode) {
    assert.equal(contractError(result.diagnosticEventsXdr, p.contract), expectedCode);
    assert.deepEqual(result.events.contractEventsXdr.flat(), []);
  }
}

async function checkSource(p) {
  const [tx, receipt, approval, approvalReceipt, attested] = await Promise.all([
    evm.getTransaction({ hash: p.source.burn }),
    evm.getTransactionReceipt({ hash: p.source.burn }),
    evm.getTransaction({ hash: p.source.approval }),
    evm.getTransactionReceipt({ hash: p.source.approval }),
    awaitAttestation(p.source.burn, 1),
  ]);
  assert.equal(await evm.getChainId(), 11155111);
  assert.equal(tx.from.toLowerCase(), p.payer.toLowerCase());
  assert.equal(tx.to.toLowerCase(), messenger.toLowerCase());
  assert.equal(receipt.status, 'success');
  assert.equal(approvalReceipt.status, 'success');
  assert(approvalReceipt.blockNumber <= receipt.blockNumber);
  assert.equal(approval.to.toLowerCase(), burnToken.toLowerCase());
  assert.equal(approval.from.toLowerCase(), p.payer.toLowerCase());
  const allowance = decodeFunctionData({ abi: erc20Abi, data: approval.input });
  assert.equal(allowance.functionName, 'approve');
  assert.deepEqual(
    [allowance.args[0].toLowerCase(), allowance.args[1]],
    [messenger.toLowerCase(), sourceAmount],
  );
  assert.equal(String(receipt.blockNumber), p.source.blockNumber);
  const destination = stellarPayload(p.contract);
  const { functionName, args } = decodeFunctionData({ abi: cctpAbi, data: tx.input });
  assert.equal(functionName, 'depositForBurn');
  assert.deepEqual(
    args.map((x) => (typeof x === 'string' ? x.toLowerCase() : x)),
    [sourceAmount, 27, destination, burnToken.toLowerCase(), destination, 0n, 2000],
  );
  assert.equal(attested.message.toLowerCase(), p.arrival.message.toLowerCase());
  assert.equal(attested.attestation.toLowerCase(), p.arrival.attestation.toLowerCase());
  return evm.getBlock({ blockNumber: receipt.blockNumber });
}

async function checkStellar(p) {
  assert.deepEqual(Object.keys(p.receipts), expectedReceipts);
  const hashes = expectedReceipts.map((name) => p.receipts[name].hash);
  assert.equal(new Set(hashes).size, expectedReceipts.length);
  const results = {};
  for (const name of expectedReceipts) {
    const stored = p.receipts[name];
    assert.match(stored.hash, /^[a-f0-9]{64}$/);
    const tx = await server.getTransaction(stored.hash);
    assert.equal(tx.txHash, stored.hash);
    assert.equal(tx.ledger, stored.ledger);
    assert.equal(tx.status, expectedCalls[name]?.[3] ? 'FAILED' : 'SUCCESS');
    if (expectedCalls[name]) checkEnvelope(p, name, tx);
    results[name] = tx;
  }
  for (const [i, name] of callNames.entries()) {
    if (i) assert(results[callNames[i - 1]].ledger < results[name].ledger);
  }
  assert.equal(scValToNative(results.deployment.returnValue), p.contract);
  assert.equal(normalize(scValToNative(results.upload.returnValue)), '0x' + p.wasm);
  const transfers = results.paid.events.contractEventsXdr
    .flat()
    .filter((event) => event.contractId && Address.contract(event.contractId.value).toString() === asset)
    .map((event) => [...event.body.v0.topics.map(scValToNative), scValToNative(event.body.v0.data)])
    .filter(([kind]) => kind === 'transfer');
  assert.equal(transfers.length, 1);
  const [, from, to] = transfers[0];
  assert.equal(from, p.contract);
  assert.equal(to, p.accounts.replacement);
  assert.equal(transfers[0].at(-1), amount);
  return results;
}

try {
  const file = new URL('../docs/wild-proof.json', import.meta.url);
  const p = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  assert.deepEqual(p.networks, ['ethereum-sepolia', 'stellar-testnet']);
  assert.equal(p.asset, asset);
  assert.equal(p.amount, String(amount));
  assert.equal(p.sourceAmount, String(sourceAmount));
  assert.deepEqual(p.heldBalances, [String(amount), '0', '0']);
  assert.deepEqual(p.finalBalances, ['0', '0', String(amount)]);
  const [sourceBlock, results] = await Promise.all([checkSource(p), checkStellar(p)]);
  assert(BigInt(results.approveOld.createdAt) <= sourceBlock.timestamp);
  assert(sourceBlock.timestamp <= BigInt(results.rotated.createdAt));
  const source = Keypair.fromPublicKey(p.accounts.treasury);
  const [config, invoice, ...final] = await Promise.all([
    read(source, p.contract, 'config'),
    read(source, p.contract, 'invoice'),
    ...[p.contract, p.accounts.old, p.accounts.replacement].map((target) =>
      read(source, asset, 'balance', address(target)),
    ),
  ]);
  assert.equal(config.transmitter, transmitter);
  assert.equal(config.minter, minter);
  assert.equal(config.asset, asset);
  assert.equal(invoice.amount, amount);
  assert.equal(invoice.recipient, p.accounts.replacement);
  assert.equal(invoice.version, 2);
  assert.equal(invoice.approved_version, 2);
  assert(invoice.funded && invoice.paid);
  // The invoice retains the nonce of the single authenticated Circle message.
  assert.equal(normalize(invoice.nonce), '0x' + p.arrival.message.slice(2 + 12 * 2, 2 + 44 * 2));
  assert.deepEqual(final.map(String), p.finalBalances);
  console.log(
    'Verified the Sepolia burn, Circle attestation, Stellar receipt, stale refusal, exact 2.5 USDC payment and duplicate refusal.',
  );
} catch (error) {
  console.error('Cross-chain proof verification failed:', error.message);
  process.exitCode = 1;
}
