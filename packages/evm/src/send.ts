import type { ChainAdapter, MevProtectionConfig, MevProtectionMode, TransactionOutcome } from '@txfence/core'
import { connect } from './chains.js'

// Private relays. They accept a normal eth_sendRawTransaction.
export function relayUrl(mode: Exclude<MevProtectionMode, 'none'>, config: MevProtectionConfig = {}): string {
  switch (mode) {
    case 'flashbots':
      return config.flashbots?.rpcUrl ?? 'https://rpc.flashbots.net'
    case 'mev-blocker':
      return config.mevBlocker?.rpcUrl ?? 'https://rpc.mevblocker.io'
  }
}

export const createSend = (mev?: MevProtectionConfig): ChainAdapter['send'] =>
  async ({ raw, hash }, { chain, rpcUrl, mevProtection }) => {
    if (mevProtection !== 'none' && chain !== 'ethereum') {
      throw new Error(`${mevProtection} is not available on ${chain}`)
    }
    const url = mevProtection === 'none' ? rpcUrl : relayUrl(mevProtection, mev)
    // No retries: an error means that the outcome has to be looked up.
    const sent = await connect(chain, url, { retryCount: 0 }).sendRawTransaction({ serializedTransaction: raw })
    if (sent.toLowerCase() !== hash) throw new Error('the endpoint returned the hash of another transaction')
  }

export const confirm: ChainAdapter['confirm'] = async (hash, { chain, rpcUrl }): Promise<TransactionOutcome> => {
  const receipt = await connect(chain, rpcUrl).waitForTransactionReceipt({ hash })
  // viem answers with the receipt of a replacement when the nonce was used elsewhere.
  if (receipt.transactionHash.toLowerCase() !== hash.toLowerCase()) {
    throw new Error(`it was replaced by ${receipt.transactionHash}`)
  }
  return {
    status: receipt.status,
    blockNumber: Number(receipt.blockNumber),
    gasUsed: receipt.gasUsed,
  }
}
