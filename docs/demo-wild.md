# LedgerHold cross-chain demo in 75 seconds

Open the `/wild` replay after `npm start`. The replay links to the public transactions on both test networks and condenses the time needed for Circle finality.

| Time | Show | English narration |
| --- | --- | --- |
| 0–12 s | Approval for the original address | A company has approved an invoice for two and a half USDC. The supplier's payout address can still change after approval. |
| 12–25 s | Sepolia burn, then Stellar address rotation | The company sends the funds from Ethereum Sepolia through Circle. Nine seconds after the source transaction, the supplier's address changes on Stellar. |
| 25–42 s | Stellar receipt and stale payment refusal | The funds arrive in the vault. When the old order reaches Stellar, Soroban rejects it. The vault still holds the entire invoice amount and neither address has been paid. |
| 42–60 s | Approve the new address and settle the invoice | The approver reviews the new address. The same invoice pays exactly two and a half USDC from the funds already in the vault. |
| 60–75 s | Refused duplicate and link to receipt | A second payout fails. The new address received the approved amount once. Both transactions and the original source transfer can be inspected on the public test networks. |
