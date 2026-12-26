// Independent Testnet regression. Nothing in this run shares state with the dashboard.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Address, Operation, nativeToScVal, rpc, scValToNative } from '@stellar/stellar-sdk';
import {
  address,
  assetId,
  call,
  commit,
  contractError,
  deployment,
  fleetAccounts,
  i128,
  prepare,
  read,
  receipt,
  send,
  simulate,
  u32,
  wasmFile,
  wasmHash,
  witness,
} from '../app/stellar.mjs';

async function run() {
  const files = await Promise.all(
    ['ledgerhold', 'fleet', 'processor_v1', 'processor_v2'].map((n) =>
      readFile(new URL(n + '.wasm', wasmFile)),
    ),
  );
  const { keys: k, funded } = await fleetAccounts();
  const receipts = [{ name: 'accounts', ...receipt(funded) }];
  const signers = [k.treasury, k.admin, k.approver, k.editor];
  const uploads = await Promise.all(
    files.map((wasm, i) => commit(signers[i], Operation.uploadContractWasm({ wasm }))),
  );
  uploads.forEach((tx, i) => receipts.push({ name: 'upload' + i, ...receipt(tx) }));
  const a = (key) => address(key.publicKey());
  const write = async (name, key, op) => {
    const tx = await commit(key, op);
    receipts.push({ name, ...receipt(tx) });
    return scValToNative(tx.returnValue);
  };
  const roles = {
    treasury: k.treasury.publicKey(),
    editor: k.editor.publicKey(),
    approver: k.approver.publicKey(),
    operator: k.operator.publicKey(),
    asset: assetId,
  };
  const v = await write('vault', k.treasury, deployment(k.treasury, files[0], roles));
  const old = nativeToScVal(wasmHash(files[2]));
  const next = nativeToScVal(wasmHash(files[3]));
  const manager = await write(
    'manager',
    k.admin,
    Operation.createCustomContract({
      address: new Address(k.admin.publicKey()),
      wasmHash: wasmHash(files[1]),
      constructorArgs: [a(k.admin), address(v), address(assetId), a(k.fees), old],
    }),
  );
  const processor = await write('spawn', k.admin, call(manager, 'spawn', nativeToScVal(Buffer.alloc(32, 3))));
  const path = [address(manager), address(processor)];
  const invoice = u32(7001);
  const vendor = u32(71);
  const amt = i128(250_000_000n);
  const balance = (target) => read(k.treasury, assetId, 'balance', address(target));
  const reject = async (name, key, operation, code) => {
    const sim = await simulate(key, operation);
    assert(rpc.Api.isSimulationError(sim), name);
    assert.equal(contractError(sim.events, v), code, name);
    receipts.push({ name, status: 'SIMULATION_REJECTED', code, ledger: sim.latestLedger });
  };
  const rejectSigned = async (name, tx, code) => {
    const result = await send(tx);
    assert.equal(result.status, 'FAILED', name);
    assert.equal(contractError(result.diagnosticEventsXdr, v), code, name);
    receipts.push({ name, code, ...receipt(result) });
    assert.equal(await balance(v), 250_000_000n);
  };
  const approve = (key, version, generation, hash = old, value = amt) =>
    call(v, 'approve_routed', invoice, u32(version), a(key), value, ...path, u32(generation), hash);
  const payout = (version, generation) => call(v, 'settle_routed', invoice, u32(version), u32(generation));
  await write('register', k.editor, call(v, 'register_vendor', vendor, a(k.supplier)));
  await write('reserve', k.treasury, call(v, 'fund_routed', invoice, vendor, amt, ...path));
  await reject('wrongHash', k.approver, approve(k.supplier, 1, 1, next), 16);
  await reject('wrongAmount', k.approver, approve(k.supplier, 1, 1, old, i128(240_000_000n)), 10);
  await reject('wrongRecipient', k.approver, approve(k.second, 1, 1), 10);
  await reject('directApproval', k.approver, call(v, 'approve', invoice, u32(1), a(k.supplier), amt), 18);
  await write('approve', k.approver, approve(k.supplier, 1, 1));
  const signed = await prepare(k.operator, payout(1, 1));
  receipts.push({ name: 'beforeCodeCycle', ...(await witness(k.admin, { codeCycle: signed })) });
  await write('v2', k.admin, call(manager, 'upgrade', u32(1), next));
  await write('v1Again', k.admin, call(manager, 'upgrade', u32(2), old));
  assert.equal(await read(k.admin, manager, 'generation', address(processor)), 3);
  assert.deepEqual(Buffer.from(await read(k.admin, v, 'route_code', address(processor))), wasmHash(files[2]));
  await rejectSigned('sameCodeAfterCycle', signed, 16);
  await write('approveGen3', k.approver, approve(k.supplier, 1, 3));
  const beforeRotation = await prepare(k.operator, payout(1, 3));
  receipts.push({
    name: 'beforeAddressCycle',
    ...(await witness(k.admin, { addressCycle: beforeRotation })),
  });
  await write('addressB', k.editor, call(v, 'rotate_vendor', vendor, u32(1), a(k.second)));
  await reject('changedAddress', k.operator, payout(1, 3), 12);
  await write('addressA', k.editor, call(v, 'rotate_vendor', vendor, u32(2), a(k.supplier)));
  await rejectSigned('sameAddressAfterCycle', beforeRotation, 12);
  await write('approveCurrent', k.approver, approve(k.supplier, 3, 3));
  await reject('oldVersion', k.operator, payout(1, 3), 12);
  await write('settle', k.operator, payout(3, 3));
  assert.equal(await balance(k.supplier.publicKey()), 1_250_000_000n);
  assert.equal(await balance(k.second.publicKey()), 1_000_000_000n);
  await reject('doubleSpend', k.operator, payout(3, 3), 13);
  await reject('reuseId', k.treasury, call(v, 'fund_routed', invoice, vendor, amt, ...path), 3);
  const cancelled = u32(7002);
  await write('reserveRefund', k.treasury, call(v, 'fund_routed', cancelled, vendor, amt, ...path));
  await write('refund', k.treasury, call(v, 'cancel', cancelled));
  assert.equal(await balance(v), 0n);
  assert.deepEqual((await read(k.admin, v, 'invoice', cancelled)).status, ['Cancelled']);
  await reject('settleCancelled', k.operator, call(v, 'settle_routed', cancelled, u32(3), u32(3)), 14);
  await reject('secondRefund', k.treasury, call(v, 'cancel', cancelled), 14);
  return { network: 'testnet', contract: v, manager, processor, receipts };
}
try {
  const proof = await run();
  process.stdout.write(JSON.stringify(proof, null, 2) + '\n');
} catch (error) {
  console.error('Policy run failed. Check Testnet availability and the contract build.');
  if (error.code === 'ERR_ASSERTION') console.error('Unexpected policy outcome.');
  process.exitCode = 1;
}
