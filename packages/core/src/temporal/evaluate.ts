// Evaluates temporal rules against the events in the store. The same store
// contents always give the same result.

import { formatAmount } from '../amounts.js'
import type { TokenAmount } from '../types/policy.js'
import type {
  TemporalConsequence,
  TemporalRule,
  TemporalPredicate,
  TemporalEvaluationResult,
  EventStore,
  EventFilter,
  PipelineEvent,
  TriggeredRule,
} from './types.js'

// Pending counts, and so does an unknown outcome, because the money may have moved.
const WAS_SENT: ReadonlySet<string> = new Set(['pending', 'success', 'reverted', 'unknown'])
const MAY_HAVE_MOVED: ReadonlySet<string> = new Set(['pending', 'success', 'unknown'])

function evaluatePredicate(
  predicate: TemporalPredicate,
  store: EventStore,
  spends: TokenAmount[],
  agentId: string,
  ownEventId: string | undefined,
): { triggered: boolean; details: string } {
  const agent = agentId.length > 0 ? { agentId } : {}
  // Events in the window, and everything that is still on its way however long that takes.
  const inWindow = (windowMs: number, statuses: ReadonlySet<string>, filter: EventFilter = {}): PipelineEvent[] => {
    const found = [
      ...store.query({ ...agent, ...filter, windowMs }),
      ...store.query({ ...agent, ...filter, status: 'pending' }),
    ]
    return [...new Map(found.map(e => [e.id, e])).values()]
      .filter(e => e.id !== ownEventId && statuses.has(e.outcome.status))
  }

  switch (predicate.kind) {
    case 'simulation_failure_rate': {
      const filter: EventFilter = {
        status: 'simulation_failed',
        windowMs: predicate.windowMs,
        ...(agentId.length > 0 ? { agentId } : {}),
      }
      const simFailures = store.query(filter)
      const triggered = simFailures.length >= predicate.threshold
      return {
        triggered,
        details: triggered
          ? `${simFailures.length} simulation failures in the last ${predicate.windowMs}ms ` +
            `(threshold: ${predicate.threshold})`
          : `${simFailures.length}/${predicate.threshold} simulation failures in window`,
      }
    }

    case 'contract_call_frequency': {
      const calls = inWindow(predicate.windowMs, WAS_SENT, { contractAddress: predicate.contractAddress })
      const triggered = calls.length >= predicate.threshold
      return {
        triggered,
        details: triggered
          ? `Contract ${predicate.contractAddress.slice(0, 10)}... called ${calls.length} times ` +
            `in ${predicate.windowMs}ms (threshold: ${predicate.threshold})`
          : `${calls.length}/${predicate.threshold} calls to contract in window`,
      }
    }

    case 'success_drought': {
      const filter: EventFilter = {
        status: 'success',
        windowMs: predicate.windowMs,
        ...(agentId.length > 0 ? { agentId } : {}),
      }
      const successes = store.query(filter)
      const triggered = successes.length < predicate.threshold
      return {
        triggered,
        details: triggered
          ? `Only ${successes.length} successful transactions in the last ${predicate.windowMs}ms ` +
            `(minimum required: ${predicate.threshold})`
          : `${successes.length} successes in window (minimum: ${predicate.threshold})`,
      }
    }

    case 'spend_velocity': {
      const spent = inWindow(predicate.windowMs, MAY_HAVE_MOVED)
        .flatMap(e => e.spends ?? [])
        .concat(spends)
        .filter(s => s.token === predicate.token)
      const total = spent.reduce((sum, s) => sum + s.amount, 0n)
      const decimals = spent[0]?.decimals ?? 0
      return {
        triggered: total >= predicate.maxAmount,
        details:
          `${formatAmount(total, decimals)} ${predicate.token} spent in ${predicate.windowMs}ms including this transaction, ` +
          `the limit is ${formatAmount(predicate.maxAmount, decimals)} ${predicate.token}`,
      }
    }

    case 'consecutive_failures': {
      const recentEvents = store.recent(
        predicate.count,
        agentId.length > 0 ? { agentId } : undefined,
      )
      const allFailed =
        recentEvents.length === predicate.count &&
        recentEvents.every(e => e.outcome.status !== 'success')
      return {
        triggered: allFailed,
        details: allFailed
          ? `Last ${predicate.count} consecutive pipeline events all failed`
          : `${recentEvents.filter(e => e.outcome.status !== 'success').length}/${predicate.count} ` +
            `recent events failed (need ${predicate.count} consecutive)`,
      }
    }

    case 'approval_flood': {
      const refused = store
        .query({ windowMs: predicate.windowMs, ...(agentId.length > 0 ? { agentId } : {}) })
        .filter(e => e.outcome.status === 'approval_timeout' || e.outcome.status === 'approval_rejected')
      return {
        triggered: refused.length >= predicate.threshold,
        details:
          `${refused.length} approval requests were refused or not answered in ${predicate.windowMs}ms ` +
          `(threshold: ${predicate.threshold})`,
      }
    }
  }
}

const strength: Record<TemporalConsequence['kind'], number> = {
  reject: 3,
  require_approval: 2,
  flag_for_review: 1,
}

// Evaluates every rule. `spends` is what the current action takes from the wallet.
// `ownEventId` is the pending event of this action, when it is checked again.
export function evaluateTemporalRules(
  rules: TemporalRule[],
  store: EventStore,
  spends: TokenAmount[],
  agentId: string,
  ownEventId?: string,
): TemporalEvaluationResult {
  if (rules.length === 0) {
    return { triggered: false, details: 'No temporal rules configured', all: [] }
  }

  const all: TriggeredRule[] = []
  for (const rule of rules) {
    const { triggered, details } = evaluatePredicate(rule.predicate, store, spends, agentId, ownEventId)
    if (triggered) all.push({ rule, label: rule.label ?? rule.predicate.kind, details })
  }

  const strongest = all.reduce<TriggeredRule | undefined>(
    (best, next) =>
      best === undefined || strength[next.rule.consequence.kind] > strength[best.rule.consequence.kind] ? next : best,
    undefined,
  )
  if (strongest === undefined) {
    return {
      triggered: false,
      details: `All ${rules.length} temporal rule(s) evaluated, none triggered`,
      all,
    }
  }
  return {
    triggered: true,
    rule: strongest.rule,
    consequence: strongest.rule.consequence,
    ...(strongest.rule.label !== undefined ? { label: strongest.rule.label } : {}),
    details: strongest.details,
    all,
  }
}
