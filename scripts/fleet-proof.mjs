import assert from 'node:assert/strict';
import { Address, Keypair, scValToNative, StrKey } from '@stellar/stellar-sdk';
import { address, assetId, contractError, envelopeDigest, read, server, u32 } from '../app/stellar.mjs';

const amount = 250_000_000n;
const fee = 10_000_000n;
const sources = [
  'treasury',
  'admin',
  'editor',
  'approver',
  'operator',
  'supplier',
  'second',
  'independent',
  'fees',
  'control',
];
const programs = ['ledgerhold', 'fleet', 'processor_v1', 'processor_v2'];
const rejected = { staleCodeA: 16, staleCodeB: 16, shortfall: 17, duplicate: 13 };
const simulations = {
  wrongApprover: null,
  wrongAdmin: null,
  wrongOperator: null,
  directBypass: 18,
  oldOrder: 12,
  wrongFeeAdmin: null,
  otherStillHeld: 16,
};
const milestones = {
  setup: 15,
  approve: 19,
  upgrade: 24,
  submitStale: 26,
  independent: 27,
  reapprove: 29,
  control: 33,
  shortfall: 34,
  settle: 36,
  checkReplay: 38,
};
const order = [
  'fundAccounts',
  ...programs.map((n) => 'upload_' + n),
  'deployVault',
  'deployFleet',
  'spawn1',
  'spawn2',
  'register0',
  'fund0',
  'register1',
  'fund1',
  'register2',
  'fund2',
  'wrongApprover',
  'approve0',
  'approve1',
  'approveDirect',
  'wrongAdmin',
  'wrongOperator',
  'directBypass',
  'witnessV1',
  'upgrade',
  'staleCodeA',
  'staleCodeB',
  'payIndependent',
  'reapprove',
  'oldOrder',
  'wrongFeeAdmin',
  'witnessV2',
  'enableFee',
  'sample',
  'shortfall',
  'removeFee',
  'settlement',
  'duplicate',
  'otherStillHeld',
];
const hex = (data) => Buffer.from(data).toString('hex');
const normalize = (data) => (data instanceof Uint8Array ? hex(data) : data);
const argsOf = (values) => values.map((v) => normalize(scValToNative(v)));
const account = (key) => StrKey.encodeEd25519PublicKey(key.ed25519.value);
const validHash = (value) => assert.match(value, /^[0-9a-f]{64}$/);

