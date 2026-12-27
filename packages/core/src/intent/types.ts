import type { Action } from '../types/action.js'
import type { ChainId, TokenAmount } from '../types/policy.js'
import type { ExecutionResult, PolicyEvaluation, SuccessReceipt } from '../types/receipt.js'

// ── Intent graph types ───────────────────────────────────────────────────────

export type IntentStep = {
  id: string
  action: Action
  dependsOn?: string[]
  optional?: boolean
  label?: string
}

export type Intent = {
  id: string
  label?: string
  steps: IntentStep[]
  intentPolicy?: IntentPolicy
}

// ── Intent-level policy types ────────────────────────────────────────────────

export type IntentPolicy = {
  // The three amounts below cover one token each. If the steps spend any other
  // token the intent is rejected, because amounts of two tokens cannot be compared.

  // Sum of everything the steps declare to spend.
  maxTotalGrossSpend?: TokenAmount

  // Spending minus income. Income is not known in advance and counts as 0.
  maxNetSpend?: TokenAmount

  // Largest amount outstanding at any point while the steps run.
  maxIntermediateExposure?: TokenAmount

  maxSteps?: number

  // Default true: when a required step fails, the steps after it are not started.
  // With false, steps that do not depend on the failed one still run.
  requireAllSteps?: boolean

  // Steps that have not started after this time are abandoned.
  maxDurationMs?: number

  // Chains the steps may use, on top of what the policy allows.
  allowedChains?: ChainId[]
}

// ── Position analysis types ──────────────────────────────────────────────────

export type PositionChange = {
  token: string
  amount: bigint
  chain: ChainId
}

export type StepPositionSnapshot = {
  stepId: string
  positionChanges: PositionChange[]
  cumulativePosition: PositionChange[]
  grossOutflowSoFar: bigint
}

export type IntentPositionAnalysis = {
  steps: StepPositionSnapshot[]
  totalGrossOutflow: bigint
  netChange: PositionChange[]
  maxIntermediateExposure: bigint
  isSingleToken: boolean
  dominantToken?: string
}

// ── Evaluation types ─────────────────────────────────────────────────────────

export type IntentRejectionReason =
  | 'total_gross_spend_exceeded'
  | 'net_spend_exceeded'
  | 'intermediate_exposure_exceeded'
  | 'multiple_tokens_not_comparable'
  | 'too_many_steps'
  | 'cyclic_dependency'
  | 'missing_dependency'
  | 'intent_duration_exceeded'
  | 'chain_not_allowed'
  | 'step_policy_rejected'

export type StepEvaluationResult = {
  stepId: string
  evaluation: PolicyEvaluation
  skipped: boolean
  skipReason?: string
}

export type IntentPolicyEvaluationResult = {
  passed: boolean
  rejectionReason?: IntentRejectionReason
  positionAnalysis: IntentPositionAnalysis
  checksRun: string[]
}

export type IntentEvaluationResult = {
  passed: boolean
  intentId: string
  stepEvaluations: StepEvaluationResult[]
  intentPolicyEvaluation?: IntentPolicyEvaluationResult
  executionPlan: string[]
  rejectionReason?: IntentRejectionReason
}

// ── Execution types ──────────────────────────────────────────────────────────

export type IntentExecutionStatus =
  | 'completed'
  | 'partial'
  | 'failed'
  | 'rejected'
  | 'timed_out'
  // A step was sent, but whether it worked is not known. No further step was started.
  | 'unknown'

export type StepExecutionResult =
  | { status: 'success'; stepId: string; receipt: SuccessReceipt }
  // Not sent, or mined and reverted. `result` says which.
  | { status: 'failed'; stepId: string; reason: string; result: ExecutionResult }
  | { status: 'unknown'; stepId: string; txHash: string; reason: string; result: ExecutionResult }
  | { status: 'skipped'; stepId: string; reason: string }
  | { status: 'abandoned'; stepId: string; reason: 'timeout' }

export type IntentExecutionResult = {
  intentId: string
  status: IntentExecutionStatus
  stepResults: StepExecutionResult[]
  completedStepIds: string[]
  failedStepIds: string[]
  skippedStepIds: string[]
  receipts: Record<string, SuccessReceipt>
  positionAnalysis: IntentPositionAnalysis
  intentEvaluation: IntentEvaluationResult
  startedAt: number
  completedAt: number
  durationMs: number
}

