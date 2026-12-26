import { reserveCaps } from '../caps/reservation.js'
import { noopTelemetry } from '../telemetry/noop.js'
import type { Action } from '../types/action.js'
import { assess, rejection } from './assess.js'
import type { DryRunBlocker, DryRunResult } from './dry-run.js'
import type { AgentOptions } from './options.js'
import { checkRules, withFlags } from './rules.js'

// The same checks as a real submission, without asking anyone, signing or sending.
export async function runDryRun(action: Action, options: AgentOptions): Promise<DryRunResult> {
  const span = (options.telemetryProvider ?? noopTelemetry).startSpan('txfence.dry_run', {
    'txfence.chain': String(action.chain),
    'txfence.action.kind': String(action.kind),
  })
  try {
    const dryRunAt = Date.now()
    const assessment = await assess(action, options)
    const { simulation } = assessment
    let { evaluation } = assessment
    const blockers: DryRunBlocker[] = []
    let approvalRequired = false
    let capLockAvailable = true

    if (assessment.kind === 'rejected') {
      blockers.push({
        kind: 'policy_rejected',
        reason: evaluation.rejectionReason ?? 'transaction_mismatch',
        message: evaluation.message ?? 'refused by the policy',
      })
    } else if (assessment.kind === 'simulation_failed') {
      blockers.push({ kind: 'simulation_failed', message: assessment.simulation.failure?.message ?? 'the simulation failed' })
    } else {
      const rules = checkRules(options, assessment.spends)
      if (rules.refused !== undefined) {
        evaluation = rejection(evaluation, 'evaluateTemporalRules', 'temporal_rule_triggered', rules.refused)
        blockers.push({ kind: 'policy_rejected', reason: 'temporal_rule_triggered', message: rules.refused })
      } else {
        evaluation = withFlags(evaluation, rules.flags)
        const reasons = [...assessment.approvalReasons, ...rules.approvalReasons]
        if (reasons.length > 0) {
          approvalRequired = true
          blockers.push({ kind: 'approval_required', reasons })
        }
        const caps = await reserveCaps(options.policy.capLocks ?? [], assessment.spends, options.capLockProvider)
        if (caps.granted) {
          await caps.reservation.release()
        } else {
          capLockAvailable = false
          blockers.push({ kind: 'cap_lock_unavailable', message: caps.message })
        }
      }
    }

    const wouldProceed = blockers.length === 0
    span.setAttribute('txfence.dry_run.would_proceed', wouldProceed)
    span.setAttribute('txfence.dry_run.blocker_count', blockers.length)
    span.setStatus(wouldProceed ? 'ok' : 'error', blockers[0]?.kind)
    return {
      action,
      evaluation,
      ...(simulation !== undefined ? { simulation } : {}),
      spends: assessment.kind === 'passed' ? assessment.spends : [],
      approvalRequired,
      capLockAvailable,
      wouldProceed,
      blockers,
      dryRunAt,
    }
  } finally {
    span.end()
  }
}
