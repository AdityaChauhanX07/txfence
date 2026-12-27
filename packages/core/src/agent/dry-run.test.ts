import { describe, expect, it } from 'vitest'
import { createMemoryCapLockProvider } from '../caps/memory.js'
import { failedSimulation, makeAdapter, makeOptions, makePolicy, makeTransfer, usdc } from '../testing/fixtures.js'
import { runDryRun } from './run-dry.js'

const kinds = (result: Awaited<ReturnType<typeof runDryRun>>) => result.blockers.map(b => b.kind)

describe('runDryRun', () => {
  it('returns wouldProceed: true for a valid action', async () => {
    const result = await runDryRun(makeTransfer(), makeOptions())
    expect(result.wouldProceed).toBe(true)
    expect(result.blockers).toHaveLength(0)
    expect(result.evaluation).toMatchObject({ passed: true, stage: 'measured' })
    expect(result.spends).toEqual([usdc(100n)])
  })

  it('returns policy_rejected blocker when policy fails', async () => {
    const result = await runDryRun(makeTransfer(), makeOptions({ policy: makePolicy({ chains: ['base'] }) }))
    expect(result.wouldProceed).toBe(false)
    expect(kinds(result)).toContain('policy_rejected')
  })

  it('returns approval_required blocker when spend exceeds threshold', async () => {
    const result = await runDryRun(makeTransfer(), makeOptions({ policy: makePolicy({ humanApprovalThreshold: [usdc(1n)] }) }))
    expect(result.approvalRequired).toBe(true)
    expect(kinds(result)).toContain('approval_required')
    expect(result.wouldProceed).toBe(false)
  })

  it('returns simulation_failed blocker when the simulation fails', async () => {
    const adapter = makeAdapter({ simulate: async () => failedSimulation(makeTransfer()) })
    const result = await runDryRun(makeTransfer(), makeOptions({ adapters: { ethereum: adapter } }))
    expect(kinds(result)).toContain('simulation_failed')
    expect(result.wouldProceed).toBe(false)
  })

  it('would not proceed when no adapter is configured', async () => {
    expect((await runDryRun(makeTransfer(), makeOptions({ adapters: {} }))).wouldProceed).toBe(false)
  })

  it('runs the simulation, and never signs or sends', async () => {
    const adapter = makeAdapter()
    const result = await runDryRun(makeTransfer(), makeOptions({ adapters: { ethereum: adapter } }))
    expect(adapter.simulate).toHaveBeenCalledOnce()
    expect(result.simulation?.success).toBe(true)
    expect(adapter.sign).not.toHaveBeenCalled()
    expect(adapter.send).not.toHaveBeenCalled()
  })

  it('returns cap_lock_unavailable when cap is exhausted', async () => {
    const cap = { capId: 'dry-run-cap', absoluteCap: { maxAmount: 50n, token: 'USDC' } }
    const capLockProvider = createMemoryCapLockProvider([cap])
    const result = await runDryRun(makeTransfer(), makeOptions({ policy: makePolicy({ capLocks: [cap] }), capLockProvider }))
    expect(result.capLockAvailable).toBe(false)
    expect(kinds(result)).toContain('cap_lock_unavailable')
  })

  it('does not consume cap budget on successful check', async () => {
    const cap = { capId: 'dry-run-cap', absoluteCap: { maxAmount: 1000n, token: 'USDC' } }
    const capLockProvider = createMemoryCapLockProvider([cap])
    const result = await runDryRun(makeTransfer(), makeOptions({ policy: makePolicy({ capLocks: [cap] }), capLockProvider }))
    expect(result.wouldProceed).toBe(true)
    expect((await capLockProvider.inspect('dry-run-cap')).absoluteCap).toMatchObject({ totalPending: 0n, remaining: 1000n })
  })

  it('includes dryRunAt timestamp', async () => {
    const { dryRunAt } = await runDryRun(makeTransfer(), makeOptions())
    expect(dryRunAt).toBeGreaterThan(0)
    expect(dryRunAt).toBeLessThanOrEqual(Date.now())
  })
})
