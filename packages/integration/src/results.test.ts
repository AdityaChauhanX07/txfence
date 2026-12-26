import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  createMemoryApprovalProvider,
  createMemoryCapLockProvider,
  createMemoryEventStore,
  createMemoryReceiptStore,
  policyAnd,
  policyLeaf,
  policyOr,
} from '@txfence/core'
import type { NotificationEvent, Policy, StepExecutionResult } from '@txfence/core'
import { AGENT, FRIEND, startTestChain, usdc } from './support/chain.js'
import type { TestChain } from './support/chain.js'
import { adapterWithSurprise, buildPolicy, expectRejected, expectStatus, testAgent } from './support/agent.js'
import type { Setup } from './support/agent.js'
import { call, transferUsdc } from './support/actions.js'

let chain: TestChain
beforeAll(async () => {
  chain = await startTestChain()
  await chain.approveAsAgent(chain.USDC, chain.gate, usdc('100000'))
})
afterAll(async () => { await chain.stop() })

const HASH = /^0x[0-9a-f]{64}$/
const cap = (amount: string) => ({ capId: 'daily', absoluteCap: { token: 'USDC', maxAmount: usdc(amount) } })
const waitFor = async (check: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 200; i++) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error('condition was not reached')
}

describe('results after sending (C4, C5)', () => {
  // A payment that a person approves, with something that happens before they do.
  const payThroughGate = async (setup: Setup, beforeApproval: () => Promise<void>) => {
    await chain.write('TestGate', chain.gate, 'setClosed', [false])
    const approvals = createMemoryApprovalProvider()
    const pending = testAgent(chain, {
      approvals: { USDC: '1' }, contracts: [chain.gate], recipients: [FRIEND], approvalProvider: approvals,
      policy: { humanApprovalTimeoutMs: 10_000 }, ...setup,
    }).submit(call(chain.gate, 'pay(address,address,uint256)', [chain.USDC, FRIEND, usdc('500')], {
      spend: [{ token: 'USDC', amount: usdc('500'), decimals: 6 }],
    }))
    await waitFor(() => approvals.pending().length === 1)
    await beforeApproval()
    approvals.decide(approvals.pending()[0]!.token, 'approved')
    const result = await pending
    await chain.write('TestGate', chain.gate, 'setClosed', [false])
    return result
  }

  it('C4: a transaction that reverts on chain is reported as reverted, with its hash', async () => {
    const result = await payThroughGate(
      { adapter: adapterWithSurprise(() => chain.write('TestGate', chain.gate, 'setClosed', [true])) }, async () => undefined)
    expect(expectStatus(result, 'reverted').txHash).toMatch(HASH)
  })

  it('a transaction that would revert after the approval is not sent at all', async () => {
    const sent = await chain.sentCount(AGENT)
    const result = await payThroughGate({}, () => chain.write('TestGate', chain.gate, 'setClosed', [true]))
    expect(expectStatus(result, 'simulation_failed').simulation.failure?.message).toBe('gate is closed')
    expect(await chain.sentCount(AGENT)).toBe(sent)
  })

  it('C5: a payment that was mined is never reported as failed', async () => {
    const capLockProvider = createMemoryCapLockProvider([cap('1000')])
    const before = await chain.tokenBalance(chain.USDC, FRIEND)
    const result = await testAgent(chain, {
      recipients: [FRIEND], policy: { capLocks: [cap('1000')] }, capLockProvider,
      receiptStore: { ...createMemoryReceiptStore(), save: () => Promise.reject(new Error('disk full')) },
    }).submit(transferUsdc('600', FRIEND))
    expect(await chain.tokenBalance(chain.USDC, FRIEND) - before).toBe(usdc('600'))
    expect(expectStatus(result, 'unknown').txHash).toMatch(HASH)
    expect((await capLockProvider.inspect('daily')).absoluteCap?.remaining).toBe(usdc('400'))
  })
})

