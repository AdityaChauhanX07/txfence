# MCP server

`@txfence/mcp` lets an assistant that speaks the Model Context Protocol propose transactions. Every one of them goes through the policy in your `txfence.config.ts`.

## Setup

```bash
npm install @txfence/mcp @txfence/core @txfence/evm @txfence/cli
npx @txfence/cli init
```

Add the server to your assistant. The format differs a little between programs:

```json
{
  "mcpServers": {
    "txfence": {
      "command": "npx",
      "args": ["-y", "@txfence/mcp", "--config", "/path/to/txfence.config.ts"],
      "env": {
        "ETHEREUM_RPC_URL": "http://127.0.0.1:8545"
      }
    }
  }
}
```

The server reads the key from `AGENT_PRIVATE_KEY` in its environment. Without it the tools that only check still work. Do not write the key into a file that the assistant can read.

## Tools

| Tool | What it does |
|---|---|
| `txfence_check_policy` | Checks an action against the policy, without a simulation |
| `txfence_simulate` | Simulates an action and shows what would leave the wallet |
| `txfence_submit` | A dry run by default. Signs and sends only with `dryRun: false` |
| `txfence_validate_intent` | Checks several steps |
| `txfence_execute_intent` | A check by default. Sends the steps only with `dryRun: false` |
| `txfence_get_receipt` | Looks up a transaction by its hash |
| `txfence_explain_rejection` | Explains a refusal |
| `txfence_validate_config` | Looks for mistakes in the policy, or in a proposed one |
| `txfence_diff_policies` | Compares a proposed policy with the configured one |
| `txfence_replay_audit_log` | Checks past decisions against a proposed policy. Needs an `auditLog` in the config |

## What the assistant cannot do

- Change the policy, or send anything under another one. A proposed policy is only ever compared.
- Choose the wallet or the endpoint.
- Approve its own requests. The answer to `txfence_submit` never contains the approval link or its token.
- Slip in extra fields. Unknown fields are refused, not ignored.

`dryRun: false` is all it takes to send. What stops a bad transaction is your policy, so keep the limits low and set `humanApprovalThreshold`. An assistant with other tools, such as a shell, can read files and variables: keep the key, the approval secret and the config where it cannot reach or change them.

Amounts in tool calls are in base units, as text: 25 USDC is `{ "token": "USDC", "amount": "25000000", "decimals": 6 }`. The decimals have to match the policy.

## The config file

```ts
import { createMemoryCapLockProvider, createWebhookApprovalProvider, maxSpend, token } from '@txfence/core'
import type { CapConfig } from '@txfence/core'
import { createFileAuditLog } from '@txfence/audit'
import { createEvmAdapter } from '@txfence/evm'
import { defineConfig, env, signerFromEnv } from '@txfence/mcp'

const capLocks: CapConfig[] = [
  { capId: 'daily', rollingWindow: { token: 'USDC', maxAmount: 2_000_000_000n, windowMs: 86_400_000 } },
]

export default defineConfig({
  policy: {
    chains: ['ethereum'],
    tokens: [token('USDC', 'ethereum'), token('ETH', 'ethereum')],
    maxSpendPerTx: [maxSpend('1000', 'USDC', 'ethereum')],
    humanApprovalThreshold: [maxSpend('100', 'USDC', 'ethereum')],
    humanApprovalTimeoutMs: 300_000,
    allowedRecipients: [{ address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', chain: 'ethereum' }],
    allowedContracts: [],
    requireSimulation: true,
    simulationStalenessMs: 60_000,
    gasBufferMultiplier: 1.2,
    capLockMode: 'per-agent',
    capLocks,
  },
  rpcUrls: { ethereum: env('ETHEREUM_RPC_URL') },
  adapters: { ethereum: createEvmAdapter() },
  capLockProvider: createMemoryCapLockProvider(capLocks),
  approvalProvider: createWebhookApprovalProvider({
    url: 'https://approvals.example.com',
    secret: env('APPROVAL_SECRET'),
  }),
  auditLog: createFileAuditLog('./data/audit.jsonl'),
  signer: signerFromEnv('AGENT_PRIVATE_KEY'),
})
```

The fields are those of `createAgent`, explained in the [guide](guide.md). Unknown fields stop the server from starting. The caps cover all calls while the server runs. They start again at zero when it restarts, and assistants often start a server of their own for each window.
