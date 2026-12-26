import { createAgent, parseAmount } from '@txfence/core'
import type {
  Agent,
  AgentOptions,
  ContractEntry,
  ExecutionResult,
  MevProtectionConfig,
  Policy,
  RecipientEntry,
  TokenAmount,
  TokenEntry,
} from '@txfence/core'
import { createEvmAdapter, privateKeySigner } from '@txfence/evm'
import { expect } from 'vitest'
import type { TestChain } from './chain.js'
import { KEYS } from './chain.js'

type Amounts = Record<string, string>

export type Setup = Partial<Omit<AgentOptions, 'policy' | 'signer' | 'adapters' | 'rpcUrls'>> & {
  limits?: Amounts
  approvals?: Amounts
  recipients?: string[] | 'any'
  contracts?: Array<string | ContractEntry>
  policy?: Partial<Policy>
  key?: string
  rpcUrl?: string
  mev?: MevProtectionConfig
  adapter?: ReturnType<typeof createEvmAdapter>
}

const tokensOf = (chain: TestChain): TokenEntry[] => [
  { symbol: 'ETH', chain: 'ethereum', address: 'native', decimals: 18 },
  { symbol: 'USDC', chain: 'ethereum', address: chain.USDC, decimals: 6 },
  { symbol: 'WBTC', chain: 'ethereum', address: chain.WBTC, decimals: 8 },
]

// Limits default to 1,000 USDC per transaction with no approval needed.
export function buildPolicy(chain: TestChain, setup: Setup = {}): Policy {
  const tokens = setup.policy?.tokens ?? tokensOf(chain)
  const amounts = (values: Amounts): TokenAmount[] => Object.entries(values).map(([token, value]) => {
    const decimals = tokens.find(t => t.symbol === token)!.decimals
    return { token, amount: parseAmount(value, decimals), decimals }
  })
  const limits = setup.limits ?? { USDC: '1000' }
  const recipients: RecipientEntry[] | 'any' | undefined = setup.recipients === 'any'
    ? 'any'
    : setup.recipients?.map(address => ({ address, chain: 'ethereum' }))
  return {
    chains: ['ethereum'],
    tokens,
    maxSpendPerTx: amounts(limits),
    humanApprovalThreshold: amounts(setup.approvals ?? limits),
    allowedContracts: (setup.contracts ?? []).map(c => typeof c === 'string' ? { address: c, chain: 'ethereum' } : c),
    ...(recipients !== undefined ? { allowedRecipients: recipients } : {}),
    requireSimulation: true,
    gasBufferMultiplier: 1.2,
    humanApprovalTimeoutMs: 1500,
    capLockMode: 'per-agent',
    ...setup.policy,
  }
}

export function testAgent(chain: TestChain, setup: Setup = {}): Agent {
  const { limits: _l, approvals: _a, recipients: _r, contracts: _c, policy: _p, key, rpcUrl, mev, adapter, ...providers } = setup
  const evm = adapter ?? createEvmAdapter(mev !== undefined ? { mev } : {})
  return createAgent({
    ...providers,
    policy: buildPolicy(chain, setup),
    signer: privateKeySigner(key ?? KEYS[0]),
    adapters: { ethereum: evm, base: evm },
    rpcUrls: { ethereum: rpcUrl ?? chain.rpcUrl, base: rpcUrl ?? chain.rpcUrl },
  })
}

// An adapter that lets something happen after the last check, right before the send.
export const adapterWithSurprise = (surprise: () => Promise<void>): ReturnType<typeof createEvmAdapter> => {
  const adapter = createEvmAdapter()
  return {
    ...adapter,
    sign: async (...args) => {
      const signed = await adapter.sign(...args)
      await surprise()
      return signed
    },
  }
}

// Checks the status and narrows the type.
export function expectStatus<S extends ExecutionResult['status']>(
  result: ExecutionResult,
  status: S,
): Extract<ExecutionResult, { status: S }> {
  const detail = result.status === 'policy_rejected' ? result.evaluation.message
    : result.status === 'simulation_failed' ? result.simulation.failure?.message
    : 'reason' in result ? result.reason.message : ''
  expect(result.status, detail).toBe(status)
  return result as Extract<ExecutionResult, { status: S }>
}

export const expectRejected = (result: ExecutionResult, reason: string): void =>
  expect(expectStatus(result, 'policy_rejected').evaluation.rejectionReason).toBe(reason)
