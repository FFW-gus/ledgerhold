import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Operation, rpc, scValToNative } from '@stellar/stellar-sdk';
import {
  address,
  assetId,
  call,
  commit,
  contractError,
  deployment,
  i128,
  makeTestAccounts,
  prepare,
  read,
  receipt,
  send,
  simulate,
  u32,
  wasmFile,
  wasmHash,
} from './stellar.mjs';

export const amount = 250_000_000n;
export const invoiceId = 1042;
const vendorId = 1;

const steps = [
  ['setup', 'Deploy and fund invoice'],
  ['approve', 'Approve destination v1'],
  ['rotate', 'Change beneficiary to v2'],
  ['submitStale', 'Submit the original payout'],
  ['reapprove', 'Approve destination v2'],
  ['settle', 'Pay with the new approval'],
  ['checkReplay', 'Check duplicate payment'],
];

export class DirectScenario {
  #keys;
  #queued;
  #initial;
  #index = 0;
  #busy = false;
  #fault = null;
  #receipts = [];
  #snapshot = null;
  #contract = null;
  #wasmHash = null;

  state() {
    return {
      mode: 'direct',
      contract: this.#contract,
      wasmHash: this.#wasmHash,
      asset: assetId,
      invoiceId,
      amount: amount.toString(),
      accounts:
        this.#keys &&
        Object.fromEntries(Object.entries(this.#keys).map(([name, key]) => [name, key.publicKey()])),
      next: this.#fault ? null : (steps[this.#index]?.[0] ?? null),
      steps: steps.map(([id, label], index) => ({ id, label, done: index < this.#index })),
      busy: this.#busy,
      fault: this.#fault,
      receipts: this.#receipts,
      snapshot: this.#snapshot,
      baseline: this.#initial?.balances,
    };
  }

  async advance(action) {
    if (this.#busy || this.#fault || action !== steps[this.#index]?.[0]) {
      throw new Error('This action is unavailable for the current run');
    }
    this.#busy = true;
    try {
      switch (action) {
        case 'setup':
          await this.#setup();
          break;
        case 'approve':
          await this.#approve(1, 'original');
          break;
        case 'rotate':
          await this.#rotate();
          break;
        case 'submitStale':
          await this.#submitStale();
          break;
        case 'reapprove':
          await this.#approve(2, 'replacement');
          break;
        case 'settle':
          await this.#settle();
          break;
        case 'checkReplay':
          await this.#checkReplay();
          break;
      }
      this.#index += 1;
    } catch (error) {
      this.#fault = 'Testnet stopped at ' + action + '. Start a fresh run.';
      throw error;
    } finally {
      this.#busy = false;
    }
    return this.state();
  }

  async #setup() {
    const bytes = await readFile(wasmFile).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      throw new Error('Build the Soroban WASM with `stellar contract build --locked` first.');
    });
    this.#wasmHash = wasmHash(bytes).toString('hex');
    this.#keys = await makeTestAccounts([
      'treasury',
      'editor',
      'approver',
      'operator',
      'original',
      'replacement',
    ]);
    const { treasury, editor, approver, operator, original } = this.#keys;
    const roles = {
      asset: assetId,
      treasury: treasury.publicKey(),
      editor: editor.publicKey(),
      approver: approver.publicKey(),
      operator: operator.publicKey(),
    };

    const uploaded = await commit(treasury, Operation.uploadContractWasm({ wasm: bytes }));
    assert.equal(Buffer.from(scValToNative(uploaded.returnValue)).toString('hex'), this.#wasmHash);
    this.#record('upload', uploaded);
    const deployed = await commit(treasury, deployment(treasury, bytes, roles));
    this.#contract = scValToNative(deployed.returnValue);
    this.#record('deployment', deployed);

    await this.#commit('register', editor, 'register_vendor', u32(vendorId), address(original.publicKey()));
    await this.#commit('fund', treasury, 'fund_invoice', u32(invoiceId), u32(vendorId), i128(amount));
    this.#initial = await this.#refresh();
    assert.equal(this.#initial.invoice.amount, amount.toString());
    assert.equal(this.#initial.balances.vault, amount.toString());
    assert.equal(this.#initial.vendor.version, 1);
  }

  async #approve(version, recipientKey) {
    const recipient = this.#keys[recipientKey].publicKey();
    await this.#commit(
      `approveV${version}`,
      this.#keys.approver,
      'approve',
      u32(invoiceId),
      u32(version),
      address(recipient),
      i128(amount),
    );
    const { invoice } = await this.#refresh();
    assert.deepEqual(invoice.approval, { version, recipient, amount: amount.toString() });
  }

  async #rotate() {
    const { approver, editor, operator, replacement } = this.#keys;
    const rotation = call(
      this.#contract,
      'rotate_vendor',
      u32(vendorId),
      u32(1),
      address(replacement.publicKey()),
    );
    const authorized = await simulate(editor, rotation, 'enforce');
    assert(rpc.Api.isSimulationSuccess(authorized), authorized.error);
    const unauthorized = await simulate(approver, rotation, 'enforce');
    assert(rpc.Api.isSimulationError(unauthorized));
    assert.match(unauthorized.error, /auth/i);
    this.#receipts.push({
      name: 'wrongRole',
      status: 'SIMULATION_REJECTED',
      ledger: unauthorized.latestLedger,
    });

