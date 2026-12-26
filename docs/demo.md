# LedgerHold 2.0 in 75 seconds

The dashboard replays the recorded Stellar Testnet run. Choose **Replay evidence** before recording. Use the transaction links below to show key details on the explorer. The 25 XLM invoices use fictional suppliers.

| Time | Show | English narration |
| --- | --- | --- |
| 0–10 s | Three funded invoices. Two route through the shared fleet. | Finance teams approve invoices today and release them later. LedgerHold checks what was approved against what will actually execute on Stellar. |
| 10–22 s | Approval for generation 1 and the shared upgrade. | These two payments were already signed. Their fingerprints were recorded on Testnet before a single transaction updated both processors. |
| 22–34 s | The two refusals and the independent invoice paying. | Soroban refuses both orders because the approved processor code changed. The direct payment still sends twenty-five XLM. |
| 34–49 s | Review generation 2 and show the control split of 24 and 1. | The approver reviews version two. A fee is then switched on. The control payment shows it would deliver twenty-four XLM and keep one. |
| 49–64 s | Open the failed payout and show the untouched supplier and vault balances. | The signed order reaches the ledger. LedgerHold checks the supplier's actual credit and rolls the entire payment back. The supplier receives zero from this attempt. |
| 64–75 s | Disable the fee, show +25, then show duplicate rejected. | With the fee removed, the supplier receives exactly twenty-five XLM. The same invoice cannot pay again. |

| Event | Stellar Testnet |
| --- | --- |
| The signed generation 1 payouts are timestamped, then both processors switch code in one transaction | [Signed envelope commitments](https://stellar.expert/explorer/testnet/tx/059288893fb05ddac2f49ca08c293e0b95ccc273cba1a17d0e9d4d18f8f5ed60) · [Fleet upgrade](https://stellar.expert/explorer/testnet/tx/413237d2f9455a7986b02fcccff5d282609729621d24622333ea1f244a994a99) |
| Both signed payouts fail with CodeChanged (16) | [Northline refusal](https://stellar.expert/explorer/testnet/tx/007815fa4bf27bc376f0ce89437892449648eb3ba651739ad234f9bb7520b5ec) · [Atelier refusal](https://stellar.expert/explorer/testnet/tx/82174d67a7e8e1cb7bba2d6b4a80dc40bd53711701e0d4716cfb166ace46c449) |
| The direct invoice pays 25 XLM while the routed invoices are held | [Coastline payment](https://stellar.expert/explorer/testnet/tx/a4877766a68aa65526e34b474969823e555bb79d40d44b03602820479fd6cf75) |
| The processor splits 25 XLM into 24 for the recipient and 1 for its fee account in a control payment | [Control split](https://stellar.expert/explorer/testnet/tx/259baf47b2e327dfcb0bf40410ae4358a808a4ab5155838e324adb13da7a8dbc) |
| A signed payout with fresh approval encounters the fee. The vault rejects it with NetMismatch (17) and the transfers roll back | [Signed envelope commitment](https://stellar.expert/explorer/testnet/tx/3ea8b947934b4146f9ca76c8f18f8c6b133144792f8c0a44a482ceacf23cbadb) · [Fee enabled](https://stellar.expert/explorer/testnet/tx/23bce1a906b336077aaee14acff398d6dd047b32ca250f948ffe51e28f7907a2) · [Shortfall rejected](https://stellar.expert/explorer/testnet/tx/8f4aa2acb4fecc959e8debcec47b0b14f22b392e9f28e934197485f1bee5a7b8) |
| The fee returns to zero and Northline receives exactly 25 XLM. A second settlement fails | [Settlement](https://stellar.expert/explorer/testnet/tx/346e8e8c8a9cd20c45eb2552fbb243c1b097b8ddda22c3df81be72bb66357d29) · [Duplicate refused](https://stellar.expert/explorer/testnet/tx/3ddc06cba4e86bab89a8bd8f6861504271fb48b2015da550b30b48e104f5f16f) |
| The direct scenario rejects an already signed payout after a supplier address change and pays the replacement after fresh approval | [Address v1 refused](https://stellar.expert/explorer/testnet/tx/8bd19584620ea0b2bbb1bda187acf14a90c48a5c5e950a916a81bda0fef07654) · [Address v2 paid](https://stellar.expert/explorer/testnet/tx/827e9b644bb497314c553562feef5389418db5e19e7cf33161afc7b77ae8373d) |
