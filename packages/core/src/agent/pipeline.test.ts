import { describe, expect, it, vi } from 'vitest'
import {
  failedSimulation, FRIEND, HASH, makeAdapter, makeCall, makeEffects, makeOptions, makePolicy, makeSimulation, makeSwap,
  makeTransaction, makeTransfer, OWNER, ROUTER, STRANGER, USDC, usdc,
} from '../testing/fixtures.js'
import type { Policy } from '../types/policy.js'
import type { ExecutionResult } from '../types/receipt.js'
import type { MeasuredEffects } from '../types/simulation.js'
import { createMemoryCapLockProvider } from '../caps/memory.js'
import { createMemoryReceiptStore } from '../storage/memory.js'
import { createMemoryApprovalProvider } from '../approval/memory.js'
import { NonceChangedError } from './adapter.js'
import type { ChainAdapter } from './adapter.js'
import { runPipeline } from './pipeline.js'

const reasonOf = (result: ExecutionResult) =>
  result.status === 'policy_rejected' ? result.evaluation.rejectionReason : result.status

const submit = (action = makeSwap(), overrides: Parameters<typeof makeOptions>[0] = {}) =>
  runPipeline(action, makeOptions(overrides))

// ── policy rejection before simulation ───────────────────────────────────────

describe('runPipeline: policy rejection before simulation', () => {
  it.each([
    ['chain is not in policy chains', makeSwap(undefined, { chain: 'optimism' }), 'chain_not_allowed'],
    ['contract is not on allowlist', makeSwap(undefined, { via: STRANGER }), 'contract_not_allowed'],
    ['spend exceeds cap', makeSwap(usdc(600n)), 'spend_exceeds_cap'],
    ['slippage is not declared', makeSwap(undefined, { maxSlippage: 0 }), 'slippage_not_declared'],
  ])('returns policy_rejected when %s', async (_name, action, reason) => {
    const adapter = makeAdapter()
    const result = await submit(action, { adapters: { ethereum: adapter } })
    expect(reasonOf(result)).toBe(reason)
    expect(adapter.prepare).not.toHaveBeenCalled()
  })
})

// ── simulation ────────────────────────────────────────────────────────────────

describe('runPipeline: simulation', () => {
  it('returns simulation_failed when adapter returns a failing simulation', async () => {
    const adapter = makeAdapter({ simulate: async () => failedSimulation(makeSwap()) })
    expect((await submit(makeSwap(), { adapters: { ethereum: adapter } })).status).toBe('simulation_failed')
    expect(adapter.sign).not.toHaveBeenCalled()
  })

  it('returns simulation_failed when the transaction cannot be prepared or the adapter throws', async () => {
    const failing = [
      makeAdapter({ prepare: async () => ({ ok: false, failure: { kind: 'reverted', message: 'no' } }) }),
      makeAdapter({ prepare: () => Promise.reject(new Error('connection refused')) }),
      makeAdapter({ simulate: () => Promise.reject(new Error('connection refused')) }),
    ]
    for (const adapter of failing) {
      expect((await submit(makeSwap(), { adapters: { ethereum: adapter } })).status).toBe('simulation_failed')
      expect(adapter.sign).not.toHaveBeenCalled()
    }
  })

  it('returns policy_rejected when no adapter is configured for the chain', async () => {
    expect((await submit(makeSwap(), { adapters: {} })).status).toBe('policy_rejected')
  })

  it('sends when adapter returns a passing simulation', async () => {
    expect((await submit()).status).toBe('success')
  })

  it('simulates, signs and sends the same transaction with the correct rpcUrl', async () => {
    const adapter = makeAdapter()
    await submit(makeSwap(), { adapters: { ethereum: adapter } })
    const prepared = await adapter.prepare.mock.results[0]!.value
    const tx = { ...makeTransaction(makeSwap()), nonce: prepared.transaction.nonce }
    expect(adapter.simulate).toHaveBeenCalledWith(tx, expect.objectContaining({ rpcUrl: 'http://mock', from: OWNER }))
    expect(adapter.sign.mock.calls[0]![0]).toEqual(adapter.simulate.mock.calls[0]![0])
    expect(adapter.send).toHaveBeenCalledWith({ raw: '0x02', hash: HASH }, { chain: 'ethereum', rpcUrl: 'http://mock', mevProtection: 'none' })
  })
})

