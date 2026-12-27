# @txfence/evm

## 0.2.1

- Keywords for the search on npm. The code has not changed

## 0.2.0

- `createEvmAdapter` replaces the separate functions to simulate, build, execute and broadcast
- The signed transaction is exactly the simulated one
- `eth_simulateV1` is required
- Works on `sepolia` and `base-sepolia`, and on networks where coin transfers write events (EIP-7708)
- The built-in public endpoints are removed

[How to move from 0.1](https://github.com/AdityaChauhanX07/txfence/blob/main/MIGRATION.md)

## 0.1.2

### Patch Changes

- fix package descriptions — remove markdown, plain text only
- Updated dependencies
  - @txfence/core@0.1.2

## 0.1.1

### Patch Changes

- fix missing license field (MIT)
- Updated dependencies
  - @txfence/core@0.1.1

## 0.1.0

### Minor Changes

- Initial public release — policy engine, intent execution, formal verification, adversarial stress testing, cryptographic provenance chains, temporal rules, and MEV protection across EVM, Solana, and Cosmos

### Patch Changes

- Updated dependencies
  - @txfence/core@0.1.0
