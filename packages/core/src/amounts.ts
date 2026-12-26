import type { TokenAmount } from './types/policy.js'

// '25.5' with 6 decimals becomes 25_500_000n.
export function parseAmount(value: string, decimals: number): bigint {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value.trim())
  if (match === null) {
    throw new Error(`"${value}" is not an amount. Write it as a plain number such as 25 or 0.5`)
  }
  const [, whole = '0', fraction = ''] = match
  if (fraction.length > decimals) {
    throw new Error(`"${value}" has more than ${decimals} decimal places`)
  }
  return BigInt(whole + fraction.padEnd(decimals, '0'))
}

export function formatAmount(amount: bigint, decimals: number): string {
  const sign = amount < 0n ? '-' : ''
  const digits = (amount < 0n ? -amount : amount).toString().padStart(decimals + 1, '0')
  const whole = digits.slice(0, digits.length - decimals)
  const fraction = decimals === 0 ? '' : digits.slice(-decimals).replace(/0+$/, '')
  return `${sign}${whole}${fraction === '' ? '' : `.${fraction}`}`
}

export const describeAmount = (value: TokenAmount): string =>
  `${formatAmount(value.amount, value.decimals)} ${value.token}`

export function tokenAmount(value: string, token: { symbol: string; decimals: number }): TokenAmount {
  return { token: token.symbol, amount: parseAmount(value, token.decimals), decimals: token.decimals }
}
