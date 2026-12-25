# LedgerHold

**A Stellar payment vault that stops an approved invoice from paying out after the supplier's destination changes.** Built for Stellar Hacks: Full Orbit in December 2026.

A finance team approves an invoice on Monday and schedules its payment for Friday. On Thursday, someone with vendor-edit permissions changes the supplier's Stellar address. LedgerHold makes Friday's payout fail even if the operator already signed it. A separate approver must review the new destination before the contract can release the funds. The intended users are finance teams and crypto payment platforms that separate vendor maintenance, invoice approval and payment execution.

## Security property

The contract holds the invoice amount in the native XLM Stellar Asset Contract (SAC). Its asset and four distinct role addresses are fixed at deployment. The invoice ID, vendor and amount are fixed when Treasury funds it. The approver signs the invoice ID, amount, exact destination and current vendor version. The vendor editor can register an address and rotate it using the expected current version. Every genuine rotation increments the version, including a return to a previous address.

At execution, `settle(invoice_id, expected_version)` checks the payout operator's authorization, the invoice's open state, and equality of the approved amount, recipient and version with the active records and the requested version. A successful call marks the invoice paid and transfers the exact amount in the same Stellar transaction. If a call fails, Stellar rolls back both state and token changes. Paid and cancelled IDs stay reserved in persistent storage. Treasury can cancel and recover its own open invoice to its fixed address.

Soroban owns both the approval state and custody. The agreement check and XLM transfer happen under the same ledger execution. A UI, backend, or payout operator cannot bypass the check by submitting the already signed `settle` call directly. The ledger proof below shows the case where that call preflighted successfully before the rotation.

## How to run

Use Node.js 24 LTS (22 or later supported by the project), Rust 1.96.0 with `wasm32v1-none`, and Stellar CLI 30.1.0. Linux, macOS or Windows with WSL can run the Rust build. On a managed Windows machine where the native Rust/CLI binaries are blocked, run the Rust lines in Ubuntu WSL from this project directory and run the npm lines in PowerShell with `npm.cmd`. The WASM path assumes Cargo's default target directory.

