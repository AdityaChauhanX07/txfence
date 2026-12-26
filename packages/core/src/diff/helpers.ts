import { findLimit, NATIVE, tokensOn } from '../tokens.js'
import type { Action, SwapAction } from '../types/action.js'
import type { Policy } from '../types/policy.js'

const UNKNOWN_ADDRESS = '0x00000000000000000000000000000000DeaDBeef'

// A set of typical actions at and around the limits of a policy, to compare it with
// another one. They are never sent.
export function createTestActions(policy: Policy): Array<{ action: Action }> {
  const actions: Action[] = []

  for (const chain of policy.chains) {
    const recipient = policy.allowedRecipients === 'any'
      ? undefined
      : policy.allowedRecipients?.find(r => r.chain === chain)?.address
    const contracts = policy.allowedContracts.filter(c => c.chain === chain)
    const tokens = tokensOn(policy, chain)

    for (const { symbol, decimals, address } of tokens) {
      const limit = findLimit(policy.maxSpendPerTx, symbol)?.amount
      const amount = (value: bigint) => ({ token: symbol, amount: value, decimals })
      const transfer = (value: bigint, to: string): Action => ({ kind: 'transfer', chain, token: amount(value), to })
      const to = recipient ?? UNKNOWN_ADDRESS

      if (limit === undefined || limit < 2n) {
        actions.push(transfer(1n, to))
        continue
      }

      const output = tokens.find(t => t.symbol !== symbol)?.symbol ?? (address === NATIVE ? 'WETH' : 'ETH')
      const swap = (via: string, maxSlippage = 50): SwapAction => ({
        kind: 'swap',
        chain,
        from: amount(limit / 2n),
        to: output,
        via,
        maxSlippage,
        calldata: '0x00000000',
      })

      actions.push(
        transfer(limit, to),
        transfer(limit + 1n, to),
        transfer(1n, UNKNOWN_ADDRESS),
        ...contracts.map(c => swap(c.address)),
        swap(UNKNOWN_ADDRESS),
        swap(contracts[0]?.address ?? UNKNOWN_ADDRESS, 0),
      )
    }
  }
  return actions.map(action => ({ action }))
}
