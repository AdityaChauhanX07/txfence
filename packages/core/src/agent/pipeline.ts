import { randomUUID } from 'node:crypto'
import { reserveCaps } from '../caps/reservation.js'
import type { CapReservation } from '../caps/reservation.js'
import { describeError } from '../errors/describe.js'
import type { NotificationEvent } from '../notifications/types.js'
import { noopTelemetry } from '../telemetry/noop.js'
import type { PipelineEventOutcome } from '../temporal/types.js'
import type { Action } from '../types/action.js'
import type { TokenAmount } from '../types/policy.js'
import { formatExecutionFailureReason } from '../types/receipt.js'
import type {
  ExecutionFailureReason,
  ExecutionResult,
  PolicyEvaluation,
  PolicyRejectionReason,
  SuccessReceipt,
  UnknownOutcomeReason,
} from '../types/receipt.js'
import type { SimulationResult } from '../types/simulation.js'
import type { SignedTransaction } from '../types/transaction.js'
import { buildApprovalRequest, waitForDecision } from './approve.js'
import { assess } from './assess.js'
import type { Assessment } from './assess.js'
import type { AgentOptions, PipelineAuditOutcome } from './options.js'

type Run = {
  result: ExecutionResult
  evaluation: PolicyEvaluation
  simulation?: SimulationResult
  spends?: TokenAmount[]
}

type Passed = Extract<Assessment, { kind: 'passed' }>

// Signing and sending happen one at a time per wallet, so that two transactions
// never use the same nonce. This covers one process.
const walletQueues = new Map<string, Promise<unknown>>()

async function inWalletQueue<T>(wallet: string, work: () => Promise<T>): Promise<T> {
  const previous = walletQueues.get(wallet) ?? Promise.resolve()
  const current = previous.then(work, work)
  walletQueues.set(wallet, current)
  try {
    return await current
  } finally {
    if (walletQueues.get(wallet) === current) walletQueues.delete(wallet)
  }
}

export function notify(options: AgentOptions, event: NotificationEvent): void {
  const { notificationProvider } = options
  if (notificationProvider === undefined) return
  Promise.resolve()
    .then(() => notificationProvider.notify(event))
    .catch((error: unknown) => {
      console.error(`[txfence] notification "${event.kind}" could not be delivered: ${describeError(error)}`)
    })
}

function rejected(
  action: Action,
  evaluation: PolicyEvaluation,
  check: string,
  reason: PolicyRejectionReason,
  message: string,
): ExecutionResult {
  return {
    status: 'policy_rejected',
    action,
    evaluation: {
      ...evaluation,
      passed: false,
      checksRun: [...evaluation.checksRun, check],
      rejectionReason: reason,
      message,
    },
  }
}

async function approve(action: Action, passed: Passed, options: AgentOptions): Promise<ExecutionResult | 'approved'> {
  const { approvalProvider, policy } = options
  const { approvalReasons, evaluation, spends } = passed
  if (approvalReasons.length === 0) return 'approved'
  if (approvalProvider === undefined) {
    return rejected(
      action, evaluation, 'checkApproval', 'approval_provider_missing',
      `this needs human approval (${approvalReasons.join('; ')}), but no approvalProvider is configured`,
    )
  }

  const request = buildApprovalRequest({ ...passed, action, policy, reasons: approvalReasons })
  const span = (options.telemetryProvider ?? noopTelemetry).startSpan('txfence.approval', { 'txfence.chain': action.chain })
  try {
    try {
      await approvalProvider.request(request)
    } catch (error) {
      span.setStatus('error', 'request failed')
      return { status: 'execution_failed', action, reason: { code: 'approval_failed', message: describeError(error) } }
    }
    notify(options, {
      kind: 'approval_requested',
      action,
      requestedAt: Date.parse(request.requestedAt),
      expiresAt: Date.parse(request.expiresAt),
      reasons: approvalReasons,
      spends,
    })

    const outcome = await waitForDecision(approvalProvider, request)
    span.setAttribute('txfence.approval.decision', outcome.decision)
    span.setStatus(outcome.decision === 'approved' ? 'ok' : 'error')
    notify(options, { kind: 'approval_decision', action, decision: outcome.decision, decidedAt: Date.now() })

    const bound = { action, policy }
    switch (outcome.decision) {
      case 'approved':
        return 'approved'
      case 'rejected':
        return { status: 'approval_rejected', action: bound }
      case 'timeout':
        return {
          status: 'approval_timeout',
          action: bound,
          ...(outcome.detail !== undefined ? { detail: outcome.detail } : {}),
        }
    }
  } finally {
    span.end()
  }
}

