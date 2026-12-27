import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createCircuitBreaker } from './breaker.js'
import { wrapAdapterWithCircuitBreaker } from './wrap-adapter.js'
import type { ChainAdapter } from '../agent/adapter.js'
import { failedSimulation, makeAdapter, makeSimulation, makeTransaction, makeTransfer } from '../testing/fixtures.js'

const makeSuccessResult = () => makeSimulation(makeTransfer())
const makeRevertResult = () => failedSimulation(makeTransfer())
const testTransaction = makeTransaction(makeTransfer())
const context = { rpcUrl: 'http://rpc', from: testTransaction.from, tokens: [], gasBufferMultiplier: 1.2 }

describe('createCircuitBreaker', () => {
  it('starts in closed state', () => {
    const breaker = createCircuitBreaker()
    expect(breaker.state()).toBe('closed')
    expect(breaker.isOpen()).toBe(false)
  })

  it('opens after failureThreshold consecutive failures', () => {
    const breaker = createCircuitBreaker({ failureThreshold: 3 })
    breaker.recordFailure()
    breaker.recordFailure()
    expect(breaker.state()).toBe('closed')
    breaker.recordFailure()
    expect(breaker.state()).toBe('open')
    expect(breaker.isOpen()).toBe(true)
  })

  it('resets failure count on success in closed state', () => {
    const breaker = createCircuitBreaker({ failureThreshold: 3 })
    breaker.recordFailure()
    breaker.recordFailure()
    breaker.recordSuccess()
    breaker.recordFailure()
    breaker.recordFailure()
    expect(breaker.state()).toBe('closed')
    breaker.recordFailure()
    expect(breaker.state()).toBe('open')
  })

  it('transitions to half-open after timeoutMs elapses', () => {
    const breaker = createCircuitBreaker({ failureThreshold: 1, timeoutMs: 50 })
    breaker.recordFailure()
    expect(breaker.state()).toBe('open')
    return new Promise<void>(resolve => {
      setTimeout(() => {
        expect(breaker.state()).toBe('half-open')
        resolve()
      }, 60)
    })
  })

  it('closes from half-open after successThreshold successes', () => {
    const breaker = createCircuitBreaker({ failureThreshold: 1, successThreshold: 2, timeoutMs: 50 })
    breaker.recordFailure()
    return new Promise<void>(resolve => {
      setTimeout(() => {
        expect(breaker.state()).toBe('half-open')
        breaker.recordSuccess()
        expect(breaker.state()).toBe('half-open')
        breaker.recordSuccess()
        expect(breaker.state()).toBe('closed')
        resolve()
      }, 60)
    })
  })

  it('re-opens from half-open on failure', () => {
    const breaker = createCircuitBreaker({ failureThreshold: 1, timeoutMs: 50 })
    breaker.recordFailure()
    return new Promise<void>(resolve => {
      setTimeout(() => {
        expect(breaker.state()).toBe('half-open')
        breaker.recordFailure()
        expect(breaker.state()).toBe('open')
        resolve()
      }, 60)
    })
  })

  it('recordFailure is a no-op when already open', () => {
    const onStateChange = vi.fn()
    const breaker = createCircuitBreaker({ failureThreshold: 1, onStateChange })
    breaker.recordFailure()
    expect(breaker.state()).toBe('open')
    const callCount = onStateChange.mock.calls.length
    breaker.recordFailure()
    expect(onStateChange.mock.calls.length).toBe(callCount)
  })

  it('reset() transitions to closed from any state', () => {
    const breaker = createCircuitBreaker({ failureThreshold: 1 })
    breaker.recordFailure()
    expect(breaker.state()).toBe('open')
    breaker.reset()
    expect(breaker.state()).toBe('closed')
  })

  it('calls onStateChange with from/to on each transition', () => {
    const onStateChange = vi.fn()
    const breaker = createCircuitBreaker({ failureThreshold: 1, onStateChange })
    breaker.recordFailure()
    expect(onStateChange).toHaveBeenCalledWith('closed', 'open')
    breaker.reset()
    expect(onStateChange).toHaveBeenCalledWith('open', 'closed')
  })
})

