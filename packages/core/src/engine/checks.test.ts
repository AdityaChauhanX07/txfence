import { describe, it, expect } from 'vitest'
import type { Policy } from '../types/policy.js'
import type { Action, SwapAction, BoundAction } from '../types/action.js'
import type { SimulationResult } from '../types/simulation.js'
import {
  eth, FRIEND, makeCall, makePolicy, makeSimulation, makeSwap, makeTransfer, STRANGER, USDC, usdc,
} from '../testing/fixtures.js'
import {
  checkAction,
  checkCalldata,
  checkChain,
  checkContract,
  checkRecipient,
  checkSpend,
  checkSlippage,
  checkSimulationRequired,
  checkGasBuffer,
  checkTokens,
} from './checks.js'
import { evaluate, evaluateDeclared } from './evaluate.js'

// ── fixtures ────────────────────────────────────────────────────────────────

const basePolicy = makePolicy({ chains: ['ethereum', 'base'], requireSimulation: false })
const baseSwap = makeSwap()
const baseTransfer = makeTransfer()
const baseContractCall = makeCall()
const passingSim = makeSimulation(baseSwap, { gasBufferApplied: 1.3 })

const bound = (action: Action, policy: Policy = basePolicy): BoundAction => ({ action, policy })

const ALL_CHECK_NAMES = [
  'checkAction',
  'checkChain',
  'checkTokens',
  'checkContract',
  'checkRecipient',
  'checkSpend',
  'checkSlippage',
  'checkCalldata',
  'checkSimulationRequired',
  'checkGasBuffer',
]

// ── checkChain ───────────────────────────────────────────────────────────────

describe('checkChain', () => {
  it('passes when action chain is in policy chains', () => {
    const result = checkChain(bound(baseSwap))
    expect(result.passed).toBe(true)
    expect(result.name).toBe('checkChain')
  })

  it('fails with chain_not_allowed when action chain is not in policy chains', () => {
    const action: SwapAction = { ...baseSwap, chain: 'optimism' }
    const result = checkChain(bound(action))
    expect(result.passed).toBe(false)
    expect(result.reason).toBe('chain_not_allowed')
  })
})

// ── checkContract ────────────────────────────────────────────────────────────

describe('checkContract', () => {
  it('passes when contract address is in allowedContracts for the correct chain', () => {
    const result = checkContract(bound(baseSwap))
    expect(result.passed).toBe(true)
  })

  it('fails with contract_not_allowed when address is not in allowedContracts', () => {
    const action: SwapAction = { ...baseSwap, via: STRANGER }
    const result = checkContract(bound(action))
    expect(result.passed).toBe(false)
    expect(result.reason).toBe('contract_not_allowed')
  })

  it('fails with contract_not_allowed when address is in allowedContracts but for wrong chain', () => {
    // The router is registered for ethereum only; using it on base should fail
    const action: SwapAction = { ...baseSwap, chain: 'base' }
    const result = checkContract(bound(action))
    expect(result.passed).toBe(false)
    expect(result.reason).toBe('contract_not_allowed')
  })

  it('passes for TransferAction (no contract to check)', () => {
    const result = checkContract(bound(baseTransfer))
    expect(result.passed).toBe(true)
  })
})

// ── checkSpend ───────────────────────────────────────────────────────────────

describe('checkSpend', () => {
  it('passes when spend is below the cap', () => {
    const result = checkSpend(bound(baseSwap)) // from: 100n, cap: 500n
    expect(result.passed).toBe(true)
  })

  it('passes when spend equals the cap exactly', () => {
    const action: SwapAction = {
      ...baseSwap,
      from: { token: 'USDC', amount: 500n, decimals: 6 },
    }
    const result = checkSpend(bound(action))
    expect(result.passed).toBe(true)
  })

  it('fails with spend_exceeds_cap when spend exceeds the cap', () => {
    const action: SwapAction = {
      ...baseSwap,
      from: { token: 'USDC', amount: 501n, decimals: 6 },
    }
    const result = checkSpend(bound(action))
    expect(result.passed).toBe(false)
    expect(result.reason).toBe('spend_exceeds_cap')
  })

  it('passes for ContractCallAction with no value', () => {
    const result = checkSpend(bound(baseContractCall))
    expect(result.passed).toBe(true)
  })

  it('passes for SwapAction when from amount is within cap', () => {
    const action: SwapAction = {
      ...baseSwap,
      from: { token: 'USDC', amount: 250n, decimals: 6 },
    }
    const result = checkSpend(bound(action))
    expect(result.passed).toBe(true)
  })
})

