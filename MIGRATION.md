# Migration guide

## From 0.1 to 0.2

Version 0.1 checked what an action said, not what its transaction did. Some protections were skipped without a word, and a token transfer sent ETH. Do not use 0.1 with real money. Version 0.2 changes the API so that these mistakes cannot be made again. Almost every setup has to be adjusted.

### Paused packages

`@txfence/solana`, `cosmos`, `react`, `monitor`, `provenance`, `verify`, `redis`, `storage-pg` and `storage-sqlite` have no version 0.2 and do not work with it. There is no replacement yet. Without `redis` there is no provider for caps across several processes, so run all agents that share a cap in one process.

### The policy

```ts
import { token, tokenAmount } from '@txfence/core'
import type { Policy } from '@txfence/core'

const USDC = token('USDC', 'ethereum')

const policy: Policy = {
  chains: ['ethereum'],
  tokens: [USDC], // new
  maxSpendPerTx: [tokenAmount('1000', USDC)], // now a list
  humanApprovalThreshold: [tokenAmount('100', USDC)], // now a list
  humanApprovalTimeoutMs: 300_000,
  allowedRecipients: [{ address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', chain: 'ethereum' }], // new
  allowedContracts: [],
  requireSimulation: true,
  gasBufferMultiplier: 1.2,
  capLockMode: 'per-agent',
}
```

- **Check every amount.** Amounts are in base units. The old examples were wrong: `amount: 1000n` with 6 decimals is 0.001 USDC, not 1000. `tokenAmount('1000', USDC)` avoids this.
- `tokens` lists everything the agent may touch. Anything else is refused.
- `maxSpendPerTx` has one entry per token. A token without one cannot be spent.
- `humanApprovalThreshold` has one entry per token. A token without one always needs approval.
- `allowedRecipients` lists who may receive transfers and allowances. Without it, all transfers are refused.
- `requireSimulation: false` no longer switches the simulation off.
- `simulationStalenessMs` no longer refuses a transaction that waited. It says when the check is repeated: after 60 seconds if you leave it out. `0` is not valid any more.
- A contract call that takes money and brings back no listed token or coin needs approval. For contracts such as vaults, set `allowPaymentsWithoutReturn: true` on their entry in `allowedContracts`.
- Set `capLocks` when `allowedContracts` is not empty. `validateConfig` warns about it.

### The agent

`createAgent` had 17 arguments. Now it has one object with names. The executor is gone, because the adapter does the whole transaction.

```ts
import { createAgent } from '@txfence/core'
import { createEvmAdapter, privateKeySigner } from '@txfence/evm'

const agent = createAgent({
  policy,
  rpcUrls: { ethereum: process.env['ETHEREUM_RPC_URL'] ?? 'http://127.0.0.1:8545' },
  adapters: { ethereum: createEvmAdapter() },
  signer: privateKeySigner(process.env['AGENT_PRIVATE_KEY'] as `0x${string}`),
})
```

| 0.1 | 0.2 |
|---|---|
| `agent.submit({ action, policy })` | `agent.submit(action)` |
| `agent.config.policies` | `agent.policy` |
| `simulateEvmAction`, `simulateWithTenderly`, `executeEvmAction`, `buildEvmTransaction`, `broadcastWithMevProtection` | `createEvmAdapter()` |
| `runPipeline`, `runDryRun` | `agent.submit`, `agent.dryRun` |
| `executeIntent` and `simulateIntentOnFork` | `agent.executeIntent`. Fork simulation is removed |

`createAgent` now throws if the policy asks for something you did not configure. The endpoint has to support `eth_simulateV1`.

### Actions

- A contract call needs the full signature in `method`, such as `deposit(uint256)`, and all `args`. Tokens it takes have to be declared in `spend`.
- A swap needs the router call in `calldata`. txfence never built real swaps.
- A transfer may not have `calldata`.

### Results

`ExecutionResult` has three new values. Handle all of them, `unknown` above all: the transaction may have worked, so look up its hash before you try again.

| Status | Meaning |
|---|---|
| `reverted` | Mined and failed. In 0.1 this was reported as `success` |
| `unknown` | Sent, but the outcome is not certain, or it could not be recorded |
| `approval_rejected` | A person said no. It used to be `approval_timeout` |

`execution_failed` now always means that nothing was sent. The codes `no_executor`, `executor_threw` and `broadcast_failed` are gone.

### Approvals

In 0.1 the approve link decided as soon as somebody, or a link preview, opened it, and answers had no signature. `createWebhookApprovalProvider({ url, secret })` now needs a secret with at least 32 characters and a server that signs decisions. `createApprovalServer` is one. A server you wrote for 0.1 does not work with it.

Without an `approvalProvider`, everything above the threshold is refused.

### Rules about recent behaviour

- Payments count from the moment their caps are reserved. `contract_call_frequency` counts only calls that were sent.
- If you wrote your own `EventStore`, it needs two more methods: `remove(id)`, and `atomically(work)`, which runs one piece of work at a time. Without them the agent cannot be created. Events can have the status `pending` and must not be deleted while they do.

