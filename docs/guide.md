# Guide

This guide covers version 0.2. The [quick start](https://github.com/AdityaChauhanX07/txfence#quick-start) shows a first agent. The [security model](security-model.md) says what txfence cannot protect against. Read it before you use real money.

## The policy

An agent is created with one policy. Nothing can replace it later: `agent.submit` takes only an action.

```ts
import { createAgent, protocol, token, tokenAmount } from '@txfence/core'
import { createEvmAdapter, createEvmMetadataVerifier, privateKeySigner } from '@txfence/evm'

const USDC = token('USDC', 'ethereum')
const ETH = token('ETH', 'ethereum')
const rpcUrls = { ethereum: process.env['ETHEREUM_RPC_URL'] ?? 'http://127.0.0.1:8545' }

const agent = createAgent({
  policy: {
    chains: ['ethereum'],
    tokens: [USDC, ETH],
    maxSpendPerTx: [tokenAmount('1000', USDC), tokenAmount('0.1', ETH)],
    humanApprovalThreshold: [tokenAmount('100', USDC), tokenAmount('0.01', ETH)],
    humanApprovalTimeoutMs: 300_000,
    allowedRecipients: [{ address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', chain: 'ethereum' }],
    allowedContracts: protocol('uniswap-v3', 'ethereum'),
    requireSimulation: true,
    simulationStalenessMs: 60_000,
    gasBufferMultiplier: 1.2,
    capLockMode: 'per-agent',
  },
  rpcUrls,
  adapters: { ethereum: createEvmAdapter() },
  metadataVerifier: createEvmMetadataVerifier(rpcUrls),
  signer: privateKeySigner(process.env['AGENT_PRIVATE_KEY'] as `0x${string}`),
})
```

| Field | Meaning |
|---|---|
| `chains` | Chains the agent may use: `ethereum`, `arbitrum`, `optimism`, `base`, and the test networks `sepolia` and `base-sepolia` |
| `tokens` | Every token the agent may touch, with its address and decimals. Anything else is refused. The coin that pays for gas has the address `'native'` |
| `maxSpendPerTx` | The most one transaction may spend, per token. A token without a limit cannot be spent |
| `humanApprovalThreshold` | Above this a person has to agree, per token. A token without a threshold always needs approval |
| `humanApprovalTimeoutMs` | How long to wait for the person. No answer means no |
| `allowedRecipients` | Who may receive transfers and allowances. Without it nobody can. `'any'` allows everybody |
| `allowedContracts` | Contracts the agent may call, and that may be given an allowance. Allowing a contract means the agent can lose up to its limits and caps through it. |
| `requireSimulation` | Kept for readability. Every transaction is simulated and measured, whatever this says |
| `simulationStalenessMs` | How old the last check may be when the transaction is signed. An older one is repeated. 60 seconds when not set |
| `gasBufferMultiplier` | Gas limit as a multiple of the estimate |
| `capLockMode`, `capLocks` | [Caps over several transactions](#caps) |
| `temporalRules` | [Rules about recent behaviour](#rules-about-recent-behaviour) |
| `mevProtection` | `'flashbots'` or `'mev-blocker'` sends through a private relay. Ethereum only. On other chains the agent cannot be created |

`createAgent` throws if the policy has mistakes or asks for a protection you did not configure, such as caps without a cap provider.

### Tokens and amounts

Amounts are whole numbers in base units, so 25 USDC is `25_000_000n`. `tokenAmount` does that for you:

```ts
import { token, tokenAmount } from '@txfence/core'
import type { TokenEntry } from '@txfence/core'

const USDC = token('USDC', 'ethereum')
const amount = tokenAmount('25', USDC)
// { token: 'USDC', amount: 25_000_000n, decimals: 6 }

const OWN_TOKEN: TokenEntry = {
  symbol: 'POINTS',
  chain: 'ethereum',
  address: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
  decimals: 18,
}
```

`token()` knows ETH and common stablecoins and wrapped coins. Compare the addresses with the project's own documentation before you rely on them. At every check txfence reads the decimals from the token contract and refuses if the policy says something else.

### Pinned contracts

An entry in `allowedContracts` can say what must be deployed at the address and until when the entry is valid:

```ts
import type { ContractEntry } from '@txfence/core'

const vault: ContractEntry = {
  address: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
  chain: 'ethereum',
  bytecodeHash: '0x…', // 32 bytes
  ownerAddress: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  expiresAt: Date.parse('2027-06-30'),
}
```

`bytecodeHash` is the keccak256 hash of the deployed code. For a proxy this covers the proxy only, not the contract behind it. Pins need a `metadataVerifier`. A pin that cannot be checked counts as wrong.

## Actions

**Transfer.** txfence builds the call itself.

```ts
import { token, tokenAmount } from '@txfence/core'

await agent.submit({
  kind: 'transfer',
  chain: 'ethereum',
  token: tokenAmount('25', token('USDC', 'ethereum')),
  to: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
})
```

**Contract call.** Name the full method signature and its arguments. If the call takes tokens from the wallet, declare them in `spend`. A call that takes more, or something else, is refused.

```ts
import { token, tokenAmount } from '@txfence/core'

const USDC = token('USDC', 'ethereum')

await agent.submit({
  kind: 'contract_call',
  chain: 'ethereum',
  contract: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
  method: 'deposit(address,uint256)',
  args: [USDC.address, 25_000_000n],
  spend: [tokenAmount('25', USDC)],
})
```

Allowing a contract does not say where it passes the money on to, so two more rules apply:

- If the contract is a token of your policy, everyone who receives that token from the wallet has to be in `allowedRecipients`. This does not depend on the name of the method. A burn is only fine if the wallet gets something back, for example when unwrapping.
- If the call takes tokens or coins and brings back no token or coin of your policy, a person has to agree, whatever the amount. Without an `approvalProvider` it is refused.

A deposit into a vault often brings back nothing that is listed. You can switch the second rule off for one contract:

```ts
import type { ContractEntry } from '@txfence/core'

const vault: ContractEntry = {
  address: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
  chain: 'ethereum',
  allowPaymentsWithoutReturn: true,
}
```

Do that only for contracts that keep the money for you. **Allowing a contract means the agent can lose up to its limits and caps through it.** The second rule does not change that: a router call can return a tiny amount and send the rest elsewhere, and that is also true for a `swap`. Set [caps](#caps) when you allow contracts.

For `approve`, `transfer` and `transferFrom` the arguments already say what they take. To pay somebody, use a transfer: the same payment as a contract call brings nothing back and needs a person. An allowance counts as spending: an unlimited approval is far above any limit. To approve a token, its contract has to be in `allowedContracts`, and the spender in `allowedContracts` or `allowedRecipients`. The coin sent with a call goes in `value`.

**Swap.** txfence does not look for routes. Get the call from the router or an aggregator and pass it on. The router needs an allowance first.

```ts
import { token, tokenAmount } from '@txfence/core'

const routerCall: `0x${string}` = await getRouterCall()

await agent.submit({
  kind: 'swap',
  chain: 'ethereum',
  from: tokenAmount('25', token('USDC', 'ethereum')),
  to: 'ETH',
  via: '0xE592427A0AEce92De3Edee1F18E0157C05861564',
  maxSlippage: 50,
  calldata: routerCall,
})
```

`maxSlippage` is in basis points: 50 is 0.5%. txfence only checks that you declare it, that no more than `from` leaves the wallet, and that some of `to` arrives. The minimum amount you accept has to be inside the router call.

## Results

`submit` always answers with one of these. Only `success` means that the transaction worked.

```ts
import { token, tokenAmount } from '@txfence/core'

const result = await agent.submit({
  kind: 'transfer',
  chain: 'ethereum',
  token: tokenAmount('25', token('USDC', 'ethereum')),
  to: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
})

switch (result.status) {
  case 'success':
    console.log('done', result.receipt.txHash)
    break
  case 'policy_rejected':
    console.log('refused', result.evaluation.rejectionReason, result.evaluation.message)
    break
  case 'simulation_failed':
    console.log('would not work', result.simulation.failure?.message)
    break
  case 'simulation_stale':
  case 'approval_timeout':
  case 'approval_rejected':
    console.log('not sent', result.status)
    break
  case 'execution_failed':
    console.log('not sent', result.reason.message)
    break
  case 'reverted':
    console.log('mined, but it failed. Only gas was spent', result.txHash)
    break
  case 'unknown':
    console.log('it may have worked. Look it up before you try again', result.txHash, result.reason.message)
    break
}
```

| Status | Was it sent? | Did money move? |
|---|---|---|
| `success` | yes | yes |
| `reverted` | yes | only gas |
| `unknown` | yes, or it may have been | maybe. Caps stay reserved |
| everything else | no | no |

Never send an `unknown` transaction again before you have looked up its hash.

`agent.dryRun(action)` runs the same checks, including the simulation, and sends nothing. It says whether the action would be sent now and what would leave the wallet.

## Approvals

Without an `approvalProvider`, everything above the threshold is refused.

In production the decision is made outside the agent's process. `createApprovalServer` is a small web server for that. You decide how a person gets the link, for example by chat message or mail:

```ts
import { createApprovalServer } from '@txfence/core'

const server = createApprovalServer({
  secret: process.env['APPROVAL_SECRET'] ?? '',
  publicUrl: 'https://approvals.example.com',
  onRequest: async ({ reviewUrl, request }) => {
    const amounts = request.spends.map(s => `${s.amount} ${s.token}`).join(', ')
    await sendToApprover(`The agent wants to spend ${amounts}: ${reviewUrl}`)
  },
})
server.listen(8080)
```

The agent uses the same secret, which needs at least 32 characters:

```ts
import { createAgent, createWebhookApprovalProvider } from '@txfence/core'

const agent = createAgent({
  ...options,
  approvalProvider: createWebhookApprovalProvider({
    url: 'https://approvals.example.com',
    secret: process.env['APPROVAL_SECRET'] ?? '',
  }),
})
```

- Opening the link only shows the request. A decision needs a press of a button, so link previews approve nothing.
- A decision is signed for one request: its chain, sender, receiver, value, data and measured amounts. Forged, reused and expired decisions are refused.
- **Whoever has the link can decide.** Send it only to people who may approve, never to the agent, and serve it over HTTPS.
- Run the server where the agent cannot read the secret. An agent that knows it can approve its own requests.
- Open requests are kept in memory. If the server restarts, they time out and nothing is sent.

`createMemoryApprovalProvider` keeps requests inside your own program, for tests or for your own approval screen: list them with `pending()` and answer with `decide(token, 'approved')`.

After the approval the transaction gets a new nonce and new fees, and every check runs again. The agent can therefore send other payments while a person decides. Chain, sender, receiver, value and data stay the same. If the transaction would now take more of any token than the person agreed to, or breaks the policy, it is refused with `changed_since_check` or the reason of that rule.

## Caps

`maxSpendPerTx` limits one transaction. A cap limits the sum of many, in total or within a time window:

```ts
import { createAgent, createMemoryCapLockProvider, token, tokenAmount } from '@txfence/core'
import type { CapConfig } from '@txfence/core'

const USDC = token('USDC', 'ethereum')
const capLocks: CapConfig[] = [{
  capId: 'treasury',
  absoluteCap: { token: 'USDC', maxAmount: tokenAmount('10000', USDC).amount },
  rollingWindow: { token: 'USDC', maxAmount: tokenAmount('2000', USDC).amount, windowMs: 86_400_000 },
}]
const capLockProvider = createMemoryCapLockProvider(capLocks)

const agentOne = createAgent({ ...options, policy: { ...policy, capLocks }, capLockProvider })
const agentTwo = createAgent({ ...options, policy: { ...policy, capLocks }, capLockProvider })
```

The measured amount is reserved before anyone is asked and before anything is sent. It is given back when nothing was sent or the transaction reverted, and stays reserved when the outcome is unknown.

**Caps in memory only cover one running process.** Agents that share a provider share the caps. When the program stops they start again at zero, and a second program does not see them. With `capLockMode: 'shared'` the agent refuses to start unless the provider says that it works across processes. This release has no such provider: you would have to write one with the `CapLockProvider` type.

For the same reason `npx @txfence/cli submit --execute` refuses policies with caps. Each command is a new process.

## Rules about recent behaviour

```ts
import { createAgent, createConsoleNotificationProvider, createMemoryEventStore } from '@txfence/core'
import type { TemporalRule } from '@txfence/core'

const temporalRules: TemporalRule[] = [
  {
    label: 'too many failures',
    predicate: { kind: 'simulation_failure_rate', windowMs: 3_600_000, threshold: 3 },
    consequence: { kind: 'require_approval' },
  },
  {
    label: 'spending too fast',
    predicate: { kind: 'spend_velocity', windowMs: 1_800_000, token: 'USDC', maxAmount: 5_000_000_000n },
    consequence: { kind: 'reject' },
  },
]

const agent = createAgent({
  ...options,
  policy: { ...policy, temporalRules },
  eventStore: createMemoryEventStore(),
  notificationProvider: createConsoleNotificationProvider(),
})
```

| Predicate | True when |
|---|---|
| `simulation_failure_rate` | at least `threshold` simulations failed in the window |
| `contract_call_frequency` | a contract was called `threshold` times in the window. Calls that were refused do not count |
| `success_drought` | fewer than `threshold` transactions worked in the window |
| `spend_velocity` | the spending in the window, with this transaction, reaches `maxAmount` |
| `consecutive_failures` | the last `count` submissions all failed |
| `approval_flood` | at least `threshold` requests for approval were refused or not answered in the window |

A payment counts from the moment its caps are reserved, also while it still waits for a person or its block. It is taken out again if nothing was sent.

All rules are checked. If several are true, the strictest counts: `reject`, then `require_approval`, then `flag_for_review`, which only sends a notification. Like caps, events in memory cover one process and are gone after a restart.

## Several steps

An intent is a list of actions that belong together:

```ts
import { token, tokenAmount } from '@txfence/core'

const USDC = token('USDC', 'ethereum')
const pay = (amount: string) => ({
  kind: 'transfer' as const,
  chain: 'ethereum' as const,
  token: tokenAmount(amount, USDC),
  to: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
})

const outcome = await agent.executeIntent({
  id: 'invoices-may',
  steps: [
    { id: 'first', action: pay('25') },
    { id: 'second', action: pay('50'), dependsOn: ['first'] },
  ],
  intentPolicy: { maxTotalGrossSpend: tokenAmount('75', USDC), maxSteps: 5 },
})
console.log(outcome.status, outcome.completedStepIds)
```

Every step goes through the same checks as `submit`, one after another. The steps are separate transactions: when the second fails, the first is not undone. By default nothing is started after a failed step. When the outcome of a step is unknown, the intent stops.

`intentPolicy` can only add limits to the agent's policy. Its amounts are for one token, and an intent that spends several tokens is refused when they are set.

## Combined policies

`policyNode` combines more policies with AND and OR. The main `policy` always applies as well.

```ts
import { createAgent, policyAnd, policyLeaf, policyOr, token, tokenAmount } from '@txfence/core'

const USDC = token('USDC', 'ethereum')
const agent = createAgent({
  ...options,
  policyNode: policyOr([
    policyLeaf({ ...policy, maxSpendPerTx: [tokenAmount('50', USDC)], allowedRecipients: 'any' }, 'small amounts'),
    policyAnd([policyLeaf(policy, 'known recipients')]),
  ]),
})
```

An empty AND or OR refuses everything. Limits, recipients, contracts and approval thresholds work in the parts. Caps and rules belong in the main policy.

## Logs and receipts

```ts
import { createFileAuditLog } from '@txfence/audit'
import { createAgent, createFileReceiptStore } from '@txfence/core'

const auditLog = createFileAuditLog('./data/audit.jsonl')

const agent = createAgent({
  ...options,
  auditLog,
  receiptStore: createFileReceiptStore('./data/receipts.jsonl'),
})

const refused = await auditLog.query({ status: 'policy_rejected' })
console.log(refused.length)
```

The audit log has every decision, with the policy at that time. The receipt store has the transactions that worked. If one of them cannot be written after a transaction was mined, the result is `unknown` with the hash, not `success`. The files are plain text: somebody who can write to them can change them.

## Changing a policy

```ts
import { createTestActions, diffPolicies, replayAuditLog, tokenAmount, token, validateConfig } from '@txfence/core'
import { createFileAuditLog } from '@txfence/audit'

const stricter = { ...policy, maxSpendPerTx: [tokenAmount('500', token('USDC', 'ethereum'))] }

console.log(validateConfig(stricter))

const { summary } = diffPolicies({ policyA: policy, policyB: stricter, actions: createTestActions(policy) })
console.log(summary.newlyRejected, summary.newlyAllowed)

const replay = await replayAuditLog(createFileAuditLog('./data/audit.jsonl'), stricter)
console.log(replay.summary)
```

`validateConfig` finds mistakes in a policy. `diffPolicies` shows which typical actions two policies treat differently. `replayAuditLog` checks past decisions against another policy, with the effects that were measured then. All three also exist as [commands](cli.md). `getPolicyVersionId` gives a policy an ID that changes whenever the policy does.

## Watching an agent

- `notificationProvider`: `createConsoleNotificationProvider`, `createWebhookNotificationProvider` and `createCompositeNotificationProvider` report requests for approval, refusals and results. A notification that cannot be delivered never stops or allows a transaction.
- `telemetryProvider`: connect your own tracing with the `TelemetryProvider` type.
- `wrapAdapterWithCircuitBreaker` stops asking an endpoint that keeps failing.
- `agent.health()` says how many submissions are running. `agent.shutdown(timeoutMs)` refuses new ones and waits for the rest.

## Trying it on a test network

Sepolia and Base Sepolia are public networks whose coins are free and worth nothing. `token('USDC', 'sepolia')` and `token('USDC', 'base-sepolia')` are the test tokens that [Circle lists](https://developers.circle.com/stablecoins/usdc-contract-addresses).

```ts
import { createAgent, token, tokenAmount } from '@txfence/core'
import { createEvmAdapter, privateKeySigner } from '@txfence/evm'

const USDC = token('USDC', 'base-sepolia')

const agent = createAgent({
  policy: {
    chains: ['base-sepolia'],
    tokens: [USDC],
    maxSpendPerTx: [tokenAmount('5', USDC)],
    humanApprovalThreshold: [tokenAmount('1', USDC)],
    humanApprovalTimeoutMs: 300_000,
    allowedRecipients: [{ address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', chain: 'base-sepolia' }],
    allowedContracts: [],
    requireSimulation: true,
    gasBufferMultiplier: 1.2,
    capLockMode: 'per-agent',
  },
  rpcUrls: { 'base-sepolia': 'https://sepolia.base.org' },
  adapters: { 'base-sepolia': createEvmAdapter() },
  signer: privateKeySigner(process.env['AGENT_PRIVATE_KEY'] as `0x${string}`),
})
```

1. Create a new wallet for this. Do not use a key that also holds real money.
2. Get test USDC from the [Circle faucet](https://faucet.circle.com), and test ETH for gas from a faucet for [Sepolia](https://ethereum.org/developers/docs/networks/#sepolia) or [Base Sepolia](https://docs.base.org/get-started/get-funds).
3. Put your own second address into `allowedRecipients` and send a small amount.

On the command line, run `npx @txfence/cli init` and replace every `ethereum` in the config with `sepolia`. Then set `ETHEREUM_RPC_URL` to a Sepolia endpoint and use `--chain sepolia`:

```bash
export ETHEREUM_RPC_URL=https://ethereum-sepolia-rpc.publicnode.com
```

In PowerShell on Windows:

```powershell
$env:ETHEREUM_RPC_URL = "https://ethereum-sepolia-rpc.publicnode.com"
```

## The RPC endpoint

The endpoint has to support `eth_simulateV1` with transfer tracing. Without support every action is refused with `effect_not_measurable`. Try `npx @txfence/cli dry-run` against your endpoint first.

On 26 December 2026 small transfers of USDC and of the native coin were prepared and simulated on free public endpoints, from GitHub's machines. Both were measured exactly. Nothing was signed or sent.

| Network | Seen to work |
|---|---|
| `ethereum` | `https://ethereum-rpc.publicnode.com`, `https://eth.drpc.org` |
| `base` | `https://mainnet.base.org`, `https://base-rpc.publicnode.com`, `https://base.drpc.org` |
| `optimism` | `https://mainnet.optimism.io`, `https://optimism-rpc.publicnode.com` |
| `arbitrum` | `https://arb1.arbitrum.io/rpc`, `https://arbitrum-one-rpc.publicnode.com`, `https://arbitrum.drpc.org` |
| `sepolia` | `https://ethereum-sepolia-rpc.publicnode.com`, `https://sepolia.drpc.org` |
| `base-sepolia` | `https://sepolia.base.org`, `https://base-sepolia-rpc.publicnode.com`, `https://base-sepolia.drpc.org` |

This can change any day, and free endpoints refuse requests when they get many. The public endpoints of Tenderly and `eth.llamarpc.com` refused every request, so it is not known whether they work. [Later runs of this check](https://github.com/AdityaChauhanX07/txfence/actions/workflows/endpoints.yml) show their own table.

`createEvmAdapter({ tenderly: { … } })` can add a Tenderly trace to each simulation. It is only extra information and decides nothing.
