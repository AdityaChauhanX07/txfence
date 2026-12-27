import type { ChainId } from './policy.js'

// A token call read back from the final calldata.
export type DecodedTokenCall =
  | { kind: 'transfer'; recipient: string; amount: bigint }
  | { kind: 'transfer_from'; owner: string; recipient: string; amount: bigint }
  | { kind: 'approve'; spender: string; amount: bigint }

// The one transaction that is simulated, checked, approved, signed and sent.
export type PreparedTransaction = {
  readonly chain: ChainId
  readonly chainId: number
  readonly from: `0x${string}`
  readonly to: `0x${string}`
  readonly value: bigint
  readonly data: `0x${string}`
  readonly gas: bigint
  // What the node estimated for exactly this call, before the policy's multiplier.
  readonly gasEstimate: bigint
  readonly nonce: number
  readonly maxFeePerGas: bigint
  readonly maxPriorityFeePerGas: bigint
  // Hash of the unsigned transaction. Approvals are tied to it.
  readonly digest: `0x${string}`
  readonly decoded?: DecodedTokenCall
}

export type SignedTransaction = {
  raw: `0x${string}`
  // Known before sending, so it can be reported even when sending fails.
  hash: `0x${string}`
}

export type TransactionOutcome = {
  status: 'success' | 'reverted'
  blockNumber: number
  gasUsed: bigint
}

export type Signer = {
  address: `0x${string}`
  // Must sign exactly the given transaction. Adapters compare the result.
  sign: (tx: PreparedTransaction) => Promise<`0x${string}`>
}
