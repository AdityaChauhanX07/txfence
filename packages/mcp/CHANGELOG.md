# @txfence/mcp

## 0.2.1

- The documentation starts the server with `npx -y @txfence/mcp`, which works from every folder. If your settings say `txfence-mcp`, change them: from another folder npx looks for a package of somebody else
- The message about a missing config names a command that works
- Keywords for the search on npm

## 0.2.0

- The server starts when it is installed from npm
- Tools accept no policy and no endpoint from the caller
- Contract calls send their method and arguments
- Unknown fields in the config and in tool calls are refused
- `txfence_simulate_intent_fork` is removed

[How to move from 0.1](https://github.com/AdityaChauhanX07/txfence/blob/main/MIGRATION.md)

## 0.1.2

### Patch Changes

- fix package descriptions — remove markdown, plain text only
- Updated dependencies
  - @txfence/audit@0.1.2
  - @txfence/core@0.1.2
  - @txfence/evm@0.1.2

## 0.1.1

### Patch Changes

- fix missing license field (MIT)
- Updated dependencies
  - @txfence/audit@0.1.1
  - @txfence/core@0.1.1
  - @txfence/evm@0.1.1

## 0.1.0

### Minor Changes

- Initial public release — policy engine, intent execution, formal verification, adversarial stress testing, cryptographic provenance chains, temporal rules, and MEV protection across EVM, Solana, and Cosmos

### Patch Changes

- Updated dependencies
  - @txfence/audit@0.1.0
  - @txfence/core@0.1.0
  - @txfence/evm@0.1.0
