import { encodeFunctionData } from 'viem'
import type { Hex } from 'viem'
import type { ContractCallAction, SwapAction, TransferAction } from '@txfence/core'
import type { TestChain } from './chain.js'
import { eth, usdc } from './chain.js'

export const transferUsdc = (amount: string, to: string): TransferAction => ({
  kind: 'transfer', chain: 'ethereum', token: { token: 'USDC', amount: usdc(amount), decimals: 6 }, to,
})

export const transferEth = (amount: string, to: string): TransferAction => ({
  kind: 'transfer', chain: 'ethereum', token: { token: 'ETH', amount: eth(amount), decimals: 18 }, to,
})

export const call = (contract: Hex, method: string, args: unknown[], extra: Partial<ContractCallAction> = {}): ContractCallAction => ({
  kind: 'contract_call', chain: 'ethereum', contract, method, args, ...extra,
})

export const encode = (chain: TestChain, contract: string, functionName: string, args: unknown[]): Hex =>
  encodeFunctionData({ abi: chain.artifacts[contract]!.abi, functionName, args })

export const swap = (from: { token: string; amount: bigint; decimals: number }, to: string, via: Hex, calldata: Hex): SwapAction => ({
  kind: 'swap', chain: 'ethereum', from, to, via, maxSlippage: 50, calldata,
})