```sh
rustup target add wasm32v1-none
stellar contract build --locked
cargo test --locked
npm ci
npm start
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173) and select **Deploy and fund invoice**. The app creates six dedicated accounts, funds them through Friendbot and deploys a new contract. Follow the seven actions through the duplicate check. It uses public Stellar Testnet endpoints and needs no wallet plugin, API key or environment file. `PORT` optionally changes the local listening port. After rotating the beneficiary, submit the original signed transaction within its three-minute validity window.

The same flow runs headlessly with `npm run demo`. The runner writes progress to standard error and the public proof JSON to standard output. To save a fresh proof from a POSIX shell or PowerShell 7, run `node scripts/demo.mjs > new-proof.json` with an unused output path.

After `npm ci`, run `npm run verify:proof` to check the bundled transactions and current balances. For another proof, pipe its JSON into `node scripts/verify-proof.mjs --stdin`. Use `cat new-proof.json | node scripts/verify-proof.mjs --stdin` in a POSIX shell, or `Get-Content -Raw new-proof.json | node scripts/verify-proof.mjs --stdin` in PowerShell. Verification requires RPC history for the selected transactions. The live scenario can generate fresh proof following a Testnet reset or history expiry.

The five Rust tests cover direct settlement and the complete stale → reapprove → paid path, returning to a previous address, wrong-role invocations, settlement at an unchanged destination, and terminal state/refund/failed funding accounting. The Testnet runner additionally checks balances after rejection, exact credit to the new destination, stale v1 reuse after reapproval, and duplicate settlement. Wrong-role and duplicate checks on Testnet use RPC simulation.

The Stellar JavaScript SDK is pinned. npm overrides its alternate Axios transport dependency to the patched release in `package.json`. The app imports the SDK's default RPC transport.

Stellar references are available for the [official Rust and CLI setup](https://developers.stellar.org/docs/build/smart-contracts/getting-started/setup), [simulation semantics](https://developers.stellar.org/docs/build/guides/transactions/simulateTransaction-Deep-Dive) and [JavaScript contract invocation](https://stellar.github.io/js-stellar-sdk/guides/06-invoke-a-contract/).

## Testnet evidence

Run on 25 December 2026 with invoice `1042`, amount `250000000` stroops (25 XLM). The [machine-readable proof](docs/testnet-proof.json) includes the six public accounts, WASM hash, receipts, and balance snapshots at each step.

**Contract** `CA26Y24BA6XFGYBVUZUDT5P34HAMDAJWGN4SZ6EO65W5A6U5AJGYDJVT` · [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CA26Y24BA6XFGYBVUZUDT5P34HAMDAJWGN4SZ6EO65W5A6U5AJGYDJVT)

| Testnet action | Ledger | Observed result |
| --- | ---: | --- |
| Deploy vault | 6440288 | [Success](https://stellar.expert/explorer/testnet/tx/29c9c2b45b137fd60c2d8384c013facacb113dee4f11bfc3adc56ef70ffd8fd2) |
| Fund invoice | 6440290 | [25 XLM in the vault](https://stellar.expert/explorer/testnet/tx/2ae13f02ec47d45d62afd671f8cb2ec813ac2f03a60d8e99afa8be4d0a2d6cc4) |
| Approve v1 | 6440291 | [Original destination approved](https://stellar.expert/explorer/testnet/tx/9d170a04dfaf18f9f0c76952e9eefec23f984c1c0e073d2883aee6a49335791d) |
| Rotate to v2 | 6440292 | [Authorized destination change](https://stellar.expert/explorer/testnet/tx/1e914986cad9355080e97984d6328a68fdfc539fefeea59ed843b12c5c5fd23e) |
| Submit signed v1 payout | 6440293 | [`FAILED`, `StaleApproval (12)`](https://stellar.expert/explorer/testnet/tx/6b20c3af44e4f4943808dc3c0a5b5b174b875ce9f2751fd93c426d1e68ddec7a) |
| Approve v2 | 6440294 | [Replacement destination approved](https://stellar.expert/explorer/testnet/tx/8448743c4901d8f3db812f06a8b4459a50c02466ae45f228e1127ce95a72b30a) |
| Submit v2 payout | 6440295 | [25 XLM transferred, invoice marked paid](https://stellar.expert/explorer/testnet/tx/8c2e36f03f9c29037c88d4e4e7ad7c3d80ce573113957b3a53fd51c7fbf3348a) |

The vault held 25 XLM after the failed call. Both recipient balances stayed the same. After the successful call the vault held 0, the original recipient received 0, and the replacement recipient gained 25 XLM. An attempt to pay again returned `AlreadyPaid (13)` in RPC simulation. The independent verification command re-reads all nine ledger receipts, the failed contract error, the settlement arguments and the resulting balances.

All seven actions were also played through the browser interface against a fresh [Testnet demo contract](https://stellar.expert/explorer/testnet/contract/CDCPGNC4GWTVCXAOXWTUIMZWPRKI64DZRIX4K5GZSPTRA5Q2MELPHPFV), including the visible hold, payout and replay result.

## Related work

- **Ancore** implements request-to-pay with a fixed invoice creator as the payee, an authorized payer, and `pay_verified` to check the expected amount and asset. The published account reference demonstrates its smart account deployment. The invoice code has no independently versioned supplier destination or approval renewal workflow. [Invoice implementation](https://github.com/ancore-org/ancore/blob/main/contracts/invoice/src/lib.rs) · [Testnet reference](https://github.com/ancore-org/ancore#live-on-testnet)
- **Trustless Work** implements role-based escrow with milestone approval and release. Its platform configuration is locked on funding in the documented flow, with dispute resolution handling exceptional payouts. It does not expose a normal funded-invoice rotation followed by approval of the replacement version. [Contract repo](https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar) · [Escrow design](https://docs.trustlesswork.com/trustless-work/introduction/technology-overview)
- **Tipalti** documents real payee detail changes and payment deferral when data is missing or incorrect. A deferred order requires a fresh payment submission. Public documentation describes the product's hosted workflow and gives no inspectable Stellar policy for a signed transaction queued before an accepted recipient change. [Payee FAQ](https://tipalti.com/resources/support/payee-faqs/) · [Deferred payment workflow](https://help.tipalti.com/hc/en-us/articles/26098685899415-What-do-I-do-with-deferred-payments)
- **Trustpair** documents comparing the previous and proposed accounts, independent supplier verification and an approval hold after a change. The documented control depends on the accounts-payable system and its workflow. It does not show a Soroban vault enforcing the policy at transfer. [Bank change checklist](https://trustpair.com/blog/how-to-verify-a-vendor-bank-change/)

See the [Full Orbit research notes](docs/research.md) for the private submission catalog, the directions considered and the scope of the comparison.

## Limits

- This unaudited Testnet prototype uses one demo vendor, one invoice and 25 test XLM in its guided UI. The contract stores multiple vendor and invoice IDs. The UI runs the four roles with separate keys in a single local Node process. Keys live only in process memory. Restarting starts a new session and loses signing access to its prior contracts.
- LedgerHold verifies the approver's authorization for an exact address. Confirming that a new address belongs to the supplier is an off-chain responsibility. If the editor and approver collude, they can authorize a different recipient. A payment that settles before a rotation is already final.
- Role recovery, smart-wallet integration, vendor identity verification, stablecoin trustline flows and escrow TTL maintenance are outside this prototype. The Testnet deployment uses XLM. Business names in the demo are fictional and the on-chain data uses numeric IDs and public addresses.
- The project was developed during the submission window with AI assistance for research, implementation, testing and documentation. Dependencies are locked and linked through their source manifests. The [MIT license](LICENSE) applies to the project's original source.

[75-second demo script](docs/demo.md) · [DoraHacks submission copy](docs/dorahacks.md)
