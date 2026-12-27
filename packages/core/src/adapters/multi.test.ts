import { describe, it, expect } from 'vitest'
import type { AdapterContext } from '../agent/adapter.js'
import { makeAdapter, makeSimulation, makeTransaction, makeTransfer } from '../testing/fixtures.js'
import { createMultiChainAdapter } from './multi.js'

const context: AdapterContext = { rpcUrl: 'https://rpc.example', from: '0x1', tokens: [], gasBufferMultiplier: 1 }
const onEthereum = makeTransaction(makeTransfer())
const onBase = { ...onEthereum, chain: 'base' as const }

describe('createMultiChainAdapter', () => {
  it('routes to the correct adapter based on the chain', async () => {
    const ethereum = makeAdapter()
    const base = makeAdapter({ simulate: async () => makeSimulation(makeTransfer(), { chain: 'base' }) })
    const multi = createMultiChainAdapter({ ethereum, base })

    await multi.prepare(makeTransfer(), context)
    expect((await multi.simulate(onEthereum, context)).chain).toBe('ethereum')
    expect(ethereum.prepare).toHaveBeenCalledOnce()
    expect(base.prepare).not.toHaveBeenCalled()

    expect((await multi.simulate(onBase, context)).chain).toBe('base')
    await multi.send({ raw: '0x', hash: '0x' }, { chain: 'base', rpcUrl: '', mevProtection: 'none' })
    expect(base.send).toHaveBeenCalledOnce()
    expect(ethereum.send).not.toHaveBeenCalled()
  })

  it('throws a descriptive error when no adapter is registered for the chain', async () => {
    const multi = createMultiChainAdapter({ ethereum: makeAdapter() })
    await expect(multi.simulate(onBase, context)).rejects.toThrow(/base.*ethereum/)
    expect(multi.supportsMevProtection?.('flashbots', 'base')).toBe(false)
  })
})
