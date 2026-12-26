import type { Action } from '../types/action.js'
import type { TokenAmount } from '../types/policy.js'
import type { PolicyEvaluation, PolicyRejectionReason } from '../types/receipt.js'
import type { SimulationResult } from '../types/simulation.js'

export type DryRunBlocker =
  | { kind: 'policy_rejected'; reason: PolicyRejectionReason; message: string }
  | { kind: 'simulation_failed'; message: string }
  | { kind: 'approval_required'; reasons: string[] }
  | { kind: 'cap_lock_unavailable'; message: string }

export type DryRunResult = {
  action: Action
  evaluation: PolicyEvaluation
  simulation?: SimulationResult
  // Measured amounts that would leave the wallet, including new allowances.
  spends: TokenAmount[]
  approvalRequired: boolean
  capLockAvailable: boolean
  wouldProceed: boolean
  blockers: DryRunBlocker[]
  dryRunAt: number
}
