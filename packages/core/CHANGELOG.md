# @txfence/core

## 0.2.1

- Keywords for the search on npm. The code has not changed

## 0.2.0

- `createAgent` takes one options object and `agent.submit` only an action
- Every transaction is simulated and measured, and checked against per-token limits, recipients and allowances
- Contract calls that take money and bring nothing back need approval, unless their entry has `allowPaymentsWithoutReturn`
- Approvals are signed for one transaction and its measured amounts, and it is checked again before it is signed. `createApprovalServer` is new
- Rules count payments that are still on their way
- New chains `sepolia` and `base-sepolia`
- Caps are reserved before sending and kept when the outcome is unknown
- New results: `reverted`, `unknown`, `approval_rejected`
- Fork simulation and `runPipeline` are removed

[How to move from 0.1](https://github.com/AdityaChauhanX07/txfence/blob/main/MIGRATION.md)

## 0.1.2

### Patch Changes

- fix package descriptions — remove markdown, plain text only

## 0.1.1

### Patch Changes

- fix missing license field (MIT)

## 0.1.0

### Minor Changes

- Initial public release — policy engine, intent execution, formal verification, adversarial stress testing, cryptographic provenance chains, temporal rules, and MEV protection across EVM, Solana, and Cosmos
