# @txfence/cli

The `txfence` command: check a policy, try an action against it, and send it if you want to. Part of [txfence](https://github.com/AdityaChauhanX07/txfence).

> **Beta. Not audited.** txfence works on Ethereum-type chains only: Ethereum, Arbitrum, Optimism and Base, and the test networks Sepolia and Base Sepolia. Use a wallet that holds only what you can afford to lose.

```bash
npm install @txfence/cli @txfence/core @txfence/evm @txfence/mcp
npx @txfence/cli init
npx @txfence/cli check-policy
npx @txfence/cli check-policy --kind transfer --chain ethereum --token USDC --amount 25 --to 0x70997970C51812dc3A010C7d01b50e0d17dc79C8
```

`dry-run` with the same options also simulates the transaction and shows what would leave the wallet. `submit --execute` sends it. The private key is read from `AGENT_PRIVATE_KEY` and the endpoint from `ETHEREUM_RPC_URL`.

All packages of this project start with `@txfence/`. The npm package called just `txfence` is a different project.

[All commands](https://github.com/AdityaChauhanX07/txfence/blob/main/docs/cli.md) · [Quick start](https://github.com/AdityaChauhanX07/txfence#quick-start) · [Guide](https://github.com/AdityaChauhanX07/txfence/blob/main/docs/guide.md) · [What it cannot protect against](https://github.com/AdityaChauhanX07/txfence/blob/main/docs/security-model.md#what-it-cannot-protect-against)
