import type { Hex } from 'viem'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createMemoryApprovalProvider } from '@txfence/core'
import type { ContractEntry, TokenEntry } from '@txfence/core'
import { AGENT, ATTACKER, FRIEND, eth, startTestChain, usdc } from './support/chain.js'
import type { TestChain } from './support/chain.js'
import { expectRejected, expectStatus, testAgent } from './support/agent.js'
import type { Setup } from './support/agent.js'
import { call } from './support/actions.js'

let chain: TestChain
let hook: Hex
let coin: Hex
let quietCoin: Hex
let tokens: TokenEntry[]

const tokenAt = (symbol: string, address: string, decimals: number): TokenEntry => ({ symbol, chain: 'ethereum', address, decimals })
const spend = (token: string, amount: string) => ({ spend: [{ token, amount: eth(amount), decimals: 18 }] })
const freely = (address: string): ContractEntry => ({ address, chain: 'ethereum', allowPaymentsWithoutReturn: true })

beforeAll(async () => {
  chain = await startTestChain()
  hook = await chain.deploy('HookToken')
  coin = await chain.deploy('WrappedCoin', [false])
  quietCoin = await chain.deploy('WrappedCoin', [true])
  await chain.write('HookToken', hook, 'mint', [AGENT, eth('1000')])
  tokens = [
    tokenAt('ETH', 'native', 18), tokenAt('USDC', chain.USDC, 6), tokenAt('HOOK', hook, 18),
    tokenAt('WCOIN', coin, 18), tokenAt('QCOIN', quietCoin, 18),
  ]
})
afterAll(() => chain.stop())

const agentWith = (setup: Setup = {}) => testAgent(chain, {
  limits: { HOOK: '100', ETH: '10', WCOIN: '10', QCOIN: '10', USDC: '1000' },
  recipients: [FRIEND],
  contracts: [freely(hook), coin, quietCoin],
  ...setup,
  policy: { tokens, ...setup.policy },
})

describe('who receives a token is read from what the call does, not from its name', () => {
  let attackerHad: bigint
  beforeEach(async () => { attackerHad = await chain.tokenBalance(hook, ATTACKER) })

  it.each([
    ['transferAndCall(address,uint256,bytes)', [ATTACKER, eth('5'), '0x']],
    ['transferShares(address,uint256)', [ATTACKER, eth('5')]],
  ])('refuses %s to an address that is not allowed', async (method, args) => {
    const result = await agentWith().submit(call(hook, method, args, spend('HOOK', '5')))
    expectRejected(result, 'recipient_not_allowed')
    expect(expectStatus(result, 'policy_rejected').evaluation.message).toContain(ATTACKER.toLowerCase())
    expect(await chain.tokenBalance(hook, ATTACKER)).toBe(attackerHad)
  })

  it('sends the same calls to an allowed address', async () => {
    const before = await chain.tokenBalance(hook, FRIEND)
    const agent = agentWith()
    expectStatus(await agent.submit(call(hook, 'transferAndCall(address,uint256,bytes)', [FRIEND, eth('5'), '0x'], spend('HOOK', '5'))), 'success')
    expectStatus(await agent.submit(call(hook, 'transferShares(address,uint256)', [FRIEND, eth('2')], spend('HOOK', '2'))), 'success')
    expect(await chain.tokenBalance(hook, FRIEND) - before).toBe(eth('7'))
  })

  it('refuses tokens that leave without an event that says who gets them', async () => {
    const result = await agentWith({ recipients: 'any' }).submit(call(hook, 'moveQuietly(address,uint256)', [ATTACKER, eth('5')], spend('HOOK', '5')))
    expectRejected(result, 'recipient_not_allowed')
    expect(await chain.tokenBalance(hook, ATTACKER)).toBe(attackerHad)
  })
})