    // This signed, preflighted transaction is ready while v1 is still valid.
    this.#queued = await prepare(operator, call(this.#contract, 'settle', u32(invoiceId), u32(1)));
    await this.#commit(
      'rotation',
      editor,
      'rotate_vendor',
      u32(vendorId),
      u32(1),
      address(replacement.publicKey()),
    );
    const { vendor, invoice } = await this.#refresh();
    assert.equal(vendor.version, 2);
    assert.equal(invoice.approval.version, 1);
  }

  async #submitStale() {
    const failed = await send(this.#queued);
    this.#record('staleSettlement', failed);
    assert.equal(failed.status, 'FAILED');
    const code = contractError(failed.diagnosticEventsXdr, this.#contract);
    assert.equal(code, 12, 'Expected Soroban StaleApproval (12) in the failed ledger transaction');
    this.#receipts.at(-1).code = code;
    const current = await this.#refresh();
    assert.deepEqual(current.balances, this.#initial.balances);
    assert.equal(current.invoice.status, 'Open');
  }

  async #settle() {
    await this.#expectSimulationError('oldVersionAfterReapproval', 1, 12);
    await this.#commit('settlement', this.#keys.operator, 'settle', u32(invoiceId), u32(2));
    const current = await this.#refresh();
    assert.equal(current.invoice.status, 'Paid');
    assert.equal(current.balances.vault, '0');
    assert.equal(current.balances.original, this.#initial.balances.original);
    assert.equal(BigInt(current.balances.replacement) - BigInt(this.#initial.balances.replacement), amount);
  }

  async #checkReplay() {
    await this.#expectSimulationError('duplicateSettlement', 2, 13);
    const previous = this.#snapshot;
    const current = await this.#refresh();
    assert.deepEqual(current.balances, previous.balances);
    assert.equal(current.invoice.status, 'Paid');
  }

  async #expectSimulationError(name, version, code) {
    const simulation = await simulate(
      this.#keys.operator,
      call(this.#contract, 'settle', u32(invoiceId), u32(version)),
    );
    assert(rpc.Api.isSimulationError(simulation));
    const observed = contractError(simulation.events, this.#contract);
    assert.equal(observed, code, simulation.error);
    this.#receipts.push({ name, status: 'SIMULATION_REJECTED', code, ledger: simulation.latestLedger });
  }

  #record(name, result) {
    this.#receipts.push({ name, ...receipt(result) });
  }

  async #commit(name, signer, method, ...args) {
    this.#record(name, await commit(signer, call(this.#contract, method, ...args)));
  }

  async #refresh() {
    const { treasury, original, replacement } = this.#keys;
    const balance = (target) => read(treasury, assetId, 'balance', address(target));
    const [vendor, invoice, vault, first, second] = await Promise.all([
      read(treasury, this.#contract, 'vendor', u32(vendorId)),
      read(treasury, this.#contract, 'invoice', u32(invoiceId)),
      balance(this.#contract),
      balance(original.publicKey()),
      balance(replacement.publicKey()),
    ]);
    this.#snapshot = {
      vendor,
      invoice: {
        ...invoice,
        status: invoice.status[0],
        amount: invoice.amount.toString(),
        approval:
          invoice.approval[0] === 'Approved'
            ? { ...invoice.approval[1], amount: invoice.approval[1].amount.toString() }
            : null,
      },
      balances: { vault: vault.toString(), original: first.toString(), replacement: second.toString() },
    };
    return this.#snapshot;
  }
}
