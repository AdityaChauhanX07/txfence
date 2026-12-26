import { describe, it, expect } from 'vitest'
import type { Action, BoundAction } from '../types/action.js'
import type { SimulationResult } from '../types/simulation.js'
import { makeCall, makePolicy, makeSwap, ROUTER, usdc } from '../testing/fixtures.js'
import { describeError } from './describe.js'
import { getPolicyRejectionMessage, getSimulationFailureMessage } from './messages.js'

// ── fixtures ─────────────────────────────────────────────────────────────────

const basePolicy = makePolicy({ chains: ['ethereum', 'base'], maxSpendPerTx: [usdc(500_000_000n)] })
const baseSwap = makeSwap(usdc(1_000_000_000n))
const baseContractCall = makeCall()
const bound = (action: Action): BoundAction => ({ action, policy: basePolicy })

// ── getPolicyRejectionMessage ─────────────────────────────────────────────────

describe('getPolicyRejectionMessage', () => {
  it('returns the correct message for chain_not_allowed', () => {
    const msg = getPolicyRejectionMessage('chain_not_allowed', bound(baseSwap))
    expect(msg).toContain('ethereum')
    expect(msg).toContain('base')
  })

  it('returns the correct message for contract_not_allowed on a SwapAction', () => {
    const msg = getPolicyRejectionMessage('contract_not_allowed', bound(baseSwap))
    expect(msg).toContain(ROUTER)
    expect(msg).toContain('ethereum')
  })

  it('returns the correct message for spend_exceeds_cap on a SwapAction including the amounts', () => {
    const msg = getPolicyRejectionMessage('spend_exceeds_cap', bound(baseSwap))
    expect(msg).toContain('1000 USDC')
    expect(msg).toContain('500 USDC')
  })

  it('returns the correct message for slippage_not_declared', () => {
    const msg = getPolicyRejectionMessage('slippage_not_declared', bound(baseSwap))
    expect(msg).toContain('slippage')
    expect(msg).toContain('maxSlippage')
  })

  it('returns the correct message for cap_lock_unavailable', () => {
    const msg = getPolicyRejectionMessage('cap_lock_unavailable', bound(baseSwap))
    expect(msg).toContain('cap')
  })

  it('returns the correct message for bytecode_hash_mismatch on a SwapAction', () => {
    const msg = getPolicyRejectionMessage('bytecode_hash_mismatch', bound(baseSwap))
    expect(msg).toContain(ROUTER)
    expect(msg).toContain('bytecode')
  })

  it('returns the correct message for contract_entry_expired on a ContractCallAction', () => {
    const msg = getPolicyRejectionMessage('contract_entry_expired', bound(baseContractCall))
    expect(msg).toContain(ROUTER)
    expect(msg).toContain('expired')
  })
})

// ── getSimulationFailureMessage ───────────────────────────────────────────────

describe('getSimulationFailureMessage', () => {
  const sim: SimulationResult = {
    success: false,
    wouldRevert: false,
    chain: 'ethereum',
    simulatedAtBlock: 1234,
    gasEstimate: 0n,
    gasBufferApplied: 1,
    coverageLevel: 'none',
    caveats: ['state_may_diverge'],
    provider: 'eth_simulateV1',
  }

  it('returns a message including the chain, block, coverage level, and caveats', () => {
    const msg = getSimulationFailureMessage(sim)
    expect(msg).toContain('ethereum')
    expect(msg).toContain('1234')
    expect(msg).toContain('none')
    expect(msg).toContain('state_may_diverge')
  })

  it('handles empty caveats with none', () => {
    const msg = getSimulationFailureMessage({ ...sim, caveats: [] })
    expect(msg).toContain('none')
  })
})

// ── describeError ─────────────────────────────────────────────────────────────

describe('describeError', () => {
  it('hides addresses of endpoints and anything that looks like a key', () => {
    const key = 'ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
    const text = describeError(new Error(`request to https://rpc.example.com/v2/SECRET failed for 0x${key} and ${key}`))
    expect(text).not.toContain('SECRET')
    expect(text).not.toContain(key)
    expect(text).toContain('failed for')
  })
})
