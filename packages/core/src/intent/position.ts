import type { Action } from '../types/action.js'
import type {
  IntentStep,
  PositionChange,
  StepPositionSnapshot,
  IntentPositionAnalysis,
} from './types.js'
import type { Policy } from '../types/policy.js'
import { getDeclaredSpends } from '../engine/spends.js'

// What the action declares to take from the wallet. Every step is stopped if the
// simulation measures more than this. With a policy, the amounts inside approve and
// transfer calls are included.
export function getActionPositionChanges(action: Action, policy?: Policy): PositionChange[] {
  const spends = policy !== undefined
    ? getDeclaredSpends(action, policy)
    : action.kind === 'transfer' ? [action.token]
    : action.kind === 'swap' ? [action.from]
    : [...(action.value !== undefined ? [action.value] : []), ...(action.spend ?? [])]
  return spends.map(s => ({ token: s.token, amount: -s.amount, chain: action.chain }))
}

export function mergePositionChanges(
  existing: PositionChange[],
  newChanges: PositionChange[],
): PositionChange[] {
  const merged = new Map<string, PositionChange>()
  const key = (p: PositionChange): string => `${p.token}:${p.chain}`

  for (const change of [...existing, ...newChanges]) {
    const k = key(change)
    const current = merged.get(k)
    if (current !== undefined) {
      merged.set(k, { ...current, amount: current.amount + change.amount })
    } else {
      merged.set(k, { ...change })
    }
  }

  return [...merged.values()]
}

export function isSingleTokenIntent(steps: IntentStep[], policy?: Policy): boolean {
  const tokens = new Set<string>()
  for (const step of steps) {
    const changes = getActionPositionChanges(step.action, policy)
    for (const change of changes) {
      if (change.amount < 0n) {
        tokens.add(`${change.token}:${change.chain}`)
      }
    }
  }
  return tokens.size <= 1
}

export function getDominantToken(steps: IntentStep[], policy?: Policy): string | undefined {
  const tokens = new Set<string>()
  const tokenNames = new Set<string>()
  for (const step of steps) {
    const changes = getActionPositionChanges(step.action, policy)
    for (const change of changes) {
      if (change.amount < 0n) {
        tokens.add(`${change.token}:${change.chain}`)
        tokenNames.add(change.token)
      }
    }
  }
  if (tokens.size === 1) return [...tokenNames][0]
  return undefined
}

export function analyzeIntentPosition(
  steps: IntentStep[],
  executionPlan: string[],
  policy?: Policy,
): IntentPositionAnalysis {
  const stepMap = new Map(steps.map(s => [s.id, s]))
  const snapshots: StepPositionSnapshot[] = []
  let cumulativePosition: PositionChange[] = []
  let totalGrossOutflow = 0n
  let maxIntermediateExposure = 0n

  for (const stepId of executionPlan) {
    const step = stepMap.get(stepId)
    if (step === undefined) continue

    const changes = getActionPositionChanges(step.action, policy)
    cumulativePosition = mergePositionChanges(cumulativePosition, changes)

    const stepOutflow = changes
      .filter(c => c.amount < 0n)
      .reduce((sum, c) => sum + (-c.amount), 0n)
    totalGrossOutflow += stepOutflow

    const currentExposure = cumulativePosition
      .reduce((sum, c) => sum + (c.amount < 0n ? -c.amount : c.amount), 0n)
    if (currentExposure > maxIntermediateExposure) {
      maxIntermediateExposure = currentExposure
    }

    snapshots.push({
      stepId,
      positionChanges: changes,
      cumulativePosition: [...cumulativePosition],
      grossOutflowSoFar: totalGrossOutflow,
    })
  }

  const netChange = cumulativePosition.filter(c => c.amount !== 0n)
  const singleToken = isSingleTokenIntent(steps, policy)
  const dominantToken = getDominantToken(steps, policy)

  return {
    steps: snapshots,
    totalGrossOutflow,
    netChange,
    maxIntermediateExposure,
    isSingleToken: singleToken,
    ...(dominantToken !== undefined ? { dominantToken } : {}),
  }
}
