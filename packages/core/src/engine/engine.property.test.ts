import { describe, it, expect } from 'vitest'
import * as fc from 'fast-check'
import { evaluate } from './evaluate.js'
import { CHAIN_IDS } from '../types/policy.js'
import type { Policy, ChainId, TokenAmount, TokenEntry, ContractEntry } from '../types/policy.js'
import type { BoundAction, SwapAction, TransferAction } from '../types/action.js'

// ── Arbitraries ──────────────────────────────────────────────────────────────

const chainIdArb: fc.Arbitrary<ChainId> =
  fc.constantFrom('ethereum', 'arbitrum', 'optimism', 'base')

const DECIMALS = { ETH: 18, USDC: 6, USDT: 6, DAI: 18, WBTC: 8 } as const
type Symbol = keyof typeof DECIMALS
const SYMBOLS = Object.keys(DECIMALS) as Symbol[]

const tokenArb: fc.Arbitrary<Symbol> = fc.constantFrom(...SYMBOLS)

const tokenAmountArb: fc.Arbitrary<TokenAmount> =
  fc.record({
    token: tokenArb,
    amount: fc.bigInt({ min: 1n, max: 10_000_000_000_000_000_000n }),
  }).map(({ token, amount }) => ({ token, amount, decimals: DECIMALS[token] }))

// Every token on every chain, with made-up addresses.
const tokens: TokenEntry[] = CHAIN_IDS.flatMap((chain, c) => SYMBOLS.map((symbol, s) => ({
  symbol,
  chain,
  address: symbol === 'ETH' ? 'native' as const : `0x${String(c * 10 + s + 1).padStart(40, '0')}`,
  decimals: DECIMALS[symbol],
})))

const hexChar = fc.constantFrom(
  '0','1','2','3','4','5','6','7','8','9','a','b','c','d','e','f',
)

const addressArb: fc.Arbitrary<string> =
  fc.array(hexChar, { minLength: 40, maxLength: 40 }).map(chars => '0x' + chars.join(''))

const contractEntryArb: fc.Arbitrary<ContractEntry> =
  fc.record({
    address: addressArb,
    chain: chainIdArb,
  })

const policyArb: fc.Arbitrary<Policy> =
  fc.record({
    chains: fc.uniqueArray(chainIdArb, { minLength: 1, maxLength: 4 }),
    tokens: fc.constant(tokens),
    maxSpendPerTx: tokenAmountArb.map(a => [a]),
    allowedRecipients: fc.constant('any' as const),
    allowedContracts: fc.array(contractEntryArb, { minLength: 0, maxLength: 5 }),
    requireSimulation: fc.boolean(),
    gasBufferMultiplier: fc.float({ min: 1.0, max: 3.0, noNaN: true }),
    humanApprovalThreshold: tokenAmountArb.map(a => [a]),
    humanApprovalTimeoutMs: fc.integer({ min: 1000, max: 300000 }),
    capLockMode: fc.constantFrom('per-agent', 'shared'),
  })

const transferActionArb = (chain: ChainId): fc.Arbitrary<TransferAction> =>
  fc.record({
    kind: fc.constant('transfer' as const),
    chain: fc.constant(chain),
    token: tokenAmountArb,
    to: addressArb,
  })

const limitOf = (policy: Policy): TokenAmount => policy.maxSpendPerTx[0]!

// ── Property tests ───────────────────────────────────────────────────────────

