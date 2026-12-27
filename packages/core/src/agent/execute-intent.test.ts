import { describe, expect, it } from 'vitest'
import type { Intent, IntentStep } from '../intent/types.js'
import { makeAdapter, makeOptions, makePolicy, makeTransfer, usdc } from '../testing/fixtures.js'
import { createAgent } from './create.js'

const makeStep = (id: string, amount: bigint, dependsOn?: string[]): IntentStep => ({
  id,
  action: makeTransfer(usdc(amount)),
  ...(dependsOn !== undefined ? { dependsOn } : {}),
})

const makeAgent = (adapter = makeAdapter()) => createAgent(makeOptions({
  policy: makePolicy({ maxSpendPerTx: [usdc(10_000n)] }), adapters: { ethereum: adapter },
}))

describe('agent.executeIntent', () => {
  it('executes a single step intent and returns completed status', async () => {
    const result = await makeAgent().executeIntent({ id: 'test-intent', steps: [makeStep('A', 1000n)] })
    expect(result.status).toBe('completed')
    expect(result.intentId).toBe('test-intent')
    expect(result.completedStepIds).toContain('A')
  })

  it('executes a multi-step intent in dependency order', async () => {
    const adapter = makeAdapter()
    const intent: Intent = {
      id: 'ordered-intent',
      steps: [makeStep('second', 2000n, ['first']), makeStep('first', 1000n)],
    }
    await makeAgent(adapter).executeIntent(intent)
    const amounts = adapter.prepare.mock.calls.map(([action]) => action.kind === 'transfer' ? action.token.amount : 0n)
    expect(amounts).toEqual([1000n, 2000n])
  })

  it('returns rejected when intent policy fails', async () => {
    const adapter = makeAdapter()
    const result = await makeAgent(adapter).executeIntent({
      id: 'invalid-intent', steps: [makeStep('A', 1000n)], intentPolicy: { allowedChains: ['base'] },
    })
    expect(result.status).toBe('rejected')
    expect(adapter.send).not.toHaveBeenCalled()
  })

  it('does not accept new intents while shutting down', async () => {
    const agent = makeAgent()
    void agent.shutdown(0)
    await expect(agent.executeIntent({ id: 'late-intent', steps: [makeStep('A', 1000n)] })).rejects.toThrow('shutting down')
  })
})
