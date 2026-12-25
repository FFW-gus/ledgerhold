# 75-second demo script

Before recording, start the app and select **Deploy and fund invoice**. Wait until it displays **Funds held** with 25 XLM in the vault. Open the recorded [failed transaction](https://stellar.expert/explorer/testnet/tx/6b20c3af44e4f4943808dc3c0a5b5b174b875ce9f2751fd93c426d1e68ddec7a) and [successful settlement](https://stellar.expert/explorer/testnet/tx/8c2e36f03f9c29037c88d4e4e7ad7c3d80ce573113957b3a53fd51c7fbf3348a) in separate tabs as references. Use the live run's own links if showing its transactions. Leave the distinct contract IDs visible if switching to the reference run. Trim ledger waits if needed to fit the target runtime.

| Time | Show | Say |
| --- | --- | --- |
| 0–10 s | Invoice LH-1042 and 25 XLM in the vault | “A finance team checks an invoice before its scheduled payment. A supplier's payout address can change while that payment is waiting.” |
| 10–22 s | Click **Approve destination v1**. Point to the original address. | “The approver signs for invoice 1042, 25 XLM, and this exact address at version one. The payout operator can prepare and sign a payment against that approval.” |
| 22–35 s | Click **Change beneficiary to v2**. Point to both versions. | “The vendor editor updates the destination. The old payout is already signed. The approved destination stays at version one while the current record is at version two.” |
| 35–49 s | Click **Submit the original payout**. Show the failure and the balances. | “We send the already signed transaction directly to Soroban. Stellar records a failed call with `StaleApproval`. The vault still holds all 25 XLM.” |
| 49–65 s | Click **Approve destination v2**, then **Pay with the new approval**. | “A separate approver signs for the replacement address. The contract releases 25 XLM and marks the invoice paid in the same transaction. The original account received zero.” |
| 65–75 s | Click **Check duplicate payment**. Show the simulation result and explorer links. | “Another settlement returns `AlreadyPaid`. The contract and transaction receipts are public on Stellar Testnet.” |
