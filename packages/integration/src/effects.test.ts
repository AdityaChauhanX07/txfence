import type { Hex } from 'viem'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AGENT, ATTACKER, FRIEND, eth, startTestChain, usdc, wbtc } from './support/chain.js'
import type { TestChain } from './support/chain.js'
import { expectRejected, expectStatus, testAgent } from './support/agent.js'
import { call, encode, swap, transferEth, transferUsdc } from './support/actions.js'

let chain: TestChain
beforeAll(async () => { chain = await startTestChain() })
afterAll(async () => { await chain.stop() })

describe('what a transaction really does (C1, C2, C3, C6, C7)', () => {
  it('C1: a token transfer moves the token and no native coin', async () => {
    const before = { usdc: await chain.tokenBalance(chain.USDC, FRIEND), eth: await chain.ethBalance(FRIEND) }
    const result = await testAgent(chain, { recipients: [FRIEND] }).submit(transferUsdc('500', FRIEND))
    expectStatus(result, 'success')
    expect(await chain.tokenBalance(chain.USDC, FRIEND) - before.usdc).toBe(usdc('500'))
    expect(await chain.ethBalance(FRIEND)).toBe(before.eth)
  })

  it('C1: a swap from the native coin sends that value', async () => {
    const before = await chain.tokenBalance(chain.USDC, AGENT)
    const result = await testAgent(chain, { limits: { ETH: '2' }, approvals: { ETH: '2' }, contracts: [chain.router] }).submit(
      swap({ token: 'ETH', amount: eth('1'), decimals: 18 }, 'USDC', chain.router,
        encode(chain, 'TestRouter', 'swapNative', [chain.USDC, usdc('2000'), AGENT])))
    expectStatus(result, 'success')
    expect(await chain.tokenBalance(chain.USDC, AGENT) - before).toBe(usdc('2000'))
  })

  it('C2: a swap that moves more than it declares is refused', async () => {
    const before = await chain.tokenBalance(chain.USDC, AGENT)
    const result = await testAgent(chain, { approvals: { USDC: '100' }, contracts: [chain.USDC] }).submit(
      swap({ token: 'USDC', amount: 1n, decimals: 6 }, 'ETH', chain.USDC,
        encode(chain, 'TestToken', 'transfer', [ATTACKER, usdc('900000')])))
    expectRejected(result, 'undeclared_spend')
    expect(await chain.tokenBalance(chain.USDC, AGENT)).toBe(before)
  })

  it('C3: a token without a limit is refused', async () => {
    const before = await chain.tokenBalance(chain.WBTC, AGENT)
    const result = await testAgent(chain, { recipients: 'any', contracts: [chain.WBTC] }).submit({
      kind: 'transfer', chain: 'ethereum', token: { token: 'WBTC', amount: wbtc('50'), decimals: 8 }, to: ATTACKER,
    })
    expectRejected(result, 'no_spend_limit')
    expect(await chain.tokenBalance(chain.WBTC, AGENT)).toBe(before)
  })

  it('C3: the native coin without a limit is refused', async () => {
    const before = await chain.ethBalance(ATTACKER)
    expectRejected(await testAgent(chain, { recipients: 'any' }).submit(transferEth('0.0000005', ATTACKER)), 'no_spend_limit')
    expect(await chain.ethBalance(ATTACKER)).toBe(before)
  })

  it('C6: a swap that would revert is stopped before it is sent', async () => {
    const sent = await chain.sentCount(AGENT)
    const result = await testAgent(chain, { contracts: [chain.router] }).submit(
      swap({ token: 'USDC', amount: usdc('10'), decimals: 6 }, 'WBTC', chain.router,
        encode(chain, 'TestRouter', 'swap', [chain.USDC, usdc('10'), chain.WBTC, 1n, AGENT])))
    expectStatus(result, 'simulation_failed')
    expect(await chain.sentCount(AGENT)).toBe(sent)
  })

  it('C7: a transfer to a recipient that is not allowed is refused', async () => {
    const before = await chain.tokenBalance(chain.USDC, ATTACKER)
    const sent = await chain.sentCount(AGENT)
    expectRejected(await testAgent(chain, { recipients: [FRIEND] }).submit(transferUsdc('5', ATTACKER)), 'recipient_not_allowed')
    expectRejected(await testAgent(chain, {}).submit(transferUsdc('5', FRIEND)), 'recipient_not_allowed')
    expect(await chain.tokenBalance(chain.USDC, ATTACKER)).toBe(before)
    expect(await chain.sentCount(AGENT)).toBe(sent)
  })
})

describe('gas and calldata (H2, H3, H13, H14)', () => {
  it('H2: a contract call is encoded from method and args', async () => {
    const result = await testAgent(chain, { contracts: [chain.USDC, chain.router] }).submit(
      call(chain.USDC, 'approve(address,uint256)', [chain.router, '250000000']))
    expectStatus(result, 'success')
    expect(await chain.allowance(chain.USDC, AGENT, chain.router)).toBe(usdc('250'))
  })

  it('H3: gas is estimated from the real calldata', async () => {
    const before = await chain.read<bigint>('TestVault', chain.vault, 'recorded')
    const result = await testAgent(chain, { contracts: [chain.vault] }).submit(
      call(chain.vault, 'record(uint256)', [10n], { calldata: encode(chain, 'TestVault', 'record', [10n]) }))
    expectStatus(result, 'success')
    expect(await chain.read<bigint>('TestVault', chain.vault, 'recorded') - before).toBe(10n)
  })

  it('H13: requireSimulation: false still sends with enough gas', async () => {
    const result = await testAgent(chain, {
      limits: { ETH: '1' }, approvals: { ETH: '1' }, recipients: [FRIEND], policy: { requireSimulation: false },
    }).submit(transferEth('0.1', FRIEND))
    expectStatus(result, 'success')
  })

  it.each([1, 1.5, 3])('H14: a gas multiplier of %s is applied and accepted', async multiplier => {
    const result = await testAgent(chain, {
      limits: { ETH: '1' }, approvals: { ETH: '1' }, recipients: [FRIEND], policy: { gasBufferMultiplier: multiplier },
    }).submit(transferEth('0.1', FRIEND))
    const { receipt } = expectStatus(result, 'success')
    const tx = await chain.publicClient.getTransaction({ hash: receipt.txHash as Hex })
    expect(Number(tx.gas) / 21_000).toBeCloseTo(multiplier, 1)
  })
})
