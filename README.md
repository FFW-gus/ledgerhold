# LedgerHold 2.0

The **cross-chain invoice** extension handles a supplier address change while test USDC is in flight from Ethereum Sepolia to Stellar. The vault can receive the funds and still refuse the stale payment. See [the cross-chain walkthrough and run instructions](docs/wild.md).

Finance teams often approve invoices before releasing payment. In that interval, a supplier can change its Stellar address, or a payment processor can change how it forwards money. LedgerHold is a Soroban vault that checks both when a payment actually executes.

An approval records the invoice ID, amount, recipient and recipient record version. A routed invoice also records its manager, processor, deployment generation and resolved WASM hash. The operator can release funds only while the approval matches current state. The vault verifies its own XLM debit and the recipient's XLM credit before marking the invoice paid. A shortfall reverts the entire transfer. A second settlement fails.

## Run the demo

Install Node.js 22+, Rust with the `wasm32v1-none` target, and Stellar CLI. We checked the live run with Node 24, Rust 1.96 and Stellar CLI 30.1.0. See the [Stellar setup guide](https://developers.stellar.org/docs/build/smart-contracts/getting-started/setup). Use a Bash shell such as WSL to build on Windows.

```bash
npm ci
bash scripts/build.sh
npm start
```

Open [the dashboard](http://127.0.0.1:4173) and select **Deploy and fund three invoices**. The steps show each approval, the rejection reason and the committed balances. **Replay evidence** uses the checked-in run and needs only `npm ci` and `npm start`. The [direct walkthrough](http://127.0.0.1:4173/direct) shows address v1 rejected and address v2 paid. The live demos allocate disposable accounts on Stellar Testnet via Friendbot and keep their keys in local process memory.

```bash
npm test
cargo test --workspace --locked
npm run verify:proof
npm run demo
npm run demo:direct
npm run test:policy
```

Build the WASMs before running Cargo tests or live demonstrations. The verifier reads the published evidence and checks it against the public Testnet RPC. To verify a new run, save the CLI's JSON stdout and pipe it into `node scripts/verify-proof.mjs --stdin`. The Testnet regression runner also checks that changing code or the recipient away and back still requires renewed approval, plus invalid approval fields, one-time cancellation and invoice ID reuse. The original v1 evidence is in [testnet-proof.json](docs/testnet-proof.json).

## Stellar and the security property

One fleet-manager call upgrades two processor instances through [Stellar's executable references](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0085.md). LedgerHold reads the processor's resolved executable on-chain and checks it and the manager's generation against the approval. Generations advance even if the manager later restores a past WASM. The same rule applies to the version of a supplier's payout record. The vault applies the exact-amount check inside settlement, using Stellar's native XLM asset contract and Soroban's transaction rollback.

The treasury, supplier editor, approver, operator and fleet administrator have separate signing roles in the demo. Direct and routed invoices commit to their route at funding. The vault authorizes the exact gross transfer, and a routed invoice can leave the vault only when the recipient's net credit matches the approval.

## Related projects

| Project | What its code shows | LedgerHold's focus |
| --- | --- | --- |
| [FleetGuard](https://github.com/fleetguard-labs/fleetguard-contracts/blob/main/lib.rs) | Fleet upgrade authorization and scheduling | The invoice is held after an authorized upgrade until reviewed again |
| [soroban-diff](https://github.com/neopunisher/soroban-diff/blob/main/cli/diff.mjs) | CLI comparison of Soroban WASM interfaces | The vault checks the resolved implementation at payment time, then verifies receipt in XLM |
| [PriceLock](https://github.com/bimbem/pricelock-stellar-invoices/blob/main/contracts/pricelock/src/lib.rs) | Oracle conversion and maximum cost at settlement | A fixed XLM invoice also specifies the supplier's net credit after processor execution |
| [Ancore](https://github.com/ancore-org/ancore/blob/main/contracts/invoice/src/lib.rs) | Invoice creation and payment to its recorded creator | A funded supplier invoice supports versioned destination changes and fresh approval |

The shared upgrade draws on the hackathon's [Spicy ideas](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/ideas#-spicy-more-moving-parts). LedgerHold adds a payment authorization policy around it.

## Testnet evidence

- Fleet run. [Vault contract](https://stellar.expert/explorer/testnet/contract/CD4ORET3BOZY3EAA52DSWGIMOU2FKUP3YLMNSZ2PHHZJL4PILB4ADN33) · [Fleet manager](https://stellar.expert/explorer/testnet/contract/CBRB3JV4Z3Q6L622OUBBM35XXMBJRIRFMPA374VTHDE7Q3QVC3T2FOND) · [31 transaction receipts](docs/fleet-proof.json)
- Direct run. [Vault contract](https://stellar.expert/explorer/testnet/contract/CALNKA566AZJXT5U2OVO7W2DLFBFMUJC73ISE5HVVEUP3JMWKSTILFXJ) · [9 transaction receipts](docs/direct-proof.json)
- Independent policy regression. [24 transaction receipts and 10 RPC simulations](docs/policy-proof.json)

| Event | Stellar Testnet |
| --- | --- |
| The signed generation 1 payouts are timestamped, then both processors switch code in one transaction | [Signed envelope commitments](https://stellar.expert/explorer/testnet/tx/059288893fb05ddac2f49ca08c293e0b95ccc273cba1a17d0e9d4d18f8f5ed60) · [Fleet upgrade](https://stellar.expert/explorer/testnet/tx/413237d2f9455a7986b02fcccff5d282609729621d24622333ea1f244a994a99) |
| Both signed payouts fail with CodeChanged (16) | [Northline refusal](https://stellar.expert/explorer/testnet/tx/007815fa4bf27bc376f0ce89437892449648eb3ba651739ad234f9bb7520b5ec) · [Atelier refusal](https://stellar.expert/explorer/testnet/tx/82174d67a7e8e1cb7bba2d6b4a80dc40bd53711701e0d4716cfb166ace46c449) |
| The direct invoice pays 25 XLM while the routed invoices are held | [Coastline payment](https://stellar.expert/explorer/testnet/tx/a4877766a68aa65526e34b474969823e555bb79d40d44b03602820479fd6cf75) |
| The processor splits 25 XLM into 24 for the recipient and 1 for its fee account in a control payment | [Control split](https://stellar.expert/explorer/testnet/tx/259baf47b2e327dfcb0bf40410ae4358a808a4ab5155838e324adb13da7a8dbc) |
| A signed payout with fresh approval encounters the fee. The vault rejects it with NetMismatch (17) and the transfers roll back | [Signed envelope commitment](https://stellar.expert/explorer/testnet/tx/3ea8b947934b4146f9ca76c8f18f8c6b133144792f8c0a44a482ceacf23cbadb) · [Fee enabled](https://stellar.expert/explorer/testnet/tx/23bce1a906b336077aaee14acff398d6dd047b32ca250f948ffe51e28f7907a2) · [Shortfall rejected](https://stellar.expert/explorer/testnet/tx/8f4aa2acb4fecc959e8debcec47b0b14f22b392e9f28e934197485f1bee5a7b8) |
| The fee returns to zero and Northline receives exactly 25 XLM. A second settlement fails | [Settlement](https://stellar.expert/explorer/testnet/tx/346e8e8c8a9cd20c45eb2552fbb243c1b097b8ddda22c3df81be72bb66357d29) · [Duplicate refused](https://stellar.expert/explorer/testnet/tx/3ddc06cba4e86bab89a8bd8f6861504271fb48b2015da550b30b48e104f5f16f) |
| The direct scenario rejects an already signed payout after a supplier address change and pays the replacement after fresh approval | [Address v1 refused](https://stellar.expert/explorer/testnet/tx/8bd19584620ea0b2bbb1bda187acf14a90c48a5c5e950a916a81bda0fef07654) · [Address v2 paid](https://stellar.expert/explorer/testnet/tx/827e9b644bb497314c553562feef5389418db5e19e7cf33161afc7b77ae8373d) |

The read-only verifier checks the fleet demonstration, the direct demonstration and the independent policy run. It matches signed envelopes to earlier on-chain commitments, checks transaction outcomes and the fleet's committed transfers, and reads final balances and invoice state. Additional RPC simulations in the evidence files have no transaction hash. The second routed invoice remains held with 25 XLM reserved.

## Scope

Testnet prototype with synthetic invoices and demonstration keys. Supplier identity verification takes place outside the vault. The route relies on the selected manager to track upgrade generations. The amount check covers settlement in native XLM, with stronger assurance for the exact credit than for processor availability. Production key recovery, archival state restoration and a security audit remain open. Testnet resets and RPC history retention may affect old proof links.

[75-second demo script](docs/demo.md) · [DoraHacks submission copy](docs/dorahacks.md) · [Initial research](docs/research.md)
