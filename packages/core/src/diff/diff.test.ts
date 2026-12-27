import { describe, it, expect } from 'vitest'
import { diffPolicies } from './diff.js'
import { createTestActions } from './helpers.js'
import { makePolicy, makeSimulation, makeSwap, makeTransfer, ROUTER, STRANGER, usdc } from '../testing/fixtures.js'
import type { Policy } from '../types/policy.js'
import type { TransferAction } from '../types/action.js'

const basePolicy = makePolicy({ maxSpendPerTx: [usdc(1000n)] })
const stricterPolicy = makePolicy({ maxSpendPerTx: [usdc(500n)] })

const smallTransfer = makeTransfer(usdc(400n))
const largeTransfer = makeTransfer(usdc(800n))
const uniswapSwap = makeSwap(usdc(400n), { via: ROUTER })
const curveSwap = makeSwap(usdc(400n), { via: STRANGER })

describe('diffPolicies — no changes', () => {
  it('reports unchanged when policies are identical', () => {
    const diff = diffPolicies({
      policyA: basePolicy,
      policyB: basePolicy,
      actions: [{ action: smallTransfer }, { action: uniswapSwap }],
    })
    expect(diff.summary.changed).toBe(0)
    expect(diff.summary.unchanged).toBe(2)
    expect(diff.results.every(r => !r.changed)).toBe(true)
  })
})

describe('diffPolicies — newly_rejected', () => {
  it('detects newly rejected when spend cap is lowered', () => {
    const diff = diffPolicies({
      policyA: basePolicy,
      policyB: stricterPolicy,
      actions: [{ action: largeTransfer }],
    })
    expect(diff.summary.newlyRejected).toBe(1)
    expect(diff.results[0]?.direction).toBe('newly_rejected')
    expect(diff.results[0]?.evaluationA.passed).toBe(true)
    expect(diff.results[0]?.evaluationB.passed).toBe(false)
    expect(diff.results[0]?.evaluationB.rejectionReason).toBe('spend_exceeds_cap')
  })

  it('does not flag small transfer as changed when cap is lowered', () => {
    const diff = diffPolicies({
      policyA: basePolicy,
      policyB: stricterPolicy,
      actions: [{ action: smallTransfer }],
    })
    expect(diff.results[0]?.changed).toBe(false)
  })
})

describe('diffPolicies — newly_allowed', () => {
  it('detects newly allowed when spend cap is raised', () => {
    const diff = diffPolicies({
      policyA: stricterPolicy,
      policyB: basePolicy,
      actions: [{ action: largeTransfer }],
    })
    expect(diff.summary.newlyAllowed).toBe(1)
    expect(diff.results[0]?.direction).toBe('newly_allowed')
  })
})

describe('diffPolicies — rejection_reason_changed', () => {
  it('detects rejection reason change when allowlist and cap both change', () => {
    const tightCapAndCurve: Policy = {
      ...basePolicy,
      maxSpendPerTx: [usdc(300n)],
      allowedContracts: [{ address: STRANGER, chain: 'ethereum' }],
    }

    const diff = diffPolicies({
      policyA: basePolicy,
      policyB: tightCapAndCurve,
      actions: [{ action: curveSwap }],
    })
    expect(diff.results[0]?.changed).toBe(true)
    expect(diff.results[0]?.direction).toBe('rejection_reason_changed')
    expect(diff.results[0]?.evaluationA.rejectionReason).toBe('contract_not_allowed')
    expect(diff.results[0]?.evaluationB.rejectionReason).toBe('spend_exceeds_cap')
  })
})

describe('diffPolicies — summary', () => {
  it('counts correctly across mixed results', () => {
    const diff = diffPolicies({
      policyA: basePolicy,
      policyB: stricterPolicy,
      actions: [
        { action: smallTransfer },
        { action: largeTransfer },
        { action: uniswapSwap },
      ],
    })
    expect(diff.summary.total).toBe(3)
    expect(diff.summary.changed).toBe(1)
    expect(diff.summary.newlyRejected).toBe(1)
    expect(diff.summary.unchanged).toBe(2)
  })

  it('counts requiresSimulation correctly', () => {
    const diff = diffPolicies({
      policyA: basePolicy,
      policyB: stricterPolicy,
      actions: [{ action: smallTransfer }, { action: smallTransfer, simulationResult: makeSimulation(smallTransfer) }],
    })
    expect(diff.results[1]?.evaluationB.stage).toBe('measured')
    expect(diff.summary.requiresSimulation).toBe(1)
  })
})

describe('createTestActions', () => {
  it('generates actions for a policy with allowed contracts', () => {
    const actions = createTestActions(basePolicy)
    expect(actions.length).toBeGreaterThan(0)
    const kinds = actions.map(a => a.action.kind)
    expect(kinds).toContain('transfer')
    expect(kinds).toContain('swap')
  })

  it('includes an action at the spend limit', () => {
    const actions = createTestActions(basePolicy)
    const transfers = actions.filter(a => a.action.kind === 'transfer')
    const atLimit = transfers.find(
      a => (a.action as TransferAction).token.amount === 1000n,
    )
    expect(atLimit).toBeDefined()
  })

  it('includes an action over the spend limit', () => {
    const actions = createTestActions(basePolicy)
    const transfers = actions.filter(a => a.action.kind === 'transfer')
    const overLimit = transfers.find(
      a => (a.action as TransferAction).token.amount > 1000n,
    )
    expect(overLimit).toBeDefined()
  })
})

