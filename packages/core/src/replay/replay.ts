import { compareEvaluations } from '../diff/changes.js'
import { evaluate, evaluateDeclared } from '../engine/evaluate.js'
import type { Policy } from '../types/policy.js'
import type { ReplayableAuditLog, ReplayDirection, ReplayEntry, ReplayOptions, ReplayResult } from './types.js'

// Checks past transactions from an audit log against a new policy: what would have
// happened if this policy had been active?
export async function replayAuditLog(
  auditLog: ReplayableAuditLog,
  newPolicy: Policy,
  options?: ReplayOptions,
): Promise<ReplayResult> {
  const replayedAt = Date.now()

  const rawEntries = await auditLog.query({
    ...(options?.from !== undefined ? { from: options.from } : {}),
    ...(options?.to !== undefined ? { to: options.to } : {}),
    ...(options?.actionKind !== undefined ? { actionKind: options.actionKind } : {}),
    ...(options?.chain !== undefined ? { chain: options.chain } : {}),
  })

  const entries: ReplayEntry[] = []
  let skipped = 0

  for (const entry of rawEntries) {
    if (entry.evaluation === undefined || entry.action === undefined) {
      skipped++
      continue
    }

    const bound = { action: entry.action, policy: newPolicy }
    const useSimulation = options?.includeSimulation !== false && entry.simulation?.effects !== undefined
    const replayEvaluation = useSimulation ? evaluate(bound, entry.simulation) : evaluateDeclared(bound)
    const comparison = compareEvaluations(entry.evaluation, replayEvaluation)
    if (options?.onlyChanged === true && !comparison.changed) continue

    entries.push({
      auditEntryId: entry.id,
      timestamp: entry.timestamp,
      action: entry.action,
      originalEvaluation: entry.evaluation,
      replayEvaluation,
      originalStatus: entry.outcome.status,
      ...comparison,
    })
  }

  const count = (direction: ReplayDirection): number => entries.filter(e => e.direction === direction).length
  const changed = entries.filter(e => e.changed).length
  return {
    policy: newPolicy,
    replayedAt,
    entries,
    summary: {
      total: entries.length,
      changed,
      newlyAllowed: count('newly_allowed'),
      newlyRejected: count('newly_rejected'),
      rejectionReasonChanged: count('rejection_reason_changed'),
      unchanged: entries.length - changed,
      skipped,
    },
  }
}
