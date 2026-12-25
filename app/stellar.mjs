import { createHash } from 'node:crypto';
import {
  Address, Asset, BASE_FEE, Contract, Keypair, Networks, Operation,
  TransactionBuilder, nativeToScVal, rpc, scValToNative,
} from '@stellar/stellar-sdk';

export const rpcUrl = 'https://soroban-testnet.stellar.org';
export const network = Networks.TESTNET;
export const server = new rpc.Server(rpcUrl);
export const assetId = Asset.native().contractId(network);
export const wasmFile = new URL('../target/wasm32v1-none/release/ledgerhold.wasm', import.meta.url);
export const address = value => new Address(value).toScVal();
export const u32 = value => nativeToScVal(value, { type: 'u32' });
export const i128 = value => nativeToScVal(value, { type: 'i128' });

export function wasmHash(bytes) {
  return createHash('sha256').update(bytes).digest();
}

export async function makeTestAccounts(names) {
  const entries = names.map(name => [name, Keypair.random()]);
  // Use two requests at a time to avoid bursting the public faucet.
  for (let index = 0; index < entries.length; index += 2) {
    await Promise.all(entries.slice(index, index + 2).map(([, key]) => server.fundAddress(key.publicKey())));
  }
  return Object.fromEntries(entries);
}

export async function transaction(signer, operation) {
  const account = await server.getAccount(signer.publicKey());
  return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: network })
    .addOperation(operation)
    .setTimeout(180)
    .build();
}

export async function prepare(signer, operation) {
  const tx = await transaction(signer, operation);
  const simulation = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(simulation)) {
    throw new Error(`Soroban simulation failed (${simulation.error ?? 'ledger restoration required'})`);
  }
  if (simulation.result?.auth.some(entry => entry.credentials.type !== 'sorobanCredentialsSourceAccount')) {
    throw new Error('Soroban requires a signature from a different role');
  }
  const prepared = rpc.assembleTransaction(tx, simulation).build();
  prepared.sign(signer);
  return prepared;
}

export function call(id, method, ...args) {
  return new Contract(id).call(method, ...args);
}

export async function simulate(signer, operation, mode) {
  return server.simulateTransaction(await transaction(signer, operation), undefined, mode);
}

export async function read(signer, id, method, ...args) {
  const simulation = await simulate(signer, call(id, method, ...args));
  if (!rpc.Api.isSimulationSuccess(simulation) || !simulation.result) {
    throw new Error(`Could not read ${method} (${simulation.error ?? 'no Soroban result'})`);
  }
  return scValToNative(simulation.result.retval);
}

export function contractError(events = [], id) {
  for (const diagnostic of events) {
    const event = diagnostic.event;
    const contract = event.contractId;
    if (contract && id && Address.contract(contract.value).toString() !== id) continue;
    for (const value of event.body.v0.topics) {
      if (value.type === 'scvError' && value.value.type === 'sceContract') {
        return value.value.contractCode;
      }
    }
  }
}

export async function send(prepared) {
  const sent = await server.sendTransaction(prepared);
  if (sent.status !== 'PENDING' && sent.status !== 'DUPLICATE') {
    throw new Error(`Transaction was not queued (${sent.status}, ${sent.hash})`);
  }
  const result = await server.pollTransaction(sent.hash, { attempts: 24 });
  if (result.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
    throw new Error(`Transaction was not yet found (${sent.hash})`);
  }
  return result;
}

export async function commit(signer, operation) {
  const result = await send(await prepare(signer, operation));
  if (result.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`Transaction failed in ledger ${result.ledger} (${result.txHash})`);
  }
  return result;
}

export function receipt(result) {
  return { hash: result.txHash, ledger: result.ledger, status: result.status };
}

export function deployment(treasury, bytes, roles) {
  const args = nativeToScVal(roles, {
    type: Object.fromEntries(Object.keys(roles).map(key => [key, ['symbol', 'address']])),
  });
  return Operation.createCustomContract({
    address: new Address(treasury.publicKey()),
    wasmHash: wasmHash(bytes),
    constructorArgs: [args],
  });
}
