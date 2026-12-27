import type { HeldCapLock } from '../caps/reservation.js'
import type { Action, BoundAction } from './action.js'
import type { TokenAmount } from './policy.js'
import type { SimulationResult } from './simulation.js'

// Nothing was sent.
export type ExecutionFailureReason = {
  code:
    | 'signing_failed'
    | 'nonce_changed'
    | 'approval_failed'
    | 'unexpected_error'
  message: string
}

// The transaction was handed to the network. It may or may not have been mined.
export type UnknownOutcomeReason = {
  code:
    | 'send_failed'
    | 'not_confirmed'
    | 'receipt_not_saved'
    | 'cap_not_committed'
    | 'not_logged'
    | 'unexpected_error'
  message: string
}

export function formatExecutionFailureReason(reason: ExecutionFailureReason): string {
  switch (reason.code) {
    case 'signing_failed':
      return `Signing failed, nothing was sent: ${reason.message}`
    case 'nonce_changed':
      return `Nothing was sent: ${reason.message}`
    case 'approval_failed':
      return `The approval could not be requested, nothing was sent: ${reason.message}`
    case 'unexpected_error':
      return `Nothing was sent: ${reason.message}`
  }
}

export type PolicyRejectionReason =
  | 'chain_not_allowed'
  | 'chain_id_mismatch'
  | 'contract_not_allowed'
  | 'contract_entry_expired'
  | 'contract_not_verified'
  | 'bytecode_hash_mismatch'
  | 'owner_address_mismatch'
  | 'recipient_not_allowed'
  | 'token_not_listed'
  | 'token_decimals_mismatch'
  | 'invalid_action'
  | 'invalid_address'
  | 'invalid_amount'
  | 'no_spend_limit'
  | 'spend_exceeds_cap'
  | 'undeclared_spend'
  | 'unlisted_asset_moved'
  | 'nothing_moved'
  | 'swap_output_missing'
  | 'calldata_not_allowed'
  | 'calldata_missing'
  | 'calldata_mismatch'
  | 'method_not_encodable'
  | 'transaction_mismatch'
  | 'effect_not_measurable'
  | 'slippage_not_declared'
  | 'simulation_required_but_failed'
  | 'gas_buffer_insufficient'
  | 'cap_lock_unavailable'
  | 'temporal_rule_triggered'
  | 'approval_provider_missing'
  | 'changed_since_check'

export type PolicyEvaluation = {
  passed: boolean
  // 'declared': only what the action says was checked. Never enough to send.
  // 'measured': the simulated effect of the exact transaction was checked too.
  stage: 'declared' | 'measured'
  checksRun: string[]
  rejectionReason?: PolicyRejectionReason
  // What was refused, by which rule, and what to change.
  message?: string
  // Measured amounts leaving the wallet, including new allowances.
  spends?: TokenAmount[]
  // Temporal rules that asked for a review without stopping the transaction.
  flags?: string[]
}

export type SuccessReceipt = {
  status: 'success'
  action: Action
  policyEvaluation: PolicyEvaluation
  simulation: SimulationResult
  txHash: string
  confirmedAtBlock: number
  confirmedAtMs: number
  gasUsed: bigint
}

export type ExecutionResult =
  | { status: 'success'; receipt: SuccessReceipt }
  | { status: 'policy_rejected'; action: Action; evaluation: PolicyEvaluation }
  | { status: 'simulation_failed'; action: Action; simulation: SimulationResult }
  | { status: 'simulation_stale'; action: Action; simulation: SimulationResult; stalenessMs: number }
  | { status: 'approval_timeout'; action: BoundAction; detail?: string }
  | { status: 'approval_rejected'; action: BoundAction }
  // Nothing was sent.
  | { status: 'execution_failed'; action: Action; reason: ExecutionFailureReason }
  // Mined, but the transaction reverted. Only gas was spent.
  | { status: 'reverted'; action: Action; txHash: string; blockNumber: number; gasUsed: bigint }
  // Sent, outcome not known. Look the hash up before trying again.
  | {
      status: 'unknown'
      action: Action
      txHash: string
      reason: UnknownOutcomeReason
      heldCapLocks: HeldCapLock[]
    }
