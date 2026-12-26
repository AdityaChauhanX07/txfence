import { randomUUID } from 'node:crypto'
import { describeError } from '../errors/describe.js'
import { evaluateTemporalRules } from '../temporal/evaluate.js'
import type { TriggeredRule } from '../temporal/types.js'
import type { Action } from '../types/action.js'
import type { TokenAmount } from '../types/policy.js'
import type { PolicyEvaluation } from '../types/receipt.js'
import type { AgentOptions } from './options.js'

export type RuleCheck =
  | { refused: string }
  | { refused?: never; approvalReasons: string[]; flags: TriggeredRule[] }

export const withFlags = (evaluation: PolicyEvaluation, flags: TriggeredRule[]): PolicyEvaluation =>
  flags.length === 0 ? evaluation : { ...evaluation, flags: flags.map(f => f.label) }

const nothing: RuleCheck = { approvalReasons: [], flags: [] }

// Checks the rules about recent behaviour. `ownEventId` leaves out the entry this
// action already has, when it is checked again.
export function checkRules(options: AgentOptions, spends: TokenAmount[], ownEventId?: string): RuleCheck {
  const { policy, eventStore } = options
  const rules = policy.temporalRules ?? []
  if (rules.length === 0) return nothing
  if (eventStore === undefined) return { refused: 'the policy has temporal rules, but no eventStore is configured' }
  try {
    const result = evaluateTemporalRules(rules, eventStore, spends, options.agentId ?? '', ownEventId)
    if (result.consequence?.kind === 'reject') {
      return { refused: `temporal rule "${result.label ?? result.rule?.predicate.kind}": ${result.details}` }
    }
    return {
      approvalReasons: result.all
        .filter(t => t.rule.consequence.kind === 'require_approval')
        .map(t => `temporal rule "${t.label}": ${t.details}`),
      flags: result.all.filter(t => t.rule.consequence.kind === 'flag_for_review'),
    }
  } catch (error) {
    return { refused: `the temporal rules could not be evaluated: ${describeError(error)}` }
  }
}

// Checks the rules and counts the payment in one step. From here on every other
// payment sees it, until its result is known.
export function countPayment(action: Action, options: AgentOptions, spends: TokenAmount[]): RuleCheck & { eventId: string } {
  const { eventStore, agentId } = options
  const eventId = randomUUID()
  if (eventStore === undefined) return { ...checkRules(options, spends), eventId }
  try {
    return eventStore.atomically(() => {
      const check = checkRules(options, spends)
      if (check.refused === undefined) {
        eventStore.record({
          id: eventId,
          timestamp: Date.now(),
          agentId: agentId ?? '',
          chain: action.chain,
          action,
          outcome: { status: 'pending' },
          spends,
        })
      }
      return { ...check, eventId }
    })
  } catch (error) {
    return { refused: `the payment could not be counted: ${describeError(error)}`, eventId }
  }
}
