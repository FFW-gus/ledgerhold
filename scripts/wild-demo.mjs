import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import {
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  BASE_FEE,
  Address,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { privateKeyToAccount } from 'viem/accounts';
import {
  address,
  call,
  commit,
  contractError,
  i128,
  makeTestAccounts,
  network,
  read,
  receipt,
  send,
  server,
  simulate,
  transaction,
  u32,
  wasmHash,
} from '../app/stellar.mjs';
import {
  amount,
  asset,
  awaitAttestation,
  burnToken,
  bytes,
  confirmed,
  evmPayload,
  inspectPayer,
  messenger,
  minter,
  sendBurn,
  sourceAmount,
  transmitter,
  usdc,
} from './wild-cctp.mjs';

const stateDir = new URL('../.ledgerhold-wild/', import.meta.url);
const stateFile = new URL('session.json', stateDir);
const pendingFile = new URL('writing.json', stateDir);
const wasmUrl = new URL('../target/wasm32v1-none/release/ledgerhold_inbound.wasm', import.meta.url);
const roles = ['treasury', 'approver', 'editor', 'operator', 'old', 'replacement'];
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {};
const save = (name, value) => {
  state[name] = value;
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  writeFileSync(pendingFile, JSON.stringify(state, null, 2), { mode: 0o600 });
  renameSync(pendingFile, stateFile);
  if (typeof value === 'string') console.error(name, value);
  else if (value?.hash) console.error(name, value.hash, value.status);
};

async function trust(key) {
  const source = await server.getAccount(key.publicKey());
  const order = new TransactionBuilder(source, { networkPassphrase: Networks.TESTNET, fee: BASE_FEE })
    .addOperation(Operation.changeTrust({ asset: usdc }))
    .setTimeout(180)
    .build();
  order.sign(key);
  const result = await send(order);
  assert.equal(result.status, 'SUCCESS');
  return receipt(result);
}

async function init(payer) {
  if (!state.keys) {
    const keys = await makeTestAccounts(roles);
    save('keys', Object.fromEntries(roles.map((role) => [role, keys[role].secret()])));
    save('payer', payer);
  }
  assert.equal(state.payer, payer, 'Resume with the original Sepolia account');
  return Object.fromEntries(roles.map((role) => [role, Keypair.fromSecret(state.keys[role])]));
}

async function record(name, signer, operation) {
  if (!state[name]) save(name, receipt(await commit(signer, operation)));
  return server.getTransaction(state[name].hash);
}

async function setup(payer) {
  const keys = await init(payer);
  if (!state.oldTrust) save('oldTrust', await trust(keys.old));
  if (!state.newTrust) save('newTrust', await trust(keys.replacement));
  const wasm = readFileSync(wasmUrl);
  const hash = wasmHash(wasm);
  if (state.wasm) assert.equal(state.wasm, hash.toString('hex'), 'Resume with the originally deployed WASM');
  if (state.upload && !state.deployment) {
    const previous = await server.getTransaction(state.upload.hash);
    if (!hash.equals(Buffer.from(scValToNative(previous.returnValue)))) save('upload', null);
  }
  await record('upload', keys.treasury, Operation.uploadContractWasm({ wasm }));
  const fields = {
    asset: address(asset),
    transmitter: address(transmitter),
    minter: address(minter),
    editor: address(keys.editor.publicKey()),
    approver: address(keys.approver.publicKey()),
    operator: address(keys.operator.publicKey()),
    recipient: address(keys.old.publicKey()),
    payer: nativeToScVal(bytes(evmPayload(payer))),
    burn_token: nativeToScVal(bytes(evmPayload(burnToken))),
    messenger: nativeToScVal(bytes(evmPayload(messenger))),
    source_amount: nativeToScVal(sourceAmount, { type: 'u64' }),
  };
  const config = xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((key) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val: fields[key] })),
  );
  const deployment = await record(
    'deployment',
    keys.treasury,
    Operation.createCustomContract({
      address: Address.fromString(keys.treasury.publicKey()),
      wasmHash: hash,
      constructorArgs: [config],
    }),
  );
  if (!state.vault) save('vault', scValToNative(deployment.returnValue));
  if (!state.wasm) save('wasm', hash.toString('hex'));
  assert.equal(state.wasm, hash.toString('hex'), 'Resume with the originally deployed WASM');
  await record(
    'approveOld',
    keys.approver,
    call(state.vault, 'approve', u32(1), address(keys.old.publicKey()), i128(amount)),
  );
  return keys;
}

function sourceAuthorized(operation) {
  const func = operation.body.invokeHostFunctionOp.hostFunction;
  const auth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(func.invokeContract),
      subInvocations: [],
    }),
  });
  return Operation.invokeHostFunction({ func, auth: [auth] });
}

