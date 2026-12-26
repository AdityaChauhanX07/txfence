import { describeError } from '@txfence/core'
import type { SimulationFailure } from '@txfence/core'
import { decodeErrorResult } from 'viem'
import type { Hex } from 'viem'

export const NOT_ENOUGH_COINS = 'the wallet does not have enough coins for the amount and the gas'

type RpcError = { code?: number; data?: Hex; status?: number; message: string }

const isHex = (value: unknown): value is Hex => typeof value === 'string' && /^0x[0-9a-fA-F]*$/.test(value)

// Finds the answer of the node inside the errors viem wraps around it.
export function readRpcError(error: unknown): RpcError {
  const found: RpcError = { message: describeError(error) }
  for (let current = error; current !== null && typeof current === 'object'; current = (current as { cause?: unknown }).cause) {
    const { code, data, status } = current as { code?: unknown; data?: unknown; status?: unknown }
    if (typeof code === 'number') found.code ??= code
    if (typeof status === 'number') found.status ??= status
    const revertData = isHex(data) ? data : (data as { data?: unknown } | undefined)?.data
    if (isHex(revertData)) found.data ??= revertData
  }
  return found
}

export function describeRevert(data: Hex | undefined, fallback: string): string {
  if (data === undefined || data === '0x') return fallback
  try {
    const { errorName, args } = decodeErrorResult({ data, abi: [] })
    if (errorName === 'Error') return String(args?.[0]).slice(0, 200)
    if (errorName === 'Panic') return `panic code ${String(args?.[0])}`
  } catch {
    // Not one of the two standard errors.
  }
  return `custom error ${data.slice(0, 10)}`
}

const isInsufficientFunds = (message: string): boolean => /insufficient (funds|balance)/i.test(message)

// An error from estimating gas: either the transaction would fail, or the node
// could not answer.
export function classifyEstimateError(error: unknown): SimulationFailure {
  const { code, data, message } = readRpcError(error)
  if (isInsufficientFunds(message)) {
    return { kind: 'reverted', message: NOT_ENOUGH_COINS }
  }
  const nodeRefused = data !== undefined || code === 3 || (code !== undefined && /revert|out of gas|gas required exceeds/i.test(message))
  return nodeRefused
    ? { kind: 'reverted', message: describeRevert(data, revertText(message)) }
    : { kind: 'rpc_error', message }
}

const revertText = (message: string): string =>
  /execution reverted:?\s*(.*)/i.exec(message)?.[1]?.trim() || 'the transaction reverts without a reason'

// An error from eth_simulateV1 as a whole, not from a call inside it.
export function classifySimulateError(error: unknown): SimulationFailure {
  const { code, status, message } = readRpcError(error)
  if (isInsufficientFunds(message)) {
    return { kind: 'reverted', message: NOT_ENOUGH_COINS }
  }
  if (code === undefined && (status === undefined || status >= 500 || status === 429)) {
    return { kind: 'rpc_error', message }
  }
  return {
    kind: 'not_measurable',
    message:
      'the RPC endpoint does not answer eth_simulateV1, which is needed to measure what the transaction does. ' +
      `Use an endpoint that supports it. The endpoint said: ${message}`,
  }
}
