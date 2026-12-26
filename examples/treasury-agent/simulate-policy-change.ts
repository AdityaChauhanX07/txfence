// Shows which typical actions a stricter policy would refuse. Needs no wallet and no
// endpoint.

import { createTestActions, diffPolicies, formatAmount } from '@txfence/core'
import type { Action, PolicyEvaluation } from '@txfence/core'
import { proposedPolicy, treasuryPolicy } from './policy.js'

const describe = (action: Action): string =>
  action.kind === 'transfer' ? `transfer ${formatAmount(action.token.amount, action.token.decimals)} ${action.token.token}`
  : action.kind === 'swap' ? `swap ${formatAmount(action.from.amount, action.from.decimals)} ${action.from.token} to ${action.to}`
  : `call ${action.method}`
const verdict = (e: PolicyEvaluation): string => (e.passed ? 'allowed' : `refused (${e.rejectionReason})`)

const { summary, results } = diffPolicies({
  policyA: treasuryPolicy,
  policyB: proposedPolicy,
  actions: createTestActions(treasuryPolicy),
})

console.log(`${summary.total} actions checked, ${summary.changed} would change`)
for (const { action, evaluationA, evaluationB } of results.filter(r => r.changed)) {
  console.log(`${describe(action)}: ${verdict(evaluationA)} -> ${verdict(evaluationB)}`)
}
