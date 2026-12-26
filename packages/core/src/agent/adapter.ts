import type { Action } from '../types/action.js'
import type { MevProtectionMode } from '../types/mev.js'
import type { ChainId, TokenEntry } from '../types/policy.js'
import type { PolicyRejectionReason } from '../types/receipt.js'
import type { SimulationFailure, SimulationResult } from '../types/simulation.js'
import type {
  PreparedTransaction,
  SignedTransaction,
  Signer,
  TransactionOutcome,
} from '../types/transaction.js'

export type AdapterContext = {
  rpcUrl: string
  from: `0x${string}`
  // Every token that has to be measured.
  tokens: TokenEntry[]
  gasBufferMultiplier: number
}

export type PrepareResult =
  | { ok: true; transaction: PreparedTransaction }
  // The action cannot be turned into a transaction.
  | { ok: false; reason: PolicyRejectionReason; message: string }
  // The transaction would fail, or the endpoint could not answer.
  | { ok: false; failure: SimulationFailure }

// Everything txfence needs to know about a chain. The transaction made by
// `prepare` is the one that is simulated, checked, approved, signed and sent.
export type ChainAdapter = {
  prepare: (action: Action, context: AdapterContext) => Promise<PrepareResult>
  // Measures what the exact transaction does. Must not throw for a transaction that reverts.
  simulate: (transaction: PreparedTransaction, context: AdapterContext) => Promise<SimulationResult>
  // Must fail unless the signature is for exactly this transaction, made by context.from.
  sign: (transaction: PreparedTransaction, signer: Signer, context: AdapterContext) => Promise<SignedTransaction>
  send: (signed: SignedTransaction, options: { chain: ChainId; rpcUrl: string; mevProtection: MevProtectionMode }) => Promise<void>
  confirm: (hash: `0x${string}`, options: { chain: ChainId; rpcUrl: string }) => Promise<TransactionOutcome>
  supportsMevProtection?: (mode: MevProtectionMode, chain: ChainId) => boolean
}

export type AdapterMap = Partial<Record<ChainId, ChainAdapter>>

// Thrown by `sign` when the wallet sent something else in the meantime.
export class NonceChangedError extends Error {
  constructor() {
    super('another transaction was sent from this wallet while this one was being checked. Submit it again')
    this.name = 'NonceChangedError'
  }
}
