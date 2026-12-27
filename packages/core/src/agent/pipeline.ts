import { randomUUID } from 'node:crypto'
import { sameAddress } from '../address.js'
import { describeAmount } from '../amounts.js'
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
import { buildApprovalRequest, sleep, waitForDecision } from './approve.js'
import { assess, rejection } from './assess.js'
import type { Assessment } from './assess.js'
import type { AgentOptions, PipelineAuditOutcome } from './options.js'
import { checkRules, countPayment, withFlags } from './rules.js'

type Run = {
  result: ExecutionResult
  evaluation: PolicyEvaluation
  simulation?: SimulationResult
  spends?: TokenAmount[]
  // The entry that counts this payment while its result is not known.
  eventId?: string
}

type Passed = Extract<Assessment, { kind: 'passed' }>

// Used when the policy sets no simulationStalenessMs.
const DEFAULT_STALENESS_MS = 60_000
// How often a transaction is prepared again when others keep using the wallet.
const MAX_ATTEMPTS = 4

// Nonces this process has used, by wallet, and until when to remember them. An endpoint
// that does not know the last payment yet would hand out the same nonce again, and the
// next payment would replace the one before or fail.
const usedNonces = new Map<string, Map<number, number>>()
const REMEMBER_NONCE_MS = 60_000

const isUsed = (wallet: string, nonce: number): boolean => (usedNonces.get(wallet)?.get(nonce) ?? 0) > Date.now()

function rememberNonce(wallet: string, nonce: number, until: number): void {
  const nonces = usedNonces.get(wallet) ?? new Map<number, number>()
  for (const [old, end] of nonces) if (end <= Date.now()) nonces.delete(old)
  usedNonces.set(wallet, nonces.set(nonce, until))
}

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
    evaluation: rejection(evaluation, check, reason, message),
  }
}

// The result of an assessment that did not pass.
const refusal = (action: Action, assessment: Exclude<Assessment, Passed>): ExecutionResult =>
  assessment.kind === 'rejected'
    ? { status: 'policy_rejected', action, evaluation: assessment.evaluation }
    : { status: 'simulation_failed', action, simulation: assessment.simulation }

// What a second check found that the first one, or the person, did not agree to.
function findChange(agreed: Passed, next: Passed, approved: boolean): string | undefined {
  const [a, b] = [agreed.transaction, next.transaction]
  if (
    a.chain !== b.chain || a.chainId !== b.chainId || !sameAddress(a.from, b.from) || !sameAddress(a.to, b.to) ||
    a.value !== b.value || a.data.toLowerCase() !== b.data.toLowerCase()
  ) {
    return 'the transaction itself is not the same any more'
  }
  const before = approved ? 'a person approved' : 'the check before allowed'
  for (const spend of next.spends) {
    const known = agreed.spends.find(s => s.token === spend.token)
    if (known === undefined || spend.amount > known.amount) {
      return `the transaction would now take ${describeAmount(spend)}, but ${before} ` +
        `${known === undefined ? `no ${spend.token}` : `only ${describeAmount(known)}`}`
    }
  }
  return approved && next.withoutReturn && !agreed.withoutReturn
    ? 'the call would now bring nothing back, which was not the case when a person approved it'
    : undefined
}

