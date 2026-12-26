// The built-in registry as plain functions. Use createRegistry() for your own names.
//
//   const policy: Policy = {
//     chains: ['ethereum'],
//     tokens: [token('USDC', 'ethereum'), token('ETH', 'ethereum')],
//     maxSpendPerTx: [maxSpend('1000', 'USDC', 'ethereum')],
//     allowedContracts: protocol('uniswap-v3', 'ethereum'),
//     // ...
//   }

import { defaultRegistry } from './registry.js'
import type { ChainId, ContractEntry, TokenAmount, TokenEntry } from '../types/policy.js'
import type { AssetDefinition, ProtocolDefinition } from './types.js'

export function asset(symbol: string, chain: ChainId): AssetDefinition {
  return defaultRegistry.asset(symbol, chain)
}

export function protocol(id: string, chains: ChainId | ChainId[]): ContractEntry[] {
  return defaultRegistry.protocol(id, chains)
}

export function token(symbol: string, chain: ChainId): TokenEntry {
  return defaultRegistry.token(symbol, chain)
}

export function maxSpend(amount: string, symbol: string, chain: ChainId): TokenAmount {
  return defaultRegistry.maxSpend(amount, symbol, chain)
}

export function getAsset(symbol: string, chain: ChainId): AssetDefinition | undefined {
  return defaultRegistry.getAsset(symbol, chain)
}

export function getProtocol(id: string, chain: ChainId): ProtocolDefinition | undefined {
  return defaultRegistry.getProtocol(id, chain)
}

export function listAssets(chain?: ChainId): AssetDefinition[] {
  return defaultRegistry.listAssets(chain)
}

export function listProtocols(chain?: ChainId): ProtocolDefinition[] {
  return defaultRegistry.listProtocols(chain)
}
