import type { Action } from '../types/action.js'
import type { ChainId } from '../types/policy.js'

type NamedAmount = { token: string; amount: string }

export type PolicyContext = {
  maxSpendPerTx: NamedAmount[]
  humanApprovalThreshold: NamedAmount[]
}

// Everything a person needs to decide. Amounts are written the way people write
// them, for example '500'.
export type ApprovalRequest = {
  // Names this request. Never shown to the agent.
  token: string
  // Hash of `transaction` and `spends`, see digestOfApproval. A decision is only valid
  // for these. The nonce and the fees are not part of it, because they are set again
  // when the transaction is signed.
  digest: string
  transaction: {
    chain: ChainId
    from: string
    to: string
    value: string
    data: string
  }
  // Measured amounts that would leave the wallet, including allowances.
  spends: NamedAmount[]
  reasons: string[]
  action: Action
  simulation: {
    gasEstimate: string
    coverageLevel: string
    caveats: string[]
  }
  policyContext: PolicyContext
  requestedAt: string
  expiresAt: string
}

export type ApprovalDecision = 'approved' | 'rejected'

export type ApprovalProvider = {
  request: (req: ApprovalRequest) => Promise<void>
  // The decision for a request made earlier through this provider, or null while
  // there is none. A decision is returned once.
  poll: (token: string) => Promise<ApprovalDecision | null>
  pollIntervalMs?: number
}