// Everything between a passed assessment and the final result. The reserved caps
// are given back in one place, unless the money may have moved.
async function execute(
  action: Action,
  passed: Passed,
  reservation: CapReservation,
  options: AgentOptions,
): Promise<ExecutionResult> {
  const { adapter, context, transaction, evaluation, simulation, simulatedAt } = passed
  const { policy, receiptStore, signer } = options
  const { rpcUrl } = context

  let signed: SignedTransaction | undefined
  let mayHaveMoved = false

  const unknown = (code: UnknownOutcomeReason['code'], message: string): ExecutionResult => ({
    status: 'unknown',
    action,
    txHash: signed?.hash ?? '',
    reason: { code, message },
    heldCapLocks: reservation.held(),
  })
  const failed = (code: ExecutionFailureReason['code'], message: string): ExecutionResult => ({
    status: 'execution_failed',
    action,
    reason: { code, message },
  })

  try {
    const approval = await approve(action, passed, options)
    if (approval !== 'approved') return approval

    const stalenessMs = Date.now() - simulatedAt
    if (policy.simulationStalenessMs !== undefined && stalenessMs >= policy.simulationStalenessMs) {
      return { status: 'simulation_stale', action, simulation, stalenessMs }
    }

    const sending = await inWalletQueue(`${transaction.chain}:${transaction.from.toLowerCase()}`, async () => {
      try {
        signed = await adapter.sign(transaction, signer, context)
      } catch (error) {
        // By name, because the adapter can come from another copy of this package.
        return error instanceof Error && error.name === 'NonceChangedError'
          ? failed('nonce_changed', error.message)
          : failed('signing_failed', describeError(error))
      }
      mayHaveMoved = true
      try {
        await adapter.send(signed, { chain: transaction.chain, rpcUrl, mevProtection: policy.mevProtection ?? 'none' })
        return signed
      } catch (error) {
        return unknown('send_failed', `sending reported an error, but the transaction may still be mined: ${describeError(error)}`)
      }
    })
    if ('status' in sending) return sending

    let outcome
    try {
      outcome = await adapter.confirm(sending.hash, { chain: transaction.chain, rpcUrl })
    } catch (error) {
      return unknown('not_confirmed', `the transaction was sent, but not confirmed: ${describeError(error)}`)
    }

    if (outcome.status === 'reverted') {
      mayHaveMoved = false
      return {
        status: 'reverted',
        action,
        txHash: sending.hash,
        blockNumber: outcome.blockNumber,
        gasUsed: outcome.gasUsed,
      }
    }

    const receipt: SuccessReceipt = {
      status: 'success',
      action,
      policyEvaluation: evaluation,
      simulation,
      txHash: sending.hash,
      confirmedAtBlock: outcome.blockNumber,
      confirmedAtMs: Date.now(),
      gasUsed: outcome.gasUsed,
    }
    try {
      await receiptStore?.save(receipt)
    } catch (error) {
      return unknown('receipt_not_saved', `the transaction was mined, but its receipt could not be saved: ${describeError(error)}`)
    }
    try {
      await reservation.commit()
    } catch (error) {
      return unknown('cap_not_committed', `the transaction was mined, but a cap could not be updated: ${describeError(error)}`)
    }
    return { status: 'success', receipt }
  } catch (error) {
    return mayHaveMoved
      ? unknown('unexpected_error', `the transaction was sent, then something failed: ${describeError(error)}`)
      : failed('unexpected_error', describeError(error))
  } finally {
    if (!mayHaveMoved) await reservation.release()
  }
}

async function run(action: Action, options: AgentOptions): Promise<Run> {
  const assessment = await assess(action, options)
  const { evaluation, simulation } = assessment

  if (assessment.kind === 'rejected') {
    return { result: { status: 'policy_rejected', action, evaluation }, evaluation, ...(simulation !== undefined ? { simulation } : {}) }
  }
  if (assessment.kind === 'simulation_failed') {
    return { result: { status: 'simulation_failed', action, simulation: assessment.simulation }, evaluation, simulation: assessment.simulation }
  }

  const { flags, spends } = assessment
  if (flags.length > 0) {
    notify(options, { kind: 'flagged_for_review', action, rules: flags.map(({ label, details }) => ({ label, details })) })
  }

  const base = { evaluation, simulation: assessment.simulation, spends }
  const caps = await reserveCaps(options.policy.capLocks ?? [], spends, options.capLockProvider)
  if (!caps.granted) {
    return { ...base, result: rejected(action, evaluation, 'checkCapLock', 'cap_lock_unavailable', caps.message) }
  }

  const span = (options.telemetryProvider ?? noopTelemetry).startSpan('txfence.execution', {
    'txfence.chain': action.chain,
    'txfence.action.kind': action.kind,
  })
  try {
    const result = await execute(action, assessment, caps.reservation, options)
    span.setStatus(result.status === 'success' ? 'ok' : 'error', result.status)
    return { ...base, result }
  } finally {
    span.end()
  }
}

function auditOutcome(result: ExecutionResult): PipelineAuditOutcome {
  switch (result.status) {
    case 'success':
      return {
        status: 'success',
        txHash: result.receipt.txHash,
        confirmedAtBlock: result.receipt.confirmedAtBlock,
        gasUsed: result.receipt.gasUsed.toString(),
      }
    case 'policy_rejected':
      return { status: 'policy_rejected', reason: result.evaluation.rejectionReason }
    case 'simulation_stale':
      return { status: 'simulation_stale', stalenessMs: result.stalenessMs }
    case 'execution_failed':
      return { status: 'execution_failed', reason: formatExecutionFailureReason(result.reason) }
    case 'reverted':
      return { status: 'reverted', txHash: result.txHash, blockNumber: result.blockNumber }
    case 'unknown':
      return { status: 'unknown', txHash: result.txHash, reason: result.reason.message }
    case 'simulation_failed':
    case 'approval_timeout':
    case 'approval_rejected':
      return { status: result.status }
  }
}

