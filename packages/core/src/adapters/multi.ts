import type { AdapterMap, ChainAdapter } from '../agent/adapter.js'
import type { ChainId } from '../types/policy.js'

// One adapter that passes everything on to the adapter of the chain in question.
export function createMultiChainAdapter(adapters: AdapterMap): ChainAdapter {
  const adapterFor = (chain: ChainId): ChainAdapter => {
    const adapter = adapters[chain]
    if (adapter === undefined) {
      throw new Error(
        `no adapter registered for chain "${chain}". ` +
        `Registered chains: ${Object.keys(adapters).join(', ') || 'none'}. ` +
        `Pass an adapter for "${chain}" in your AdapterMap.`,
      )
    }
    return adapter
  }

  return {
    prepare: async (action, context) => adapterFor(action.chain).prepare(action, context),
    simulate: async (transaction, context) => adapterFor(transaction.chain).simulate(transaction, context),
    sign: async (transaction, signer, context) => adapterFor(transaction.chain).sign(transaction, signer, context),
    send: async (signed, options) => adapterFor(options.chain).send(signed, options),
    confirm: async (hash, options) => adapterFor(options.chain).confirm(hash, options),
    supportsMevProtection: (mode, chain) => adapters[chain]?.supportsMevProtection?.(mode, chain) === true,
  }
}
