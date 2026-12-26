// Private relays that keep a transaction out of the public mempool.
// They exist for Ethereum mainnet only. Asking for one on another chain makes
// creating the agent fail.

export type MevProtectionMode =
  | 'flashbots'    // https://rpc.flashbots.net
  | 'mev-blocker'  // https://rpc.mevblocker.io
  | 'none'         // the configured RPC endpoint

export type MevProtectionConfig = {
  flashbots?: { rpcUrl?: string }
  mevBlocker?: { rpcUrl?: string }
}
