import type { Policy } from './policy.js'
import type { Action } from './action.js'
import type { ExecutionResult } from './receipt.js'
import type { DryRunResult } from '../agent/dry-run.js'
import type { Intent, IntentExecutionResult } from '../intent/types.js'

export type AgentShutdownResult = {
  completed: number
  // Submissions still running when the timeout passed. They cannot be cancelled.
  abandoned: number
}

export type AgentHealth = {
  status: 'healthy' | 'shutting_down'
  inFlight: number
  uptime: number
}

export type Agent = {
  submit: (action: Action) => Promise<ExecutionResult>
  dryRun: (action: Action) => Promise<DryRunResult>
  executeIntent: (intent: Intent) => Promise<IntentExecutionResult>
  shutdown: (timeoutMs?: number) => Promise<AgentShutdownResult>
  isShuttingDown: () => boolean
  health: () => AgentHealth
  policy: Policy
}
