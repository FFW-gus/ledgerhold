# DoraHacks submission copy

**Project name**

LedgerHold

**One-line description**

A Stellar payment vault that holds an approved invoice when the supplier's payout address changes and releases it only with fresh approval.

**Project description**

Finance teams approve invoices before releasing payments. A supplier's payout address can change in between, and the payout operator may already have signed the payment. LedgerHold gives finance teams and crypto payment platforms an on-chain control for that gap.

Soroban holds the XLM and binds each approval to the invoice ID, amount, exact Stellar destination and vendor record version. A separate editor can update the vendor address. At execution, the payout operator's transaction must still match the approved and current versions. If a valid signed payout reaches the ledger after the destination changes, the contract rejects it and the XLM stays in the vault. The approver can review the replacement destination and authorize it. Settlement marks the invoice paid and transfers the XLM atomically, making another payout for the same invoice fail.

LedgerHold addresses a different step than request-to-pay systems such as Ancore and milestone escrows such as Trustless Work. A funded invoice survives an ordinary vendor update while its previous payment approval loses the ability to move funds. Our Testnet demo proves that behavior with an already signed payout that fails in a ledger, followed by a fresh approval and a successful transfer of 25 test XLM.

The source repository contains the Soroban contract, a guided browser demo, five contract tests, a headless Testnet runner and a read-only proof verifier. The demo uses distinct disposable Testnet accounts for the roles. Supplier identity checks take place outside the prototype. AI assisted research, implementation, testing and documentation during the hackathon build window.

**Stellar Testnet contract**

`CA26Y24BA6XFGYBVUZUDT5P34HAMDAJWGN4SZ6EO65W5A6U5AJGYDJVT`

**Proof links**

- [Contract deployment](https://stellar.expert/explorer/testnet/tx/29c9c2b45b137fd60c2d8384c013facacb113dee4f11bfc3adc56ef70ffd8fd2)
- [Destination rotation](https://stellar.expert/explorer/testnet/tx/1e914986cad9355080e97984d6328a68fdfc539fefeea59ed843b12c5c5fd23e)
- [Signed payout rejected with StaleApproval](https://stellar.expert/explorer/testnet/tx/6b20c3af44e4f4943808dc3c0a5b5b174b875ce9f2751fd93c426d1e68ddec7a)
- [Replacement destination approved](https://stellar.expert/explorer/testnet/tx/8448743c4901d8f3db812f06a8b4459a50c02466ae45f228e1127ce95a72b30a)
- [Successful settlement to the replacement](https://stellar.expert/explorer/testnet/tx/8c2e36f03f9c29037c88d4e4e7ad7c3d80ce573113957b3a53fd51c7fbf3348a)

**Suggested tags**

Stellar, Soroban, Rust, Payments, Security

Add the public repository URL in the separate DoraHacks repository field after publishing the source. The event accepts a working Testnet deployment with run instructions and makes video optional.