const hashOf = (result: ExecutionResult): string | undefined =>
  result.status === 'success' ? result.receipt.txHash
  : result.status === 'reverted' || result.status === 'unknown' ? result.txHash
  : undefined

function eventOutcome(result: ExecutionResult): PipelineEventOutcome {
  const txHash = hashOf(result)
  const reason = result.status === 'policy_rejected' ? result.evaluation.rejectionReason : undefined
  return {
    status: reason === 'temporal_rule_triggered' ? 'temporal_rejected' : result.status,
    ...(txHash !== undefined ? { txHash } : {}),
    ...(reason !== undefined ? { rejectionReason: reason } : {}),
  }
}

// Writes the outcome to the audit log and the event store. Returns what went wrong.
async function writeLogs(
  action: Action,
  { result, evaluation, simulation, spends }: Run,
  options: AgentOptions,
  intent?: IntentContext,
): Promise<string | undefined> {
  const problems: string[] = []
  const { auditLog, eventStore, policy, agentId } = options
  try {
    await auditLog?.record({
      id: randomUUID(),
      timestamp: Date.now(),
      action,
      policySnapshot: policy,
      evaluation: result.status === 'policy_rejected' ? result.evaluation : evaluation,
      ...(simulation !== undefined ? { simulation } : {}),
      outcome: auditOutcome(result),
      ...(intent !== undefined ? { intentId: intent.intentId, intentStepId: intent.stepId } : {}),
    })
  } catch (error) {
    problems.push(`the audit log entry could not be written: ${describeError(error)}`)
  }
  try {
    eventStore?.record({
      id: randomUUID(),
      timestamp: Date.now(),
      agentId: agentId ?? '',
      chain: action.chain,
      action,
      outcome: eventOutcome(result),
      ...(spends !== undefined && (result.status === 'success' || result.status === 'unknown') ? { spends } : {}),
      ...(evaluation.flags !== undefined ? { flags: evaluation.flags } : {}),
    })
  } catch (error) {
    problems.push(`the event could not be recorded: ${describeError(error)}`)
  }
  return problems.length === 0 ? undefined : problems.join('; ')
}

function notifyResult(result: ExecutionResult, options: AgentOptions): void {
  switch (result.status) {
    case 'success':
      return notify(options, { kind: 'execution_success', receipt: result.receipt })
    case 'policy_rejected':
      if (result.evaluation.rejectionReason === undefined) return
      return notify(options, {
        kind: 'policy_rejected',
        action: result.action,
        reason: result.evaluation.rejectionReason,
        evaluation: result.evaluation,
      })
    case 'execution_failed':
      return notify(options, { kind: 'execution_failed', action: result.action, reason: result.reason })
    case 'reverted':
      return notify(options, { kind: 'execution_reverted', action: result.action, txHash: result.txHash })
    case 'unknown':
      return notify(options, { kind: 'execution_unknown', action: result.action, txHash: result.txHash, reason: result.reason })
    default:
      return
  }
}

export type IntentContext = { intentId: string; stepId: string }

// The only way a transaction is sent. Agents and intents both end up here.
export async function runPipeline(
  action: Action,
  options: AgentOptions,
  intent?: IntentContext,
): Promise<ExecutionResult> {
  const span = (options.telemetryProvider ?? noopTelemetry).startSpan('txfence.pipeline', {
    'txfence.chain': String(action.chain),
    'txfence.action.kind': String(action.kind),
  })
  try {
    const outcome = await run(action, options)
    let { result } = outcome

    const problem = await writeLogs(action, outcome, options, intent)
    if (problem !== undefined) {
      const txHash = hashOf(result)
      console.error(`[txfence] ${problem}`)
      if (txHash !== undefined && result.status !== 'unknown') {
        const known = result.status === 'success' ? 'the transaction was mined' : 'the transaction reverted'
        result = {
          status: 'unknown',
          action,
          txHash,
          reason: { code: 'not_logged', message: `${known}, but ${problem}` },
          heldCapLocks: [],
        }
      }
    }

    const txHash = hashOf(result)
    span.setAttribute('txfence.status', result.status)
    if (txHash !== undefined) span.setAttribute('txfence.tx_hash', txHash)
    if (result.status === 'success') span.setAttribute('txfence.confirmed_at_block', result.receipt.confirmedAtBlock)
    if (result.status === 'policy_rejected') span.setAttribute('txfence.rejection_reason', result.evaluation.rejectionReason ?? '')
    if (result.status === 'simulation_stale') span.setAttribute('txfence.staleness_ms', result.stalenessMs)
    span.setStatus(result.status === 'success' ? 'ok' : 'error', result.status)
    notifyResult(result, options)
    return result
  } finally {
    span.end()
  }
}