// ── the measured effect ──────────────────────────────────────────────────────

describe('runPipeline: the measured effect decides', () => {
  const withEffects = (action = makeSwap(), effects: object) => makeAdapter({
    simulate: async () => makeSimulation(action, { effects: { ...makeEffects(action), ...effects } }),
  })

  it.each([
    ['takes more than declared', { balanceChanges: [{ token: USDC, change: -101n, reported: -101n }, { token: 'native', change: 1n, reported: 1n }] }, 'undeclared_spend'],
    ['takes another token', { balanceChanges: [{ token: USDC, change: -100n, reported: -100n }, { token: 'native', change: -1n, reported: -1n }] }, 'undeclared_spend'],
    ['gives nothing back', { balanceChanges: [{ token: USDC, change: -100n, reported: -100n }] }, 'swap_output_missing'],
    ['gives an allowance to a stranger', { allowances: [{ token: USDC, spender: STRANGER, amount: 1n }] }, 'recipient_not_allowed'],
    ['moves an unknown asset', { ownerEvents: [{ contract: STRANGER, kind: 'transfer', shape: 'fungible' }] }, 'unlisted_asset_moved'],
    ['approves everything in a collection', { ownerEvents: [{ contract: STRANGER, kind: 'approval_for_all', shape: 'nft' }] }, 'unlisted_asset_moved'],
    ['emits events that cannot be read', { ownerEvents: [{ contract: USDC, kind: 'transfer', shape: 'unreadable' }] }, 'effect_not_measurable'],
  ])('refuses a swap that %s', async (_name, effects, reason) => {
    const adapter = withEffects(makeSwap(), effects)
    expect(reasonOf(await submit(makeSwap(), { adapters: { ethereum: adapter } }))).toBe(reason)
    expect(adapter.sign).not.toHaveBeenCalled()
  })

  it('refuses when the effect is missing, also when requireSimulation is false', async () => {
    const { effects: _, ...unmeasured } = makeSimulation(makeSwap())
    for (const requireSimulation of [true, false]) {
      const adapter = makeAdapter({ simulate: async () => unmeasured })
      const result = await submit(makeSwap(), { adapters: { ethereum: adapter }, policy: makePolicy({ requireSimulation }) })
      expect(reasonOf(result)).toBe('effect_not_measurable')
      expect(adapter.sign).not.toHaveBeenCalled()
    }
  })

  it('refuses a transaction that is not what the action asked for', async () => {
    const adapter = makeAdapter({
      prepare: async () => ({ ok: true, transaction: { ...makeTransaction(makeTransfer()), value: 5n } }),
      simulate: async () => makeSimulation(makeTransfer()),
    })
    expect(reasonOf(await submit(makeTransfer() as never, { adapters: { ethereum: adapter } }))).toBe('transaction_mismatch')
  })
})

// ── human approval threshold ──────────────────────────────────────────────────

describe('runPipeline: human approval threshold', () => {
  const policy = makePolicy({ maxSpendPerTx: [usdc(50_000n)], humanApprovalTimeoutMs: 1000 })

  it('refuses when spend exceeds humanApprovalThreshold and nobody can be asked', async () => {
    expect(reasonOf(await submit(makeSwap(usdc(20_000n)), { policy }))).toBe('approval_provider_missing')
  })

  it('asks for every token without a threshold', async () => {
    const result = await submit(makeSwap(usdc(1n)), { policy: makePolicy({ humanApprovalThreshold: [] }) })
    expect(reasonOf(result)).toBe('approval_provider_missing')
  })
})

// ── outcomes ─────────────────────────────────────────────────────────────────

