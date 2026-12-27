# @txfence/mcp

An MCP server that lets an assistant propose transactions within the policy you wrote for [txfence](https://github.com/AdityaChauhanX07/txfence). It also loads `txfence.config.ts`.

> **Beta. Not audited.** txfence works on Ethereum-type chains only: Ethereum, Arbitrum, Optimism and Base, and the test networks Sepolia and Base Sepolia. Use a wallet that holds only what you can afford to lose.

```bash
npm install @txfence/mcp @txfence/core @txfence/evm @txfence/cli
npx @txfence/cli init
npx @txfence/mcp --version
```

```json
{
  "mcpServers": {
    "txfence": {
      "command": "npx",
      "args": ["-y", "@txfence/mcp", "--config", "/path/to/txfence.config.ts"]
    }
  }
}
```

There are ten tools to check, simulate, submit and look up transactions and to compare policies. `txfence_submit` and `txfence_execute_intent` send nothing unless they are called with `dryRun: false`.

The assistant cannot change the policy, choose another wallet or endpoint, or approve its own requests. This holds only if it cannot reach your config, your private key or the approval secret with other tools.

All packages of this project start with `@txfence/`. The npm package called just `txfence` is a different project.

[Tools and config](https://github.com/AdityaChauhanX07/txfence/blob/main/docs/mcp.md) · [Quick start](https://github.com/AdityaChauhanX07/txfence#quick-start) · [Guide](https://github.com/AdityaChauhanX07/txfence/blob/main/docs/guide.md) · [What it cannot protect against](https://github.com/AdityaChauhanX07/txfence/blob/main/docs/security-model.md#what-it-cannot-protect-against)