describe('policy result (C8)', () => {
  it('C8: a composite policy that fails is never executed', async () => {
    const strict = buildPolicy(chain, { recipients: [FRIEND] })
    const other = buildPolicy(chain, { limits: { USDC: '1' }, recipients: [FRIEND] })
    const sent = await chain.sentCount(AGENT)
    const and = await testAgent(chain, {
      recipients: [FRIEND], policy: { requireSimulation: false },
      policyNode: policyAnd([policyLeaf(strict), policyLeaf(other)]),
    }).submit(transferUsdc('5', FRIEND))
    expectRejected(and, 'spend_exceeds_cap')
    const or = await testAgent(chain, {
      recipients: [FRIEND], policy: { requireSimulation: false },
      policyNode: policyOr([policyLeaf(other), policyLeaf({ ...strict, chains: ['base'] })]),
    }).submit(transferUsdc('5', FRIEND))
    expectRejected(or, 'spend_exceeds_cap')
    expect(await chain.sentCount(AGENT)).toBe(sent)
  })

  it('C8: AND and OR policies that pass are executed', async () => {
    const strict = buildPolicy(chain, { recipients: [FRIEND] })
    const other = buildPolicy(chain, { limits: { USDC: '1' }, recipients: [FRIEND] })
    for (const policyNode of [policyAnd([policyLeaf(strict), policyLeaf(strict)]), policyOr([policyLeaf(other), policyLeaf(strict)])]) {
      const result = await testAgent(chain, { recipients: [FRIEND], policyNode }).submit(transferUsdc('5', FRIEND))
      expectStatus(result, 'success')
    }
  })
})

describe('intents (H4, H5)', () => {
  const expectStepRejected = (step: StepExecutionResult | undefined, reason: string) => {
    if (step?.status !== 'failed') throw new Error(`the step is ${step?.status}, not failed`)
    expectRejected(step.result, reason)
  }
  const intent = { id: 'pay', steps: [{ id: 'one', action: transferUsdc('5', FRIEND) }] }

  it('H4: an intent works when requireSimulation is true', async () => {
    const result = await testAgent(chain, { recipients: [FRIEND] }).executeIntent(intent)
    expect(result.status).toBe('completed')
  })

  it('H5: an intent is held to the composite policy', async () => {
    const node = policyAnd([policyLeaf(buildPolicy(chain, { limits: { USDC: '1' }, recipients: [FRIEND] }))])
    const result = await testAgent(chain, {
      recipients: [FRIEND], policyNode: node, policy: { requireSimulation: false },
    }).executeIntent(intent)
    expectStepRejected(result.stepResults[0], 'spend_exceeds_cap')
  })

  it('H5: an intent is held to temporal rules', async () => {
    const eventStore = createMemoryEventStore()
    const agent = testAgent(chain, {
      recipients: [FRIEND], eventStore,
      policy: {
        requireSimulation: false,
        temporalRules: [{
          predicate: { kind: 'spend_velocity', windowMs: 60_000, maxAmount: usdc('8'), token: 'USDC' },
          consequence: { kind: 'reject' },
        }],
      },
    })
    const result = await agent.executeIntent({
      id: 'two', steps: [
        { id: 'one', action: transferUsdc('5', FRIEND) },
        { id: 'two', action: transferUsdc('5', FRIEND) },
      ],
    })
    expect(result.completedStepIds).toEqual(['one'])
  })

  it('H5: an intent is held to contract verification', async () => {
    const result = await testAgent(chain, {
      contracts: [{ address: chain.gate, chain: 'ethereum', bytecodeHash: '0x' + '00'.repeat(32) }],
      policy: { requireSimulation: false },
      metadataVerifier: { verifyContract: async () => ({ verified: false, reason: 'bytecode_hash_mismatch' }) },
    }).executeIntent({ id: 'poke', steps: [{ id: 'one', action: call(chain.gate, 'poke()', []) }] })
    expectStepRejected(result.stepResults[0], 'bytecode_hash_mismatch')
  })
})

