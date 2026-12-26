import type { Action, AdapterContext, PreparedTransaction, PrepareResult } from '@txfence/core'
import { keccak256, serializeTransaction } from 'viem'
import type { Hex } from 'viem'
import { connect } from './chains.js'
import { encodeAction, NotEncodable } from './encode.js'
import type { EncodedCall } from './encode.js'
import { classifyEstimateError, NOT_ENOUGH_COINS } from './errors.js'

// The most gas one transaction may have (EIP-7825). A larger limit would be refused
// by the network, so the multiplier stops here.
const MAX_GAS = 16_777_216n

export function applyGasMultiplier(estimate: bigint, multiplier: number): bigint {
  const scale = 1_000_000
  const gas = (estimate * BigInt(Math.ceil(multiplier * scale)) + BigInt(scale) - 1n) / BigInt(scale)
  const max = estimate > MAX_GAS ? estimate : MAX_GAS
  return gas > max ? max : gas
}

type Unsigned = Pick<
  PreparedTransaction,
  'chainId' | 'to' | 'value' | 'data' | 'gas' | 'nonce' | 'maxFeePerGas' | 'maxPriorityFeePerGas'
>

export const unsignedFields = (tx: Unsigned) => ({
  type: 'eip1559' as const,
  chainId: tx.chainId,
  to: tx.to,
  value: tx.value,
  data: tx.data,
  gas: tx.gas,
  nonce: tx.nonce,
  maxFeePerGas: tx.maxFeePerGas,
  maxPriorityFeePerGas: tx.maxPriorityFeePerGas,
})

export const digestOf = (tx: Unsigned): Hex => keccak256(serializeTransaction(unsignedFields(tx)))

// Turns an action into the one exact transaction everything else works with.
export async function prepareTransaction(action: Action, context: AdapterContext): Promise<PrepareResult> {
  const { rpcUrl, from, tokens, gasBufferMultiplier } = context
  const client = connect(action.chain, rpcUrl)

  let call: EncodedCall
  try {
    call = encodeAction(action, tokens)
  } catch (error) {
    if (error instanceof NotEncodable) return { ok: false, reason: error.reason, message: error.message }
    throw error
  }

  const chainId = await client.getChainId()
  if (chainId !== client.chain?.id) {
    return {
      ok: false,
      reason: 'chain_id_mismatch',
      message: `the RPC endpoint for ${action.chain} is connected to chain ${chainId}, not ${client.chain?.id}. Correct "rpcUrls"`,
    }
  }

  let gasEstimate: bigint
  try {
    gasEstimate = BigInt(await client.request({
      method: 'eth_estimateGas',
      // The same state as the simulation. Some nodes count waiting transactions otherwise.
      params: [{ from, to: call.to, value: `0x${call.value.toString(16)}`, data: call.data }, 'latest'],
    }))
  } catch (error) {
    return { ok: false, failure: classifyEstimateError(error) }
  }

  const [nonce, balance, block, maxPriorityFeePerGas] = await Promise.all([
    client.getTransactionCount({ address: from, blockTag: 'pending' }),
    client.getBalance({ address: from }),
    client.getBlock({ blockTag: 'latest' }),
    client.estimateMaxPriorityFeePerGas(),
  ])
  const unsigned: Unsigned = {
    chainId,
    to: call.to,
    value: call.value,
    data: call.data,
    gas: applyGasMultiplier(gasEstimate, gasBufferMultiplier),
    nonce,
    // Room for the fee to double before the transaction is mined.
    maxFeePerGas: (block.baseFeePerGas ?? 0n) * 2n + maxPriorityFeePerGas,
    maxPriorityFeePerGas,
  }
  if (balance < unsigned.value + unsigned.gas * unsigned.maxFeePerGas) {
    return { ok: false, failure: { kind: 'reverted', message: NOT_ENOUGH_COINS } }
  }
  return {
    ok: true,
    transaction: {
      ...unsigned,
      chain: action.chain,
      from,
      gasEstimate,
      digest: digestOf(unsigned),
      ...(call.decoded !== undefined ? { decoded: call.decoded } : {}),
    },
  }
}
