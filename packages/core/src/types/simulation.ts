import type { ChainId } from './policy.js'
import type { PreparedTransaction } from './transaction.js'

export type SimulationCoverageLevel =
  | 'deep'      // measured, with an additional Tenderly trace
  | 'measured'  // the exact transaction was simulated and its effect measured
  | 'none'      // the simulation failed or could not be measured

export type SimulationCaveat =
  | 'state_may_diverge'
  | 'tenderly_unavailable'
  | 'tenderly_disagrees'

export type SimulationProvider = 'eth_simulateV1'

export type TenderlyTrace = {
  callTrace: unknown
  stateDiff: unknown
  logs: unknown[]
  gasUsed: number
}

export type SimulationFailure = {
  kind:
    | 'reverted'         // the transaction would revert
    | 'not_measurable'   // its effect cannot be determined
    | 'rpc_error'        // the endpoint could not be reached or refused the request
  message: string
}

// `token` is the contract address, or 'native'. A negative change left the wallet.
export type BalanceChange = {
  token: string
  change: bigint
  // What the token's own transfer events add up to for the wallet. When less is left
  // than they say, tokens went somewhere nobody was told about.
  reported: bigint
}

export type AllowanceGrant = {
  token: string
  spender: string
  amount: bigint
}

// A transfer or approval event in which the wallet is the owner.
export type OwnerEvent = {
  contract: string
  kind: 'transfer' | 'approval' | 'approval_for_all'
  shape: 'fungible' | 'nft' | 'unreadable'
  // Who receives the tokens. Always given for a transfer that is 'fungible'.
  to?: string
}

export type MeasuredEffects = {
  owner: string
  balanceChanges: BalanceChange[]
  allowances: AllowanceGrant[]
  ownerEvents: OwnerEvent[]
}

export type SimulationResult = {
  success: boolean
  wouldRevert: boolean
  revertReason?: string
  failure?: SimulationFailure
  chain: ChainId
  simulatedAtBlock: number
  gasEstimate: bigint
  // The transaction's gas limit divided by the estimate.
  gasBufferApplied: number
  // The multiplier asked for more gas than one transaction may carry.
  gasCapped?: boolean
  coverageLevel: SimulationCoverageLevel
  caveats: SimulationCaveat[]
  provider: SimulationProvider
  // The exact transaction that was simulated.
  transaction?: PreparedTransaction
  effects?: MeasuredEffects
  trace?: TenderlyTrace
}
