import { describe, expect, it, vi } from 'vitest'
import { makeOptions, makePolicy, makeTransfer, usdc } from '../testing/fixtures.js'
import { executeIntent } from './execute.js'
import type { IntentStep } from './types.js'

const makeStep = (id: string, amount: bigint): IntentStep => ({ id, action: makeTransfer(usdc(amount)) })
const policy = makePolicy({ maxSpendPerTx: [usdc(10_000n)] })

describe('executeIntent: audit log integration', () => {
  it('records one entry per step with intentId and intentStepId', async () => {
    const auditLog = { record: vi.fn().mockResolvedValue(undefined) }
    await executeIntent(
      { id: 'multi-step-audit', steps: [makeStep('step-1', 500n), makeStep('step-2', 500n)] },
      makeOptions({ policy, auditLog }),
    )
    expect(auditLog.record.mock.calls.map(([entry]) => entry)).toMatchObject([
      { intentId: 'multi-step-audit', intentStepId: 'step-1', outcome: { status: 'success' } },
      { intentId: 'multi-step-audit', intentStepId: 'step-2', outcome: { status: 'success' } },
    ])
  })

  it('includes intentEvaluation in the result', async () => {
    const result = await executeIntent({ id: 'eval-result-test', steps: [makeStep('A', 1000n)] }, makeOptions({ policy }))
    expect(result.intentEvaluation.passed).toBe(true)
    expect(result.intentEvaluation.executionPlan).toContain('A')
  })
})
