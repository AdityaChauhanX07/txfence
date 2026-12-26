import { protocol, token, tokenAmount } from '@txfence/core'
import type { CapConfig, Policy } from '@txfence/core'

export const USDC = token('USDC', 'ethereum')
export const ETH = token('ETH', 'ethereum')

export const SUPPLIER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'

// At most 10,000 USDC in total and 2,000 USDC per hour, for as long as the program runs.
export const treasuryCaps: CapConfig[] = [
  {
    capId: 'treasury-usdc',
    absoluteCap: { token: 'USDC', maxAmount: tokenAmount('10000', USDC).amount },
    rollingWindow: { token: 'USDC', maxAmount: tokenAmount('2000', USDC).amount, windowMs: 3_600_000 },
    warningThresholdPct: 80,
  },
]

export const treasuryPolicy: Policy = {
  chains: ['ethereum'],
  tokens: [USDC, ETH],
  maxSpendPerTx: [tokenAmount('1000', USDC)],
  humanApprovalThreshold: [tokenAmount('100', USDC)],
  humanApprovalTimeoutMs: 60_000,
  allowedRecipients: [{ address: SUPPLIER, chain: 'ethereum' }],
  allowedContracts: protocol('uniswap-v3', 'ethereum'),
  requireSimulation: true,
  simulationStalenessMs: 60_000,
  gasBufferMultiplier: 1.2,
  capLockMode: 'per-agent',
  capLocks: treasuryCaps,
}

// A stricter version, for simulate-policy-change.ts.
export const proposedPolicy: Policy = {
  ...treasuryPolicy,
  maxSpendPerTx: [tokenAmount('500', USDC)],
}
