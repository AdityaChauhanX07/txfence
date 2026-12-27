import { describe, it, expect } from 'vitest'
import type { ChainAdapter } from '../agent/adapter.js'
import { HASH, makeAdapter, makeOptions, makePolicy, makeTransfer, usdc } from '../testing/fixtures.js'
import { executeIntent } from './execute.js'
import type { Intent, IntentStep, IntentPolicy } from './types.js'

const makeStep = (id: string, amount: bigint, dependsOn?: string[], optional?: boolean): IntentStep => ({
  id,
  action: makeTransfer(usdc(amount)),
  ...(dependsOn !== undefined ? { dependsOn } : {}),
  ...(optional !== undefined ? { optional } : {}),
})

const makeIntent = (steps: IntentStep[], intentPolicy?: IntentPolicy): Intent => ({
  id: 'exec-test-intent',
  steps,
  ...(intentPolicy !== undefined ? { intentPolicy } : {}),
})

const run = (intent: Intent, adapter: Partial<ChainAdapter> = {}) => executeIntent(intent, makeOptions({
  policy: makePolicy({ maxSpendPerTx: [usdc(10_000n)] }),
  adapters: { ethereum: makeAdapter(adapter) },
}))

const failing: Partial<ChainAdapter> = { sign: () => Promise.reject(new Error('RPC error')) }

const failingAt = (failAt: number): Partial<ChainAdapter> => {
  let count = 0
  return {
    sign: async () => {
      if (++count === failAt) throw new Error(`step ${failAt} failed`)
      return { raw: '0x02', hash: HASH }
    },
  }
}

// ── basic execution ───────────────────────────────────────────────────────────

describe('executeIntent: basic execution', () => {
  it('completes a single step intent', async () => {
    const result = await run(makeIntent([makeStep('A', 1000n)]))
    expect(result.status).toBe('completed')
    expect(result.completedStepIds).toContain('A')
    expect(result.failedStepIds).toHaveLength(0)
    expect(result.intentId).toBe('exec-test-intent')
    expect(result.receipts['A']).toBeDefined()
    expect(result.durationMs).toBeGreaterThanOrEqual(0)
  })

  it('completes a linear chain A → B → C', async () => {
    const result = await run(makeIntent([makeStep('A', 1000n), makeStep('B', 1000n, ['A']), makeStep('C', 1000n, ['B'])]))
    expect(result.status).toBe('completed')
    expect(result.completedStepIds).toHaveLength(3)
  })
})

// ── failure handling ──────────────────────────────────────────────────────────

describe('executeIntent: failure handling', () => {
  it('returns rejected when intent policy evaluation fails', async () => {
    const result = await run(makeIntent([makeStep('A', 1000n)], { allowedChains: ['base'] }))
    expect(result.status).toBe('rejected')
    expect(result.completedStepIds).toHaveLength(0)
  })

  it('skips dependent steps when required step fails', async () => {
    const result = await run(makeIntent([makeStep('A', 1000n), makeStep('B', 1000n, ['A']), makeStep('C', 1000n, ['B'])]), failing)
    expect(result.failedStepIds).toContain('A')
    expect(result.skippedStepIds).toEqual(expect.arrayContaining(['B', 'C']))
    expect(result.status).toBe('failed')
  })

  it('does not poison dependents when optional step fails', async () => {
    const result = await run(makeIntent([makeStep('A', 1000n, undefined, true), makeStep('B', 1000n)]), failing)
    expect(result.skippedStepIds).not.toContain('B')
  })

  it('returns partial when some required steps fail and some succeed', async () => {
    const result = await run(makeIntent([makeStep('A', 1000n), makeStep('B', 1000n), makeStep('C', 1000n)]), failingAt(2))
    expect(result.completedStepIds.length).toBeGreaterThan(0)
    expect(result.failedStepIds.length).toBeGreaterThan(0)
    expect(result.status).toBe('partial')
  })

  it('stops after the first failure when requireAllSteps is set', async () => {
    const result = await run(
      makeIntent([makeStep('A', 1000n), makeStep('B', 1000n), makeStep('C', 1000n)], { requireAllSteps: true }),
      failingAt(1),
    )
    expect(result.completedStepIds).toEqual([])
    expect(result.skippedStepIds).toEqual(expect.arrayContaining(['B', 'C']))
  })

  it('stops, and says so, when it is not known whether a step went through', async () => {
    const result = await run(
      makeIntent([makeStep('A', 1000n), makeStep('B', 1000n, ['A'])]),
      { confirm: () => Promise.reject(new Error('timeout')) },
    )
    expect(result.status).toBe('unknown')
    expect(result.stepResults[0]).toMatchObject({ status: 'unknown', txHash: HASH })
    expect(result.skippedStepIds).toContain('B')
  })
})

// ── timeout ───────────────────────────────────────────────────────────────────

describe('executeIntent: timeout', () => {
  it('marks remaining steps as abandoned when maxDurationMs exceeded', async () => {
    const result = await run(
      makeIntent([makeStep('A', 1000n), makeStep('B', 1000n), makeStep('C', 1000n)], { maxDurationMs: 30 }),
      {
        confirm: async () => {
          await new Promise(resolve => setTimeout(resolve, 50))
          return { status: 'success', blockNumber: 1, gasUsed: 1n }
        },
      },
    )
    expect(result.status).toBe('timed_out')
  })
})
