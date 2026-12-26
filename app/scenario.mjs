import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Address, Operation, nativeToScVal, rpc, scValToNative } from '@stellar/stellar-sdk';
import { DirectScenario } from './direct.mjs';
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
} from './stellar.mjs';

const amount = 250_000_000n;
const fee = 10_000_000n;
const bytes = (value) => nativeToScVal(Buffer.from(value, 'hex'));
const hex = (value) => Buffer.from(scValToNative(value)).toString('hex');
const programs = ['ledgerhold', 'fleet', 'processor_v1', 'processor_v2'];
const steps = [
  ['setup', 'Deploy and fund three invoices'],
  ['approve', 'Approve all three payouts'],
  ['upgrade', 'Upgrade both processors'],
  ['submitStale', 'Submit signed v1 orders'],
  ['independent', 'Pay the unaffected invoice'],
  ['reapprove', 'Approve v2 for LH-1042'],
  ['control', 'Enable fee and run comparison'],
  ['shortfall', 'Submit the protected payout'],
  ['settle', 'Remove fee and pay exactly 25'],
  ['checkReplay', 'Submit a second payment attempt'],
];

export class Scenario {
  constructor(mode = 'fleet') {
    if (mode === 'direct') return new DirectScenario();
    if (mode !== 'fleet') throw new Error('Unsupported scenario');
  }

  #keys;
  #queued = [];
  #index = 0;
  #busy = false;
  #fault = null;
  #receipts = [];
  #snapshot = null;
  #baseline = null;
  #contract = null;
  #hashes = {};
  #manager = null;
  #processors = [];
  #progress = '';

