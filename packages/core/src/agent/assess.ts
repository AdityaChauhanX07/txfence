import { describeAmount } from '../amounts.js'
import { checkMetadata, findContract } from '../engine/checks.js'
import type { LeafResult } from '../engine/composite.js'
import { evaluateTree, listPolicies } from '../engine/composite.js'
import { evaluate, evaluateDeclared } from '../engine/evaluate.js'
import { bringsSomethingBack, getDeclaredSpends } from '../engine/spends.js'
import { describeError } from '../errors/describe.js'
import { noopTelemetry } from '../telemetry/noop.js'
import { evaluateTemporalRules } from '../temporal/evaluate.js'
import type { TriggeredRule } from '../temporal/types.js'
import { findLimit, tokensOn } from '../tokens.js'
import type { Action } from '../types/action.js'
import type { ChainId, Policy, TokenAmount, TokenEntry } from '../types/policy.js'
import type { PolicyEvaluation, PolicyRejectionReason } from '../types/receipt.js'
import type { SimulationFailure, SimulationResult } from '../types/simulation.js'
import type { PreparedTransaction } from '../types/transaction.js'
import type { AdapterContext, ChainAdapter } from './adapter.js'
import type { AgentOptions } from './options.js'

export type Assessment =
  | { kind: 'rejected'; evaluation: PolicyEvaluation; simulation?: SimulationResult }
  | { kind: 'simulation_failed'; evaluation: PolicyEvaluation; simulation: SimulationResult }
  | {
      kind: 'passed'
      evaluation: PolicyEvaluation
      simulation: SimulationResult
      simulatedAt: number
      transaction: PreparedTransaction
      spends: TokenAmount[]
      // Why a person has to agree. Empty when nobody has to.
      approvalReasons: string[]
      flags: TriggeredRule[]
      adapter: ChainAdapter
      context: AdapterContext
    }

const rejection = (
  evaluation: PolicyEvaluation,
  check: string,
  reason: PolicyRejectionReason,
  message: string,
): PolicyEvaluation => {
  const { spends: _, ...rest } = evaluation
  return { ...rest, passed: false, checksRun: [...evaluation.checksRun, check], rejectionReason: reason, message }
}

// The policy and the policy tree must both pass.
function evaluateAll(
  options: AgentOptions,
  action: Action,
  simulation?: SimulationResult,
): { evaluation: PolicyEvaluation; passingLeaves: LeafResult[] } {
  const { policy, policyNode } = options
  const bound = { action, policy }
  const evaluation = simulation === undefined ? evaluateDeclared(bound) : evaluate(bound, simulation)
  if (!evaluation.passed || policyNode === undefined) return { evaluation, passingLeaves: [] }

  const { result, leaves } = evaluateTree(policyNode, action, simulation)
  const passingLeaves = leaves.filter(l => l.evaluation.passed)
  const checksRun = [...evaluation.checksRun, 'policyNode']
  if (result.passed) return { evaluation: { ...evaluation, checksRun }, passingLeaves }

  const failed = leaves.find(l => !l.evaluation.passed)?.evaluation
  const { spends: _, ...rest } = evaluation
  return {
    passingLeaves,
    evaluation: {
      ...rest,
      passed: false,
      checksRun,
      ...(failed?.rejectionReason !== undefined ? { rejectionReason: failed.rejectionReason } : {}),
      message: `refused by the combined policy${failed?.message !== undefined ? `: ${failed.message}` : ''}`,
    },
  }
}

function approvalReasonsFor(policy: Policy, spends: TokenAmount[]): string[] {
  return spends.flatMap(spend => {
    const threshold = findLimit(policy.humanApprovalThreshold, spend.token)
    if (threshold === undefined) return [`${spend.token} has no approval threshold, so it always needs approval`]
    return spend.amount > threshold.amount
      ? [`${describeAmount(spend)} is more than the approval threshold of ${describeAmount(threshold)}`]
      : []
  })
}

