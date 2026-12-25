# Full Orbit research and decision

## Official brief and rules

Checked on 25 December 2026 on DoraHacks. The event is open-theme and accepts projects running on Stellar Testnet or Mainnet. The official timeline shows submissions from **14 December at 17:00** to **29 December 2026 at 21:00 Paris time (CET, UTC+1)**. The deadline is 20:00 UTC and the organizer uses the DoraHacks countdown as the official clock. [Event details](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) · [Official rules](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/rules)

| Criterion | Points |
| --- | ---: |
| Working product | 30 |
| Innovation | 25 |
| Market fit | 25 |
| Code quality | 20 |

Working product wins ties. Judges build and run the project and check its on-chain evidence. Submit a public GitHub, GitLab or Bitbucket repository, complete source and README, a working Stellar deployment with contract ID or transaction hashes, and clear run instructions or a live link. A demo video is optional. Only work completed during the submission window is scored. Judges use the repository as it stood at the deadline. The rules require original work or properly licensed third-party material, and prohibit misleading judging content and fabricated or borrowed proof. [Event details](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) · [Official rules, sections 4–5](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/rules)

The official rules contain no explicit clause on generative AI assistance or mandatory disclosure. Specific treatment of AI-assisted contributions could not be confirmed with the organizer. The README and submission copy disclose AI assistance and state what was built and verified.

## Competition search and limits

The organizer marked the Full Orbit **Builds** catalog private. Its public tab displayed a count of **1,117**, with individual submissions hidden. The tab was checked before expanding to public project materials, previous Stellar hackathons, GitHub and payments products. The sample below cannot establish uniqueness across Full Orbit. [Official Builds tab](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/build)

**Orbitra** was the directly discoverable current-edition build with substantial public artifacts. Its project-published package names Full Orbit and links a public repository with cross-chain routing code, testnet manifests and historical evidence, including CCTP live-run artifacts. The project docs qualify which routes and browser proofs were exercised. The private catalog prevented independent confirmation of the submission listing. The published project centers on cross-chain rails and proof of route execution. It was screened but is farther from the invoice destination problem than the projects below. [Full Orbit package](https://orbitra.zerovant-labs.tech/docs/hackathon/overview) · [Source and artifacts](https://github.com/Zerovant-Labs/orbitra)

## Closest projects and controls reviewed

| Comparable | Implementation and evidence | Concrete difference |
| --- | --- | --- |
| **Ancore** | Invoice code implements a `Draft → Open → Paid` lifecycle and an SAC transfer from the expected payer to the invoice creator. `pay_verified` optionally checks expected amount and asset. There is public code and a testnet reference for the smart account. The reference does not establish an invoice demo. [Invoice code](https://github.com/ancore-org/ancore/blob/main/contracts/invoice/src/lib.rs) · [Smart account reference](https://github.com/ancore-org/ancore#live-on-testnet) | Payee is fixed to the creator of the invoice. The invoice contract has no vendor record that can be rotated after approval and checked against the previously signed version. |
| **Trustless Work** | Open-source Soroban escrow implements funding, milestone approval and release with separate roles. The documented workflow locks routine configuration once funded and provides rerouting through a dispute resolver. Public docs include a Backoffice walkthrough. [Contract code](https://github.com/Trustless-Work/trustlesswork-smart-contract-stellar) · [Role design](https://docs.trustlesswork.com/trustless-work/introduction/technology-overview) · [Backoffice walkthrough](https://www.trustlesswork.com/escrow-times/tutorial-dApp-backoffice) | A funded escrow normally keeps its configured roles. The dispute path solves a different problem from changing a vendor's ordinary destination while retaining the funded invoice and requiring fresh approval. |
| **SecureFlow** | A prior Stellar hackathon project with source for freelancer escrow and milestone-based payments. `approve_milestone` checks the depositor and transfers the milestone amount to the stored beneficiary in that call. The repo reports the award and describes its UI and gasless relay. The inspected evidence here is the contract source. [Project repository](https://github.com/Secureflow-protocol/secureflow) · [Approval and payout code](https://github.com/Secureflow-protocol/secureflow/blob/main/contracts/secureflow/src/work_lifecycle.rs) | The inspected payout path couples milestone approval and payment. It has no separate queued payout instruction that must be invalidated after a destination update. |
| **Tipalti** | Product support docs describe payee payment-detail changes, and deferred orders when payment details are missing or invalid. An existing deferred order is final and requires submitting a new payment. This is product documentation for the hosted service. [Payee FAQ](https://tipalti.com/resources/support/payee-faqs/) · [Deferred payment workflow](https://help.tipalti.com/hc/en-us/articles/26098685899415-What-do-I-do-with-deferred-payments) | The published workflow does not provide public code or a ledger proof for a valid, signed payout becoming obsolete after an accepted destination change. |
| **Trustpair** | The vendor fraud platform describes account validation, continuous vendor monitoring and payment file checks. Its AP checklist specifies independent account verification, documented approval and holding the first payment after a change. These are product and process materials. [Bank change and payout review](https://trustpair.com/blog/how-to-verify-a-vendor-bank-change/) | This is close on the business control, including checking if an approved payment file became stale. The materials do not expose a contract controlling Stellar custody and enforcing the version match at transfer time. |

The comparison uses publicly inspectable flows and reported evidence. No competing demo, commercial dashboard or reported Testnet run was independently replayed.

## Directions considered

| Direction | Real problem and role of Stellar | Decision |
| --- | --- | --- |
| Version-bound invoice vault | Pending supplier payments can outlive the destination a reviewer signed off on. Soroban holds funds, reads the current destination at execution and releases XLM atomically with settlement. | Selected. One deterministic before/after scenario shows the difference with existing controls and produces verifiable ledger evidence. |
| Delayed beneficiary change with supplier veto | A cooling-off period could let a supplier stop an unauthorized account change. Soroban could enforce the window and record a signed veto. | A known-good notification channel and a realistic supplier recovery mechanism would be needed to demonstrate protection. A timer alone leaves a gap for already queued payments. |
| Daily capped agent payments | Delegated spending limits can contain damage from an automation error. Soroban could enforce the budget and an allowlist. | The closest smart-account work already offers adjacent spending policies. The link to the invoice fraud scenario and the observable differentiation were weaker. |

LedgerHold applies a familiar accounts-payable control to the last point where it can be enforced. An authorized operator signs a payment while v1 is current. The authorized editor rotates to v2. The signed transaction reaches a later ledger and fails with `StaleApproval`. A fresh signature from the separate approver makes v2 payable, and the same invoice then settles exactly once. Recipient identity verification is outside the prototype.
