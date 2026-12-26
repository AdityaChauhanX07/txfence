import { sameAddress } from './address.js'
import type { ChainId, Policy, TokenAmount, TokenEntry } from './types/policy.js'

export const NATIVE = 'native'

export const tokensOn = (policy: Policy, chain: ChainId): TokenEntry[] =>
  policy.tokens.filter(t => t.chain === chain)

export const findToken = (policy: Policy, chain: ChainId, symbol: string): TokenEntry | undefined =>
  policy.tokens.find(t => t.chain === chain && t.symbol === symbol)

// `address` is a contract address or 'native'.
export const findTokenByAddress = (policy: Policy, chain: ChainId, address: string): TokenEntry | undefined =>
  policy.tokens.find(t => t.chain === chain && sameAddress(t.address, address))

export const findLimit = (limits: TokenAmount[], symbol: string): TokenAmount | undefined =>
  limits.find(l => l.token === symbol)

// Adds up amounts per token. Amounts of different tokens are never combined.
export function sumByToken(amounts: TokenAmount[]): TokenAmount[] {
  const totals = new Map<string, TokenAmount>()
  for (const entry of amounts) {
    const current = totals.get(entry.token)
    totals.set(entry.token, current === undefined ? { ...entry } : { ...current, amount: current.amount + entry.amount })
  }
  return [...totals.values()]
}
