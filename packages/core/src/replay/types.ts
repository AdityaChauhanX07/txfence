// Replay checks the entries of an audit log against another policy.

import type { Action } from '../types/action.js'
import type { ChainId, Policy } from '../types/policy.js'
import type { PolicyEvaluation } from '../types/receipt.js'
import type { SimulationResult } from '../types/simulation.js'
import type { ChangedCheck } from '../diff/types.js'

export type ReplayDirection =
  | 'newly_allowed'
  | 'newly_rejected'
  | 'rejection_reason_changed'

export type ReplayEntry = {
  auditEntryId: string
  timestamp: number
  action: Action
  originalEvaluation: PolicyEvaluation
  replayEvaluation: PolicyEvaluation
  originalStatus: string            // from AuditOutcome.status
  changed: boolean
  direction?: ReplayDirection
  changedChecks: ChangedCheck[]
}

export type ReplayResult = {
  policy: Policy
  replayedAt: number
  entries: ReplayEntry[]
  summary: {
    total: number
    changed: number
    newlyAllowed: number
    newlyRejected: number
    rejectionReasonChanged: number
    unchanged: number
    skipped: number
  }
}

export type ReplayOptions = {
  from?: number            // timestamp >=
  to?: number              // timestamp <=
  actionKind?: Action['kind']
  chain?: ChainId
  onlyChanged?: boolean    // only include entries where outcome changed
  // Default true: use the recorded simulation, so that the measured effect is checked too.
  includeSimulation?: boolean
}

// The part of AuditLog in @txfence/audit that replay needs. That package depends on this one.
export type ReplayableAuditLog = {
  query: (filter?: {
    from?: number
    to?: number
    actionKind?: Action['kind']
    chain?: ChainId
  }) => Promise<Array<{
    id: string
    timestamp: number
    action: Action
    evaluation: PolicyEvaluation
    simulation?: SimulationResult
    outcome: { status: string; [key: string]: unknown }
  }>>
}
