import { describe, it, expect } from 'vitest'
import { validateConfig } from './validate.js'
import type { Policy } from '../types/policy.js'
import { FRIEND, makePolicy, ROUTER, STRANGER, TOKENS, usdc } from '../testing/fixtures.js'

const validPolicy: Policy = makePolicy({ maxSpendPerTx: [usdc(1000n)], humanApprovalThreshold: [usdc(100n)], simulationStalenessMs: 60_000, tokens: TOKENS.filter(t => t.symbol === 'USDC'), capLocks: [{ capId: 'day', absoluteCap: { token: 'USDC', maxAmount: 5000n } }] })

describe('validateConfig — valid policy', () => {
  it('returns valid: true for a well-configured policy', () => {
    const result = validateConfig(validPolicy)
    expect(result.valid).toBe(true)
    expect(result.errors).toHaveLength(0)
    expect(result.warnings).toHaveLength(0)
  })
})

describe('validateConfig: allowed contracts', () => {
  const { capLocks: _, ...withoutCaps } = validPolicy

  it('warns when contracts are allowed without a cap on the total', () => {
    const { valid, warnings } = validateConfig(withoutCaps)
    expect(valid).toBe(true)
    expect(warnings).toEqual([expect.objectContaining({ field: 'capLocks', message: expect.stringContaining('A cap limits the total') })])
    expect(validateConfig({ ...withoutCaps, allowedContracts: [] }).warnings).toEqual([])
  })

  it('takes only true or false for allowPaymentsWithoutReturn', () => {
    const entry = (value: unknown) => ({
      ...validPolicy, allowedContracts: [{ address: ROUTER, chain: 'ethereum' as const, allowPaymentsWithoutReturn: value as boolean }],
    })
    expect(validateConfig(entry(true)).valid).toBe(true)
    expect(validateConfig(entry('yes')).valid).toBe(false)
  })
})

describe('validateConfig — errors', () => {
  it('errors when chains is empty', () => {
    const result = validateConfig({ ...validPolicy, chains: [] })
    expect(result.valid).toBe(false)
    const err = result.errors.find(e => e.field === 'chains')
    expect(err).toBeDefined()
    expect(err?.severity).toBe('error')
  })

  it('errors when gasBufferMultiplier is below 1.0', () => {
    const result = validateConfig({ ...validPolicy, gasBufferMultiplier: 0.8 })
    expect(result.valid).toBe(false)
    expect(result.errors.some(e => e.field === 'gasBufferMultiplier')).toBe(true)
  })

  it('errors when humanApprovalTimeoutMs is below 1000', () => {
    const result = validateConfig({ ...validPolicy, humanApprovalTimeoutMs: 500 })
    expect(result.valid).toBe(false)
    expect(result.errors.some(e => e.field === 'humanApprovalTimeoutMs')).toBe(true)
  })

  it('errors when maxSpendPerTx.decimals is 0', () => {
    const result = validateConfig({
      ...validPolicy,
      maxSpendPerTx: [{ token: 'USDC', amount: 1000n, decimals: 0 }],
    })
    expect(result.valid).toBe(false)
    expect(result.errors.some(e => e.field === 'maxSpendPerTx.decimals')).toBe(true)
  })

  it('errors when threshold decimals mismatch maxSpendPerTx for same token', () => {
    const result = validateConfig({
      ...validPolicy,
      humanApprovalThreshold: [{ token: 'USDC', amount: 10000n, decimals: 18 }],
    })
    expect(result.valid).toBe(false)
    expect(result.errors.some(e => e.field === 'humanApprovalThreshold.decimals')).toBe(true)
  })
})