describe('wrapAdapterWithCircuitBreaker', () => {
  const simulate = vi.fn<ChainAdapter['simulate']>()
  let adapter: ChainAdapter
  let breaker: ReturnType<typeof createCircuitBreaker>

  beforeEach(() => {
    simulate.mockReset()
    adapter = makeAdapter({ simulate })
    breaker = createCircuitBreaker({ failureThreshold: 2 })
  })

  it('passes through to adapter when breaker is closed', async () => {
    simulate.mockResolvedValue(makeSuccessResult())
    const wrapped = wrapAdapterWithCircuitBreaker(adapter, breaker, 'ethereum')
    const result = await wrapped.simulate(testTransaction, context)
    expect(result.success).toBe(true)
    expect(simulate).toHaveBeenCalledOnce()
  })

  it('returns failure immediately without calling adapter when breaker is open', async () => {
    breaker.recordFailure()
    breaker.recordFailure()
    expect(breaker.isOpen()).toBe(true)
    const wrapped = wrapAdapterWithCircuitBreaker(adapter, breaker, 'ethereum')
    const result = await wrapped.simulate(testTransaction, context)
    expect(result.success).toBe(false)
    expect(result.coverageLevel).toBe('none')
    expect(simulate).not.toHaveBeenCalled()
  })

  it('records success on successful simulation', async () => {
    simulate.mockResolvedValue(makeSuccessResult())
    const recordSuccess = vi.spyOn(breaker, 'recordSuccess')
    const wrapped = wrapAdapterWithCircuitBreaker(adapter, breaker, 'ethereum')
    await wrapped.simulate(testTransaction, context)
    expect(recordSuccess).toHaveBeenCalledOnce()
  })

  it('does not record failure when simulation returns wouldRevert (RPC worked)', async () => {
    simulate.mockResolvedValue(makeRevertResult())
    const recordFailure = vi.spyOn(breaker, 'recordFailure')
    const wrapped = wrapAdapterWithCircuitBreaker(adapter, breaker, 'ethereum')
    const result = await wrapped.simulate(testTransaction, context)
    expect(result.wouldRevert).toBe(true)
    expect(recordFailure).not.toHaveBeenCalled()
  })

  it('records failure and returns failed result when adapter throws', async () => {
    simulate.mockRejectedValue(new Error('RPC timeout'))
    const recordFailure = vi.spyOn(breaker, 'recordFailure')
    const wrapped = wrapAdapterWithCircuitBreaker(adapter, breaker, 'ethereum')
    const result = await wrapped.simulate(testTransaction, context)
    expect(result.success).toBe(false)
    expect(result.coverageLevel).toBe('none')
    expect(recordFailure).toHaveBeenCalledOnce()
  })

  it('opens the breaker after repeated adapter throws', async () => {
    simulate.mockRejectedValue(new Error('RPC down'))
    const wrapped = wrapAdapterWithCircuitBreaker(adapter, breaker, 'ethereum')
    await wrapped.simulate(testTransaction, context)
    await wrapped.simulate(testTransaction, context)
    expect(breaker.isOpen()).toBe(true)
    await wrapped.simulate(testTransaction, context)
    expect(simulate).toHaveBeenCalledTimes(2)
  })

  it('guards prepare too, and counts only endpoint failures', async () => {
    const prepare = vi.fn<ChainAdapter['prepare']>()
    const wrapped = wrapAdapterWithCircuitBreaker(makeAdapter({ prepare }), breaker, 'ethereum')
    prepare.mockResolvedValue({ ok: false, failure: { kind: 'reverted', message: 'no' } })
    for (let i = 0; i < 3; i++) await wrapped.prepare(makeTransfer(), context)
    expect(breaker.isOpen()).toBe(false)
    prepare.mockResolvedValue({ ok: false, failure: { kind: 'rpc_error', message: 'offline' } })
    for (let i = 0; i < 3; i++) await wrapped.prepare(makeTransfer(), context)
    expect(breaker.isOpen()).toBe(true)
    expect(prepare).toHaveBeenCalledTimes(5)
  })
})
