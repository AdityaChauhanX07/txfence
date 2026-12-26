import { describe, expect, it, vi } from 'vitest'
import { runPipeline } from '../agent/pipeline.js'
import { approvalProviderContract } from '../contracts/index.js'
import { makeAdapter, makeOptions, makePolicy, makeTransaction, makeTransfer, usdc } from '../testing/fixtures.js'
import { createMemoryApprovalProvider } from './memory.js'
import { digestOfApproval } from './signature.js'
import type { ApprovalProvider, ApprovalRequest } from './types.js'

const makeRequest = (token: string, expiresIn = 60_000): ApprovalRequest => {
  const { from, to, digest } = makeTransaction(makeTransfer())
  return {
    token,
    digest,
    transaction: { chain: 'ethereum', from, to, value: '0', data: '0x' },
    spends: [], reasons: [],
    action: makeTransfer(),
    simulation: { gasEstimate: '21000', coverageLevel: 'measured', caveats: [] },
    policyContext: { maxSpendPerTx: [], humanApprovalThreshold: [] },
    requestedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + expiresIn).toISOString(),
  }
}

// ── createMemoryApprovalProvider ─────────────────────────────────────────────

describe('createMemoryApprovalProvider', () => {
  it('starts with no pending requests', () => {
    expect(createMemoryApprovalProvider().pending()).toHaveLength(0)
  })

  it('records a request via request()', async () => {
    const provider = createMemoryApprovalProvider()
    await provider.request(makeRequest('abc'))
    expect(provider.pending().map(r => r.token)).toEqual(['abc'])
  })

  it('returns null from poll before a decision is made', async () => {
    const provider = createMemoryApprovalProvider()
    await provider.request(makeRequest('abc'))
    expect(await provider.poll('abc')).toBeNull()
  })

  it.each(['approved', 'rejected'] as const)('returns %s after decide(), once', async decision => {
    const provider = createMemoryApprovalProvider()
    await provider.request(makeRequest('abc'))
    provider.decide('abc', decision)
    expect(provider.pending()).toHaveLength(0)
    expect(await provider.poll('abc')).toBe(decision)
    expect(await provider.poll('abc')).toBeNull()
  })

  it('ignores a decision without a request, after expiry, or a second one', async () => {
    const provider = createMemoryApprovalProvider()
    provider.decide('early', 'approved')
    await provider.request(makeRequest('early'))
    expect(await provider.poll('early')).toBeNull()

    await provider.request(makeRequest('late', -1))
    provider.decide('late', 'approved')
    expect(await provider.poll('late')).toBeNull()

    await provider.request(makeRequest('twice'))
    provider.decide('twice', 'rejected')
    provider.decide('twice', 'approved')
    expect(await provider.poll('twice')).toBe('rejected')
  })
})

// ── runPipeline with approval provider ───────────────────────────────────────

describe('runPipeline with approval provider', () => {
  const run = (approvalProvider?: ApprovalProvider, adapter = makeAdapter()) => runPipeline(makeTransfer(usdc(1000n)), makeOptions({
    policy: makePolicy({ maxSpendPerTx: [usdc(10_000n)], humanApprovalThreshold: [usdc(500n)], humanApprovalTimeoutMs: 1000 }),
    adapters: { ethereum: adapter },
    ...(approvalProvider !== undefined ? { approvalProvider } : {}),
  }))

  const decide = async (decision: 'approved' | 'rejected') => {
    const provider = createMemoryApprovalProvider()
    const adapter = makeAdapter()
    const pending = run(provider, adapter)
    await vi.waitFor(() => expect(provider.pending()).toHaveLength(1))
    const request = provider.pending()[0]!
    provider.decide(request.token, decision)
    return { result: await pending, request, adapter }
  }

  it('refuses when no provider is configured and spend exceeds threshold', async () => {
    const adapter = makeAdapter()
    const result = await run(undefined, adapter)
    expect(result).toMatchObject({ status: 'policy_rejected', evaluation: { rejectionReason: 'approval_provider_missing' } })
    expect(adapter.sign).not.toHaveBeenCalled()
  })

  it('shows a person the exact transaction and what it spends', async () => {
    const { request } = await decide('approved')
    const { from, to, data } = makeTransaction(makeTransfer(usdc(1000n)))
    expect(request).toMatchObject({
      digest: digestOfApproval(request),
      transaction: { chain: 'ethereum', from, to, value: '0', data },
      spends: [{ token: 'USDC', amount: '0.001' }],
      policyContext: { humanApprovalThreshold: [{ token: 'USDC', amount: '0.0005' }] },
    })
    expect(request.reasons[0]).toContain('more than the approval threshold')
  })

  it('sends when decision is approved', async () => {
    const { result, adapter } = await decide('approved')
    expect(result.status).toBe('success')
    expect(adapter.send).toHaveBeenCalledOnce()
  })

  it('returns approval_rejected when decision is rejected', async () => {
    const { result, adapter } = await decide('rejected')
    expect(result.status).toBe('approval_rejected')
    expect(adapter.sign).not.toHaveBeenCalled()
  })

  it('returns approval_timeout when timeout expires with no decision', async () => {
    const adapter = makeAdapter()
    expect((await run(createMemoryApprovalProvider(), adapter)).status).toBe('approval_timeout')
    expect(adapter.sign).not.toHaveBeenCalled()
  })

  it('returns approval_timeout, and never success, when polling keeps failing', async () => {
    const provider: ApprovalProvider = { pollIntervalMs: 10, request: async () => undefined, poll: () => Promise.reject(new Error('offline')) }
    expect((await run(provider)).status).toBe('approval_timeout')
  })
})

approvalProviderContract('createMemoryApprovalProvider: contract', () => createMemoryApprovalProvider())
