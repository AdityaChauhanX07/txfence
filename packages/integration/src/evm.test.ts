import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createMemoryApprovalProvider, createMemoryCapLockProvider } from '@txfence/core'
import type { SwapAction } from '@txfence/core'
import { createEvmAdapter } from '@txfence/evm'
import { AGENT, FRIEND, eth, startTestChain } from './support/chain.js'
import type { TestChain } from './support/chain.js'
import { expectRejected, expectStatus, testAgent } from './support/agent.js'
import type { Setup } from './support/agent.js'
import { transferEth } from './support/actions.js'

let chain: TestChain
beforeAll(async () => { chain = await startTestChain() })
afterAll(async () => { await chain.stop() })

const ethSetup: Setup = { limits: { ETH: '10' }, recipients: [FRIEND] }
const swapEth = (extra: Partial<SwapAction> = {}): SwapAction => ({
  kind: 'swap', chain: 'ethereum', from: { token: 'ETH', amount: eth('0.01'), decimals: 18 },
  to: 'USDC', via: chain.router, maxSlippage: 50, calldata: '0x00000000', ...extra,
})

describe('policy checks', () => {
  it('rejects when slippage is not declared', async () => {
    expectRejected(await testAgent(chain, { ...ethSetup, contracts: [chain.router] }).submit(swapEth({ maxSlippage: 0 })), 'slippage_not_declared')
  })

  it('rejects when contract is not on allowlist', async () => {
    expectRejected(await testAgent(chain, ethSetup).submit(swapEth()), 'contract_not_allowed')
  })

  it('rejects when spend exceeds cap', async () => {
    expectRejected(await testAgent(chain, ethSetup).submit(transferEth('10.1', FRIEND)), 'spend_exceeds_cap')
  })

  it('rejects when gas buffer is below policy minimum', async () => {
    const evm = createEvmAdapter()
    const adapter = {
      ...evm,
      simulate: async (...args: Parameters<typeof evm.simulate>) => ({ ...await evm.simulate(...args), gasBufferApplied: 0.5 }),
    }
    expectRejected(await testAgent(chain, { ...ethSetup, adapter }).submit(transferEth('0.1', FRIEND)), 'gas_buffer_insufficient')
  })

  it('rejects when contract entry has expired, also without a verifier', async () => {
    const contracts = [{ address: chain.router, chain: 'ethereum' as const, expiresAt: Date.now() - 1000 }]
    expectRejected(await testAgent(chain, { ...ethSetup, contracts }).submit(swapEth()), 'contract_entry_expired')
  })

  it('rejects when spend exceeds threshold and no approval provider is configured', async () => {
    expectRejected(await testAgent(chain, { ...ethSetup, approvals: { ETH: '0' } }).submit(transferEth('0.1', FRIEND)), 'approval_provider_missing')
  })
})

describe('approvals', () => {
  const decideFirst = async (decision: 'approved' | 'rejected') => {
    const approvalProvider = createMemoryApprovalProvider()
    const pending = testAgent(chain, {
      ...ethSetup, approvals: { ETH: '0' }, approvalProvider, policy: { humanApprovalTimeoutMs: 5000 },
    }).submit(transferEth('0.1', FRIEND))
    while (approvalProvider.pending().length === 0) await new Promise(resolve => setTimeout(resolve, 10))
    approvalProvider.decide(approvalProvider.pending()[0]!.token, decision)
    const result = await pending
    expect(approvalProvider.pending()).toHaveLength(0)
    return result
  }

  it('returns approval_rejected when a person says no', async () => {
    const sent = await chain.sentCount(AGENT)
    expectStatus(await decideFirst('rejected'), 'approval_rejected')
    expect(await chain.sentCount(AGENT)).toBe(sent)
  })

  it('sends the transaction when a person says yes', async () => {
    const before = await chain.ethBalance(FRIEND)
    expectStatus(await decideFirst('approved'), 'success')
    expect(await chain.ethBalance(FRIEND) - before).toBe(eth('0.1'))
  })
})

describe('sending', () => {
  it('shows what a transfer would do without sending it', async () => {
    const sent = await chain.sentCount(AGENT)
    const result = await testAgent(chain, ethSetup).dryRun(transferEth('1', FRIEND))
    expect(result.wouldProceed).toBe(true)
    expect(result.simulation).toMatchObject({ success: true, chain: 'ethereum', coverageLevel: 'measured' })
    expect(result.simulation?.gasEstimate).toBeGreaterThan(0n)
    expect(await chain.sentCount(AGENT)).toBe(sent)
  })

  it('executes a real ETH transfer', async () => {
    const { receipt } = expectStatus(await testAgent(chain, ethSetup).submit(transferEth('0.1', FRIEND)), 'success')
    expect(receipt.txHash).toMatch(/^0x[a-f0-9]{64}$/)
    expect(receipt.confirmedAtBlock).toBeGreaterThan(0)
    expect(receipt.gasUsed).toBeGreaterThan(0n)
    expect(receipt.policyEvaluation).toMatchObject({ passed: true, stage: 'measured' })
  })

  it('does not send when the wallet cannot pay', async () => {
    const result = await testAgent(chain, { ...ethSetup, limits: { ETH: '99999' } }).submit(transferEth('99998', FRIEND))
    expectStatus(result, 'simulation_failed')
  })

  it('cap lock blocks second concurrent transfer', async () => {
    const cap = { capId: 'test-cap', absoluteCap: { maxAmount: eth('0.15'), token: 'ETH' } }
    const agent = testAgent(chain, { ...ethSetup, policy: { capLocks: [cap] }, capLockProvider: createMemoryCapLockProvider([cap]) })
    const results = await Promise.all([agent.submit(transferEth('0.1', FRIEND)), agent.submit(transferEth('0.1', FRIEND))])
    expectRejected(results.find(r => r.status !== 'success')!, 'cap_lock_unavailable')
    expect(results.filter(r => r.status === 'success')).toHaveLength(1)
  })
})