describe('cap locks (H6)', () => {
  const setup = (decision: 'approved' | 'rejected' | undefined, policy: object = {}) => {
    const capLockProvider = createMemoryCapLockProvider([cap('1000')])
    const approvalProvider = createMemoryApprovalProvider()
    const agent = testAgent(chain, {
      approvals: { USDC: '100' }, recipients: [FRIEND], capLockProvider, approvalProvider,
      policy: { capLocks: [cap('1000')], humanApprovalTimeoutMs: 1000, ...policy },
    })
    const remaining = async () => (await capLockProvider.inspect('daily')).absoluteCap?.remaining
    const run = async () => {
      const pending = agent.submit(transferUsdc('900', FRIEND))
      await waitFor(() => approvalProvider.pending().length === 1)
      expect(await remaining()).toBe(usdc('100'))
      if (decision !== undefined) approvalProvider.decide(approvalProvider.pending()[0]!.token, decision)
      return pending
    }
    return { run, remaining }
  }

  it('H6: an approval that times out gives the reserved amount back', async () => {
    const { run, remaining } = setup(undefined)
    expectStatus(await run(), 'approval_timeout')
    expect(await remaining()).toBe(usdc('1000'))
  })

  it('H6: an approval that is refused gives the reserved amount back', async () => {
    const { run, remaining } = setup('rejected')
    expectStatus(await run(), 'approval_rejected')
    expect(await remaining()).toBe(usdc('1000'))
  })

  it('H6: a stale simulation gives the reserved amount back', async () => {
    const { run, remaining } = setup('approved', { simulationStalenessMs: 1 })
    expectStatus(await run(), 'simulation_stale')
    expect(await remaining()).toBe(usdc('1000'))
  })
})

describe('temporal rules (H8)', () => {
  const rule = (kind: 'require_approval' | 'flag_for_review'): Partial<Policy> => ({
    temporalRules: [{
      label: 'fast spending',
      predicate: { kind: 'spend_velocity', windowMs: 60_000, maxAmount: usdc('1'), token: 'USDC' },
      consequence: { kind },
    }],
  })

  it('H8: require_approval asks a human', async () => {
    const approvalProvider = createMemoryApprovalProvider()
    const pending = testAgent(chain, {
      recipients: [FRIEND], approvalProvider, eventStore: createMemoryEventStore(), policy: rule('require_approval'),
    }).submit(transferUsdc('5', FRIEND))
    await waitFor(() => approvalProvider.pending().length === 1)
    approvalProvider.decide(approvalProvider.pending()[0]!.token, 'approved')
    expectStatus(await pending, 'success')
  })

  it('H8: flag_for_review is recorded and notified', async () => {
    const events: NotificationEvent[] = []
    const eventStore = createMemoryEventStore()
    const result = await testAgent(chain, {
      recipients: [FRIEND], eventStore, policy: rule('flag_for_review'),
      notificationProvider: { notify: async (e: NotificationEvent) => { events.push(e) } },
    }).submit(transferUsdc('5', FRIEND))
    expectStatus(result, 'success')
    expect(events.map(e => e.kind)).toContain('flagged_for_review')
    expect(eventStore.query()[0]).toMatchObject({ flags: ['fast spending'] })
  })
})

describe('protections that cannot be honoured (H9, H10)', () => {
  it('H9: mevProtection is used, or creating the agent fails', async () => {
    expect(() => testAgent(chain, { policy: { chains: ['base'], mevProtection: 'flashbots' } })).toThrow(/mevProtection/)

    let relayed = 0
    const relay = createServer((req, res) => {
      let body = ''
      req.on('data', part => { body += part })
      req.on('end', () => {
        relayed++
        void fetch(chain.rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
          .then(r => r.text()).then(text => res.end(text))
      })
    })
    await new Promise<void>(resolve => relay.listen(0, '127.0.0.1', () => resolve()))
    const url = `http://127.0.0.1:${(relay.address() as AddressInfo).port}`
    const result = await testAgent(chain, {
      recipients: [FRIEND], policy: { mevProtection: 'flashbots' }, mev: { flashbots: { rpcUrl: url } },
    }).submit(transferUsdc('5', FRIEND))
    relay.close()
    expectStatus(result, 'success')
    expect(relayed).toBe(1)
  })

  it.each<[string, Setup, RegExp]>([
    ['cap locks', { policy: { capLocks: [cap('1000')] } }, /capLockProvider/],
    ['temporal rules', { policy: { temporalRules: [{ predicate: { kind: 'consecutive_failures', count: 3 }, consequence: { kind: 'reject' } }] } }, /eventStore/],
    ['pinned bytecode', { contracts: [{ address: FRIEND, chain: 'ethereum', bytecodeHash: '0x' + '00'.repeat(32) }] }, /metadataVerifier/],
    ['owner checks', { contracts: [{ address: FRIEND, chain: 'ethereum', ownerAddress: FRIEND }] }, /metadataVerifier/],
    ['shared cap locks', { policy: { capLockMode: 'shared' } }, /capLockMode/],
  ])('H10: %s without a provider stop the agent from being created', (_name, setup, message) => {
    expect(() => testAgent(chain, setup)).toThrow(message)
  })
})
