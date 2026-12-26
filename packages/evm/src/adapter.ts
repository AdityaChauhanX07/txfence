import type { ChainAdapter, MevProtectionConfig } from '@txfence/core'
import { simulateTransaction } from './measure.js'
import { prepareTransaction } from './prepare.js'
import { confirm, createSend } from './send.js'
import { signTransaction } from './sign.js'
import { addTenderlyTrace } from './tenderly.js'
import type { TenderlyConfig } from './tenderly.js'

export type EvmAdapterOptions = {
  // Adds a trace to every simulation.
  tenderly?: TenderlyConfig
  // Other addresses for the private relays.
  mev?: MevProtectionConfig
}

// One adapter works for ethereum, arbitrum, optimism and base. The RPC endpoint has
// to support eth_simulateV1.
export function createEvmAdapter({ tenderly, mev }: EvmAdapterOptions = {}): ChainAdapter {
  return {
    prepare: prepareTransaction,
    async simulate(transaction, context) {
      const result = await simulateTransaction(transaction, context)
      return tenderly !== undefined && result.success ? addTenderlyTrace(result, transaction, tenderly) : result
    },
    sign: signTransaction,
    send: createSend(mev),
    confirm,
    supportsMevProtection: (mode, chain) => mode === 'none' || chain === 'ethereum',
  }
}
