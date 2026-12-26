import type { Hex } from 'viem'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createMemoryApprovalProvider, createMemoryCapLockProvider, createMemoryEventStore } from '@txfence/core'
import type { MemoryApprovalProvider, TemporalRule } from '@txfence/core'
import { AGENT, FRIEND, startTestChain, usdc } from './support/chain.js'
import type { TestChain } from './support/chain.js'
import { expectRejected, expectStatus, testAgent } from './support/agent.js'
import type { Setup } from './support/agent.js'
import { call, transferUsdc } from './support/actions.js'
import { withRpcProxy } from './support/proxy.js'

// What happens while a payment waits, for its block or for a person.

let chain: TestChain
let shop: Hex
beforeAll(async () => {
  chain = await startTestChain()
  shop = await chain.deploy('TestShop')
  await chain.write('TestToken', chain.WBTC, 'mint', [shop, 1_000_000n])
  await chain.approveAsAgent(chain.USDC, shop, usdc('100000'))
})
afterEach(() => chain.mineEvery(0))
afterAll(() => chain.stop())

const HOUR = 3_600_000
const statuses = (results: Array<{ status: string }>): string[] => results.map(r => r.status).sort()
const paid = async (run: () => Promise<unknown>): Promise<bigint> => {
  const before = await chain.tokenBalance(chain.USDC, FRIEND)
  await run()
  return await chain.tokenBalance(chain.USDC, FRIEND) - before
}

describe('rules about recent spending, with slow blocks', () => {
  const atMost1000: TemporalRule = {
    predicate: { kind: 'spend_velocity', token: 'USDC', maxAmount: usdc('1000') + 1n, windowMs: HOUR },
    consequence: { kind: 'reject' },
  }

  it('counts payments that are still on their way', async () => {
    const agent = testAgent(chain, { recipients: [FRIEND], eventStore: createMemoryEventStore(), policy: { temporalRules: [atMost1000] } })
    await chain.mineEvery(2)
    const sum = await paid(async () => {
      const results = await Promise.all([1, 2, 3].map(() => agent.submit(transferUsdc('490', FRIEND))))
      expect(statuses(results)).toEqual(['policy_rejected', 'success', 'success'])
      expectRejected(results.find(r => r.status === 'policy_rejected')!, 'temporal_rule_triggered')
    })
    expect(sum).toBe(usdc('980'))
  })

  it('counts one that starts while another waits for its block', async () => {
    const agent = testAgent(chain, { recipients: [FRIEND], eventStore: createMemoryEventStore(), policy: { temporalRules: [atMost1000] } })
    await chain.mineEvery(2)
    const first = agent.submit(transferUsdc('600', FRIEND))
    await expect.poll(() => chain.rpc<Record<string, unknown>>('txpool_status').then(p => Number(p['pending']))).toBe(1)
    expectRejected(await agent.submit(transferUsdc('600', FRIEND)), 'temporal_rule_triggered')
    expectStatus(await first, 'success')
  })

  it('counts calls to a contract that are still on their way', async () => {
    const agent = testAgent(chain, {
      contracts: [chain.gate],
      eventStore: createMemoryEventStore(),
      policy: {
        temporalRules: [{
          predicate: { kind: 'contract_call_frequency', contractAddress: chain.gate, windowMs: HOUR, threshold: 2 },
          consequence: { kind: 'reject' },
        }],
      },
    })
    await chain.mineEvery(2)
    const results = await Promise.all([1, 2, 3].map(() => agent.submit(call(chain.gate, 'poke()', []))))
    expect(statuses(results)).toEqual(['policy_rejected', 'success', 'success'])
  })

  it('forgets a payment that was not sent', async () => {
    const approvals = createMemoryApprovalProvider()
    const agent = testAgent(chain, {
      recipients: [FRIEND], approvals: { USDC: '500' }, approvalProvider: approvals,
      eventStore: createMemoryEventStore(), policy: { temporalRules: [atMost1000] },
    })
    const waiting = agent.submit(transferUsdc('800', FRIEND))
    await expect.poll(() => approvals.pending().length).toBe(1)
    expectRejected(await agent.submit(transferUsdc('400', FRIEND)), 'temporal_rule_triggered')
    approvals.decide(approvals.pending()[0]!.token, 'rejected')
    expectStatus(await waiting, 'approval_rejected')
    expectStatus(await agent.submit(transferUsdc('400', FRIEND)), 'success')
  })
})

