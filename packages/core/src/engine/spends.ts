import { isAddress, sameAddress } from '../address.js'
import { findTokenByAddress, NATIVE, sumByToken } from '../tokens.js'
import type { Action, ContractCallAction } from '../types/action.js'
import type { ChainId, Policy, TokenAmount } from '../types/policy.js'
import type { MeasuredEffects } from '../types/simulation.js'
import type { DecodedTokenCall } from '../types/transaction.js'

const toBigInt = (value: unknown): bigint | undefined => {
  if (typeof value === 'bigint') return value
  if (typeof value === 'number') return Number.isSafeInteger(value) ? BigInt(value) : undefined
  return typeof value === 'string' && /^(\d+|0x[0-9a-fA-F]+)$/.test(value) ? BigInt(value) : undefined
}

// Reads approve, transfer and transferFrom from `method` and `args`. The calldata
// itself is decoded again by the adapter before anything is signed.
export function readTokenCall(action: ContractCallAction): DecodedTokenCall | undefined {
  const method = action.method.replace(/^\s*function\s+/, '').replace(/\s+/g, '')
  const [first, second, third] = action.args

  if (method.startsWith('approve(address,uint256)')) {
    const amount = toBigInt(second)
    return isAddress(first) && amount !== undefined ? { kind: 'approve', spender: first, amount } : undefined
  }
  if (method.startsWith('transfer(address,uint256)')) {
    const amount = toBigInt(second)
    return isAddress(first) && amount !== undefined ? { kind: 'transfer', recipient: first, amount } : undefined
  }
  if (method.startsWith('transferFrom(address,address,uint256)')) {
    const amount = toBigInt(third)
    return isAddress(first) && isAddress(second) && amount !== undefined
      ? { kind: 'transfer_from', owner: first, recipient: second, amount }
      : undefined
  }
  return undefined
}

// What the action says it will take from the wallet. `owner` is the signer, when known.
export function getDeclaredSpends(
  action: Action,
  policy: Policy,
  tokenCall?: DecodedTokenCall,
  owner?: string,
): TokenAmount[] {
  switch (action.kind) {
    case 'transfer':
      return [action.token]
    case 'swap':
      return [action.from]
    case 'contract_call': {
      const spends = [...(action.value !== undefined ? [action.value] : []), ...(action.spend ?? [])]
      const call = tokenCall ?? readTokenCall(action)
      const token = findTokenByAddress(policy, action.chain, action.contract)
      const takesFromWallet =
        call !== undefined &&
        (call.kind !== 'transfer_from' || owner === undefined || sameAddress(call.owner, owner))
      if (takesFromWallet && token !== undefined && !spends.some(s => s.token === token.symbol)) {
        spends.push({ token: token.symbol, amount: call.amount, decimals: token.decimals })
      }
      return sumByToken(spends).filter(s => s.amount !== 0n)
    }
  }
}

// Whether the wallet gets a listed token or the native coin.
export const bringsSomethingBack = (effects: MeasuredEffects, policy: Policy, chain: ChainId): boolean =>
  effects.balanceChanges.some(c =>
    c.change > 0n && (c.token === NATIVE || findTokenByAddress(policy, chain, c.token) !== undefined))

export type MeasuredSpends = {
  spends: TokenAmount[]
  // Addresses of assets that left the wallet but are not in the policy.
  unlisted: string[]
}

// What the simulation says the transaction takes from the wallet. A new allowance
// counts as spending the whole amount.
export function getMeasuredSpends(effects: MeasuredEffects, policy: Policy, chain: ChainId): MeasuredSpends {
  const outflows = [
    ...effects.balanceChanges.filter(c => c.change < 0n).map(c => ({ address: c.token, amount: -c.change })),
    ...effects.allowances.filter(a => a.amount > 0n).map(a => ({ address: a.token, amount: a.amount })),
  ]
  const spends: TokenAmount[] = []
  const unlisted: string[] = []
  for (const { address, amount } of outflows) {
    const token = findTokenByAddress(policy, chain, address)
    if (token === undefined) unlisted.push(address === NATIVE ? 'the native coin' : address)
    else spends.push({ token: token.symbol, amount, decimals: token.decimals })
  }
  return { spends: sumByToken(spends), unlisted }
}
