import type { AgentOptions } from '../agent/options.js'
import { runPipeline } from '../agent/pipeline.js'
import { getPolicyRejectionMessage } from '../errors/messages.js'
import { formatExecutionFailureReason } from '../types/receipt.js'
import type { ExecutionResult, SuccessReceipt } from '../types/receipt.js'
import { evaluateIntent } from './evaluate.js'
import { getPoisonedSteps } from './graph.js'
import { analyzeIntentPosition } from './position.js'
import type {
  Intent,
  IntentExecutionResult,
  IntentExecutionStatus,
  StepExecutionResult,
} from './types.js'

function explain(result: Exclude<ExecutionResult, { status: 'success' }>, options: AgentOptions): string {
  switch (result.status) {
    case 'policy_rejected': {
      const { message, rejectionReason } = result.evaluation
      if (message !== undefined) return message
      return rejectionReason === undefined
        ? 'refused by the policy'
        : getPolicyRejectionMessage(rejectionReason, { action: result.action, policy: options.policy })
    }
    case 'simulation_failed':
      return `the simulation failed: ${result.simulation.failure?.message ?? 'no reason given'}`
    case 'simulation_stale':
      return `the simulation was ${result.stalenessMs}ms old`
    case 'approval_timeout':
      return 'nobody approved it in time'
    case 'approval_rejected':
      return 'a person refused it'
    case 'execution_failed':
      return formatExecutionFailureReason(result.reason)
    case 'reverted':
      return `the transaction ${result.txHash} reverted`
    case 'unknown':
      return result.reason.message
  }
}

// Runs the steps one after another. Every step takes the same path as a single
// submission, with the same policy and the same protections.
export async function executeIntent(
  intent: Intent,
  options: AgentOptions,
  shouldStop: () => boolean = () => false,
): Promise<IntentExecutionResult> {
  const startedAt = Date.now()
  const { policy } = options
  const evaluation = evaluateIntent(intent, policy)

  const stepResults: StepExecutionResult[] = []
  const receipts: Record<string, SuccessReceipt> = {}
  const completedStepIds: string[] = []
  const failedStepIds: string[] = []
  const skippedStepIds: string[] = []

  const finish = (status: IntentExecutionStatus): IntentExecutionResult => {
    const completedAt = Date.now()
    return {
      intentId: intent.id,
      status,
      stepResults,
      completedStepIds,
      failedStepIds,
      skippedStepIds,
      receipts,
      positionAnalysis: analyzeIntentPosition(
        intent.steps.filter(s => completedStepIds.includes(s.id)),
        completedStepIds,
        policy,
      ),
      intentEvaluation: evaluation,
      startedAt,
      completedAt,
      durationMs: completedAt - startedAt,
    }
  }

  if (!evaluation.passed) {
    skippedStepIds.push(...intent.steps.map(s => s.id))
    return finish('rejected')
  }

  const steps = new Map(intent.steps.map(s => [s.id, s]))
  const { maxDurationMs, requireAllSteps = true } = intent.intentPolicy ?? {}
  const isLate = (): boolean => maxDurationMs !== undefined && Date.now() - startedAt > maxDurationMs
  const poisoned = new Set<string>()
  let stopReason: string | undefined
  let outcomeUnknown = false

  for (const stepId of evaluation.executionPlan) {
    const step = steps.get(stepId)
    if (step === undefined) continue

    if (stopReason === undefined && shouldStop()) stopReason = 'the agent is shutting down'
    const skipReason = stopReason ?? (poisoned.has(stepId) ? 'upstream step failed' : undefined)
    if (skipReason !== undefined) {
      stepResults.push({ status: 'skipped', stepId, reason: skipReason })
      skippedStepIds.push(stepId)
      continue
    }
    if (isLate()) {
      stepResults.push({ status: 'abandoned', stepId, reason: 'timeout' })
      skippedStepIds.push(stepId)
      continue
    }

    const result = await runPipeline(step.action, options, { intentId: intent.id, stepId })

    if (result.status === 'success') {
      stepResults.push({ status: 'success', stepId, receipt: result.receipt })
      receipts[stepId] = result.receipt
      completedStepIds.push(stepId)
      continue
    }

    const reason = explain(result, options)
    failedStepIds.push(stepId)
    if (result.status === 'unknown') {
      stepResults.push({ status: 'unknown', stepId, txHash: result.txHash, reason, result })
      outcomeUnknown = true
      stopReason = `the outcome of step "${stepId}" is not known`
      continue
    }
    stepResults.push({ status: 'failed', stepId, reason, result })
    if (step.optional !== true) {
      if (requireAllSteps) stopReason = `required step "${stepId}" failed`
      for (const id of getPoisonedSteps(stepId, intent.steps)) poisoned.add(id)
    }
  }

  if (outcomeUnknown) return finish('unknown')
  if (stepResults.some(r => r.status === 'abandoned') || isLate()) return finish('timed_out')

  if (failedStepIds.length === 0 && skippedStepIds.length === 0) return finish('completed')
  if (completedStepIds.length === 0) return finish('failed')
  return finish(requireAllSteps ? 'partial' : 'completed')
}
