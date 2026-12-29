# LedgerHold submission update

## One-line description

A Stellar invoice vault that pauses payout when supplier details change, even while the funds are in transit from another blockchain.

## Project description

Invoice approval and settlement can be separated by minutes or days. Finance teams need to handle a legitimate supplier address change without releasing funds to superseded details.

LedgerHold separates funding from payout on Stellar. In the cross-chain demo, an enterprise approves a 2.5 USDC invoice and burns test USDC on Ethereum Sepolia using Circle CCTP. The beneficiary changes on Stellar before the mint. A Soroban vault verifies the finalized Circle message, receives exactly 2.5 USDC, and keeps those funds reserved. Settlement against the old approval is refused. A new approval releases 2.5 USDC to the new address using the same arrival. A second settlement fails.

The original LedgerHold 2.0 demo also checks the deployed payment processor version. It holds two signed orders after a shared processor upgrade. The contract rolls back a fee-bearing transfer that would credit 24 XLM against an approved 25 XLM and later settles exactly 25 XLM.

The public source contains both Soroban implementations, run instructions, read-only proof verifiers and guided replays. The cross-chain route uses test USDC and dedicated accounts on Ethereum Sepolia and Stellar Testnet. Scope includes one route and one invoice per cross-chain vault. AI assisted research, implementation, testing and documentation.

## Public Testnet proof

[Deployed Stellar vault](https://stellar.expert/explorer/testnet/contract/CAOMP2TBK2WU7DCS2POY2KE4EMZQ2U7ITFWMKHL32KVPYGVM2EF6KAEA)

| Event | Public proof |
| --- | --- |
| The approver authorizes the original recipient | [Approval v1](https://stellar.expert/explorer/testnet/tx/8d52b1213b5db9c376a18f8d2f185a8a4d147ea0e7fbcdab72f951b1e4c33d3c) |
| Sepolia burns 2.5 test USDC at 13:31:12 UTC | [Source burn](https://eth-sepolia.blockscout.com/tx/0xea582c0ab1a6eaf885f348a59ab6cc1bce38584f459305fe4fbdab7b41dd5568) |
| Nine seconds later, Stellar records the replacement address | [Address rotation](https://stellar.expert/explorer/testnet/tx/aab58908bf4b9ae85a0677142fc5ff55a4445129137939546f0733a43d47e6be) |
| Circle relays the finalized message. The Stellar vault receives 2.5 USDC | [USDC receipt](https://stellar.expert/explorer/testnet/tx/2842b0b9681b6ad19195eba6933c3ad9dbbf29c6058a819618c86774abdf36b6) |
| Stellar rejects the stale payout with StaleApproval (4) | [Old payout refused](https://stellar.expert/explorer/testnet/tx/732a815c6f058e3f855ce8b1523b3d76939bf84582a866bb0e40804086cf6a6b) |
| The approver approves the replacement, who receives exactly 2.5 USDC | [Approval v2](https://stellar.expert/explorer/testnet/tx/02fba2d39c921e616d83893aa9a1153e5eb33264cc60f233ba058f0213d69a2a) · [Settlement](https://stellar.expert/explorer/testnet/tx/d66b8de5dee2289dd7248cd76a94f8df2ef2354d251b34a348baefd5896a46a0) |
| A second settlement fails with Paid (5) | [Duplicate refused](https://stellar.expert/explorer/testnet/tx/227a29d2d1f4b5c5e1a906aecb67f8420086d19c7549a59acfa0b0891b042fd1) |

## Reproduce

[Cross-chain walkthrough and run instructions](https://github.com/FFW-gus/ledgerhold/blob/main/docs/wild.md) · [LedgerHold 2.0 walkthrough and XLM evidence](https://github.com/FFW-gus/ledgerhold#testnet-evidence)
