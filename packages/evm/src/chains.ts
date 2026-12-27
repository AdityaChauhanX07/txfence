import type { ChainId } from '@txfence/core'
import { createPublicClient, http } from 'viem'
import type { Chain, PublicClient } from 'viem'
import { arbitrum, base, baseSepolia, mainnet, optimism, sepolia } from 'viem/chains'

const viemChains: Record<ChainId, Chain> = {
  ethereum: mainnet,
  arbitrum,
  optimism,
  base,
  sepolia,
  'base-sepolia': baseSepolia,
}

export function getViemChain(chainId: ChainId): Chain {
  const chain = Object.hasOwn(viemChains, chainId) ? viemChains[chainId] : undefined
  if (chain === undefined) {
    throw new Error(`chain not supported by EVM adapter: ${chainId}`)
  }
  return chain
}

export const connect = (chain: ChainId, rpcUrl: string, options: { retryCount?: number } = {}): PublicClient =>
  createPublicClient({ chain: getViemChain(chain), transport: http(rpcUrl, options), cacheTime: 0 })