describe('checkSpend with several tokens', () => {
  it('refuses a token without a limit', () => {
    expect(checkSpend(bound(makeTransfer(eth(1n)))).reason).toBe('no_spend_limit')
  })

  it('counts what a contract call declares, and both amounts when a token appears twice', () => {
    expect(checkSpend(bound(makeCall({ spend: [usdc(501n)] }))).reason).toBe('spend_exceeds_cap')
    expect(checkSpend(bound(makeCall({ spend: [usdc(300n), usdc(300n)] }))).reason).toBe('spend_exceeds_cap')
    expect(checkSpend(bound(makeCall({ value: eth(1n) }))).reason).toBe('no_spend_limit')
  })

  it.each([
    ['approve(address,uint256)', [FRIEND, 501n]],
    ['approve(address,uint256)', [FRIEND, '501']],
    ['transfer(address,uint256)', [FRIEND, 501n]],
    ['transferFrom(address,address,uint256)', [STRANGER, FRIEND, 501n]],
  ])('reads the amount from %s', (method, args) => {
    expect(checkSpend(bound(makeCall({ contract: USDC, method, args }))).reason).toBe('spend_exceeds_cap')
  })
})

// ── checkAction, checkTokens, checkRecipient, checkCalldata ──────────────────

describe('checkAction', () => {
  it.each<[string, Action, string]>([
    ['an unknown kind', { ...baseTransfer, kind: 'bridge' } as unknown as Action, 'invalid_action'],
    ['a recipient that is not an address', makeTransfer(undefined, { to: '0xRECIPIENT' }), 'invalid_address'],
    ['an amount of 0', makeTransfer(usdc(0n)), 'invalid_amount'],
    ['a negative amount', makeTransfer(usdc(-1n)), 'invalid_amount'],
    ['an amount that is not a bigint', makeTransfer({ ...usdc(1n), amount: 1 as unknown as bigint }), 'invalid_amount'],
    ['args that are not a list', makeCall({ args: 'x' as unknown as unknown[] }), 'invalid_action'],
  ])('refuses %s', (_name, action, reason) => {
    expect(checkAction(bound(action)).reason).toBe(reason)
    expect(evaluateDeclared(bound(action)).passed).toBe(false)
  })
})

describe('checkTokens', () => {
  it.each<[string, Action, string]>([
    ['a token that is not listed', makeTransfer({ token: 'SHIB', amount: 1n, decimals: 18 }), 'token_not_listed'],
    ['decimals that differ from the policy', makeTransfer({ token: 'USDC', amount: 1n, decimals: 18 }), 'token_decimals_mismatch'],
    ['a swap to a token that is not listed', makeSwap(undefined, { to: 'SHIB' }), 'token_not_listed'],
    ['a token as native value', makeCall({ value: usdc(1n) }), 'token_not_listed'],
    ['a token call on a contract that is not a listed token', makeCall({ method: 'approve(address,uint256)', args: [FRIEND, 1n] }), 'token_not_listed'],
  ])('refuses %s', (_name, action, reason) => {
    expect(checkTokens(bound(action)).reason).toBe(reason)
  })
})

describe('checkRecipient', () => {
  it('compares addresses without looking at upper and lower case', () => {
    expect(checkRecipient(bound(makeTransfer(undefined, { to: FRIEND.toLowerCase() }))).passed).toBe(true)
  })

  it('refuses a stranger, and everyone when no recipients are listed', () => {
    const { allowedRecipients: _, ...closed } = basePolicy
    expect(checkRecipient(bound(makeTransfer(undefined, { to: STRANGER }))).reason).toBe('recipient_not_allowed')
    expect(checkRecipient(bound(baseTransfer, closed)).reason).toBe('recipient_not_allowed')
    expect(checkRecipient(bound(makeTransfer(undefined, { to: STRANGER }), { ...closed, allowedRecipients: 'any' })).passed).toBe(true)
  })

  it.each([
    ['approve(address,uint256)', [STRANGER, 1n]],
    ['transfer(address,uint256)', [STRANGER, 1n]],
    ['transferFrom(address,address,uint256)', [FRIEND, STRANGER, 1n]],
  ])('checks who receives in %s', (method, args) => {
    expect(checkRecipient(bound(makeCall({ contract: USDC, method, args }))).reason).toBe('recipient_not_allowed')
  })
})

describe('checkCalldata', () => {
  it('refuses calldata on a transfer and a swap without calldata', () => {
    const { calldata: _, ...bare } = baseSwap
    expect(checkCalldata(bound(makeTransfer(undefined, { calldata: '0x1234' }))).reason).toBe('calldata_not_allowed')
    expect(checkCalldata(bound(bare)).reason).toBe('calldata_missing')
  })
})

// ── checkSlippage ────────────────────────────────────────────────────────────

describe('checkSlippage', () => {
  it('passes for SwapAction with maxSlippage greater than 0', () => {
    const result = checkSlippage(bound(baseSwap)) // maxSlippage: 50
    expect(result.passed).toBe(true)
  })

  it('fails for SwapAction with maxSlippage of 0', () => {
    const action: SwapAction = { ...baseSwap, maxSlippage: 0 }
    const result = checkSlippage(bound(action))
    expect(result.passed).toBe(false)
    expect(result.reason).toBe('slippage_not_declared')
  })

  it('passes for TransferAction (slippage check skipped)', () => {
    const result = checkSlippage(bound(baseTransfer))
    expect(result.passed).toBe(true)
  })

  it('passes for ContractCallAction (slippage check skipped)', () => {
    const result = checkSlippage(bound(baseContractCall))
    expect(result.passed).toBe(true)
  })
})

