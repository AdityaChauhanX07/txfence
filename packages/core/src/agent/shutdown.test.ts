import { describe, expect, it } from 'vitest'
import { makeOptions, makeTransfer } from '../testing/fixtures.js'
import { createAgent } from './create.js'

const makeAgent = () => createAgent(makeOptions())

// ── agent health ──────────────────────────────────────────────────────────────

describe('agent health', () => {
  it('returns healthy status before shutdown', () => {
    const agent = makeAgent()
    const h = agent.health()
    expect(h.status).toBe('healthy')
    expect(h.inFlight).toBe(0)
    expect(h.uptime).toBeGreaterThanOrEqual(0)
  })

  it('returns shutting_down after shutdown is called', () => {
    const agent = makeAgent()
    agent.shutdown(0)
    expect(agent.health().status).toBe('shutting_down')
    expect(agent.isShuttingDown()).toBe(true)
  })

  it('uptime increases over time', async () => {
    const agent = makeAgent()
    const h1 = agent.health()
    await new Promise(resolve => setTimeout(resolve, 10))
    const h2 = agent.health()
    expect(h2.uptime).toBeGreaterThan(h1.uptime)
  })
})

// ── agent shutdown ────────────────────────────────────────────────────────────

describe('agent shutdown', () => {
  it('returns shutdown result with completed count', async () => {
    const agent = makeAgent()
    await agent.submit(makeTransfer())
    const result = await agent.shutdown(1000)
    expect(result.completed).toBe(1)
    expect(result.abandoned).toBe(0)
  })

  it('rejects new submissions after shutdown', async () => {
    const agent = makeAgent()
    await agent.shutdown(0)
    await expect(
      agent.submit(makeTransfer()),
    ).rejects.toThrow('shutting down')
  })

  it('isShuttingDown returns false before shutdown', () => {
    const agent = makeAgent()
    expect(agent.isShuttingDown()).toBe(false)
  })

  it('isShuttingDown returns true after shutdown called', async () => {
    const agent = makeAgent()
    const shutdownPromise = agent.shutdown(100)
    expect(agent.isShuttingDown()).toBe(true)
    await shutdownPromise
  })

  it('shutdown resolves even with no in-flight submissions', async () => {
    const agent = makeAgent()
    const result = await agent.shutdown(1000)
    expect(result.completed).toBe(0)
    expect(result.abandoned).toBe(0)
  })

  it('tracks completed count across multiple submissions', async () => {
    const agent = makeAgent()
    await agent.submit(makeTransfer())
    await agent.submit(makeTransfer())
    await agent.submit(makeTransfer())
    const result = await agent.shutdown(1000)
    expect(result.completed).toBe(3)
  })
})

// ── agent isShuttingDown ──────────────────────────────────────────────────────

describe('agent isShuttingDown', () => {
  it('returns false initially', () => {
    const agent = makeAgent()
    expect(agent.isShuttingDown()).toBe(false)
  })
})
