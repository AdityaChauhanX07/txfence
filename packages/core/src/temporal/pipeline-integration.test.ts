import { describe, expect, it } from 'vitest'
import { runPipeline } from '../agent/pipeline.js'
import { failedSimulation, makeAdapter, makeOptions, makePolicy, makeTransfer, usdc } from '../testing/fixtures.js'
import { createMemoryEventStore } from './store.js'
import type { TemporalRule } from './types.js'

const guard = (threshold: number): TemporalRule => ({
  predicate: { kind: 'simulation_failure_rate', windowMs: 3_600_000, threshold },
  consequence: { kind: 'reject' },
  label: 'sim-failure-guard',
})

const withFailures = (agentId: string) => {
  const store = createMemoryEventStore()
  for (let i = 0; i < 3; i++) {
    store.record({
      id: `pre-${i}`, timestamp: Date.now(), agentId, chain: 'ethereum', action: makeTransfer(), outcome: { status: 'simulation_failed' },
    })
  }
  return store
}

const REJECTED = { status: 'policy_rejected', evaluation: { rejectionReason: 'temporal_rule_triggered' } }

describe('pipeline temporal integration', () => {
  it('records successful transactions with the measured amount in the event store', async () => {
    const eventStore = createMemoryEventStore()
    await runPipeline(makeTransfer(), makeOptions({ eventStore, agentId: 'agent-test' }))
    expect(eventStore.query()).toMatchObject([{ agentId: 'agent-test', outcome: { status: 'success' }, spends: [usdc(100n)] }])
  })

  it('records policy_rejected and simulation_failed events in the event store', async () => {
    const eventStore = createMemoryEventStore()
    await runPipeline(makeTransfer(), makeOptions({ eventStore, policy: makePolicy({ chains: ['base'] }) }))
    const adapter = makeAdapter({ simulate: async () => failedSimulation(makeTransfer()) })
    await runPipeline(makeTransfer(), makeOptions({ eventStore, adapters: { ethereum: adapter } }))
    expect(eventStore.query().map(e => e.outcome.status).sort()).toEqual(['policy_rejected', 'simulation_failed'])
  })

  it('applies temporal reject rule and returns policy_rejected', async () => {
    const adapter = makeAdapter()
    const result = await runPipeline(makeTransfer(), makeOptions({
      eventStore: withFailures('agent-test'), agentId: 'agent-test',
      policy: makePolicy({ temporalRules: [guard(3)] }), adapters: { ethereum: adapter },
    }))
    expect(result).toMatchObject(REJECTED)
    expect(adapter.sign).not.toHaveBeenCalled()
  })

  it('refuses when temporal rules cannot be checked', async () => {
    const policy = makePolicy({ temporalRules: [guard(1)] })
    expect(await runPipeline(makeTransfer(), makeOptions({ policy }))).toMatchObject(REJECTED)
    const eventStore = { ...createMemoryEventStore(), query: () => { throw new Error('offline') } }
    expect(await runPipeline(makeTransfer(), makeOptions({ policy, eventStore }))).toMatchObject(REJECTED)
  })

  it('scopes temporal rules to agentId', async () => {
    const result = await runPipeline(makeTransfer(), makeOptions({
      eventStore: withFailures('agent-other'), agentId: 'agent-test', policy: makePolicy({ temporalRules: [guard(3)] }),
    }))
    expect(result.status).toBe('success')
  })
})
