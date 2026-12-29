import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { Address, Asset } from '@stellar/stellar-sdk';
import { createPublicClient, createWalletClient, erc20Abi, http, padHex, parseAbi } from 'viem';
import { sepolia } from 'viem/chains';
import { network } from '../app/stellar.mjs';

// Circle CCTP V2 and USDC addresses for the two public test networks.
export const sourceRpc = 'https://ethereum-sepolia-rpc.publicnode.com';
export const burnToken = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
export const messenger = '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA';
export const transmitter = 'CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY';
export const minter = 'CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP';
export const usdc = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
export const asset = usdc.contractId(network);
export const sourceAmount = 2_500_000n;
export const amount = sourceAmount * 10n;
export const cctpAbi = parseAbi([
  'function depositForBurn(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold)',
]);
export const evm = createPublicClient({ chain: sepolia, transport: http(sourceRpc) });

export function stellarPayload(address) {
  const raw = Address.fromString(address).toScAddress();
  assert.equal(raw.type, 'scAddressTypeContract');
  return '0x' + Buffer.from(raw.contractId.value).toString('hex');
}

export const evmPayload = (address) => padHex(address.toLowerCase(), { size: 32 });
export const bytes = (value) => Buffer.from(value.slice(2), 'hex');

export async function inspectPayer(address) {
  assert.equal(await evm.getChainId(), sepolia.id, 'Unexpected source network');
  const [eth, usdc] = await Promise.all([
    evm.getBalance({ address }),
    evm.readContract({ address: burnToken, abi: erc20Abi, functionName: 'balanceOf', args: [address] }),
  ]);
  return { eth, usdc };
}

export async function confirmed(hash) {
  const result = await evm.waitForTransactionReceipt({ hash, timeout: 120_000 });
  assert.equal(result.status, 'success', 'Sepolia transaction failed: ' + hash);
  return result;
}

export async function sendBurn(account, vault, journal) {
  const funds = await inspectPayer(account.address);
  assert(funds.usdc >= sourceAmount, 'Sepolia account needs at least 2.5 test USDC');
  assert(funds.eth > 0n, 'Sepolia account needs test ETH for fees');
  const client = createWalletClient({ chain: sepolia, account, transport: http(sourceRpc) });
  if (!journal.state.allowance) {
    const approval = await evm.simulateContract({
      account,
      address: burnToken,
      abi: erc20Abi,
      functionName: 'approve',
      args: [messenger, sourceAmount],
    });
    journal.save('allowance', await client.writeContract(approval.request));
  }
  await confirmed(journal.state.allowance);
  const to = stellarPayload(vault);
  const burn = await evm.simulateContract({
    account,
    address: messenger,
    abi: cctpAbi,
    functionName: 'depositForBurn',
    args: [sourceAmount, 27, to, burnToken, to, 0n, 2000],
  });
  journal.save('burn', await client.writeContract(burn.request));
}

// Pending attestations are expected until Ethereum finality. No soft-finality transfer is sent.
export async function awaitAttestation(hash, attempts = 120) {
  const url = new URL('https://iris-api-sandbox.circle.com/v2/messages/0');
  url.searchParams.set('transactionHash', hash);
  for (let i = 0; i < attempts; i++) {
    let response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    } catch (error) {
      if (i === attempts - 1) throw error;
    }
    if (response?.ok) {
      const { messages } = await response.json();
      const complete = messages.filter((message) => message.status === 'complete');
      if (complete.length === 1) return complete[0];
      assert(!complete.length, 'Ambiguous CCTP transaction');
    } else if (response && ![404, 429, 500, 502, 503, 504].includes(response.status)) {
      throw new Error('Circle attestation request failed with HTTP ' + response.status);
    }
    if (i < attempts - 1) await delay(12_000);
  }
  throw new Error('Circle has not completed final attestation. Resume the same burn.');
}
