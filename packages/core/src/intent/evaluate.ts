import type {
  Intent,
  IntentEvaluationResult,
  IntentRejectionReason,
  StepEvaluationResult,
} from './types.js'
import type { Policy, TokenAmount } from '../types/policy.js'
import { evaluateDeclared } from '../engine/evaluate.js'
import { validateIntentGraph, checkMaxSteps } from './graph.js'
import { analyzeIntentPosition, getActionPositionChanges } from './position.js'

// Checks an intent before any step runs. Only what the steps declare can be checked
// here. Each step is simulated and checked in full right before it is sent.
export function evaluateIntent(intent: Intent, policy: Policy): IntentEvaluationResult {
  const graph = validateIntentGraph(intent)
  if (!graph.valid) {
    return {
      passed: false,
      intentId: intent.id,
      stepEvaluations: [],
      executionPlan: [],
      rejectionReason: graph.reason,
    }
  }

  const { executionPlan } = graph
  const limits = intent.intentPolicy
  const checksRun: string[] = []
  const stepEvaluations: StepEvaluationResult[] = []
  const positionAnalysis = analyzeIntentPosition(intent.steps, executionPlan, policy)

  const finish = (rejectionReason?: IntentRejectionReason): IntentEvaluationResult => {
    const outcome = {
      passed: rejectionReason === undefined,
      ...(rejectionReason !== undefined ? { rejectionReason } : {}),
    }
    return {
      ...outcome,
      intentId: intent.id,
      stepEvaluations,
      executionPlan,
      ...(limits !== undefined || rejectionReason !== undefined
        ? { intentPolicyEvaluation: { ...outcome, positionAnalysis, checksRun } }
        : {}),
    }
  }

  checksRun.push('checkMaxSteps')
  if (!checkMaxSteps(intent)) return finish('too_many_steps')

  if (limits?.allowedChains !== undefined) {
    checksRun.push('checkAllowedChains')
    const { allowedChains } = limits
    if (intent.steps.some(s => !allowedChains.includes(s.action.chain))) return finish('chain_not_allowed')
  }

  checksRun.push('checkStepPolicies')
  for (const step of intent.steps) {
    stepEvaluations.push({
      stepId: step.id,
      evaluation: evaluateDeclared({ action: step.action, policy }),
      skipped: false,
    })
  }
  const required = new Set(intent.steps.filter(s => s.optional !== true).map(s => s.id))
  if (stepEvaluations.some(s => !s.evaluation.passed && required.has(s.stepId))) return finish('step_policy_rejected')

  if (limits === undefined) return finish()

  const spentTokens = new Set(
    intent.steps.flatMap(s => getActionPositionChanges(s.action, policy)).filter(c => c.amount < 0n).map(c => c.token),
  )
  const net = positionAnalysis.netChange.reduce((sum, c) => sum - c.amount, 0n)
  const amounts: Array<[string, TokenAmount | undefined, bigint, IntentRejectionReason]> = [
    ['checkMaxTotalGrossSpend', limits.maxTotalGrossSpend, positionAnalysis.totalGrossOutflow, 'total_gross_spend_exceeded'],
    ['checkMaxNetSpend', limits.maxNetSpend, net, 'net_spend_exceeded'],
    ['checkMaxIntermediateExposure', limits.maxIntermediateExposure, positionAnalysis.maxIntermediateExposure, 'intermediate_exposure_exceeded'],
  ]
  for (const [check, limit, amount, reason] of amounts) {
    if (limit === undefined) continue
    checksRun.push(check)
    if ([...spentTokens].some(token => token !== limit.token)) return finish('multiple_tokens_not_comparable')
    if (amount > limit.amount) return finish(reason)
  }
  return finish()
}
