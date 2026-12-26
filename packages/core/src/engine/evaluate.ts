import { getPolicyRejectionMessage } from '../errors/messages.js'
import type { BoundAction } from '../types/action.js'
import type { PolicyEvaluation } from '../types/receipt.js'
import type { SimulationResult } from '../types/simulation.js'
import {
  checkAction,
  checkCalldata,
  checkChain,
  checkContract,
  checkEffect,
  checkGasBuffer,
  checkRecipient,
  checkSimulationRequired,
  checkSlippage,
  checkSpend,
  checkTokens,
  checkTransaction,
} from './checks.js'
import type { CheckResult } from './checks.js'

// Every one of these runs, so that comparing two policies shows all differences.
const declaredChecks = [
  checkChain,
  checkTokens,
  checkContract,
  checkRecipient,
  checkSpend,
  checkSlippage,
  checkCalldata,
]

function summarize(bound: BoundAction, stage: PolicyEvaluation['stage'], results: CheckResult[]): PolicyEvaluation {
  const checksRun = results.map(r => r.name)
  const failed = results.find(r => !r.passed)
  if (failed === undefined) return { passed: true, stage, checksRun }
  return {
    passed: false,
    stage,
    checksRun,
    ...(failed.reason !== undefined
      ? { rejectionReason: failed.reason, message: failed.message ?? getPolicyRejectionMessage(failed.reason, bound) }
      : {}),
  }
}

function runDeclared(bound: BoundAction): CheckResult[] {
  const shape = checkAction(bound)
  return shape.passed ? [shape, ...declaredChecks.map(check => check(bound))] : [shape]
}

// Checks only what the action says about itself. A pass is not permission to send.
export function evaluateDeclared(bound: BoundAction): PolicyEvaluation {
  return summarize(bound, 'declared', runDeclared(bound))
}

// Checks the action and, when a simulation is given, the measured effect of the
// exact transaction. Only a pass at stage 'measured' may be sent.
export function evaluate(bound: BoundAction, simulation?: SimulationResult): PolicyEvaluation {
  const results = [
    ...runDeclared(bound),
    checkSimulationRequired(bound, simulation),
    checkGasBuffer(bound, simulation),
  ]
  const transaction = simulation?.transaction
  const effects = simulation?.effects
  if (results.some(r => !r.passed) || transaction === undefined || effects === undefined) {
    return summarize(bound, 'declared', results)
  }

  const same = checkTransaction(bound, transaction)
  if (!same.passed) return summarize(bound, 'measured', [...results, same])
  const effect = checkEffect(bound, transaction, effects)
  return {
    ...summarize(bound, 'measured', [...results, same, effect]),
    ...(effect.spends !== undefined ? { spends: effect.spends } : {}),
  }
}