export function validateFleet(p) {
  assert.equal(p.network, 'testnet');
  assert.equal(p.mode, 'fleet');
  assert.equal(p.asset, assetId);
  assert.equal(p.next, null);
  assert.equal(p.fault, null);
  assert.deepEqual(p.checkpoints, milestones);
  assert.deepEqual(
    p.steps.map((s) => s.id),
    Object.keys(milestones),
  );
  assert(p.steps.every((s) => s.done));
  assert.deepEqual(
    p.receipts.map((r) => r.name),
    order,
  );
  const keys = sources.map((role) => p.accounts[role]);
  assert(keys.every((k) => StrKey.isValidEd25519PublicKey(k)));
  assert.equal(new Set(keys).size, keys.length);
  const contracts = [p.contract, p.manager, ...p.processors];
  assert.equal(contracts.length, 4);
  assert(contracts.every((k) => StrKey.isValidContract(k)));
  assert.equal(new Set(contracts).size, 4);
  programs.forEach((name) => validHash(p.hashes[name]));
  assert.notEqual(p.hashes.processor_v1, p.hashes.processor_v2);
  const seen = new Set();
  for (const item of p.receipts) {
    if (Object.hasOwn(simulations, item.name)) {
      assert.equal(item.hash, undefined);
      assert.equal(item.code ?? null, simulations[item.name]);
      assert.equal(item.status, 'SIMULATION_REJECTED');
    } else {
      validHash(item.hash);
      assert(!seen.has(item.hash));
      seen.add(item.hash);
      assert.equal(item.status, rejected[item.name] ? 'FAILED' : 'SUCCESS');
      assert.equal(item.code, rejected[item.name]);
    }
  }
  assert.equal(seen.size, 31);
  const ledger = (name) => p.receipts.find((r) => r.name === name).ledger;
  for (const [stamp, change, order] of [
    ['witnessV1', 'upgrade', 'staleCodeA'],
    ['witnessV1', 'upgrade', 'staleCodeB'],
    ['witnessV2', 'enableFee', 'shortfall'],
  ]) {
    assert(ledger(stamp) < ledger(change) && ledger(change) < ledger(order));
  }
  assert.deepEqual(p.baseline, p.observations.setup.balances);
  for (const [i, step] of Object.keys(milestones).entries()) {
    const s = p.observations[step];
    const generation = i >= 2 ? 2 : 1;
    const hash = p.hashes['processor_v' + generation];
    assert.deepEqual(s.generations, [generation, generation]);
    assert.deepEqual(s.hashes, [hash, hash]);
    assert.deepEqual(s.balances, {
      vault: i >= 8 ? '250000000' : i >= 4 ? '500000000' : '750000000',
      supplier: i >= 8 ? '1250000000' : '1000000000',
      second: '1000000000',
      independent: i >= 4 ? '1250000000' : '1000000000',
      fees: i >= 6 ? '1010000000' : '1000000000',
      control: i >= 6 ? '1240000000' : '1000000000',
      processorA: '0',
      processorB: '0',
    });
    assert.equal(s.invoices.length, 3);
    for (const [j, role] of ['supplier', 'second', 'independent'].entries()) {
      const version = j === 2 || i === 0 ? null : j === 0 && i >= 5 ? 2 : 1;
      const paid = (j === 0 && i >= 8) || (j === 2 && i >= 4);
      assert.deepEqual(s.invoices[j], {
        id: 1042 + j,
        amount: '250000000',
        status: paid ? 'Paid' : 'Open',
        kind: i === 0 ? 'Pending' : j === 2 ? 'Approved' : 'Routed',
        generation: version,
        recipient: i === 0 ? null : p.accounts[role],
        approvedHash: version ? p.hashes['processor_v' + version] : null,
      });
    }
  }
  assert.deepEqual(p.snapshot, p.observations.checkReplay);
}

function invocations(p) {
  const {
    accounts: k,
    contract: v,
    manager: m,
    processors: [a, b],
    hashes: h,
  } = p;
  return {
    spawn1: [k.admin, m, 'spawn', '1'.padStart(64, '0')],
    spawn2: [k.admin, m, 'spawn', '2'.padStart(64, '0')],
    register0: [k.editor, v, 'register_vendor', 1, k.supplier],
    fund0: [k.treasury, v, 'fund_routed', 1042, 1, amount, m, a],
    register1: [k.editor, v, 'register_vendor', 2, k.second],
    fund1: [k.treasury, v, 'fund_routed', 1043, 2, amount, m, b],
    register2: [k.editor, v, 'register_vendor', 3, k.independent],
    fund2: [k.treasury, v, 'fund_invoice', 1044, 3, amount],
    approve0: [k.approver, v, 'approve_routed', 1042, 1, k.supplier, amount, m, a, 1, h.processor_v1],
    approve1: [k.approver, v, 'approve_routed', 1043, 1, k.second, amount, m, b, 1, h.processor_v1],
    approveDirect: [k.approver, v, 'approve', 1044, 1, k.independent, amount],
    upgrade: [k.admin, m, 'upgrade', 1, h.processor_v2],
    staleCodeA: [k.operator, v, 'settle_routed', 1042, 1, 1],
    staleCodeB: [k.operator, v, 'settle_routed', 1043, 1, 1],
    payIndependent: [k.operator, v, 'settle', 1044, 1],
    reapprove: [k.approver, v, 'approve_routed', 1042, 1, k.supplier, amount, m, a, 2, h.processor_v2],
    enableFee: [k.admin, a, 'set_fee', fee],
    sample: [k.admin, a, 'sample', k.admin, k.control, amount],
    shortfall: [k.operator, v, 'settle_routed', 1042, 1, 2],
    removeFee: [k.admin, a, 'set_fee', 0n],
    settlement: [k.operator, v, 'settle_routed', 1042, 1, 2],
    duplicate: [k.operator, v, 'settle_routed', 1042, 1, 2],
  };
}