// ── checkSimulationRequired ──────────────────────────────────────────────────

describe('checkSimulationRequired', () => {
  it('passes when requireSimulation is false and no simulation provided', () => {
    const result = checkSimulationRequired(bound(baseSwap))
    expect(result.passed).toBe(true)
  })

  it('passes when requireSimulation is true and a passing simulation is provided', () => {
    const policy: Policy = { ...basePolicy, requireSimulation: true }
    const result = checkSimulationRequired(bound(baseSwap, policy), passingSim)
    expect(result.passed).toBe(true)
  })

  it('fails with simulation_required_but_failed when requireSimulation is true and no simulation provided', () => {
    const policy: Policy = { ...basePolicy, requireSimulation: true }
    const result = checkSimulationRequired(bound(baseSwap, policy))
    expect(result.passed).toBe(false)
    expect(result.reason).toBe('simulation_required_but_failed')
  })

  it('fails with simulation_required_but_failed when simulation success is false', () => {
    const policy: Policy = { ...basePolicy, requireSimulation: true }
    const failedSim: SimulationResult = { ...passingSim, success: false }
    const result = checkSimulationRequired(bound(baseSwap, policy), failedSim)
    expect(result.passed).toBe(false)
    expect(result.reason).toBe('simulation_required_but_failed')
  })
})

// ── checkGasBuffer ───────────────────────────────────────────────────────────

describe('checkGasBuffer', () => {
  it('passes when no simulation is provided (check skipped)', () => {
    const result = checkGasBuffer(bound(baseSwap))
    expect(result.passed).toBe(true)
  })

  it('passes when gasBufferApplied meets the policy multiplier exactly', () => {
    const sim: SimulationResult = { ...passingSim, gasBufferApplied: 1.2 }
    const result = checkGasBuffer(bound(baseSwap), sim) // policy multiplier: 1.2
    expect(result.passed).toBe(true)
  })

  it('passes when gasBufferApplied exceeds the policy multiplier', () => {
    const result = checkGasBuffer(bound(baseSwap), passingSim) // 1.3 >= 1.2
    expect(result.passed).toBe(true)
  })

  it('fails when gasBufferApplied is below the policy multiplier', () => {
    const sim: SimulationResult = { ...passingSim, gasBufferApplied: 1.0 }
    const result = checkGasBuffer(bound(baseSwap), sim) // 1.0 < 1.2
    expect(result.passed).toBe(false)
    expect(result.reason).toBe('gas_buffer_insufficient')
  })
})

// ── evaluate ─────────────────────────────────────────────────────────────────

describe('evaluate', () => {
  it('returns passed: true when all checks pass, and says that nothing was measured', () => {
    const result = evaluate(bound(baseSwap))
    expect(result.passed).toBe(true)
    expect(result.stage).toBe('declared')
    expect(result.rejectionReason).toBeUndefined()
  })

  it('checks the measured effect when there is one', () => {
    const result = evaluate(bound(baseSwap), passingSim)
    expect(result).toMatchObject({ passed: true, stage: 'measured', spends: [usdc(100n)] })
    expect(result.checksRun).toEqual([...ALL_CHECK_NAMES, 'checkTransaction', 'checkEffect'])
  })

  it('returns passed: false when chain check fails, with correct rejectionReason', () => {
    const action: SwapAction = { ...baseSwap, chain: 'optimism' }
    const result = evaluate(bound(action))
    expect(result.passed).toBe(false)
    expect(result.rejectionReason).toBe('chain_not_allowed')
  })

  it('returns passed: false when contract check fails', () => {
    const action: SwapAction = { ...baseSwap, via: STRANGER }
    const result = evaluate(bound(action))
    expect(result.passed).toBe(false)
    expect(result.rejectionReason).toBe('contract_not_allowed')
  })

  it('returns passed: false when spend check fails', () => {
    const action: SwapAction = {
      ...baseSwap,
      from: { token: 'USDC', amount: 9999n, decimals: 6 },
    }
    const result = evaluate(bound(action))
    expect(result.passed).toBe(false)
    expect(result.rejectionReason).toBe('spend_exceeds_cap')
  })

  it('collects all check names in checksRun', () => {
    const result = evaluate(bound(baseSwap))
    expect(result.checksRun).toEqual(ALL_CHECK_NAMES)
  })

  it('continues running all checks after first failure so checksRun contains all check names', () => {
    // chain check fails immediately, but all remaining checks must still run
    const action: SwapAction = { ...baseSwap, chain: 'optimism' }
    const result = evaluate(bound(action))
    expect(result.passed).toBe(false)
    expect(result.checksRun).toEqual(ALL_CHECK_NAMES)
  })
})