  state() {
    return {
      mode: 'fleet',
      network: 'testnet',
      contract: this.#contract,
      asset: assetId,
      manager: this.#manager,
      processors: this.#processors,
      hashes: this.#hashes,
      accounts:
        this.#keys &&
        Object.fromEntries(Object.entries(this.#keys).map(([name, key]) => [name, key.publicKey()])),
      next: this.#fault ? null : (steps[this.#index]?.[0] ?? null),
      steps: steps.map(([id, label], i) => ({ id, label, done: i < this.#index })),
      busy: this.#busy,
      progress: this.#progress,
      fault: this.#fault,
      receipts: this.#receipts,
      snapshot: this.#snapshot,
      baseline: this.#baseline,
    };
  }

  async advance(action) {
    if (this.#busy || this.#fault || !action || steps[this.#index]?.[0] !== action) {
      throw new Error('This action is unavailable for the current run');
    }
    this.#busy = true;
    try {
      const flow = {
        setup: () => this.#setup(),
        approve: () => this.#approve(),
        upgrade: () => this.#upgrade(),
        submitStale: () => this.#submitStale(),
        independent: () => this.#independent(),
        reapprove: () => this.#reapprove(),
        control: () => this.#control(),
        shortfall: () => this.#shortfall(),
        settle: () => this.#settle(),
        checkReplay: () => this.#checkReplay(),
      };
      await flow[action]();
      this.#index++;
    } catch (error) {
      this.#fault = 'Testnet stopped at ' + action + '. Start a fresh run or inspect the last receipt.';
      throw error;
    } finally {
      this.#busy = false;
      this.#progress = '';
    }
    return this.state();
  }

  #record(name, tx) {
    this.#receipts.push({ name, ...receipt(tx) });
    return scValToNative(tx.returnValue);
  }

  async #write(name, signer, target, method, ...args) {
    this.#progress = name;
    return this.#record(name, await commit(signer, call(target, method, ...args)));
  }

  async #expectLedgerFailure(name, code) {
    this.#progress = name;
    const queued = this.#queued.shift();
    const tx = await send(queued);
    assert.equal(tx.txHash, Buffer.from(queued.hash()).toString('hex'));
    const observed = contractError(tx.diagnosticEventsXdr, this.#contract);
    this.#receipts.push({ name, ...receipt(tx), code: observed });
    assert.equal(tx.status, 'FAILED');
    assert.equal(observed, code, name + ' did not fail for the expected contract reason. Tx ' + tx.txHash);
  }

  async #deny(name, signer, operation, code) {
    if (!code) {
      const owner = {
        wrongApprover: 'approver',
        wrongAdmin: 'admin',
        wrongOperator: 'operator',
        wrongFeeAdmin: 'admin',
      }[name];
      const positive = await simulate(this.#keys[owner], operation, 'enforce');
      assert(rpc.Api.isSimulationSuccess(positive), positive.error);
    }
    const result = await simulate(signer, operation, 'enforce');
    assert(rpc.Api.isSimulationError(result), name);
    if (code) assert.equal(contractError(result.events, this.#contract), code, result.error);
    else assert.match(result.error, /auth/i);
    this.#receipts.push({ name, status: 'SIMULATION_REJECTED', code, ledger: result.latestLedger });
  }

  async #setup() {
    const files = await Promise.all(programs.map((name) => readFile(new URL(name + '.wasm', wasmFile))));
    this.#progress = 'fundAccounts';
    const { keys, funded } = await fleetAccounts();
    this.#keys = keys;
    this.#receipts.push({ name: 'fundAccounts', ...receipt(funded) });
    const { treasury, admin, editor, approver, operator, fees } = keys;
    const signers = [treasury, admin, editor, approver];
    this.#progress = 'upload';
    const uploads = await Promise.all(
      files.map((wasm, i) => commit(signers[i], Operation.uploadContractWasm({ wasm }))),
    );
    uploads.forEach((tx, i) => {
      const name = programs[i];
      this.#hashes[name] = wasmHash(files[i]).toString('hex');
      assert.equal(hex(tx.returnValue), this.#hashes[name]);
      this.#record('upload_' + name, tx);
    });
    this.#progress = 'deployVault';
    const roles = {
      asset: assetId,
      treasury: treasury.publicKey(),
      editor: editor.publicKey(),
      approver: approver.publicKey(),
      operator: operator.publicKey(),
    };
    this.#contract = this.#record(
      'deployVault',
      await commit(treasury, deployment(treasury, files[0], roles)),
    );
    this.#progress = 'deployFleet';
    this.#manager = this.#record(
      'deployFleet',
      await commit(
        admin,
        Operation.createCustomContract({
          address: new Address(admin.publicKey()),
          wasmHash: wasmHash(files[1]),
          constructorArgs: [
            address(admin.publicKey()),
            address(this.#contract),
            address(assetId),
            address(fees.publicKey()),
            bytes(this.#hashes.processor_v1),
          ],
        }),
      ),
    );
    for (const i of [1, 2]) {
      this.#processors.push(
        await this.#write('spawn' + i, admin, this.#manager, 'spawn', bytes(String(i).padStart(64, '0'))),
      );
    }
    assert.notEqual(this.#processors[0], this.#processors[1]);
    for (const [i, key] of [keys.supplier, keys.second, keys.independent].entries()) {
      await this.#write(
        'register' + i,
        editor,
        this.#contract,
        'register_vendor',
        u32(i + 1),
        address(key.publicKey()),
      );
      const path = i < 2 ? [address(this.#manager), address(this.#processors[i])] : [];
      await this.#write(
        'fund' + i,
        treasury,
        this.#contract,
        i < 2 ? 'fund_routed' : 'fund_invoice',
        u32(1042 + i),
        u32(i + 1),
        i128(amount),
        ...path,
      );
    }
    const start = await this.#refresh();
    this.#baseline = start.balances;
    assert.equal(start.balances.vault, '750000000');
    assert.deepEqual(start.hashes, [this.#hashes.processor_v1, this.#hashes.processor_v1]);
    assert.deepEqual(start.generations, [1, 1]);
  }

  #approval(i, generation) {
    const key = i ? this.#keys.second : this.#keys.supplier;
    return [
      u32(1042 + i),
      u32(1),
      address(key.publicKey()),
      i128(amount),
      address(this.#manager),
      address(this.#processors[i]),
      u32(generation),
      bytes(this.#hashes['processor_v' + generation]),
    ];
  }

  #payout(i, generation) {
    return call(this.#contract, 'settle_routed', u32(1042 + i), u32(1), u32(generation));
  }

  async #approve() {
    const { editor, approver, independent } = this.#keys;
    await this.#deny(
      'wrongApprover',
      editor,
      call(this.#contract, 'approve_routed', ...this.#approval(0, 1)),
    );
    for (const i of [0, 1]) {
      await this.#write('approve' + i, approver, this.#contract, 'approve_routed', ...this.#approval(i, 1));
    }
    await this.#write(
      'approveDirect',
      approver,
      this.#contract,
      'approve',
      u32(1044),
      u32(1),
      address(independent.publicKey()),
      i128(amount),
    );
    const s = await this.#refresh();
    assert.deepEqual(
      s.invoices.map((i) => i.generation),
      [1, 1, null],
    );
  }

  async #upgrade() {
    const { admin, approver, operator } = this.#keys;
    const args = [u32(1), bytes(this.#hashes.processor_v2)];
    await this.#deny('wrongAdmin', approver, call(this.#manager, 'upgrade', ...args));
    await this.#deny('wrongOperator', approver, this.#payout(0, 1));
    await this.#deny('directBypass', operator, call(this.#contract, 'settle', u32(1042), u32(1)), 18);
    // Sign both orders before the single CAP-85 reference change.
    this.#queued = await Promise.all([0, 1].map((i) => prepare(operator, this.#payout(i, 1), i)));
    this.#progress = 'witnessV1';
    this.#receipts.push({
      name: 'witnessV1',
      ...(await witness(admin, { staleCodeA: this.#queued[0], staleCodeB: this.#queued[1] })),
    });
    await this.#write('upgrade', admin, this.#manager, 'upgrade', ...args);
    const s = await this.#refresh();
    assert.deepEqual(s.generations, [2, 2]);
    assert.deepEqual(s.hashes, [this.#hashes.processor_v2, this.#hashes.processor_v2]);
    assert.deepEqual(s.balances, this.#baseline);
  }

  async #submitStale() {
    await this.#expectLedgerFailure('staleCodeA', 16);
    await this.#expectLedgerFailure('staleCodeB', 16);
    const s = await this.#refresh();
    assert.deepEqual(s.balances, this.#baseline);
    assert(s.invoices.every((i) => i.status === 'Open'));
  }

  async #independent() {
    await this.#write('payIndependent', this.#keys.operator, this.#contract, 'settle', u32(1044), u32(1));
    const s = await this.#refresh();
    assert.equal(s.invoices[2].status, 'Paid');
    assert.equal(s.balances.vault, '500000000');
    assert.equal(this.#credit('independent'), amount);
  }

  async #reapprove() {
    await this.#write(
      'reapprove',
      this.#keys.approver,
      this.#contract,
      'approve_routed',
      ...this.#approval(0, 2),
    );
    await this.#deny('oldOrder', this.#keys.operator, this.#payout(0, 1), 12);
    const s = await this.#refresh();
    assert.deepEqual(
      s.invoices.map((i) => i.generation),
      [2, 1, null],
    );
  }

  async #control() {
    const { admin, operator, control, editor } = this.#keys;
    const processor = this.#processors[0];
    await this.#deny('wrongFeeAdmin', editor, call(processor, 'set_fee', i128(fee)));
    // A fee change after successful simulation cannot be caught by a code hash.
    this.#queued = [await prepare(operator, this.#payout(0, 2))];
    this.#progress = 'witnessV2';
    this.#receipts.push({ name: 'witnessV2', ...(await witness(admin, { shortfall: this.#queued[0] })) });
    await this.#write('enableFee', admin, processor, 'set_fee', i128(fee));
    await this.#write(
      'sample',
      admin,
      processor,
      'sample',
      address(admin.publicKey()),
      address(control.publicKey()),
      i128(amount),
    );
    const s = await this.#refresh();
    assert.equal(this.#credit('control'), amount - fee);
    assert.equal(this.#credit('fees'), fee);
    assert.equal(this.#credit('supplier'), 0n);
    assert.equal(s.balances.vault, '500000000');
  }

  async #shortfall() {
    const before = this.#snapshot;
    await this.#expectLedgerFailure('shortfall', 17);
    const after = await this.#refresh();
    assert.deepEqual(after, before);
    assert.equal(after.invoices[0].status, 'Open');
  }

  async #settle() {
    const { admin, operator } = this.#keys;
    await this.#write('removeFee', admin, this.#processors[0], 'set_fee', i128(0n));
    const payout = this.#payout(0, 2);
    // Two distinct envelopes signed against the same valid, unpaid invoice.
    this.#queued = [await prepare(operator, payout, 1)];
    await this.#write('settlement', operator, this.#contract, 'settle_routed', u32(1042), u32(1), u32(2));
    const s = await this.#refresh();
    assert.deepEqual(
      s.invoices.map((i) => i.status),
      ['Paid', 'Open', 'Paid'],
    );
    assert.equal(this.#credit('supplier'), amount);
    assert.equal(this.#credit('fees'), fee);
    assert.equal(this.#credit('second'), 0n);
    assert.equal(s.balances.vault, '250000000');
  }

  async #checkReplay() {
    const before = this.#snapshot;
    await this.#expectLedgerFailure('duplicate', 13);
    await this.#deny('otherStillHeld', this.#keys.operator, this.#payout(1, 1), 16);
    assert.deepEqual(await this.#refresh(), before);
  }

  #credit(name) {
    return BigInt(this.#snapshot.balances[name]) - BigInt(this.#baseline[name]);
  }

  async #refresh() {
    const { treasury } = this.#keys;
    const invoices = await Promise.all(
      [1042, 1043, 1044].map(async (id) => {
        const row = await read(treasury, this.#contract, 'invoice', u32(id));
        assert.equal(row.amount, amount);
        const [kind, approval] = row.approval;
        return {
          id,
          status: row.status[0],
          amount: row.amount.toString(),
          kind,
          generation: approval?.generation ?? null,
          recipient: approval?.intent?.recipient ?? approval?.recipient ?? null,
          approvedHash: approval?.hash ? Buffer.from(approval.hash).toString('hex') : null,
        };
      }),
    );
    const hashes = await Promise.all(
      this.#processors.map(async (id) =>
        Buffer.from(await read(treasury, this.#contract, 'route_code', address(id))).toString('hex'),
      ),
    );
    const generations = await Promise.all(
      this.#processors.map((id) => read(treasury, this.#manager, 'generation', address(id))),
    );
    const balances = {};
    for (const group of [
      ['vault', 'supplier', 'second', 'independent'],
      ['control', 'fees', 'processorA', 'processorB'],
    ]) {
      const targets = {
        vault: this.#contract,
        processorA: this.#processors[0],
        processorB: this.#processors[1],
      };
      await Promise.all(
        group.map(async (name) => {
          const target = targets[name] ?? this.#keys[name].publicKey();
          balances[name] = (await read(treasury, assetId, 'balance', address(target))).toString();
        }),
      );
    }
    assert.equal(balances.processorA, '0');
    assert.equal(balances.processorB, '0');
    this.#snapshot = { invoices, hashes, generations, balances };
    return this.#snapshot;
  }
}