function transfers(events) {
  return events
    .filter((e) => e.contractId && Address.contract(e.contractId.value).toString() === assetId)
    .map((e) => [...argsOf(e.body.v0.topics), scValToNative(e.body.v0.data)])
    .filter(([type]) => type === 'transfer');
}

function checkTransfers(p, name, result) {
  const {
    accounts: k,
    contract: v,
    processors: [a],
  } = p;
  const transfer = (from, to, value) => ['transfer', from, to, 'native', value];
  const committed = transfers(result.events.contractEventsXdr.flat());
  let expected = [];
  if (['fund0', 'fund1', 'fund2'].includes(name)) expected = [transfer(k.treasury, v, amount)];
  if (name === 'payIndependent') expected = [transfer(v, k.independent, amount)];
  if (name === 'sample')
    expected = [transfer(k.admin, a, amount), transfer(a, k.control, amount - fee), transfer(a, k.fees, fee)];
  if (name === 'settlement')
    expected = [transfer(v, a, amount), transfer(a, k.supplier, amount), transfer(a, k.fees, 0n)];
  assert.deepEqual(committed, expected);
  if (name === 'shortfall') {
    const rolledBack = result.diagnosticEventsXdr
      .filter((e) => !e.inSuccessfulContractCall)
      .map((e) => e.event);
    assert.deepEqual(transfers(rolledBack), [
      transfer(v, a, amount),
      transfer(a, k.supplier, amount - fee),
      transfer(a, k.fees, fee),
    ]);
  }
}

function checkEnvelope(p, item, result, calls, commitments) {
  const { accounts: k, contract: v, manager: m, hashes: h } = p;
  const tx = result.envelopeXdr.v1.tx;
  const signer = account(tx.sourceAccount);
  const name = item.name;
  if (name === 'witnessV1' || name === 'witnessV2') {
    assert.equal(signer, k.admin);
    const labels = name === 'witnessV1' ? ['staleCodeA', 'staleCodeB'] : ['shortfall'];
    assert.equal(tx.operations.length, labels.length);
    for (const [i, label] of labels.entries()) {
      const op = tx.operations[i];
      assert(!op.sourceAccount);
      const data = op.body.manageDataOp;
      assert.equal(data.dataName.asStringOrBytes(), 'LedgerHold/' + label);
      commitments.set(label, hex(data.dataValue.value));
    }
    return;
  }
  if (commitments.has(name)) {
    assert.equal(hex(envelopeDigest(result.envelopeXdr)), commitments.get(name));
    commitments.delete(name);
  }
  if (name === 'fundAccounts') {
    assert.equal(signer, k.treasury);
    assert.deepEqual(
      tx.operations.map((op) => [
        account(op.body.createAccountOp.destination),
        op.body.createAccountOp.startingBalance,
      ]),
      sources.slice(1).map((role) => [k[role], 1_000_000_000n]),
    );
    return;
  }
  assert.equal(tx.operations.length, 1);
  const op = tx.operations[0];
  assert(!op.sourceAccount);
  const func = op.body.invokeHostFunctionOp.hostFunction;
  if (name.startsWith('upload_')) {
    const file = name.slice(7);
    assert.equal(func.type, 'hostFunctionTypeUploadContractWasm');
    assert.equal(signer, k[sources[programs.indexOf(file)]]);
    assert.equal(hex(scValToNative(result.returnValue)), h[file]);
  } else if (name === 'deployVault' || name === 'deployFleet') {
    const vault = name === 'deployVault';
    assert.equal(func.type, 'hostFunctionTypeCreateContractV2');
    assert.equal(signer, vault ? k.treasury : k.admin);
    assert.equal(hex(func.value.executable.wasmHash.value), vault ? h.ledgerhold : h.fleet);
    assert.equal(scValToNative(result.returnValue), vault ? v : m);
    assert.deepEqual(
      argsOf(func.value.constructorArgs),
      vault
        ? [
            {
              asset: assetId,
              approver: k.approver,
              treasury: k.treasury,
              editor: k.editor,
              operator: k.operator,
            },
          ]
        : [k.admin, v, assetId, k.fees, h.processor_v1],
    );
  } else {
    const call = func.invokeContract;
    assert.deepEqual(
      [
        signer,
        Address.fromScAddress(call.contractAddress).toString(),
        call.functionName.asStringOrBytes(),
        ...argsOf(call.args),
      ],
      calls[name],
    );
    if (name === 'spawn1' || name === 'spawn2')
      assert.equal(scValToNative(result.returnValue), p.processors[name === 'spawn1' ? 0 : 1]);
    if (name === 'upgrade') assert.equal(scValToNative(result.returnValue), 2);
    if (rejected[name]) assert.equal(contractError(result.diagnosticEventsXdr, v), rejected[name]);
    checkTransfers(p, name, result);
  }
}

