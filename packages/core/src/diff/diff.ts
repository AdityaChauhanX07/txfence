import { evaluate, evaluateDeclared } from '../engine/evaluate.js'
import type { Policy } from '../types/policy.js'
import { compareEvaluations } from './changes.js'
import type { ActionDiffDirection, ActionDiffResult, PolicyDiff, PolicyDiffInput } from './types.js'

// Shows what changes when policy A is replaced by policy B. An action that comes
// with a simulation is checked in full, any other only by what it declares.
export function diffPolicies(input: PolicyDiffInput): PolicyDiff {
  const { policyA, policyB, actions } = input

  const results = actions.map(({ action, simulationResult }): ActionDiffResult => {
    const evaluateWith = (policy: Policy) =>
      simulationResult === undefined ? evaluateDeclared({ action, policy }) : evaluate({ action, policy }, simulationResult)
    const evaluationA = evaluateWith(policyA)
    const evaluationB = evaluateWith(policyB)
    return {
      action,
      ...(simulationResult !== undefined ? { simulationResult } : {}),
      evaluationA,
      evaluationB,
      ...compareEvaluations(evaluationA, evaluationB),
    }
  })

  const count = (direction: ActionDiffDirection): number => results.filter(r => r.direction === direction).length
  const changed = results.filter(r => r.changed).length
  return {
    policyA,
    policyB,
    results,
    summary: {
      total: results.length,
      changed,
      newlyAllowed: count('newly_allowed'),
      newlyRejected: count('newly_rejected'),
      rejectionReasonChanged: count('rejection_reason_changed'),
      unchanged: results.length - changed,
      requiresSimulation: actions.filter(a => a.simulationResult === undefined).length,
    },
  }
}
