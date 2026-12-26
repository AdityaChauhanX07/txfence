import type { Action } from '../types/action.js'
import type { PolicyEvaluation, PolicyRejectionReason, ExecutionFailureReason, SuccessReceipt, UnknownOutcomeReason } from '../types/receipt.js'
import type { ChainId, TokenAmount } from '../types/policy.js'
import type { CapWarningEvent } from '../caps/provider.js'

export type NotificationEvent =
  | {
      kind: 'approval_requested'
      action: Action
      requestedAt: number
      expiresAt: number
      reasons: string[]
      spends: TokenAmount[]
    }
  | {
      kind: 'approval_decision'
      action: Action
      decision: 'approved' | 'rejected' | 'timeout'
      decidedAt: number
    }
  | {
      kind: 'policy_rejected'
      action: Action
      reason: PolicyRejectionReason
      evaluation: PolicyEvaluation
    }
  | {
      kind: 'execution_success'
      receipt: SuccessReceipt
    }
  | {
      // Nothing was sent.
      kind: 'execution_failed'
      action: Action
      reason: ExecutionFailureReason
    }
  | {
      kind: 'execution_reverted'
      action: Action
      txHash: string
    }
  | {
      // The transaction was sent. Whether it worked is not known.
      kind: 'execution_unknown'
      action: Action
      txHash: string
      reason: UnknownOutcomeReason
    }
  | {
      // A temporal rule asked for a review. The transaction was not stopped.
      kind: 'flagged_for_review'
      action: Action
      rules: Array<{ label: string; details: string }>
    }
  | {
      kind: 'cap_warning'
      event: CapWarningEvent
    }
  | {
      kind: 'monitor_unrecorded'
      chain: ChainId
      txHash: string
      fromAddress: string
      toAddress: string | null
      value: string
      blockNumber: number
      detectedAt: number
      severity: 'warning' | 'critical'
    }
  | {
      kind: 'monitor_reorg'
      chain: ChainId
      txHash: string
      originalBlock: number
      detectedAt: number
    }

export type NotificationProvider = {
  notify: (event: NotificationEvent) => Promise<void>
}
