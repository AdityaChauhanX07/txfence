import type {
  Action,
  ApprovalDecision,
  ApprovalRequest,
  ChainId,
  PipelineAuditOutcome,
  Policy,
  PolicyEvaluation,
  SimulationResult,
} from '@txfence/core'

export type AuditOutcome =
  | PipelineAuditOutcome
  | { status: 'dry_run'; stoppedAt: 'policy' | 'simulation' | 'approval' | 'execution' }

export type AuditEntry = {
  id: string
  timestamp: number
  action: Action
  policySnapshot: Policy
  evaluation: PolicyEvaluation
  simulation?: SimulationResult
  approvalRequest?: ApprovalRequest
  approvalDecision?: ApprovalDecision
  outcome: AuditOutcome
  policyVersionId?: string
  intentId?: string
  intentStepId?: string
}

export type AuditFilter = {
  chain?: ChainId
  // Milliseconds since 1970, both included.
  from?: number
  to?: number
  status?: AuditOutcome['status']
  actionKind?: Action['kind']
}

export type AuditLog = {
  record: (entry: AuditEntry) => Promise<void>
  query: (filter?: AuditFilter) => Promise<AuditEntry[]>
  get: (id: string) => Promise<AuditEntry | null>
}

export const matchesFilter = (entry: AuditEntry, filter: AuditFilter = {}): boolean =>
  (filter.chain === undefined || entry.action.chain === filter.chain) &&
  (filter.from === undefined || entry.timestamp >= filter.from) &&
  (filter.to === undefined || entry.timestamp <= filter.to) &&
  (filter.status === undefined || entry.outcome.status === filter.status) &&
  (filter.actionKind === undefined || entry.action.kind === filter.actionKind)
