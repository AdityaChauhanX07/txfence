import type { ChainId, TokenAmount, Policy } from './policy.js'

export type SwapAction = {
  kind: 'swap'
  chain: ChainId
  from: TokenAmount
  // Symbol of the token the wallet must receive. It has to be listed in the policy.
  to: string
  via: string
  // Basis points. txfence checks that it is declared, not that the calldata honours it.
  maxSlippage: number
  // Router calldata. txfence does not build swap routes.
  calldata?: `0x${string}`
}

export type TransferAction = {
  kind: 'transfer'
  chain: ChainId
  token: TokenAmount
  to: string
  // Always rejected. txfence encodes transfers itself.
  calldata?: `0x${string}`
}

export type ContractCallAction = {
  kind: 'contract_call'
  chain: ChainId
  contract: string
  // Full signature, for example 'approve(address,uint256)'.
  method: string
  args: unknown[]
  // Native coin sent with the call.
  value?: TokenAmount
  // Tokens the call is expected to take from the wallet or to be approved for.
  // Not needed for approve, transfer and transferFrom, where the arguments say it.
  spend?: TokenAmount[]
  // Optional. When given it must equal the encoding of method and args.
  calldata?: `0x${string}`
}

export type Action =
  | SwapAction
  | TransferAction
  | ContractCallAction

export type BoundAction = {
  action: Action
  policy: Policy
}