const failedSimulation = (chain: ChainId, failure: SimulationFailure, transaction?: PreparedTransaction): SimulationResult => ({
  success: false,
  wouldRevert: failure.kind === 'reverted',
  ...(failure.kind === 'reverted' ? { revertReason: failure.message } : {}),
  failure,
  chain,
  simulatedAtBlock: 0,
  gasEstimate: 0n,
  gasBufferApplied: 0,
  coverageLevel: 'none',
  caveats: [],
  provider: 'eth_simulateV1',
  ...(transaction !== undefined ? { transaction } : {}),
})

function uniqueTokens(policies: Policy[], chain: ChainId): TokenEntry[] {
  const byAddress = new Map<string, TokenEntry>()
  for (const token of policies.flatMap(p => tokensOn(p, chain))) byAddress.set(token.address.toLowerCase(), token)
  return [...byAddress.values()]
}

// Prepares the transaction, measures what it does and decides whether it may go
// ahead. Nothing is reserved, signed or sent here. submit and dryRun both use it.
export async function assess(action: Action, options: AgentOptions): Promise<Assessment> {
  const telemetry = options.telemetryProvider ?? noopTelemetry
  const { policy, eventStore } = options
  const { chain } = action

  const evaluateInSpan = (simulation?: SimulationResult): ReturnType<typeof evaluateAll> => {
    const span = telemetry.startSpan('txfence.policy.evaluate', {
      'txfence.chain': String(chain),
      'txfence.action.kind': String(action.kind),
    })
    try {
      const result = evaluateAll(options, action, simulation)
      const { passed, rejectionReason } = result.evaluation
      span.setAttribute('txfence.evaluation.passed', passed)
      if (rejectionReason !== undefined) span.setAttribute('txfence.rejection_reason', rejectionReason)
      span.setStatus(passed ? 'ok' : 'error', rejectionReason)
      return result
    } finally {
      span.end()
    }
  }

  const checkRules = (evaluation: PolicyEvaluation, spends: TokenAmount[]): { refused?: PolicyEvaluation; triggered: TriggeredRule[] } => {
    const rules = policy.temporalRules ?? []
    if (rules.length === 0) return { triggered: [] }
    const refuse = (message: string): { refused: PolicyEvaluation; triggered: TriggeredRule[] } => ({
      refused: rejection(evaluation, 'evaluateTemporalRules', 'temporal_rule_triggered', message),
      triggered: [],
    })
    if (eventStore === undefined) return refuse('the policy has temporal rules, but no eventStore is configured')
    try {
      const result = evaluateTemporalRules(rules, eventStore, spends, options.agentId ?? '')
      return result.consequence?.kind === 'reject'
        ? refuse(`temporal rule "${result.label ?? result.rule?.predicate.kind}": ${result.details}`)
        : { triggered: result.all }
    } catch (error) {
      return refuse(`the temporal rules could not be evaluated: ${describeError(error)}`)
    }
  }

  // 1. What the action says about itself.
  const { evaluation: declared } = evaluateInSpan()
  if (!declared.passed) return { kind: 'rejected', evaluation: declared }
  const early = checkRules(declared, getDeclaredSpends(action, policy))
  if (early.refused !== undefined) return { kind: 'rejected', evaluation: early.refused }

  // 2. The one exact transaction.
  const adapter = options.adapters[chain]
  const rpcUrl = options.rpcUrls[chain]
  if (adapter === undefined || rpcUrl === undefined) {
    return {
      kind: 'rejected',
      evaluation: rejection(declared, 'adapter_lookup', 'chain_not_allowed', `no ${adapter === undefined ? 'adapter' : 'rpcUrl'} is configured for ${chain}`),
    }
  }
  const policies = [policy, ...(options.policyNode !== undefined ? listPolicies(options.policyNode) : [])]
  const context: AdapterContext = {
    rpcUrl,
    from: options.signer.address,
    tokens: uniqueTokens(policies, chain),
    gasBufferMultiplier: Math.max(...policies.map(p => p.gasBufferMultiplier)),
  }

  const span = telemetry.startSpan('txfence.simulation', { 'txfence.chain': chain })
  let simulation: SimulationResult
  try {
    let transaction: PreparedTransaction | undefined
    try {
      const prepared = await adapter.prepare(action, context)
      if (!prepared.ok && 'reason' in prepared) {
        span.setStatus('error', prepared.reason)
        return { kind: 'rejected', evaluation: rejection(declared, 'prepareTransaction', prepared.reason, prepared.message) }
      }
      if (prepared.ok) {
        transaction = Object.freeze({ ...prepared.transaction })
        simulation = { ...await adapter.simulate(transaction, context), transaction }
      } else {
        simulation = failedSimulation(chain, prepared.failure)
      }
    } catch (error) {
      simulation = failedSimulation(chain, { kind: 'rpc_error', message: describeError(error) }, transaction)
    }
    span.setAttribute('txfence.simulation.provider', simulation.provider)
    span.setAttribute('txfence.simulation.coverage', simulation.coverageLevel)
    span.setAttribute('txfence.simulation.gas_estimate', Number(simulation.gasEstimate))
    span.setAttribute('txfence.simulation.would_revert', simulation.wouldRevert)
    span.setStatus(simulation.success ? 'ok' : 'error')
  } finally {
    span.end()
  }
  const simulatedAt = Date.now()
  const { transaction } = simulation

  // 3. What it really does.
  const { evaluation, passingLeaves } = evaluateInSpan(simulation)
  if (!simulation.success && simulation.failure?.kind !== 'not_measurable') {
    return { kind: 'simulation_failed', evaluation, simulation }
  }
  if (!evaluation.passed) return { kind: 'rejected', evaluation, simulation }
  // Nothing goes on without a pass that is based on the measured effect.
  if (evaluation.stage !== 'measured' || transaction === undefined || evaluation.spends === undefined) {
    return {
      kind: 'rejected',
      simulation,
      evaluation: rejection(evaluation, 'checkEffect', 'effect_not_measurable', 'the effect of the transaction was not measured'),
    }
  }
  const { spends } = evaluation

  // 4. Pinned contracts, in the policy and in every part of the tree that let this pass.
  const deciding = [policy, ...passingLeaves.map(l => l.policy)]
  for (const p of deciding) {
    const metadata = await checkMetadata({ action, policy: p }, options.metadataVerifier, transaction)
    if (!metadata.passed) {
      return {
        kind: 'rejected',
        simulation,
        evaluation: rejection(evaluation, 'checkMetadata', metadata.reason ?? 'contract_not_verified', metadata.message ?? 'the contract could not be verified'),
      }
    }
  }

  // 5. Recent behaviour, with the measured amounts.
  const { refused, triggered } = checkRules(evaluation, spends)
  if (refused !== undefined) return { kind: 'rejected', evaluation: refused, simulation }
  const flags = triggered.filter(t => t.rule.consequence.kind === 'flag_for_review')

  // 6. Whether a person has to agree.
  const { effects } = simulation
  const withoutReturn =
    action.kind === 'contract_call' && effects !== undefined &&
    effects.balanceChanges.some(c => c.change < 0n) && !bringsSomethingBack(effects, policy, chain) &&
    deciding.some(p => findContract(p, chain, action.contract)?.allowPaymentsWithoutReturn !== true)
  const approvalReasons = [...new Set([
    ...deciding.flatMap(p => approvalReasonsFor(p, spends)),
    ...(withoutReturn ? [`the call takes ${spends.map(describeAmount).join(' and ')} and brings nothing back`] : []),
    ...triggered
      .filter(t => t.rule.consequence.kind === 'require_approval')
      .map(t => `temporal rule "${t.label}": ${t.details}`),
  ])]

  return {
    kind: 'passed',
    evaluation: flags.length === 0 ? evaluation : { ...evaluation, flags: flags.map(f => f.label) },
    simulation,
    simulatedAt,
    transaction,
    spends,
    approvalReasons,
    flags,
    adapter,
    context,
  }
}