describe('runPipeline: nothing is reported as failed after it was sent', () => {
  const cap = { capId: 'daily', absoluteCap: { token: 'USDC', maxAmount: 1000n } }
  const run = async (adapter: ReturnType<typeof makeAdapter>, overrides: Parameters<typeof makeOptions>[0] = {}) => {
    const capLockProvider = createMemoryCapLockProvider([cap])
    const result = await submit(makeSwap(), {
      adapters: { ethereum: adapter }, policy: makePolicy({ capLocks: [cap] }), capLockProvider, ...overrides,
    })
    return { result, remaining: (await capLockProvider.inspect('daily')).absoluteCap?.remaining }
  }

  it('returns execution_failed and frees the cap when signing fails', async () => {
    const { result, remaining } = await run(makeAdapter({ sign: () => Promise.reject(new Error('network timeout')) }))
    expect(result).toMatchObject({ status: 'execution_failed', reason: { code: 'signing_failed', message: expect.stringContaining('network timeout') } })
    expect(remaining).toBe(1000n)
  })

  it('returns nonce_changed when the wallet sent something else', async () => {
    const { result, remaining } = await run(makeAdapter({ sign: () => Promise.reject(new NonceChangedError()) }))
    expect(result).toMatchObject({ status: 'execution_failed', reason: { code: 'nonce_changed' } })
    expect(remaining).toBe(1000n)
  })

  it.each<[string, Partial<ChainAdapter>]>([
    ['send_failed', { send: () => Promise.reject(new Error('busy')) }],
    ['not_confirmed', { confirm: () => Promise.reject(new Error('timeout')) }],
  ])('returns unknown with %s and keeps the cap', async (code, overrides) => {
    const { result, remaining } = await run(makeAdapter(overrides))
    expect(result).toMatchObject({ status: 'unknown', txHash: HASH, reason: { code }, heldCapLocks: [{ capId: 'daily' }] })
    expect(remaining).toBe(900n)
  })

  it('returns reverted and frees the cap', async () => {
    const { result, remaining } = await run(makeAdapter({
      confirm: async () => ({ status: 'reverted', blockNumber: 5, gasUsed: 1n }),
    }))
    expect(result).toMatchObject({ status: 'reverted', txHash: HASH, blockNumber: 5 })
    expect(remaining).toBe(1000n)
  })

  it('returns unknown when the receipt or the audit log cannot be saved', async () => {
    const receiptStore = { ...createMemoryReceiptStore(), save: () => Promise.reject(new Error('disk full')) }
    expect((await run(makeAdapter(), { receiptStore })).result).toMatchObject({ status: 'unknown', reason: { code: 'receipt_not_saved' } })
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const auditLog = { record: () => Promise.reject(new Error('disk full')) }
    expect((await run(makeAdapter(), { auditLog })).result).toMatchObject({ status: 'unknown', reason: { code: 'not_logged' } })
    error.mockRestore()
  })

  it('is not affected by a notification that fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { result } = await run(makeAdapter(), { notificationProvider: { notify: () => { throw new Error('offline') } } })
    await vi.waitFor(() => expect(error).toHaveBeenCalled())
    expect(result.status).toBe('success')
    error.mockRestore()
  })

  it('counts an allowance against the cap', async () => {
    const adapter = makeAdapter()
    const capLockProvider = createMemoryCapLockProvider([cap])
    const policy = makePolicy({
      capLocks: [cap], allowedContracts: [{ address: USDC, chain: 'ethereum' }],
    })
    await runPipeline(makeCall({ contract: USDC, method: 'approve(address,uint256)', args: [FRIEND, 300n] }), makeOptions({
      policy, capLockProvider, adapters: { ethereum: adapter },
    }))
    expect((await capLockProvider.inspect('daily')).absoluteCap?.remaining).toBe(700n)
  })
})

// ── checking again before signing ─────────────────────────────────────────────

