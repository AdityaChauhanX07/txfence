import type { ChainId } from '@txfence/core'
import type { Hex } from 'viem'
import { connect } from './chains.js'

export type OnChainReceipt = {
  txHash: Hex
  status: 'success' | 'reverted'
  blockNumber: number
  gasUsed: bigint
}

// Looks a mined transaction up by its hash. Throws while it is not mined.
export async function getTransactionReceipt(chain: ChainId, rpcUrl: string, hash: Hex): Promise<OnChainReceipt> {
  const receipt = await connect(chain, rpcUrl).getTransactionReceipt({ hash })
  return {
    txHash: receipt.transactionHash,
    status: receipt.status,
    blockNumber: Number(receipt.blockNumber),
    gasUsed: receipt.gasUsed,
  }
}
