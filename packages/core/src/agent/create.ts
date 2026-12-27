import { executeIntent as runIntent } from '../intent/execute.js'
import type { Intent, IntentExecutionResult } from '../intent/types.js'
import type { Action } from '../types/action.js'
import type { Agent, AgentHealth, AgentShutdownResult } from '../types/agent.js'
import type { ExecutionResult } from '../types/receipt.js'
import type { DryRunResult } from './dry-run.js'
import type { AgentOptions } from './options.js'
import { runPipeline } from './pipeline.js'
import { findProblems } from './requirements.js'
import { runDryRun } from './run-dry.js'

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') Object.values(value).forEach(deepFreeze)
  return Object.freeze(value)
}

// A private copy, so that nobody can change it while it is being checked.
const snapshot = <T>(value: T): T => deepFreeze(structuredClone(value))

// Creates an agent that works by one policy. Throws when the policy is not valid or
// asks for a protection that the options do not provide.
export function createAgent(input: AgentOptions): Agent {
  const problems = findProblems(input)
  if (problems.length > 0) {
    throw new Error(`the agent cannot be created:\n${problems.map(p => `- ${p}`).join('\n')}`)
  }

  const options: AgentOptions = {
    ...input,
    policy: snapshot(input.policy),
    ...(input.policyNode !== undefined ? { policyNode: snapshot(input.policyNode) } : {}),
    adapters: { ...input.adapters },
    rpcUrls: { ...input.rpcUrls },
  }

  let inFlight = 0
  let completed = 0
  let shuttingDown = false
  const startedAt = Date.now()

  async function track<T>(work: () => Promise<T>): Promise<T> {
    if (shuttingDown) throw new Error('the agent is shutting down and accepts no new submissions')
    inFlight++
    try {
      const result = await work()
      completed++
      return result
    } finally {
      inFlight--
    }
  }

  return {
    policy: options.policy,

    submit: (action: Action): Promise<ExecutionResult> =>
      track(() => runPipeline(snapshot(action), options)),

    dryRun: async (action: Action): Promise<DryRunResult> => runDryRun(snapshot(action), options),

    executeIntent: (intent: Intent): Promise<IntentExecutionResult> =>
      track(() => runIntent(snapshot(intent), options, () => shuttingDown)),

    async shutdown(timeoutMs = 30_000): Promise<AgentShutdownResult> {
      shuttingDown = true
      const deadline = Date.now() + timeoutMs
      while (inFlight > 0 && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      return { completed, abandoned: inFlight }
    },

    isShuttingDown: () => shuttingDown,

    health: (): AgentHealth => ({
      status: shuttingDown ? 'shutting_down' : 'healthy',
      inFlight,
      uptime: Date.now() - startedAt,
    }),
  }
}