describe('validateConfig — warnings', () => {
  it('warns when USDC uses 18 decimals', () => {
    const result = validateConfig({
      ...validPolicy,
      maxSpendPerTx: [{ token: 'USDC', amount: 1000n, decimals: 18 }],
      humanApprovalThreshold: [{ token: 'USDC', amount: 10000n, decimals: 18 }],
    })
    expect(result.warnings.some(w => w.field === 'maxSpendPerTx.decimals')).toBe(true)
  })

  it('warns when ETH uses 6 decimals', () => {
    const result = validateConfig({
      ...validPolicy,
      maxSpendPerTx: [{ token: 'ETH', amount: 1000n, decimals: 6 }],
      humanApprovalThreshold: [{ token: 'ETH', amount: 10000n, decimals: 6 }],
    })
    expect(result.warnings.some(w => w.field === 'maxSpendPerTx.decimals')).toBe(true)
  })

  it('warns when the approval threshold is never reached', () => {
    const result = validateConfig({
      ...validPolicy,
      maxSpendPerTx: [{ token: 'USDC', amount: 1000n, decimals: 6 }],
      humanApprovalThreshold: [{ token: 'USDC', amount: 1000n, decimals: 6 }],
    })
    expect(result.warnings.some(w => w.field === 'humanApprovalThreshold.amount')).toBe(true)
  })

  it('warns when gasBufferMultiplier exceeds 3.0', () => {
    const result = validateConfig({ ...validPolicy, gasBufferMultiplier: 4.0 })
    expect(result.warnings.some(w => w.field === 'gasBufferMultiplier')).toBe(true)
  })

  it('warns that requireSimulation: false has no effect', () => {
    const result = validateConfig({ ...validPolicy, requireSimulation: false })
    expect(result.warnings.some(w => w.field === 'requireSimulation')).toBe(true)
  })

  it('warns when transfers are impossible or possible to everyone', () => {
    const { allowedRecipients: _, ...closed } = validPolicy
    expect(validateConfig(closed).warnings.some(w => w.field === 'allowedRecipients')).toBe(true)
    expect(validateConfig({ ...closed, allowedRecipients: 'any' }).warnings.some(w => w.field === 'allowedRecipients')).toBe(true)
  })

  it('warns when a contract entry has expired', () => {
    const result = validateConfig({
      ...validPolicy,
      allowedContracts: [{
        address: ROUTER,
        chain: 'ethereum',
        expiresAt: Date.now() - 1000,
      }],
    })
    expect(result.warnings.some(w => w.field.includes(ROUTER))).toBe(true)
  })

  it('does not warn about different tokens with different decimals', () => {
    const result = validateConfig({
      ...validPolicy,
      maxSpendPerTx: [{ token: 'USDC', amount: 1000n, decimals: 6 }],
      humanApprovalThreshold: [{ token: 'ETH', amount: 1000n, decimals: 18 }],
    })
    expect(result.errors.filter(e => e.field === 'humanApprovalThreshold.decimals')).toHaveLength(0)
  })

  it('returns both errors and warnings when multiple issues exist', () => {
    const result = validateConfig({
      ...validPolicy,
      chains: [],
      maxSpendPerTx: [{ token: 'USDC', amount: 1000n, decimals: 18 }],
      humanApprovalThreshold: [{ token: 'USDC', amount: 10000n, decimals: 18 }],
    })
    expect(result.valid).toBe(false)
    expect(result.errors.length).toBeGreaterThan(0)
    expect(result.warnings.length).toBeGreaterThan(0)
  })
})

describe('validateConfig: input that cannot work', () => {
  const token = (extra: object) => ({ symbol: 'X', chain: 'ethereum' as const, address: STRANGER, decimals: 6, ...extra })
  const daily = { capId: 'daily', absoluteCap: { token: 'USDC', maxAmount: 1n } }

  it.each<[string, Partial<Record<keyof Policy, unknown>>, string]>([
    ['a single amount as in 0.1', { maxSpendPerTx: usdc(1n) }, 'maxSpendPerTx'],
    ['a chain that is not supported', { chains: ['solana'] }, 'chains'],
    ['a token address that is not one', { tokens: [...validPolicy.tokens, token({ address: '0xUSDC' })] }, 'tokens'],
    ['two tokens with the same symbol', { tokens: [...validPolicy.tokens, token({ symbol: 'USDC' })] }, 'tokens'],
    ['two tokens with the same address', { tokens: [...validPolicy.tokens, token({}), token({ symbol: 'Y' })] }, 'tokens'],
    ['a native coin without 18 decimals', { tokens: [...validPolicy.tokens, token({ address: 'native' })] }, 'tokens'],
    ['a limit for a token that is not listed', { maxSpendPerTx: [{ token: 'DAI', amount: 1n, decimals: 18 }] }, 'maxSpendPerTx'],
    ['two limits for one token', { maxSpendPerTx: [usdc(1n), usdc(2n)] }, 'maxSpendPerTx'],
    ['a limit that is not a bigint', { maxSpendPerTx: [{ ...usdc(1n), amount: 5 }] }, 'maxSpendPerTx'],
    ['a contract that is not an address', { allowedContracts: [{ address: '0xUNISWAP', chain: 'ethereum' }] }, 'allowedContracts[0xUNISWAP]'],
    ['a recipient that is not an address', { allowedRecipients: [{ address: 'friend', chain: 'ethereum' }] }, 'allowedRecipients'],
    ['a multiplier that is not a number', { gasBufferMultiplier: NaN }, 'gasBufferMultiplier'],
    ['a cap without a limit', { capLocks: [{ capId: 'daily' }] }, 'capLocks[daily]'],
    ['a cap in two tokens', { capLocks: [{ ...daily, rollingWindow: { token: 'ETH', maxAmount: 1n, windowMs: 1 } }] }, 'capLocks[daily]'],
    ['a cap for a token that is not listed', { capLocks: [{ capId: 'daily', absoluteCap: { token: 'DAI', maxAmount: 1n } }] }, 'capLocks[daily]'],
    ['two caps with one name', { capLocks: [daily, daily] }, 'capLocks'],
    ['an unknown relay', { mevProtection: 'magic' }, 'mevProtection'],
  ])('refuses %s', (_name, change, field) => {
    const result = validateConfig({ ...validPolicy, ...change } as Policy)
    expect(result.valid).toBe(false)
    expect(result.errors.map(e => e.field)).toContain(field)
  })

  it('accepts a complete policy', () => {
    const result = validateConfig({ ...validPolicy, capLocks: [daily], allowedRecipients: [{ address: FRIEND, chain: 'ethereum' }] })
    expect(result.errors).toEqual([])
  })
})
