<div align="center">
  <img src="docs/assets/cover-github.png" alt="txfence" width="680">
</div>

<br>

<div align="center">

[![npm](https://img.shields.io/npm/v/@txfence/core?label=npm&color=0f0f0f&labelColor=0f0f0f&logo=npm)](https://www.npmjs.com/org/txfence)
[![CI](https://github.com/AdityaChauhanX07/txfence/actions/workflows/ci.yml/badge.svg)](https://github.com/AdityaChauhanX07/txfence/actions)
[![license](https://img.shields.io/badge/license-MIT-0f0f0f?labelColor=0f0f0f)](LICENSE)

**Checks what a transaction really does before an autonomous agent sends it.**

[Quick start](#quick-start) · [Guide](docs/guide.md) · [What it cannot do](#what-it-cannot-protect-against) · [Website](https://txfence.vercel.app)

</div>

---

> **Beta. Not audited.** txfence works on Ethereum-type chains only: Ethereum, Arbitrum, Optimism and Base, and the test networks Sepolia and Base Sepolia. Use a wallet that holds only what you can afford to lose.

You write down what an agent may do: which tokens, how much per transaction, to whom, and when a person has to agree. For every action txfence then

1. checks the action against this policy,
2. builds the exact transaction and simulates it on the current state of the chain,
3. measures what would leave the wallet, who gets it and which allowances are given, and compares that with the policy and with what the agent said,
4. asks a person if the amount is above your threshold, or if a contract takes money and gives nothing back,
5. signs and sends that same transaction, and reports what happened to it.

If something is missing, unknown or cannot be checked, the answer is no.

## Quick start

You need Node.js 22 or newer and [Foundry](https://getfoundry.sh) for a local test chain. No real money is involved.

```bash
npm install @txfence/core @txfence/evm
```

Start a local chain in another terminal:

```bash
anvil --chain-id 1
```

Save this as `quickstart.mjs`:

```js
import { createAgent, token, tokenAmount } from '@txfence/core'
import { createEvmAdapter, privateKeySigner } from '@txfence/evm'

const ETH = token('ETH', 'ethereum')
const friend = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const stranger = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'

const agent = createAgent({
  policy: {
    chains: ['ethereum'],
    tokens: [ETH],
    maxSpendPerTx: [tokenAmount('0.5', ETH)],
    humanApprovalThreshold: [tokenAmount('0.1', ETH)],
    humanApprovalTimeoutMs: 300_000,
    allowedRecipients: [{ address: friend, chain: 'ethereum' }],
    allowedContracts: [],
    requireSimulation: true,
    gasBufferMultiplier: 1.2,
    capLockMode: 'per-agent',
  },
  rpcUrls: { ethereum: 'http://127.0.0.1:8545' },
  adapters: { ethereum: createEvmAdapter() },
  signer: privateKeySigner(process.env.AGENT_PRIVATE_KEY),
})

async function send(amount, to) {
  const result = await agent.submit({
    kind: 'transfer',
    chain: 'ethereum',
    token: tokenAmount(amount, ETH),
    to,
  })
  const detail = result.status === 'policy_rejected' ? result.evaluation.message : result.receipt?.txHash
  console.log(`${amount} ETH: ${result.status}\n  ${detail}`)
}

await send('0.05', friend)
await send('0.6', friend)
await send('0.05', stranger)
await send('0.2', friend)
```

Run it with the first test account of anvil. This key is public, so never send real money to it:

```bash
AGENT_PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 node quickstart.mjs
```

In PowerShell on Windows:

```powershell
$env:AGENT_PRIVATE_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"; node quickstart.mjs
```

The first transfer goes through. The others are refused, and each message says why:

```text
0.05 ETH: success
  0x…
0.6 ETH: policy_rejected
  0.6 ETH is more than the limit of 0.5 ETH per transaction. Spend less or raise "maxSpendPerTx" in the policy
0.05 ETH: policy_rejected
  0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC may not receive funds on ethereum. Add it to "allowedRecipients" in the policy
0.2 ETH: policy_rejected
  this needs human approval (0.2 ETH is more than the approval threshold of 0.1 ETH), but no approvalProvider is configured
```

The [guide](docs/guide.md) explains tokens, swaps, contract calls, approvals, caps over time and every possible result. It also shows how to [try txfence on a test network](docs/guide.md#trying-it-on-a-test-network), where coins are free and worth nothing.

## Command line

```bash
npm install @txfence/cli @txfence/core @txfence/evm @txfence/mcp
```

```bash
npx @txfence/cli init
npx @txfence/cli check-policy
npx @txfence/cli check-policy --kind transfer --chain ethereum --token USDC --amount 25 --to 0x70997970C51812dc3A010C7d01b50e0d17dc79C8
```

`init` writes a `txfence.config.ts` that allows nobody to receive money yet, so the last command tells you what to add. [All commands](docs/cli.md)

All packages of this project start with `@txfence/`. The npm package called just `txfence` is a different project.

## MCP server

`@txfence/mcp` gives an assistant ten tools that all go through the policy in your `txfence.config.ts`. The assistant cannot change the policy, choose another endpoint or approve its own requests.

It needs a config first. Install the packages and create one:

```bash
npm install @txfence/mcp @txfence/core @txfence/evm @txfence/cli
npx @txfence/cli init
```

Then add the server to your assistant, with the full path of that config:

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

The server reads `AGENT_PRIVATE_KEY` and `ETHEREUM_RPC_URL` from its environment. Without a key it only checks: it cannot simulate or send. [Setup and tools](docs/mcp.md)

## What it cannot protect against

- **The chain can change between the check and the send.** The simulation shows what the transaction would do at that moment. A contract can behave differently a few seconds later.
- **Caps and rules kept in memory only cover one running process.** They are forgotten when it stops, and a second process does not see them.
- **A leaked key.** Whoever has the private key can sign without txfence.
- **A contract you allow.** Allowing a contract means the agent can lose up to its limits and caps through it. A call that takes money and brings nothing back needs a person. That does not stop everything: a router call can return a tiny amount and send the rest elsewhere, and that is also true for a `swap`. Set [caps](docs/guide.md#caps) when you allow contracts.
- **A bad price.** txfence checks that a swap declares its slippage and that some of the wanted token arrives. The minimum amount has to be inside the router call.
- **Losses other than tokens and coins leaving the wallet**, for example positions inside a protocol. Fees for gas are not counted either.
- **Your RPC endpoint.** txfence believes what it answers.

The [security model](docs/security-model.md) has the details.

## Packages

| Package | What it does |
|---|---|
| [`@txfence/core`](packages/core) | Policy, checks, approvals, caps, results |
| [`@txfence/evm`](packages/evm) | Builds, simulates, signs and sends on the chains above |
| [`@txfence/audit`](packages/audit) | A log of every decision |
| [`@txfence/mcp`](packages/mcp) | MCP server and config file |
| [`@txfence/cli`](packages/cli) | The `txfence` command |

The other folders in `packages/` are paused. They are not part of this release, have known problems and should not be used: `solana`, `cosmos`, `react`, `monitor`, `provenance`, `verify`, `redis`, `storage-pg` and `storage-sqlite`. Versions 0.1.x on npm do not measure what a transaction does. [Move to 0.2](MIGRATION.md).

## More

[Guide](docs/guide.md) · [Command line](docs/cli.md) · [MCP server](docs/mcp.md) · [Security model](docs/security-model.md) · [Runbook](docs/runbook.md) · [How agents fail](docs/failure-taxonomy.md) · [Why it is built this way](docs/design.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)

MIT license.