describe('burning', () => {
  it('refuses to destroy tokens for nothing, even when every address may receive', async () => {
    for (const recipients of [[FRIEND], 'any'] as const) {
      const before = await chain.tokenBalance(hook, AGENT)
      const result = await agentWith({ recipients: recipients === 'any' ? 'any' : [...recipients] })
        .submit(call(hook, 'burn(uint256)', [eth('5')], spend('HOOK', '5')))
      expectRejected(result, 'recipient_not_allowed')
      expect(await chain.tokenBalance(hook, AGENT)).toBe(before)
    }
  })

  it.each([['with a transfer event', () => coin, 'WCOIN'], ['without one, like WETH', () => quietCoin, 'QCOIN']] as const)(
    'wraps and unwraps coins %s, and asks nobody', async (_, address, symbol) => {
      const agent = agentWith()
      expectStatus(await agent.submit(call(address(), 'deposit()', [], { value: { token: 'ETH', amount: eth('2'), decimals: 18 } })), 'success')
      expect(await chain.tokenBalance(address(), AGENT)).toBe(eth('2'))
      expectStatus(await agent.submit(call(address(), 'withdraw(uint256)', [eth('2')], spend(symbol, '2'))), 'success')
      expect(await chain.tokenBalance(address(), AGENT)).toBe(0n)
    },
  )
})

describe('a contract call that takes money and brings nothing back', () => {
  const pay = (to: string, amount = '100', out = 1n) =>
    call(chain.router, 'swap(address,uint256,address,uint256,address)', [chain.USDC, usdc(amount), chain.WBTC, out, to], {
      spend: [{ token: 'USDC', amount: usdc(amount), decimals: 6 }],
    })
  const withWbtc = () => ({ tokens: [...tokens, tokenAt('WBTC', chain.WBTC, 8)] })

  beforeAll(async () => {
    await chain.approveAsAgent(chain.USDC, chain.router, usdc('100000'))
    await chain.approveAsAgent(chain.USDC, chain.vault, usdc('100000'))
  })

  it('is refused without a person, however small it is', async () => {
    const agent = agentWith({ contracts: [chain.router], policy: withWbtc() })
    const before = await chain.tokenBalance(chain.USDC, AGENT)
    const gained = await chain.tokenBalance(chain.WBTC, ATTACKER)
    for (let i = 0; i < 10; i++) expectRejected(await agent.submit(pay(ATTACKER)), 'approval_provider_missing')
    expectRejected(await agent.submit(pay(ATTACKER, '0.01')), 'approval_provider_missing')
    expect(await chain.tokenBalance(chain.USDC, AGENT)).toBe(before)
    expect(await chain.tokenBalance(chain.WBTC, ATTACKER)).toBe(gained)
  })

  it('is refused for the native coin too', async () => {
    const agent = agentWith({ contracts: [chain.router], policy: withWbtc() })
    const action = call(chain.router, 'swapNative(address,uint256,address)', [chain.WBTC, 1n, ATTACKER], {
      value: { token: 'ETH', amount: eth('0.1'), decimals: 18 },
    })
    expectRejected(await agent.submit(action), 'approval_provider_missing')
  })

  it('waits for a person, who is told that nothing comes back', async () => {
    const approvals = createMemoryApprovalProvider()
    const agent = agentWith({ contracts: [chain.router], policy: withWbtc(), approvalProvider: approvals })
    const before = await chain.tokenBalance(chain.USDC, AGENT)

    const refused = agent.submit(pay(ATTACKER))
    await expect.poll(() => approvals.pending().length).toBe(1)
    expect(approvals.pending()[0]!.reasons.join()).toContain('brings nothing back')
    approvals.decide(approvals.pending()[0]!.token, 'rejected')
    expectStatus(await refused, 'approval_rejected')
    expect(await chain.tokenBalance(chain.USDC, AGENT)).toBe(before)

    const agreed = agent.submit(pay(FRIEND))
    await expect.poll(() => approvals.pending().length).toBe(1)
    approvals.decide(approvals.pending()[0]!.token, 'approved')
    expectStatus(await agreed, 'success')
  })

  it('needs nobody when a listed token comes back', async () => {
    const agent = agentWith({ contracts: [chain.router], policy: withWbtc() })
    expectStatus(await agent.submit(pay(AGENT)), 'success')
  })

  it('needs nobody when the owner marked the contract, and only then', async () => {
    const deposit = call(chain.vault, 'deposit(address,uint256)', [chain.USDC, usdc('50')], {
      spend: [{ token: 'USDC', amount: usdc('50'), decimals: 6 }],
    })
    expectRejected(await agentWith({ contracts: [chain.vault] }).submit(deposit), 'approval_provider_missing')
    expectStatus(await agentWith({ contracts: [freely(chain.vault)] }).submit(deposit), 'success')
  })

  it('shows up in a dry run', async () => {
    const result = await agentWith({ contracts: [chain.router], policy: withWbtc() }).dryRun(pay(ATTACKER))
    expect(result.wouldProceed).toBe(false)
    expect(result.approvalRequired).toBe(true)
  })
})
