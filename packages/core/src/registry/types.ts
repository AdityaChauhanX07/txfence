// Names for well-known tokens and protocols, so that a policy can say "USDC on
// Ethereum" instead of an address. Names are looked up when the policy is written.

import type { ChainId, ContractEntry, TokenAmount, TokenEntry } from '../types/policy.js'

export type AssetDefinition = {
  symbol: string
  chain: ChainId
  // Contract address, or 'native'.
  address: string
  decimals: number
  coingeckoId?: string
}

export type ProtocolContractRole =
  | 'router'
  | 'factory'
  | 'quoter'
  | 'pool'
  | 'vault'
  | 'staking'
  | 'lending'
  | 'oracle'
  | 'other'

export type ProtocolContract = {
  address: string
  role: ProtocolContractRole
  description?: string
}

export type ProtocolDefinition = {
  id: string
  name: string
  chain: ChainId
  contracts: ProtocolContract[]
  website?: string
}

export type Registry = {
  // Asset lookup
  getAsset: (symbol: string, chain: ChainId) => AssetDefinition | undefined
  listAssets: (chain?: ChainId) => AssetDefinition[]

  // Protocol lookup
  getProtocol: (id: string, chain: ChainId) => ProtocolDefinition | undefined
  listProtocols: (chain?: ChainId) => ProtocolDefinition[]

  // Registration (for custom entries)
  addAsset: (asset: AssetDefinition) => void
  addProtocol: (protocol: ProtocolDefinition) => void

  // Helpers for writing a policy. They throw when the name is not known.
  asset: (symbol: string, chain: ChainId) => AssetDefinition
  // For `tokens`.
  token: (symbol: string, chain: ChainId) => TokenEntry
  // For `allowedContracts`. Allows every contract of the protocol.
  protocol: (id: string, chains: ChainId | ChainId[]) => ContractEntry[]
  // For limits and thresholds. The amount is written as people write it: '1000' or '0.5'.
  maxSpend: (amount: string, symbol: string, chain: ChainId) => TokenAmount
}
