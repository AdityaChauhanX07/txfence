// Shared by the unit tests of this package. Not part of the published build.
import { vi } from 'vitest'
import type { ChainAdapter } from '../agent/adapter.js'
import type { AgentOptions } from '../agent/options.js'
import { sameAddress } from '../address.js'
import { readTokenCall } from '../engine/spends.js'
import { sumByToken } from '../tokens.js'
import type { Action, ContractCallAction, SwapAction, TransferAction } from '../types/action.js'
import type { Policy, TokenAmount, TokenEntry } from '../types/policy.js'
import type { SuccessReceipt } from '../types/receipt.js'
import type { MeasuredEffects, SimulationResult } from '../types/simulation.js'
import type { PreparedTransaction } from '../types/transaction.js'

export const OWNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
export const FRIEND = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
export const STRANGER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'
export const ROUTER = '0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af'
export const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
export const HASH: `0x${string}` = `0x${'ab'.repeat(32)}`

export const TOKENS: TokenEntry[] = [
  { symbol: 'ETH', chain: 'ethereum', address: 'native', decimals: 18 },
  { symbol: 'USDC', chain: 'ethereum', address: USDC, decimals: 6 },
  { symbol: 'WETH', chain: 'ethereum', address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', decimals: 18 },
  { symbol: 'USDC', chain: 'base', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 },
]

export const amountOf = (token: string, amount: bigint): TokenAmount => ({
  token, amount, decimals: TOKENS.find(t => t.symbol === token)?.decimals ?? 18,
})
export const usdc = (amount: bigint): TokenAmount => amountOf('USDC', amount)
export const eth = (amount: bigint): TokenAmount => amountOf('ETH', amount)

// 500 base units of USDC per transaction, approval above 10,000.
export const makePolicy = (overrides: Partial<Policy> = {}): Policy => ({
  chains: ['ethereum'],
  tokens: TOKENS,
  maxSpendPerTx: [usdc(500n)],
  humanApprovalThreshold: [usdc(10_000n)],
  allowedContracts: [{ address: ROUTER, chain: 'ethereum' }],
  allowedRecipients: [{ address: FRIEND, chain: 'ethereum' }],
  requireSimulation: true,
  gasBufferMultiplier: 1.2,
  humanApprovalTimeoutMs: 30_000,
  capLockMode: 'per-agent',
  ...overrides,
})

export const makeTransfer = (token: TokenAmount = usdc(100n), overrides: Partial<TransferAction> = {}): TransferAction => ({
  kind: 'transfer', chain: 'ethereum', token, to: FRIEND, ...overrides,
})

export const makeSwap = (from: TokenAmount = usdc(100n), overrides: Partial<SwapAction> = {}): SwapAction => ({
  kind: 'swap', chain: 'ethereum', from, to: 'ETH', via: ROUTER, maxSlippage: 50, calldata: '0x12345678', ...overrides,
})

export const makeCall = (overrides: Partial<ContractCallAction> = {}): ContractCallAction => ({
  kind: 'contract_call', chain: 'ethereum', contract: ROUTER, method: 'deposit()', args: [], ...overrides,
})

const addressOf = (symbol: string): string => TOKENS.find(t => t.symbol === symbol && t.chain === 'ethereum')?.address ?? symbol

export function makeTransaction(action: Action): PreparedTransaction {
  const base = {
    chain: action.chain, chainId: 1, from: OWNER, gas: 120_000n, gasEstimate: 100_000n, nonce: 0,
    maxFeePerGas: 2n, maxPriorityFeePerGas: 1n, digest: HASH,
  } as const
  const hex = (value: string) => value as `0x${string}`
  switch (action.kind) {
    case 'transfer':
      return addressOf(action.token.token) === 'native'
        ? { ...base, to: hex(action.to), value: action.token.amount, data: '0x' }
        : {
            ...base, to: hex(addressOf(action.token.token)), value: 0n, data: '0xa9059cbb',
            decoded: { kind: 'transfer', recipient: action.to, amount: action.token.amount },
          }
    case 'swap':
      return {
        ...base, to: hex(action.via), data: action.calldata ?? '0x',
        value: addressOf(action.from.token) === 'native' ? action.from.amount : 0n,
      }
    case 'contract_call': {
      const decoded = readTokenCall(action)
      return {
        ...base, to: hex(action.contract), value: action.value?.amount ?? 0n, data: '0x12345678',
        ...(decoded !== undefined ? { decoded } : {}),
      }
    }
  }
}

// What an honest chain would measure for this action.
export function makeEffects(action: Action): MeasuredEffects {
  const changeOf = (symbol: string, change: bigint) => ({ token: addressOf(symbol), change, reported: change })
  const call = action.kind === 'contract_call' ? readTokenCall(action) : undefined
  const spent =
    action.kind === 'transfer' ? [action.token]
    : action.kind === 'swap' ? [action.from]
    : sumByToken([...(action.value !== undefined ? [action.value] : []), ...(action.spend ?? [])])
  return {
    owner: OWNER,
    balanceChanges: [...spent.map(s => changeOf(s.token, -s.amount)), ...(action.kind === 'swap' ? [changeOf(action.to, 1n)] : [])],
    allowances: call?.kind === 'approve' && action.kind === 'contract_call' && !sameAddress(action.contract, ROUTER)
      ? [{ token: action.contract, spender: call.spender, amount: call.amount }]
      : [],
    ownerEvents: [],
  }
}

export const makeSimulation = (action: Action, overrides: Partial<SimulationResult> = {}): SimulationResult => ({
  success: true,
  wouldRevert: false,
  chain: action.chain,
  simulatedAtBlock: 1000,
  gasEstimate: 100_000n,
  gasBufferApplied: 1.2,
  coverageLevel: 'measured',
  caveats: ['state_may_diverge'],
  provider: 'eth_simulateV1',
  transaction: makeTransaction(action),
  effects: makeEffects(action),
  ...overrides,
})

export const failedSimulation = (action: Action): SimulationResult => {
  const { effects: _, ...rest } = makeSimulation(action, {
    success: false, wouldRevert: true, revertReason: 'too little', coverageLevel: 'none',
    failure: { kind: 'reverted', message: 'too little' },
  })
  return rest
}

export const makeReceipt = (action: Action = makeTransfer(), overrides: Partial<SuccessReceipt> = {}): SuccessReceipt => ({
  status: 'success',
  action,
  policyEvaluation: { passed: true, stage: 'measured', checksRun: ['checkChain'] },
  simulation: makeSimulation(action),
  txHash: HASH,
  confirmedAtBlock: 1000,
  confirmedAtMs: Date.now(),
  gasUsed: 21_000n,
  ...overrides,
})

// Goes up with every prepared transaction, as on a chain.
let nonce = 0

// Behaves like a chain on which every transaction works. The simulation says what
// the action says, unless a test replaces it.
export function makeAdapter(overrides: Partial<ChainAdapter> = {}) {
  const actions = new Map<string, Action>()
  const adapter = {
    prepare: vi.fn<ChainAdapter['prepare']>(async action => {
      const transaction = { ...makeTransaction(action), nonce: nonce++ }
      actions.set(transaction.data + transaction.to + transaction.value, action)
      return { ok: true, transaction }
    }),
    simulate: vi.fn<ChainAdapter['simulate']>(async tx => makeSimulation(actions.get(tx.data + tx.to + tx.value)!)),
    sign: vi.fn<ChainAdapter['sign']>(async () => ({ raw: '0x02', hash: HASH })),
    send: vi.fn<ChainAdapter['send']>(async () => undefined),
    confirm: vi.fn<ChainAdapter['confirm']>(async () => ({ status: 'success', blockNumber: 1001, gasUsed: 21_000n })),
    supportsMevProtection: () => true,
  }
  for (const key of ['prepare', 'simulate', 'sign', 'send', 'confirm'] as const) {
    const own = overrides[key]
    if (own !== undefined) adapter[key].mockImplementation(own as never)
  }
  return adapter
}

export const makeOptions = (overrides: Partial<AgentOptions> = {}): AgentOptions => ({
  policy: makePolicy(),
  signer: { address: OWNER, sign: async () => { throw new Error('the fake adapter signs') } },
  adapters: { ethereum: makeAdapter() },
  rpcUrls: { ethereum: 'http://mock' },
  ...overrides,
})