describe('a person who takes some time', () => {
  let approvals: MemoryApprovalProvider
  beforeEach(() => { approvals = createMemoryApprovalProvider() })
  const agentWith = (setup: Setup = {}) => testAgent(chain, {
    recipients: [FRIEND], approvals: { USDC: '100' }, approvalProvider: approvals, ...setup,
    policy: { humanApprovalTimeoutMs: 10_000, ...setup.policy },
  })
  const waits = () => expect.poll(() => approvals.pending().length).toBe(1)
  const agree = () => approvals.decide(approvals.pending()[0]!.token, 'approved')

  it('can approve after the agent sent something else', async () => {
    const agent = agentWith()
    const sum = await paid(async () => {
      const large = agent.submit(transferUsdc('500', FRIEND))
      await waits()
      expectStatus(await agent.submit(transferUsdc('5', FRIEND)), 'success')
      agree()
      expectStatus(await large, 'success')
    })
    expect(sum).toBe(usdc('505'))
  })

  it('can take longer than a simulation is fresh', async () => {
    const agent = agentWith({ policy: { simulationStalenessMs: 1000 } })
    const large = agent.submit(transferUsdc('500', FRIEND))
    await waits()
    await new Promise(resolve => setTimeout(resolve, 1500))
    agree()
    expectStatus(await large, 'success')
  })

  const buy = () => call(shop, 'buy(address,address)', [chain.USDC, chain.WBTC], {
    spend: [{ token: 'USDC', amount: usdc('900'), decimals: 6 }],
  })
  const caps = [{ capId: 'day', absoluteCap: { token: 'USDC', maxAmount: usdc('5000') } }]
  const buyWhile = async (change: () => Promise<void>, capLockProvider = createMemoryCapLockProvider(caps)) => {
    await chain.write('TestShop', shop, 'set', [usdc('300'), 10n])
    const agent = agentWith({ contracts: [shop], capLockProvider, policy: { capLocks: caps } })
    const running = agent.submit(buy())
    await waits()
    expect(approvals.pending()[0]!.spends).toEqual([{ token: 'USDC', amount: '300' }])
    await change()
    agree()
    return running
  }

  it('does not agree to more than was shown', async () => {
    const before = await chain.tokenBalance(chain.USDC, AGENT)
    const sent = await chain.sentCount(AGENT)
    const capLockProvider = createMemoryCapLockProvider(caps)
    const result = await buyWhile(() => chain.write('TestShop', shop, 'set', [usdc('450'), 10n]), capLockProvider)
    expectRejected(result, 'changed_since_check')
    expect(expectStatus(result, 'policy_rejected').evaluation.message).toMatch(/450 USDC.*300 USDC/)
    expect(await chain.tokenBalance(chain.USDC, AGENT)).toBe(before)
    expect(await chain.sentCount(AGENT)).toBe(sent)
    expect((await capLockProvider.inspect('day')).absoluteCap?.remaining).toBe(usdc('5000'))
  })

  it('does not agree to a call that brings nothing back any more', async () => {
    const before = await chain.tokenBalance(chain.USDC, AGENT)
    expectRejected(await buyWhile(() => chain.write('TestShop', shop, 'set', [usdc('300'), 0n])), 'changed_since_check')
    expect(await chain.tokenBalance(chain.USDC, AGENT)).toBe(before)
  })

  it('may get a lower price', async () => {
    const before = await chain.tokenBalance(chain.USDC, AGENT)
    expectStatus(await buyWhile(() => chain.write('TestShop', shop, 'set', [usdc('200'), 10n])), 'success')
    expect(before - await chain.tokenBalance(chain.USDC, AGENT)).toBe(usdc('200'))
  })
})