### Config file

- `chains` and `executor` are removed. Unknown fields stop the program.
- `signer` is made with `signerFromEnv('AGENT_PRIVATE_KEY')`.
- `adapters` holds `createEvmAdapter()`.
- Every endpoint has to be in `rpcUrls`. There is no built-in public one.

`npx @txfence/cli init` writes a complete example.

### Command line

- Amounts are written as people say them: `--amount 25 --token USDC`.
- `intent submit` only checks. Add `--execute` to send.
- `--slippage` has no default any more.
- `submit --execute` refuses policies with caps or rules that are kept in memory.
- An unknown outcome has the exit code 3.
- `verify`, `stress-test` and `provenance` are removed. `check-policy` without an action checks the config.

### MCP server

- `txfence_submit` does not accept a policy, and `txfence_simulate` no endpoint. Unknown fields are refused.
- `txfence_simulate_intent_fork` is removed.

### Stored data

Start new files for receipts and audit entries. Old ones have the old policy format and no measured effect, so `npx @txfence/cli replay` cannot judge them.

---

## Schema evolution strategy

txfence stores data in two places: receipt stores and audit logs.

### Receipt stores

**File-based (`createFileReceiptStore`):** The NDJSON format is append-only. Each line is a self-contained JSON object. Adding new fields to `SuccessReceipt` is backward-compatible — old lines simply won't have the new field. Removing or renaming fields is a breaking change that requires a migration script.

### Audit logs

**File-based (`createFileAuditLog`):** Same as file receipt stores — append-only NDJSON. Old entries remain readable. New entries have new fields. No migration needed for additive changes.

---

## Versions before 1.0

Breaking changes can come with every minor version. Pin the version in `package.json` and read the changelog before you update.

When txfence reaches v1.0.0, the API will be stable and breaking changes will only occur in major versions.

---

## Development versions before 0.1

The version numbers in this section are the old development numbers, not those on npm.

### SimulationResult type changes (v0.10.0)

**What changed:** `SimulationResult` gained three new required fields: `wouldRevert: boolean`, `provider: 'eth_call' | 'tenderly'`, and `coverageLevel` was renamed from `'partial'` to `'basic'` for eth_call simulation.

**If you construct `SimulationResult` objects manually** (e.g. in custom adapters or tests):
- Add `wouldRevert: false` to all simulation results
- Add `provider: 'eth_call'` to all simulation results
- Change `coverageLevel: 'partial'` to `coverageLevel: 'basic'` for eth_call results

**If you only consume `SimulationResult`** (reading fields): no change required.

---

### ExecutionResult union changes (v0.22.0)

**What changed:** `ExecutionResult` gained a new variant: `{ status: 'simulation_stale'; action: Action; simulation: SimulationResult; stalenessMs: number }`.

**If you have exhaustive switch statements on `result.status`:** add a `simulation_stale` case. TypeScript will warn you at compile time if you have exhaustive switches — follow the compiler errors.

---

### Policy type additions (v0.22.0)

**What changed:** `Policy` gained an optional field: `simulationStalenessMs?: number`.

**Migration:** No action required. The field is optional and defaults to disabled.

---

### Agent API changes (v0.25.0)

**What changed:** The `Agent` type gained three new methods: `shutdown()`, `isShuttingDown()`, and `health()`. The `submit()` signature changed from `(action: BoundAction)` to `(input: { action: Action; policy: Policy })`.

**If you call `agent.submit()`:** update call sites to pass an object: `agent.submit({ action, policy })`.

**If you implement the `Agent` interface:** add the three new methods.

---

## Data migration scripts

### Receipt store: add provider and wouldRevert to historical records

If you have an existing file receipt store from before v0.10.0, historical records will be missing `provider` and `wouldRevert` on the simulation field. This script adds them:

```typescript
import { readFileSync, writeFileSync } from 'fs'

const filePath = './receipts.jsonl'
const lines = readFileSync(filePath, 'utf-8').split('\n').filter(Boolean)

const migrated = lines.map(line => {
  const receipt = JSON.parse(line)
  if (receipt.simulation && receipt.simulation.provider === undefined) {
    receipt.simulation.provider = 'eth_call'
    receipt.simulation.wouldRevert = false
  }
  return JSON.stringify(receipt)
})

// Write to a new file — never overwrite the original directly
writeFileSync('./receipts.migrated.jsonl', migrated.join('\n') + '\n', 'utf-8')
console.log(`Migrated ${migrated.length} receipts`)
```

Always verify the migrated file before replacing the original.

---

## Known limitations

**No automatic schema migrations.** txfence does not ship a migration runner. This is intentional — txfence does not know what migration tool your team uses, and auto-migrations on startup are dangerous in production. Explicit migrations are always safer.

**No data versioning.** Receipt and audit log entries do not include a schema version field. If you need to detect the version of an entry programmatically, add a `_version` field to your custom storage implementation.

**File stores are for small amounts of data.** They have no index and are not safe when several processes write at once.
