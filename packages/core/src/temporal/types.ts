// Rules about what the agent did recently, next to the rules about the single
// transaction.
//
// Examples:
//   3 failed simulations in 1 hour: ask a human
//   Same contract called 5 times in 10 minutes: flag for review
//   More than 50,000 USDC spent in 30 minutes: reject

import type { Action } from '../types/action.js'
import type { ChainId, TokenAmount } from '../types/policy.js'
import type { PolicyRejectionReason } from '../types/receipt.js'

export type PipelineEventOutcome = {
  status:
    // On its way: it has passed the rules, but its result is not known yet.
    | 'pending'
    | 'success'
    | 'policy_rejected'
    | 'simulation_failed'
    | 'simulation_stale'
    | 'approval_timeout'
    | 'approval_rejected'
    | 'execution_failed'
    | 'reverted'
    | 'unknown'
    | 'temporal_rejected'
  rejectionReason?: PolicyRejectionReason
  txHash?: string
}

export type PipelineEvent = {
  id: string
  timestamp: number
  agentId: string
  chain: ChainId
  action: Action
  outcome: PipelineEventOutcome
  // Measured amounts that left the wallet, or may have when the outcome is unknown.
  spends?: TokenAmount[]
  // Rules with the consequence 'flag_for_review' that this action triggered.
  flags?: string[]
}

export type EventFilter = {
  agentId?: string
  chain?: ChainId
  status?: PipelineEventOutcome['status']
  contractAddress?: string
  from?: number
  to?: number
  windowMs?: number
}

export type EventStore = {
  record: (event: PipelineEvent) => void
  // Takes one event out again.
  remove: (id: string) => void
  // Runs `work` as one step. Nobody else may record anything in between, so that two
  // payments cannot both pass a rule that has room for one.
  atomically: <T>(work: () => T) => T
  query: (filter?: EventFilter) => PipelineEvent[]
  // Must keep pending events, however old they are.
  prune: (olderThan: number) => void
  // Newest first, without pending events.
  recent: (
    n: number,
    filter?: Omit<EventFilter, 'from' | 'to' | 'windowMs'>,
  ) => PipelineEvent[]
  // How long events are kept. Rules that look back further cannot work.
  retentionMs?: number
  // 'process': the events live in this process only. 'shared': other processes and
  // later runs see them too.
  scope?: 'process' | 'shared'
}

export type TemporalConsequence =
  | { kind: 'require_approval' }
  | { kind: 'reject' }
  | { kind: 'flag_for_review' }

export type TemporalPredicate =
  | {
      kind: 'simulation_failure_rate'
      windowMs: number
      threshold: number
    }
  | {
      kind: 'contract_call_frequency'
      contractAddress: string
      windowMs: number
      threshold: number
    }
  | {
      kind: 'success_drought'
      windowMs: number
      threshold: number
    }
  | {
      kind: 'spend_velocity'
      windowMs: number
      maxAmount: bigint
      token: string
    }
  | {
      kind: 'consecutive_failures'
      count: number
    }
  | {
      kind: 'approval_flood'
      windowMs: number
      threshold: number
    }

export type TemporalRule = {
  predicate: TemporalPredicate
  consequence: TemporalConsequence
  label?: string
}

export type TriggeredRule = {
  rule: TemporalRule
  label: string
  details: string
}

export type TemporalEvaluationResult = {
  triggered: boolean
  // The triggered rule with the strongest consequence: reject, then
  // require_approval, then flag_for_review.
  rule?: TemporalRule
  consequence?: TemporalConsequence
  label?: string
  details: string
  // Every rule that triggered.
  all: TriggeredRule[]
}
