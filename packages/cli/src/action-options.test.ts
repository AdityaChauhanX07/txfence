import { token, tokenAmount } from '@txfence/core'
import type { Policy } from '@txfence/core'
import { describe, expect, it } from 'vitest'
import { buildActionFromOptions } from './action-options.js'

const FRIEND = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const USDC = token('USDC', 'ethereum')
const ETH = token('ETH', 'ethereum')

const policy: Policy = {
  chains: ['ethereum'],
  tokens: [USDC, ETH, { symbol: 'POINTS', chain: 'ethereum', address: FRIEND, decimals: 2 }],
  maxSpendPerTx: [tokenAmount('1000', USDC)],
  humanApprovalThreshold: [],
  humanApprovalTimeoutMs: 1000,
  allowedContracts: [],
  requireSimulation: true,
  gasBufferMultiplier: 1.2,
  capLockMode: 'per-agent',
}

const transfer = { kind: 'transfer', chain: 'ethereum', to: FRIEND }

describe('buildActionFromOptions', () => {
  it('reads amounts as people write them, with the decimals of the policy', () => {
    const amountOf = (symbol: string, amount: string) => {
      const action = buildActionFromOptions({ ...transfer, token: symbol, amount }, policy)
      return action.kind === 'transfer' ? action.token : undefined
    }
    expect(amountOf('USDC', '25')).toEqual({ token: 'USDC', amount: 25_000_000n, decimals: 6 })
    expect(amountOf('USDC', '0.000001')).toEqual({ token: 'USDC', amount: 1n, decimals: 6 })
    expect(amountOf('ETH', '1.5')).toEqual({ token: 'ETH', amount: 1_500_000_000_000_000_000n, decimals: 18 })
    expect(amountOf('POINTS', '3')).toEqual({ token: 'POINTS', amount: 300n, decimals: 2 })
  })

  it.each([
    ['an amount with too many decimal places', { ...transfer, token: 'USDC', amount: '0.0000001' }, '--amount: "0.0000001" has more than 6 decimal places'],
    ['a negative amount', { ...transfer, token: 'USDC', amount: '-1' }, 'is not an amount'],
    ['an amount in another notation', { ...transfer, token: 'USDC', amount: '1e3' }, 'is not an amount'],
    ['an amount with a comma', { ...transfer, token: 'USDC', amount: '1,000' }, 'is not an amount'],
    ['a token that is not listed', { ...transfer, token: 'DOGE', amount: '1' }, 'DOGE is not in policy.tokens for ethereum, so it cannot be used. Listed: USDC, ETH, POINTS'],
    ['a missing option', { ...transfer, token: 'USDC' }, 'a transfer needs --amount'],
    ['an unknown kind', { ...transfer, kind: 'mint' }, '--kind must be one of'],
    ['an unknown chain', { ...transfer, chain: 'solana' }, '--chain must be one of ethereum, arbitrum, optimism, base'],
    ['a swap without slippage', { kind: 'swap', chain: 'ethereum', fromToken: 'USDC', fromAmount: '1', to: 'ETH', via: FRIEND, calldata: '0x12' }, 'a swap needs --slippage'],
    ['half of a value', { kind: 'contract_call', chain: 'ethereum', contract: FRIEND, method: 'f()', valueAmount: '1' }, 'needs --value-token'],
    ['arguments that are not a list', { kind: 'contract_call', chain: 'ethereum', contract: FRIEND, method: 'f(uint256)', args: '5' }, '--args must be a JSON list'],
  ])('refuses %s', (_name, options, message) => {
    expect(() => buildActionFromOptions(options, policy)).toThrow(message)
  })

  it('builds a contract call with arguments, value and declared spending', () => {
    expect(buildActionFromOptions({
      kind: 'contract_call', chain: 'ethereum', contract: FRIEND, method: 'deposit(uint256)', args: '["25000000"]',
      valueToken: 'ETH', valueAmount: '0.1', spendToken: 'USDC', spendAmount: '25',
    }, policy)).toEqual({
      kind: 'contract_call', chain: 'ethereum', contract: FRIEND, method: 'deposit(uint256)', args: ['25000000'],
      value: { token: 'ETH', amount: 100_000_000_000_000_000n, decimals: 18 },
      spend: [{ token: 'USDC', amount: 25_000_000n, decimals: 6 }],
    })
  })
})
