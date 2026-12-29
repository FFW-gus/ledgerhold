# Cross-chain invoice settlement

A supplier can change their payment address after an invoice is approved and after funds have left the source network. LedgerHold separates bringing the funds to Stellar from authorizing the vendor payment. The same invoice can be recovered after reapproval without sending the funds through the bridge again.

## What the contract enforces

The demonstrator deploys one Stellar vault per invoice. The vault is both the designated Circle CCTP mint recipient and the only contract allowed to present that message to Circle's Stellar transmitter. The vault checks the source domain, EVM payer, source token, receiving contracts, amount, and finalized fee-free message. Circle verifies the attestation and nonce. The vault records funding only if its actual USDC credit equals the agreed amount after converting from six to seven decimals.

The approver records the invoice's exact Stellar amount, recipient and version. A separate editor can rotate the recipient, advancing the version without advancing the approval. Arrival can fund the invoice with a stale approval. Settlement requires a funded invoice, the operator role, a current approval and the exact recipient credit. The contract stores the paid state in the same transaction. The recorded nonce identifies the one CCTP message that funded the invoice.

## Run

Use Node.js 22+ and the same Rust and Stellar CLI tools as the original demo. For the recorded replay, open [the local cross-chain walkthrough](http://127.0.0.1:4173/wild) after running `npm ci` and `npm start`.

To reproduce the live route, use a fresh, dedicated Ethereum Sepolia key. Obtain test ETH for fees and at least 2.5 test USDC from the [Circle faucet](https://faucet.circle.com/). Keep the key outside version control.

```bash
npm ci
bash scripts/build.sh
node --env-file=/path/to/local-test.env scripts/wild-demo.mjs funds
node --env-file=/path/to/local-test.env scripts/wild-demo.mjs run
```

Set `WILD_SEPOLIA_KEY` in the local environment file. The runner funds the Stellar demo accounts through Friendbot and sets up USDC trustlines for both recipients. It writes ignored local state under `.ledgerhold-wild/` to retain the test signers and resume an in-flight burn. Keep that folder private. Run the same command after an RPC or attestation delay. Use a fresh clone for an independent run. Do not start a second runner against the same state directory.

Standard CCTP finality can take several minutes. During this interval the runner records the beneficiary change on Stellar. It prints a JSON proof on success. Use `npm run verify:wild` to independently check the included run against both network RPCs and the public Circle attestation service. `npm test` and `cargo test --workspace --locked` run the local suites. Build the WASMs before the Rust suite.

## Recorded evidence

The run took place on December 29, 2026. See the [deployed vault](https://stellar.expert/explorer/testnet/contract/CAOMP2TBK2WU7DCS2POY2KE4EMZQ2U7ITFWMKHL32KVPYGVM2EF6KAEA) and [machine-readable proof](wild-proof.json).

| Event | Public proof |
| --- | --- |
| The approver authorizes the original recipient | [Approval v1](https://stellar.expert/explorer/testnet/tx/8d52b1213b5db9c376a18f8d2f185a8a4d147ea0e7fbcdab72f951b1e4c33d3c) |
| Sepolia burns 2.5 test USDC at 13:31:12 UTC | [Source burn](https://eth-sepolia.blockscout.com/tx/0xea582c0ab1a6eaf885f348a59ab6cc1bce38584f459305fe4fbdab7b41dd5568) |
| Nine seconds later, Stellar records the replacement address | [Address rotation](https://stellar.expert/explorer/testnet/tx/aab58908bf4b9ae85a0677142fc5ff55a4445129137939546f0733a43d47e6be) |
| Circle relays the finalized message. The Stellar vault receives 2.5 USDC | [USDC receipt](https://stellar.expert/explorer/testnet/tx/2842b0b9681b6ad19195eba6933c3ad9dbbf29c6058a819618c86774abdf36b6) |
| Stellar rejects the stale payout with StaleApproval (4) | [Old payout refused](https://stellar.expert/explorer/testnet/tx/732a815c6f058e3f855ce8b1523b3d76939bf84582a866bb0e40804086cf6a6b) |
| The approver approves the replacement, who receives exactly 2.5 USDC | [Approval v2](https://stellar.expert/explorer/testnet/tx/02fba2d39c921e616d83893aa9a1153e5eb33264cc60f233ba058f0213d69a2a) · [Settlement](https://stellar.expert/explorer/testnet/tx/d66b8de5dee2289dd7248cd76a94f8df2ef2354d251b34a348baefd5896a46a0) |
| A second settlement fails with Paid (5) | [Duplicate refused](https://stellar.expert/explorer/testnet/tx/227a29d2d1f4b5c5e1a906aecb67f8420086d19c7549a59acfa0b0891b042fd1) |

After receipt and after the stale attempt, the vault held 2.5 USDC and both supplier accounts held zero. After settlement and after the duplicate attempt, the replacement held 2.5 USDC and the vault and original recipient held zero. All three of those settlement attempts reached Stellar and have public receipts. An additional [before-arrival payout](https://stellar.expert/explorer/testnet/tx/a7353a60db30ccaee53cf5d18cc0a4056ab78b95cce1d9587a8e5531f403496e) failed with NotFunded (3). A separate RPC simulation rejected replay of the Circle message with AlreadyFunded (2).

[75-second demo script](demo-wild.md) · [DoraHacks submission text](dorahacks-wild.md)

## Scope

The demo implements one Sepolia → Stellar test USDC route and a single funded invoice per vault. The transfer into CCTP cannot be recalled here. The protection applies before vendor settlement. The vault relies on Circle's deployed Testnet contracts and attestations. Fee-bearing or misconfigured bridge messages, invoice cancellation after a source burn, refund, and key recovery are outside this prototype. Supplier identity verification remains off-chain. Testnet history and deployments can expire.

[Circle CCTP on Stellar](https://developers.circle.com/cctp/references/stellar) · [Circle's Stellar contracts](https://developers.circle.com/cctp/references/stellar-contracts)
