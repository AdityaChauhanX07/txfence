# @txfence/audit

A log of every decision an agent of [txfence](https://github.com/AdityaChauhanX07/txfence) makes: what was refused and why, what was approved, what was sent and how it ended.

> **Beta. Not audited.** txfence works on Ethereum-type chains only: Ethereum, Arbitrum, Optimism and Base, and the test networks Sepolia and Base Sepolia. Use a wallet that holds only what you can afford to lose.

```bash
npm install @txfence/audit @txfence/core
```

```ts
import { createFileAuditLog } from '@txfence/audit'
import { createAgent } from '@txfence/core'

const auditLog = createFileAuditLog('./data/audit.jsonl')
const agent = createAgent({ ...options, auditLog })

for (const entry of await auditLog.query({ status: 'policy_rejected', chain: 'ethereum' })) {
  console.log(new Date(entry.timestamp).toISOString(), entry.evaluation.message)
}
```

`createFileAuditLog` writes one line of JSON per decision. `createMemoryAuditLog` keeps them in memory, for tests. Each entry has the action, the policy at that time, the measured effect and the outcome.

The file is plain text, readable only for its owner. Somebody who can write to it can change it. If an entry cannot be written after a transaction was mined, the agent reports `unknown` instead of `success`.

[Quick start](https://github.com/AdityaChauhanX07/txfence#quick-start) · [Guide](https://github.com/AdityaChauhanX07/txfence/blob/main/docs/guide.md) · [What it cannot protect against](https://github.com/AdityaChauhanX07/txfence/blob/main/docs/security-model.md#what-it-cannot-protect-against)
