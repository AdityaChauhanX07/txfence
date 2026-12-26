import type { ApprovalProvider } from '../approval/types.js'
import type { CapLockProvider } from '../caps/provider.js'
import type { PolicyNode } from '../engine/composite.js'
import type { NotificationProvider } from '../notifications/types.js'
import type { ReceiptStore } from '../storage/store.js'
import type { TelemetryProvider } from '../telemetry/types.js'
import type { EventStore } from '../temporal/types.js'
import type { Action } from '../types/action.js'
import type { ChainId, Policy } from '../types/policy.js'
import type { PolicyEvaluation, PolicyRejectionReason } from '../types/receipt.js'
import type { SimulationResult } from '../types/simulation.js'
import type { Signer } from '../types/transaction.js'
import type { MetadataVerifier } from '../verification/provider.js'
import type { AdapterMap } from './adapter.js'

// The same shape as AuditOutcome in @txfence/audit, which depends on this package.
export type PipelineAuditOutcome =
  | { status: 'success'; txHash: string; confirmedAtBlock: number; gasUsed: string }
  | { status: 'policy_rejected'; reason: PolicyRejectionReason | undefined }
  | { status: 'simulation_failed' }
  | { status: 'simulation_stale'; stalenessMs: number }
  | { status: 'approval_timeout' }
  | { status: 'approval_rejected' }
  | { status: 'execution_failed'; reason: string }
  | { status: 'reverted'; txHash: string; blockNumber: number }
  | { status: 'unknown'; txHash: string; reason: string }

export type PipelineAuditLog = {
  record: (entry: {
    id: string
    timestamp: number
    action: Action
    policySnapshot: Policy
    evaluation: PolicyEvaluation
    simulation?: SimulationResult
    outcome: PipelineAuditOutcome
    intentId?: string
    intentStepId?: string
  }) => Promise<void>
}

export type AgentOptions = {
  policy: Policy
  // Additional policies combined with AND and OR. `policy` always applies too.
  policyNode?: PolicyNode
  adapters: AdapterMap
  rpcUrls: Partial<Record<ChainId, string>>
  signer: Signer

  // Needed when the policy uses them. Creating the agent fails without them.
  capLockProvider?: CapLockProvider       // capLocks
  metadataVerifier?: MetadataVerifier     // bytecodeHash and ownerAddress
  eventStore?: EventStore                 // temporalRules
  notificationProvider?: NotificationProvider // rules that flag for review

  // Without it, everything that needs approval is rejected.
  approvalProvider?: ApprovalProvider

  receiptStore?: ReceiptStore
  auditLog?: PipelineAuditLog
  telemetryProvider?: TelemetryProvider
  agentId?: string
}