describe('runPipeline: a check that is no longer fresh', () => {
  // `later` is what every check after the first one measures.
  const setup = (later: Partial<MeasuredEffects> = {}, overrides: Partial<ChainAdapter> = {}) => {
    let checks = 0
    const action = makeCall({ spend: [usdc(300n)] })
    const back = { token: 'native', change: 1n, reported: 1n }
    const take = (amount: bigint) => ({ token: USDC, change: -amount, reported: -amount })
    const adapter = makeAdapter({
      simulate: async transaction => makeSimulation(action, {
        transaction,
        effects: { ...makeEffects(action), balanceChanges: [take(100n), back], ...(checks++ > 0 ? later : {}) },
      }),
      ...overrides,
    })
    const approvalProvider = createMemoryApprovalProvider()
    const submitWith = (policy: Partial<Policy> = {}) => runPipeline(action, makeOptions({
      adapters: { ethereum: adapter }, approvalProvider,
      policy: makePolicy({ humanApprovalThreshold: [usdc(50n)], ...policy }),
    }))
    const agree = async () => {
      await vi.waitFor(() => expect(approvalProvider.pending()).toHaveLength(1))
      approvalProvider.decide(approvalProvider.pending()[0]!.token, 'approved')
    }
    return { adapter, approvalProvider, submitWith, agree, back, take }
  }

  it('measures again after an approval, and signs that transaction', async () => {
    const { adapter, submitWith, agree } = setup()
    const running = submitWith()
    await agree()
    expect((await running).status).toBe('success')
    expect(adapter.simulate).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['takes more', (s: ReturnType<typeof setup>) => ({ balanceChanges: [s.take(101n), s.back] })],
    ['takes another token', (s: ReturnType<typeof setup>) => ({ balanceChanges: [s.take(100n), { token: 'native', change: -1n, reported: -1n }] })],
    ['brings nothing back', (s: ReturnType<typeof setup>) => ({ balanceChanges: [s.take(100n)] })],
  ])('refuses when it now %s than was approved', async (_, change) => {
    const { adapter, submitWith, agree } = setup(change(setup()))
    const running = submitWith()
    await agree()
    const result = await running
    expect(result.status).toBe('policy_rejected')
    expect(adapter.sign).not.toHaveBeenCalled()
  })

  it('prepares the transaction again when the nonce has changed', async () => {
    let signatures = 0
    const { adapter, submitWith } = setup({}, {
      sign: async () => {
        if (signatures++ === 0) throw new NonceChangedError()
        return { raw: '0x02', hash: HASH }
      },
    })
    expect((await submitWith({ humanApprovalThreshold: [usdc(1000n)] })).status).toBe('success')
    expect(adapter.prepare).toHaveBeenCalledTimes(2)
  })

  it('asks a person when only the second check gives a reason to', async () => {
    let signatures = 0
    const { back: _, take } = setup()
    const { submitWith, agree, approvalProvider } = setup({ balanceChanges: [take(100n)] }, {
      sign: async () => {
        if (signatures++ === 0) throw new NonceChangedError()
        return { raw: '0x02', hash: HASH }
      },
    })
    const running = submitWith({ humanApprovalThreshold: [usdc(1000n)] })
    await vi.waitFor(() => expect(approvalProvider.pending()).toHaveLength(1))
    expect(approvalProvider.pending()[0]!.reasons.join()).toContain('brings nothing back')
    await agree()
    expect((await running).status).toBe('success')
  })

  it('returns simulation_stale when even a new check is too old', async () => {
    const { submitWith } = setup({}, {
      simulate: async transaction => {
        await new Promise(resolve => setTimeout(resolve, 30))
        return makeSimulation(makeCall({ spend: [usdc(100n)] }), { transaction })
      },
    })
    const result = await submitWith({
      humanApprovalThreshold: [usdc(1000n)], simulationStalenessMs: 20,
      allowedContracts: [{ address: ROUTER, chain: 'ethereum', allowPaymentsWithoutReturn: true }],
    })
    expect(result.status).toBe('simulation_stale')
    if (result.status === 'simulation_stale') expect(result.stalenessMs).toBeGreaterThanOrEqual(20)
  })
})