export async function verifyFleet(p) {
  validateFleet(p);
  const calls = invocations(p);
  const commitments = new Map();
  const items = p.receipts.filter((r) => r.hash);
  let previous = 0;
  for (let i = 0; i < items.length; i += 3) {
    const group = items.slice(i, i + 3);
    const results = await Promise.all(group.map((r) => server.getTransaction(r.hash)));
    for (const [j, item] of group.entries()) {
      const result = results[j];
      assert.equal(result.txHash, item.hash);
      assert.equal(result.status, item.status);
      assert.equal(result.ledger, item.ledger);
      // The four uploads are independent transactions sent in parallel.
      if (!item.name.startsWith('upload_')) assert(result.ledger >= previous);
      previous = Math.max(previous, result.ledger);
      checkEnvelope(p, item, result, calls, commitments);
    }
  }
  assert.equal(commitments.size, 0);
  const signer = Keypair.fromPublicKey(p.accounts.treasury);
  const snapshot = p.snapshot;
  for (const inv of snapshot.invoices) {
    const row = await read(signer, p.contract, 'invoice', u32(inv.id));
    assert.deepEqual(row.status, [inv.status]);
    assert.equal(row.amount, amount);
    assert.equal(row.vendor_id, inv.id - 1041);
    const intent = { recipient: inv.recipient, amount, version: 1 };
    if (inv.generation) {
      const route = { manager: p.manager, processor: p.processors[inv.id - 1042] };
      assert.deepEqual(row.route, ['Via', route]);
      assert.deepEqual(row.approval, [
        'Routed',
        {
          intent,
          route,
          generation: inv.generation,
          hash: new Uint8Array(Buffer.from(inv.approvedHash, 'hex')),
        },
      ]);
      assert.equal(
        hex(await read(signer, p.contract, 'route_code', address(route.processor))),
        p.hashes.processor_v2,
      );
      assert.equal(await read(signer, p.manager, 'generation', address(route.processor)), 2);
    } else assert.deepEqual(row.approval, ['Approved', intent]);
  }
  const targets = {
    ...p.accounts,
    vault: p.contract,
    processorA: p.processors[0],
    processorB: p.processors[1],
  };
  for (const [name, value] of Object.entries(snapshot.balances)) {
    assert.equal(await read(signer, assetId, 'balance', address(targets[name])), BigInt(value));
  }
}