async function ledgerRefusal(name, signer, operation, expectedCode) {
  if (state[name]) return;
  const verdict = await simulate(signer, operation, 'enforce');
  assert(rpc.Api.isSimulationError(verdict));
  assert.equal(contractError(verdict.events, state.vault), expectedCode);
  // Early refusals only read the contract instance. Use the same deployed
  // contract's read footprint and attach authorization for the actual call.
  const proof = await simulate(signer, call(state.vault, 'invoice'));
  assert(rpc.Api.isSimulationSuccess(proof));
  const resources = proof.transactionData.build();
  proof.transactionData.setResourceFee(resources.resourceFee + 10_000n);
  proof.transactionData.setResources(
    resources.resources.instructions + 500_000,
    resources.resources.diskReadBytes + 1_024,
    resources.resources.writeBytes,
  );
  const raw = await transaction(signer, sourceAuthorized(operation));
  const signed = rpc.assembleTransaction(raw, proof).build();
  signed.sign(signer);
  const tx = await send(signed);
  assert.equal(tx.status, 'FAILED');
  assert.equal(contractError(tx.diagnosticEventsXdr, state.vault), expectedCode);
  save(name, { ...receipt(tx), code: expectedCode });
}

async function finish(account, keys) {
  const vault = state.vault;
  const old = keys.old.publicKey();
  const replacement = keys.replacement.publicKey();
  const balance = (target) => read(keys.treasury, asset, 'balance', address(target));
  const balances = async () => (await Promise.all([vault, old, replacement].map(balance))).map(String);
  if (!state.burn) {
    await sendBurn(account, vault, { state, save });
  }
  const burn = await confirmed(state.burn);
  if (!state.rotated) {
    assert.deepEqual(await balances(), ['0', '0', '0']);
    await record('rotated', keys.editor, call(vault, 'rotate', u32(1), address(replacement)));
  }
  if (!state.message) {
    console.error('Waiting for Circle finality with recipient v2 active on Stellar.');
    const coin = await awaitAttestation(state.burn);
    save('message', { message: coin.message, attestation: coin.attestation });
  }
  if (!state.received) {
    await record(
      'received',
      keys.treasury,
      call(
        vault,
        'receive',
        nativeToScVal(bytes(state.message.message)),
        nativeToScVal(bytes(state.message.attestation)),
      ),
    );
  }
  if (!state.heldBalances) {
    const held = await balances();
    assert.deepEqual(held, [String(amount), '0', '0']);
    save('heldBalances', held);
  }
  await ledgerRefusal('stale', keys.operator, call(vault, 'settle', u32(1)), 4);
  if (!state.paid) assert.deepEqual(await balances(), state.heldBalances);
  await record(
    'approveNew',
    keys.approver,
    call(vault, 'approve', u32(2), address(replacement), i128(amount)),
  );
  await record('paid', keys.operator, call(vault, 'settle', u32(2)));
  const finalBalances = await balances();
  assert.deepEqual(finalBalances, ['0', '0', String(amount)]);
  assert((await read(keys.treasury, vault, 'invoice')).paid);
  await ledgerRefusal('duplicate', keys.operator, call(vault, 'settle', u32(2)), 5);
  assert.deepEqual(await balances(), finalBalances);
  const replay = await simulate(
    keys.treasury,
    call(
      vault,
      'receive',
      nativeToScVal(bytes(state.message.message)),
      nativeToScVal(bytes(state.message.attestation)),
    ),
  );
  assert(rpc.Api.isSimulationError(replay));
  assert.equal(contractError(replay.events, vault), 2);
  const names = [
    'upload',
    'deployment',
    'oldTrust',
    'newTrust',
    'approveOld',
    'rotated',
    'received',
    'stale',
    'approveNew',
    'paid',
    'duplicate',
  ];
  return {
    networks: ['ethereum-sepolia', 'stellar-testnet'],
    contract: vault,
    wasm: state.wasm,
    asset,
    accounts: Object.fromEntries(roles.map((role) => [role, keys[role].publicKey()])),
    amount: String(amount),
    sourceAmount: String(sourceAmount),
    payer: account.address,
    source: { approval: state.allowance, burn: state.burn, blockNumber: String(burn.blockNumber) },
    arrival: state.message,
    heldBalances: state.heldBalances,
    finalBalances,
    receipts: Object.fromEntries(names.map((name) => [name, state[name]])),
    replaySimulation: { code: 2, ledger: replay.latestLedger },
  };
}

try {
  const runnerMode = process.argv[2] ?? 'run';
  if (!['funds', 'setup', 'run'].includes(runnerMode)) throw new Error('Use funds, setup or run.');
  const secret = process.env.WILD_SEPOLIA_KEY;
  if (!secret || !/^0x[0-9a-fA-F]{64}$/.test(secret))
    throw new Error('Set WILD_SEPOLIA_KEY to a dedicated Sepolia key.');
  const account = privateKeyToAccount(secret);
  if (runnerMode === 'funds') {
    const funds = await inspectPayer(account.address);
    console.log(
      JSON.stringify({
        address: account.address,
        gasWei: String(funds.eth),
        testUsdcAtoms: String(funds.usdc),
      }),
    );
  } else {
    const keys = await setup(account.address);
    if (runnerMode === 'run') console.log(JSON.stringify(await finish(account, keys), null, 2));
  }
} catch (error) {
  // viem errors can contain wallet request details. Keep stdout reserved for public proof.
  console.error(error.shortMessage ?? (error.message ?? 'Unknown error').split('\n')[0]);
  process.exitCode = 1;
}
