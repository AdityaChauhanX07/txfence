// A treasury agent that pays a supplier. Nothing is sent unless you pass --execute.
// Use a local copy of the chain (see README.md), not a wallet with real money.

import { fileURLToPath } from 'node:url'
import {
  createAgent,
  createFileReceiptStore,
  createMemoryApprovalProvider,
  createMemoryCapLockProvider,
  tokenAmount,
} from '@txfence/core'
import type { Action } from '@txfence/core'
import { createFileAuditLog } from '@txfence/audit'
import { createEvmAdapter, privateKeySigner } from '@txfence/evm'
import { SUPPLIER, treasuryCaps, treasuryPolicy, USDC } from './policy.js'

const execute = process.argv.includes('--execute')
const key = process.env['AGENT_PRIVATE_KEY']
if (key === undefined) throw new Error('set AGENT_PRIVATE_KEY, for example to a test key of anvil')

const data = (name: string): string => fileURLToPath(new URL(`./data/${name}`, import.meta.url))
const approvals = createMemoryApprovalProvider()

const agent = createAgent({
  policy: treasuryPolicy,
  rpcUrls: { ethereum: process.env['ETHEREUM_RPC_URL'] ?? 'http://127.0.0.1:8545' },
  adapters: { ethereum: createEvmAdapter() },
  signer: privateKeySigner(key as `0x${string}`),
  capLockProvider: createMemoryCapLockProvider(treasuryCaps, {
    onCapWarning: cap => console.warn(`  ${cap.pctUsed}% of the cap "${cap.capId}" is used`),
  }),
  approvalProvider: approvals,
  receiptStore: createFileReceiptStore(data('receipts.jsonl')),
  auditLog: createFileAuditLog(data('audit.jsonl')),
})

// Stands in for a person. In production the decision is made outside this program,
// see createApprovalServer in the guide.
const approver = setInterval(() => {
  for (const { token, spends } of approvals.pending()) {
    console.log(`  approved by hand: ${spends.map(s => `${s.amount} ${s.token}`).join(', ')}`)
    approvals.decide(token, 'approved')
  }
}, 100)

const pay = (amount: string, to: string): Action =>
  ({ kind: 'transfer', chain: 'ethereum', token: tokenAmount(amount, USDC), to })

const attempts: Array<[string, Action]> = [
  ['25 USDC to the supplier', pay('25', SUPPLIER)],
  ['500 USDC to the supplier, which needs approval', pay('500', SUPPLIER)],
  ['5000 USDC to the supplier, which is over the limit', pay('5000', SUPPLIER)],
  ['25 USDC to somebody else', pay('25', '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC')],
]

for (const [name, action] of attempts) {
  console.log(name)
  if (!execute) {
    const { wouldProceed, blockers } = await agent.dryRun(action)
    console.log(wouldProceed ? '  would be sent' : `  would not be sent now: ${blockers.map(b => b.message).join('; ')}`)
    continue
  }
  const result = await agent.submit(action)
  console.log(`  ${result.status}${result.status === 'policy_rejected' ? `: ${result.evaluation.message}` : ''}`)
}
clearInterval(approver)
