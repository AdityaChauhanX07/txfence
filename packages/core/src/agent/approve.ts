import { randomUUID } from 'node:crypto'
import { formatAmount } from '../amounts.js'
import { digestOfApproval } from '../approval/signature.js'
import type { ApprovalProvider, ApprovalRequest } from '../approval/types.js'
import { describeError } from '../errors/describe.js'
import type { Action } from '../types/action.js'
import type { Policy, TokenAmount } from '../types/policy.js'
import type { SimulationResult } from '../types/simulation.js'
import type { PreparedTransaction } from '../types/transaction.js'

export type ApprovalOutcome =
  | { decision: 'approved' | 'rejected' }
  | { decision: 'timeout'; detail?: string }

const named = (value: TokenAmount): { token: string; amount: string } => ({
  token: value.token,
  amount: formatAmount(value.amount, value.decimals),
})

export function buildApprovalRequest(input: {
  action: Action
  policy: Policy
  transaction: PreparedTransaction
  simulation: SimulationResult
  spends: TokenAmount[]
  reasons: string[]
}): ApprovalRequest {
  const { action, policy, transaction, simulation, spends, reasons } = input
  const now = Date.now()
  const shown = {
    transaction: {
      chain: transaction.chain,
      from: transaction.from,
      to: transaction.to,
      value: transaction.value.toString(),
      data: transaction.data,
    },
    spends: spends.map(named),
  }
  return {
    token: randomUUID(),
    digest: digestOfApproval(shown),
    ...shown,
    reasons,
    action,
    simulation: {
      gasEstimate: simulation.gasEstimate.toString(),
      coverageLevel: simulation.coverageLevel,
      caveats: simulation.caveats,
    },
    policyContext: {
      maxSpendPerTx: policy.maxSpendPerTx.map(named),
      humanApprovalThreshold: policy.humanApprovalThreshold.map(named),
    },
    requestedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + policy.humanApprovalTimeoutMs).toISOString(),
  }
}

export const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

async function before<T>(deadline: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('no answer in time')), Math.max(0, deadline - Date.now()))
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

// Waits for a decision until the request expires. A provider that cannot be
// reached is asked again. It never counts as a yes.
export async function waitForDecision(provider: ApprovalProvider, request: ApprovalRequest): Promise<ApprovalOutcome> {
  const deadline = Date.parse(request.expiresAt)
  let detail: string | undefined

  while (Date.now() < deadline) {
    try {
      const decision = await before(deadline, provider.poll(request.token))
      if (Date.now() >= deadline) break
      if (decision === 'approved' || decision === 'rejected') return { decision }
    } catch (error) {
      detail = describeError(error)
    }
    await sleep(Math.min(provider.pollIntervalMs ?? 50, Math.max(0, deadline - Date.now())))
  }
  return { decision: 'timeout', ...(detail !== undefined ? { detail } : {}) }
}