describe('a second payment while the first one waits for its block', () => {
  const twoPayments = async (rpcUrl: string, to: string, blockSeconds = 3) => {
    const agent = testAgent(chain, { recipients: [to], rpcUrl })
    await chain.mineEvery(blockSeconds)
    const first = agent.submit(transferUsdc('10', to))
    await expect.poll(() => chain.rpc<Record<string, unknown>>('txpool_status').then(p => Number(p['pending']))).toBe(1)
    const second = await agent.submit(transferUsdc('20', to)).finally(() => blockSeconds > 5 ? chain.mineEvery(1) : undefined)
    return { first: await first, second }
  }

  it('is sent as well', async () => {
    const { first, second } = await twoPayments(chain.rpcUrl, FRIEND)
    expectStatus(first, 'success')
    expectStatus(second, 'success')
  })

  // The first tokens an address gets need more gas than later ones. The node counts the
  // waiting payment when it estimates, and not when it simulates.
  it('is sent as well when the receiver never had this token', async () => {
    const newcomer = '0x1111111111111111111111111111111111111111'
    const { first, second } = await twoPayments(chain.rpcUrl, newcomer)
    expectStatus(first, 'success')
    expectStatus(second, 'success')
    expect(await chain.tokenBalance(chain.USDC, newcomer)).toBe(usdc('30'))
  })

  it('works for payments that start at the same moment', async () => {
    const agent = testAgent(chain, { recipients: [FRIEND] })
    await chain.mineEvery(2)
    const sum = await paid(async () => {
      const results = await Promise.all(['1', '2', '3', '4'].map(amount => agent.submit(transferUsdc(amount, FRIEND))))
      expect(statuses(results)).toEqual(['success', 'success', 'success', 'success'])
    })
    expect(sum).toBe(usdc('10'))
  })

  // Large endpoints consist of several nodes, and one may not know the first payment yet.
  const behind = async (howLong: number, test: (url: string) => Promise<void>) => {
    const old = { result: `0x${(await chain.sentCount(AGENT)).toString(16)}` }
    let asked = 0
    await withRpcProxy(chain.rpcUrl, ({ method }) =>
      method === 'eth_getTransactionCount' && asked++ < howLong ? old : undefined, test)
  }

  it('waits for an endpoint that does not know the first payment yet', async () => {
    await behind(5, async url => {
      const { first, second } = await twoPayments(url, FRIEND)
      expectStatus(first, 'success')
      expectStatus(second, 'success')
    })
  })

  it('waits for an endpoint that does not know yet that the first payment was mined', async () => {
    await behind(4, async rpcUrl => {
      const agent = testAgent(chain, { recipients: [FRIEND], rpcUrl })
      expectStatus(await agent.submit(transferUsdc('10', FRIEND)), 'success')
      expectStatus(await agent.submit(transferUsdc('20', FRIEND)), 'success')
    })
  })

  it('never replaces the first payment', async () => {
    await behind(Infinity, async url => {
      const sum = await paid(async () => {
        const { first, second } = await twoPayments(url, FRIEND, 20)
        expectStatus(first, 'success')
        expect(expectStatus(second, 'execution_failed').reason.code).toBe('nonce_changed')
      })
      expect(sum).toBe(usdc('10'))
    })
  })

  it('says so when the endpoint cannot simulate it, and does not call it reverted', async () => {
    // Behaves like an endpoint that always insists on the nonce of the latest block.
    let measured = 0
    const refuse = ({ method }: { method: string }) =>
      method === 'eth_simulateV1' && measured++ > 0 ? { error: { code: -38011, message: 'nonce too high' } } : undefined
    await withRpcProxy(chain.rpcUrl, refuse, async url => {
      const { first, second } = await twoPayments(url, FRIEND)
      expectStatus(first, 'success')
      const { message } = expectStatus(second, 'policy_rejected').evaluation
      expectRejected(second, 'effect_not_measurable')
      expect(message).toMatch(/waits for its block/)
      expect(message).not.toMatch(/revert/)
    })
  })
})
