import type {
  AdapterContext,
  AllowanceGrant,
  BalanceChange,
  MeasuredEffects,
  PreparedTransaction,
  SimulationFailure,
  SimulationResult,
  TokenEntry,
} from '@txfence/core'
import { sameAddress } from '@txfence/core'
import { encodeFunctionData, erc20Abi, numberToHex } from 'viem'
import type { Hex, PublicClient } from 'viem'
import { connect } from './chains.js'
import { classifyFailedCall, classifySimulateError, isUnknownBlock } from './errors.js'
import { findNativeLogAddress, readOwnerEvents, reportedChange } from './events.js'
import type { Log, NativeLogAddress } from './events.js'

type Call = { from: Hex; to: Hex; data?: Hex; value?: Hex; gas?: Hex; nonce?: Hex; maxFeePerGas?: Hex; maxPriorityFeePerGas?: Hex }
type CallResult = { status: Hex; returnData: Hex; logs?: Log[]; error?: { code?: number; message?: string; data?: Hex } }

class Stop extends Error {
  constructor(readonly failure: SimulationFailure) {
    super(failure.message)
  }
}
const notMeasurable = (message: string): Stop => new Stop({ kind: 'not_measurable', message })

// An account that exists only inside the simulation. It sends 1 wei to show that the
// node reports movements of the native coin.
const PROBE: Hex = '0x00000000000000000000000000000000007e57ed'
const READER: Hex = '0x000000000000000000000000000000000000dead'
const READ_GAS = numberToHex(1_000_000)

const read = (to: string, data: Hex): Call => ({ from: READER, to: to.toLowerCase() as Hex, data, gas: READ_GAS })

const asNumber = (result: CallResult | undefined): bigint | undefined =>
  result?.status === '0x1' && result.returnData.length >= 66 ? BigInt(result.returnData.slice(0, 66)) : undefined

const asCall = (tx: PreparedTransaction): Call => ({
  from: tx.from,
  to: tx.to,
  value: numberToHex(tx.value),
  data: tx.data,
  gas: numberToHex(tx.gas),
  nonce: numberToHex(tx.nonce),
  maxFeePerGas: numberToHex(tx.maxFeePerGas),
  maxPriorityFeePerGas: numberToHex(tx.maxPriorityFeePerGas),
})

type Block = { number: bigint; baseFeePerGas: bigint | null }

// How long to wait for a node that does not know the newest block yet.
const BEHIND_MS = 4000
const BEHIND_PAUSE_MS = 400

async function whenBlockIsKnown<T>(work: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + BEHIND_MS
  for (;;) {
    try {
      return await work()
    } catch (error) {
      if (!isUnknownBlock(error) || Date.now() >= deadline) throw error
      await new Promise(resolve => setTimeout(resolve, BEHIND_PAUSE_MS))
    }
  }
}

// Runs calls before and after the exact transaction, on the state of one block.
async function runAround(
  client: PublicClient,
  block: Block,
  tx: PreparedTransaction,
  before: Call[],
  after: Call[],
): Promise<{ before: CallResult[]; tx: CallResult; after: CallResult[]; coin: NativeLogAddress }> {
  const calls = [{ from: PROBE, to: READER, value: '0x1' as Hex, gas: READ_GAS }, ...before, asCall(tx), ...after]
  let results: CallResult[] | undefined
  try {
    const response = await whenBlockIsKnown(() => client.request({
      method: 'eth_simulateV1',
      params: [
        {
          blockStateCalls: [{
            ...(block.baseFeePerGas !== null ? { blockOverrides: { baseFeePerGas: numberToHex(block.baseFeePerGas) } } : {}),
            stateOverrides: { [PROBE]: { balance: '0xde0b6b3a7640000' } },
            calls,
          }],
          traceTransfers: true,
          validation: false,
        },
        numberToHex(block.number),
      ],
    } as never)) as Array<{ calls?: CallResult[] }>
    results = response?.[0]?.calls
  } catch (error) {
    throw new Stop(classifySimulateError(error))
  }

  const probe = results?.[0]
  const own = results?.[before.length + 1]
  if (results?.length !== calls.length || probe === undefined || own === undefined) {
    throw notMeasurable('the RPC endpoint gave an incomplete answer to eth_simulateV1')
  }
  const coin = findNativeLogAddress(probe.logs ?? [], PROBE, 1n)
  if (coin === undefined) {
    throw notMeasurable('the RPC endpoint does not report movements of the native coin in eth_simulateV1')
  }
  if (own.status !== '0x1') {
    throw new Stop(classifyFailedCall(own.error, own.returnData))
  }
  return { before: results.slice(1, before.length + 1), tx: own, after: results.slice(before.length + 2), coin }
}

