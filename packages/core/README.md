# @txfence/core

The policy, the checks and the agent of [txfence](https://github.com/AdityaChauhanX07/txfence). It checks what a transaction really does before an autonomous agent sends it.

> **Beta. Not audited.** txfence works on Ethereum-type chains only: Ethereum, Arbitrum, Optimism and Base, and the test networks Sepolia and Base Sepolia. Use a wallet that holds only what you can afford to lose.

```bash
npm install @txfence/core @txfence/evm
```

```ts
import { createAgent, token, tokenAmount } from '@txfence/core'
import { createEvmAdapter, privateKeySigner } from '@txfence/evm'

const USDC = token('USDC', 'ethereum')

const agent = createAgent({
  policy: {
    chains: ['ethereum'],
    tokens: [USDC],
    maxSpendPerTx: [tokenAmount('1000', USDC)],
    humanApprovalThreshold: [tokenAmount('100', USDC)],
    humanApprovalTimeoutMs: 300_000,
    allowedRecipients: [{ address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', chain: 'ethereum' }],
    allowedContracts: [],
    requireSimulation: true,
    gasBufferMultiplier: 1.2,
    capLockMode: 'per-agent',
  },
  rpcUrls: { ethereum: 'http://127.0.0.1:8545' },
  adapters: { ethereum: createEvmAdapter() },
  signer: privateKeySigner(process.env['AGENT_PRIVATE_KEY'] as `0x${string}`),
})

const result = await agent.submit({
  kind: 'transfer',
  chain: 'ethereum',
  token: tokenAmount('25', USDC),
  to: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
})
console.log(result.status)
```

It also has approvals, caps over several transactions, rules about recent behaviour, intents, receipts, notifications and tools to compare policies. All of them are in the guide.

[Quick start](https://github.com/AdityaChauhanX07/txfence#quick-start) · [Guide](https://github.com/AdityaChauhanX07/txfence/blob/main/docs/guide.md) · [What it cannot protect against](https://github.com/AdityaChauhanX07/txfence/blob/main/docs/security-model.md#what-it-cannot-protect-against)