describe('policy engine — property-based tests', () => {
  it('evaluate returns the same result for the same inputs', () => {
    fc.assert(fc.property(
      policyArb.chain(policy => {
        const chain = policy.chains[0] ?? 'ethereum'
        return transferActionArb(chain).map(action => ({ action, policy }))
      }),
      ({ action, policy }) => {
        const boundAction: BoundAction = { action, policy }
        const result1 = evaluate(boundAction)
        const result2 = evaluate(boundAction)
        expect(result1.passed).toBe(result2.passed)
        expect(result1.rejectionReason).toBe(result2.rejectionReason)
        expect(result1.checksRun).toEqual(result2.checksRun)
      }
    ), { numRuns: 100 })
  })

  it('checkChain always appears in checksRun', () => {
    fc.assert(fc.property(
      policyArb,
      policyArb.chain(policy => {
        const chain = policy.chains[0] ?? 'ethereum'
        return transferActionArb(chain)
      }),
      (policy, action) => {
        const result = evaluate({ action, policy })
        expect(result.checksRun).toContain('checkChain')
      }
    ), { numRuns: 200 })
  })

  it('action on unlisted chain always fails with chain_not_allowed', () => {
    fc.assert(fc.property(
      policyArb,
      fc.record({
        kind: fc.constant('transfer' as const),
        chain: fc.constant('base' as ChainId),
        token: tokenAmountArb,
        to: addressArb,
      }),
      (policy, action) => {
        fc.pre(!policy.chains.includes('base'))
        const result = evaluate({ action, policy })
        expect(result.passed).toBe(false)
        expect(result.rejectionReason).toBe('chain_not_allowed')
      }
    ), { numRuns: 200 })
  })

  it('transfer at exactly maxSpendPerTx amount passes spend check (same token)', () => {
    fc.assert(fc.property(
      policyArb,
      (policy) => {
        fc.pre(policy.chains.includes('ethereum'))
        const action: TransferAction = {
          kind: 'transfer',
          chain: 'ethereum',
          token: { ...limitOf(policy), amount: limitOf(policy).amount },
          to: '0x0000000000000000000000000000000000000001',
        }
        const result = evaluate({ action, policy })
        expect(result.rejectionReason).not.toBe('spend_exceeds_cap')
      }
    ), { numRuns: 200 })
  })

  it('transfer over maxSpendPerTx always fails with spend_exceeds_cap (same token)', () => {
    fc.assert(fc.property(
      policyArb,
      (policy) => {
        fc.pre(policy.chains.includes('ethereum'))
        const action: TransferAction = {
          kind: 'transfer',
          chain: 'ethereum',
          token: { ...limitOf(policy), amount: limitOf(policy).amount + 1n },
          to: '0x0000000000000000000000000000000000000001',
        }
        const result = evaluate({ action, policy })
        expect(result.passed).toBe(false)
        expect(result.rejectionReason).toBe('spend_exceeds_cap')
      }
    ), { numRuns: 200 })
  })

  it('swap with maxSlippage === 0 always fails with slippage_not_declared', () => {
    fc.assert(fc.property(
      policyArb,
      addressArb,
      (basePolicy, via) => {
        fc.pre(basePolicy.chains.includes('ethereum'))
        // Ensure checkContract passes by including via in allowedContracts
        const policy: Policy = {
          ...basePolicy,
          allowedContracts: [
            ...basePolicy.allowedContracts,
            { address: via, chain: 'ethereum' },
          ],
        }
        const action: SwapAction = {
          kind: 'swap',
          chain: 'ethereum',
          from: { ...limitOf(policy), amount: (limitOf(policy).amount + 1n) / 2n },
          to: 'ETH',
          via,
          calldata: '0x12345678',
          maxSlippage: 0,
        }
        const result = evaluate({ action, policy })
        expect(result.passed).toBe(false)
        expect(result.rejectionReason).toBe('slippage_not_declared')
      }
    ), { numRuns: 200 })
  })

  it('evaluate never throws for any valid action/policy combination', () => {
    fc.assert(fc.property(
      policyArb,
      policyArb.chain(policy => {
        const chain = policy.chains[0] ?? 'ethereum'
        return transferActionArb(chain)
      }),
      (policy, action) => {
        expect(() => evaluate({ action, policy })).not.toThrow()
      }
    ), { numRuns: 300 })
  })

  it('passed evaluation never has a rejectionReason', () => {
    fc.assert(fc.property(
      policyArb,
      policyArb.chain(policy => {
        const chain = policy.chains[0] ?? 'ethereum'
        return transferActionArb(chain)
      }),
      (policy, action) => {
        const result = evaluate({ action, policy })
        if (result.passed) {
          expect(result.rejectionReason).toBeUndefined()
        } else {
          expect(result.rejectionReason).toBeDefined()
        }
      }
    ), { numRuns: 300 })
  })

  it('a pass without a simulation never claims that the effect was measured', () => {
    fc.assert(fc.property(policyArb.chain(policy => transferActionArb(policy.chains[0]!).map(action => ({ action, policy }))), bound => {
      const result = evaluate(bound)
      expect(result.stage).toBe('declared')
      expect(result.spends).toBeUndefined()
      if (bound.policy.requireSimulation) expect(result.passed).toBe(false)
    }), { numRuns: 300 })
  })
})