async function measureEffects(client: PublicClient, block: Block, tx: PreparedTransaction, tokens: TokenEntry[]): Promise<MeasuredEffects> {
  const owner = tx.from
  const contracts = tokens.filter(t => t.address !== 'native')
  const balances = contracts.map(t => read(t.address, encodeFunctionData({ abi: erc20Abi, functionName: 'balanceOf', args: [owner] })))
  const decimals = contracts.map(t => read(t.address, encodeFunctionData({ abi: erc20Abi, functionName: 'decimals' })))

  const run = await runAround(client, block, tx, [...decimals, ...balances], balances)

  const logs = run.tx.logs ?? []
  const balanceChanges: BalanceChange[] = contracts.map((token, i) => {
    const name = `${token.symbol} (${token.address})`
    const onChain = asNumber(run.before[i])
    const before = asNumber(run.before[contracts.length + i])
    const after = asNumber(run.after[i])
    if (before === undefined || after === undefined) {
      throw notMeasurable(`the balance of ${name} could not be read. Check its address in "tokens"`)
    }
    if (onChain === undefined || onChain !== BigInt(token.decimals)) {
      throw notMeasurable(
        onChain === undefined
          ? `the decimals of ${name} could not be read. Check its address in "tokens"`
          : `${name} has ${onChain} decimals on chain, but ${token.decimals} in the policy. Correct "tokens"`,
      )
    }
    return { token: token.address, change: after - before, reported: reportedChange(logs, token.address, owner) }
  })
  // Net change of the native coin, without gas fees.
  const coins = reportedChange(logs, run.coin, owner)
  balanceChanges.push({ token: 'native', change: coins, reported: coins })

  const { events, approvals } = readOwnerEvents(logs, owner)
  const allowances = await measureAllowances(client, block, tx, balanceChanges, approvals.filter(
    a => contracts.some(t => sameAddress(t.address, a.token)),
  ))
  return { owner, balanceChanges, allowances, ownerEvents: events }
}

// Reads the allowances behind approval events. Many tokens emit an approval with the
// remaining amount when an old allowance is used. That gives nobody anything new.
async function measureAllowances(
  client: PublicClient,
  block: Block,
  tx: PreparedTransaction,
  balanceChanges: BalanceChange[],
  approvals: Array<{ token: Hex; spender: Hex }>,
): Promise<AllowanceGrant[]> {
  const unique = [...new Map(approvals.map(a => [`${a.token}:${a.spender}`, a])).values()]
  const { decoded } = tx
  const grants: AllowanceGrant[] = []

  if (unique.length > 0) {
    const reads = unique.map(a =>
      read(a.token, encodeFunctionData({ abi: erc20Abi, functionName: 'allowance', args: [tx.from, a.spender] })),
    )
    const run = await runAround(client, block, tx, reads, reads)
    unique.forEach(({ token, spender }, i) => {
      const before = asNumber(run.before[i])
      const after = asNumber(run.after[i])
      if (before === undefined || after === undefined) {
        throw notMeasurable(`the allowance of ${token} for ${spender} could not be read`)
      }
      const change = balanceChanges.find(c => sameAddress(c.token, token))?.change ?? 0n
      const used = change < 0n ? -change : 0n
      const isRemainder = used > 0n ? after <= before - used : after < before
      if (after > 0n && !isRemainder) grants.push({ token, spender, amount: after })
    })
  }

  // A direct approve counts as asked, even when it lowers an allowance or emits nothing.
  if (decoded?.kind === 'approve') {
    const known = grants.find(g => sameAddress(g.token, tx.to) && sameAddress(g.spender, decoded.spender))
    if (known === undefined) grants.push({ token: tx.to, spender: decoded.spender, amount: decoded.amount })
    else if (known.amount < decoded.amount) known.amount = decoded.amount
  }
  return grants
}

// Simulates the exact transaction and measures what leaves the wallet.
export async function simulateTransaction(tx: PreparedTransaction, context: AdapterContext): Promise<SimulationResult> {
  const gasBufferApplied = Number(tx.gas) / Number(tx.gasEstimate)
  const base = {
    chain: tx.chain,
    gasEstimate: tx.gasEstimate,
    gasBufferApplied,
    ...(gasBufferApplied < context.gasBufferMultiplier ? { gasCapped: true } : {}),
    provider: 'eth_simulateV1' as const,
    transaction: tx,
  }
  let simulatedAtBlock = 0
  try {
    const client = connect(tx.chain, context.rpcUrl)
    const block = await client.getBlock({ blockTag: 'latest' })
    simulatedAtBlock = Number(block.number)
    const effects = await measureEffects(client, block, tx, context.tokens)
    return {
      ...base,
      success: true,
      wouldRevert: false,
      simulatedAtBlock,
      coverageLevel: 'measured',
      caveats: ['state_may_diverge'],
      effects,
    }
  } catch (error) {
    if (!(error instanceof Stop)) throw error
    const { failure } = error
    return {
      ...base,
      success: false,
      wouldRevert: failure.kind === 'reverted',
      ...(failure.kind === 'reverted' ? { revertReason: failure.message } : {}),
      failure,
      simulatedAtBlock,
      coverageLevel: 'none',
      caveats: [],
    }
  }
}
