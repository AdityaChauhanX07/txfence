import type { CapConfig } from '../caps/provider.js'
import type { MevProtectionMode } from './mev.js'
import type { TemporalRule } from '../temporal/types.js'

// The last two are test networks. Their coins and tokens are worth nothing.
export const CHAIN_IDS = ['ethereum', 'arbitrum', 'optimism', 'base', 'sepolia', 'base-sepolia'] as const

export type ChainId = (typeof CHAIN_IDS)[number]

// `amount` is in base units: 500 USDC is { token: 'USDC', amount: 500_000_000n, decimals: 6 }.
export type TokenAmount = {
  token: string
  amount: bigint
  decimals: number
}

export type TokenEntry = {
  symbol: string
  chain: ChainId
  // Contract address, or 'native' for the coin that pays for gas.
  address: string
  decimals: number
}

export type ContractEntry = {
  address: string
  chain: ChainId
  bytecodeHash?: string
  ownerAddress?: string
  expiresAt?: number
  // A call that takes tokens or coins and brings no listed token or coin back needs a
  // person, whatever the amount. Set this to true for a contract where that is normal,
  // for example a vault for deposits. The limits and caps still apply.
  allowPaymentsWithoutReturn?: boolean
}

export type RecipientEntry = {
  address: string
  chain: ChainId
}

// 'per-agent': the caps live in the provider given to the agent. Agents in the
// same process that share a provider share its caps.
// 'shared': the caps must hold across processes. Creating the agent fails unless
// the provider declares `scope: 'shared'`.
export type CapLockMode = 'per-agent' | 'shared'

export type Policy = {
  chains: ChainId[]

  // Every token the agent may touch. Anything else is rejected.
  tokens: TokenEntry[]

  // One entry per token. A token without an entry cannot be spent.
  maxSpendPerTx: TokenAmount[]

  // One entry per token. Spending more than this asks a human. A token without
  // an entry always asks a human.
  humanApprovalThreshold: TokenAmount[]
  humanApprovalTimeoutMs: number

  // Contracts the agent may call. They may also be given token allowances.
  allowedContracts: ContractEntry[]

  // Who may receive transfers and token allowances. Without it, transfers are rejected.
  allowedRecipients?: RecipientEntry[] | 'any'

  // Kept for readability. Every transaction is simulated and measured before it
  // is signed, whatever this says.
  requireSimulation: boolean

  // Applied to the gas estimate of the real transaction. Any value of 1 or more.
  gasBufferMultiplier: number

  capLockMode: CapLockMode
  capLocks?: CapConfig[]

  // How old the last check may be when the transaction is signed. An older one is
  // repeated. 60 seconds when not set. After an approval it is always repeated.
  simulationStalenessMs?: number

  mevProtection?: MevProtectionMode

  // Rules about recent behaviour. They need an eventStore.
  temporalRules?: TemporalRule[]
}