async function approve(action: Action, passed: Passed, options: AgentOptions): Promise<ExecutionResult | 'approved'> {
  const { approvalProvider, policy } = options
  const { approvalReasons, evaluation, spends } = passed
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
  first: Passed,
  reservation: CapReservation,
  eventId: string,
  options: AgentOptions,
): Promise<{ result: ExecutionResult; last: Passed }> {
  const { policy, receiptStore, signer } = options
  const { adapter, context } = first
  const { rpcUrl } = context
  const { chain, from } = first.transaction
  const wallet = `${chain}:${from.toLowerCase()}`

  // Caps, rules and the approval are for the amounts in `agreed`: those of the first
  // check, or those a person saw. A later check may only find the same or less.
  let agreed = first
  let last = first
  let approved = false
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

  // Prepares the same transaction with a new nonce and new fees, measures it and
  // checks everything once more.
  const checkAgain = async (): Promise<ExecutionResult | undefined> => {
    const next = await assess(action, options, true)
    if (next.kind !== 'passed') return refusal(action, next)
    const rules = checkRules(options, next.spends, eventId)
    if (rules.refused !== undefined) {
      return rejected(action, next.evaluation, 'evaluateTemporalRules', 'temporal_rule_triggered', rules.refused)
    }
    const change = findChange(agreed, next, approved)
    if (change !== undefined) {
      return rejected(action, next.evaluation, 'checkAgain', 'changed_since_check', `${change}. Nothing was sent. Submit it again`)
    }
    last = {
      ...next,
      evaluation: { ...next.evaluation, ...(first.evaluation.flags !== undefined ? { flags: first.evaluation.flags } : {}) },
      approvalReasons: [...next.approvalReasons, ...rules.approvalReasons],
    }
    return undefined
  }

  const sign = async (): Promise<ExecutionResult | 'signed' | 'needs_approval'> => {
    const maxAgeMs = policy.simulationStalenessMs ?? DEFAULT_STALENESS_MS
    const age = (): number => Date.now() - last.simulatedAt
    // Time has passed while a person decided, so the first check is not enough.
    let again = approved
    for (let attempt = 1; ; attempt++) {
      if (again || age() >= maxAgeMs) {
        const refused = await checkAgain()
        if (refused !== undefined) return refused
        if (!approved && last.approvalReasons.length > 0) return 'needs_approval'
        const stalenessMs = age()
        if (stalenessMs >= maxAgeMs) return { status: 'simulation_stale', action, simulation: last.simulation, stalenessMs }
      }
      if (isUsed(wallet, last.transaction.nonce)) {
        if (attempt === MAX_ATTEMPTS) {
          return failed('nonce_changed', 'the RPC endpoint does not know the payment before this one yet. Try again later')
        }
        await sleep(attempt * 500)
        again = true
        continue
      }
      try {
        signed = await adapter.sign(last.transaction, signer, context)
        return 'signed'
      } catch (error) {
        // By name, because the adapter can come from another copy of this package.
        if (!(error instanceof Error && error.name === 'NonceChangedError')) return failed('signing_failed', describeError(error))
        if (attempt === MAX_ATTEMPTS) return failed('nonce_changed', error.message)
        again = true
      }
    }
  }

  const signAndSend = (): Promise<ExecutionResult | SignedTransaction | 'needs_approval'> =>
    inWalletQueue(wallet, async () => {
      const outcome = await sign()
      if (outcome !== 'signed') return outcome
      if (signed === undefined) return failed('signing_failed', 'the adapter returned no signed transaction')
      mayHaveMoved = true
      try {
        await adapter.send(signed, { chain, rpcUrl, mevProtection: policy.mevProtection ?? 'none' })
        rememberNonce(wallet, last.transaction.nonce, Infinity)
        return signed
      } catch (error) {
        return unknown('send_failed', `sending reported an error, but the transaction may still be mined: ${describeError(error)}`)
      }
    })

  const work = async (): Promise<ExecutionResult> => {
    let sending: Awaited<ReturnType<typeof signAndSend>> = 'needs_approval'
    if (first.approvalReasons.length === 0) sending = await signAndSend()
    // Also when only the second check found a reason to ask. A person is asked once.
    if (sending === 'needs_approval') {
      const approval = await approve(action, last, options)
      if (approval !== 'approved') return approval
      approved = true
      agreed = last
      sending = await signAndSend()
    }
    if (sending === 'needs_approval') return failed('unexpected_error', 'the approval was not used')
    if ('status' in sending) return sending

    let outcome
    try {
      outcome = await adapter.confirm(sending.hash, { chain, rpcUrl })
      rememberNonce(wallet, last.transaction.nonce, Date.now() + REMEMBER_NONCE_MS)
    } catch (error) {
      // It may never be mined, so its nonce is free again.
      rememberNonce(wallet, last.transaction.nonce, 0)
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
      policyEvaluation: last.evaluation,
      simulation: last.simulation,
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
  }

  try {
    return { result: await work(), last }
  } catch (error) {
    const result = mayHaveMoved
      ? unknown('unexpected_error', `the transaction was sent, then something failed: ${describeError(error)}`)
      : failed('unexpected_error', describeError(error))
    return { result, last }
  } finally {
    if (!mayHaveMoved) await reservation.release()
  }
}

async function run(action: Action, options: AgentOptions): Promise<Run> {
  const assessment = await assess(action, options)
  if (assessment.kind !== 'passed') {
    const { evaluation, simulation } = assessment
    return { result: refusal(action, assessment), evaluation, ...(simulation !== undefined ? { simulation } : {}) }
  }

  const { evaluation, simulation, spends } = assessment
  const caps = await reserveCaps(options.policy.capLocks ?? [], spends, options.capLockProvider)
  if (!caps.granted) {
    return { evaluation, simulation, result: rejected(action, evaluation, 'checkCapLock', 'cap_lock_unavailable', caps.message) }
  }

  const counted = countPayment(action, options, spends)
  if (counted.refused !== undefined) {
    await caps.reservation.release()
    return {
      evaluation,
      simulation,
      result: rejected(action, evaluation, 'evaluateTemporalRules', 'temporal_rule_triggered', counted.refused),
    }
  }
  const { eventId, flags } = counted
  if (flags.length > 0) {
    notify(options, { kind: 'flagged_for_review', action, rules: flags.map(({ label, details }) => ({ label, details })) })
  }
  const passed: Passed = {
    ...assessment,
    evaluation: withFlags(evaluation, flags),
    approvalReasons: [...assessment.approvalReasons, ...counted.approvalReasons],
  }

  const span = (options.telemetryProvider ?? noopTelemetry).startSpan('txfence.execution', {
    'txfence.chain': action.chain,
    'txfence.action.kind': action.kind,
  })
  try {
    const { result, last } = await execute(action, passed, caps.reservation, eventId, options)
    span.setStatus(result.status === 'success' ? 'ok' : 'error', result.status)
    return { eventId, evaluation: last.evaluation, simulation: last.simulation, spends: last.spends, result }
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
  { result, evaluation, simulation, spends, eventId }: Run,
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
    // The final result takes the place of the pending entry.
    eventStore?.atomically(() => {
      if (eventId !== undefined) eventStore.remove(eventId)
      eventStore.record({
        id: randomUUID(),
        timestamp: Date.now(),
        agentId: agentId ?? '',
        chain: action.chain,
        action,
        outcome: eventOutcome(result),
        ...(spends !== undefined && (result.status === 'success' || result.status === 'unknown') ? { spends } : {}),
        ...(evaluation.flags !== undefined ? { flags: evaluation.flags } : {}),
      })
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
