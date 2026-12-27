import { describe, it, expect } from 'vitest'
import { commandLine, exitCodeOf, formatSimulationResult, formatPolicyEvaluation, formatExecutionResult } from './format.js'
import type { SimulationResult, ExecutionResult, PolicyEvaluation, SuccessReceipt } from '@txfence/core'

const baseSimulation: SimulationResult = {
  success: true,
  wouldRevert: false,
  chain: 'ethereum',
  simulatedAtBlock: 1000,
  gasEstimate: 21000n,
  gasBufferApplied: 1.2,
  coverageLevel: 'measured',
  caveats: ['state_may_diverge'],
  provider: 'eth_simulateV1',
}

const swapAction = {
  kind: 'swap' as const,
  chain: 'ethereum' as const,
  from: { token: 'ETH', amount: 1000000000000000000n, decimals: 18 },
  to: 'USDC',
  via: '0xE592427A0AEce92De3Edee1F18E0157C05861564',
  maxSlippage: 50,
  calldata: '0x12345678' as const,
}

describe('formatSimulationResult', () => {
  it('formats a successful simulation correctly', () => {
    const output = formatSimulationResult(baseSimulation)
    expect(output).toContain('SUCCESS')
    expect(output).toContain('ethereum')
    expect(output).toContain('21000')
    expect(output).toContain('measured')
    expect(output).toContain('state_may_diverge')
  })

  it('formats a failed simulation correctly', () => {
    const failed: SimulationResult = {
      ...baseSimulation,
      success: false,
      coverageLevel: 'none',
      caveats: [],
    }
    const output = formatSimulationResult(failed)
    expect(output).toContain('FAILED')
    expect(output).toContain('none')
    const caveatsLine = output.split('\n').find(l => l.startsWith('Caveats:'))
    expect(caveatsLine).toContain('none')
  })
})

describe('formatPolicyEvaluation', () => {
  it('formats a passed evaluation correctly', () => {
    const evaluation: PolicyEvaluation = {
      passed: true,
      stage: 'measured',
      spends: [{ token: 'USDC', amount: 25_500_000n, decimals: 6 }],
      checksRun: ['checkChain', 'checkSpend'],
    }
    const output = formatPolicyEvaluation(evaluation)
    expect(output).toContain('PASSED')
    expect(output).toContain('checkChain')
    expect(output).toContain('25.5 USDC')
    expect(output).not.toContain('Reason')
  })

  it('formats a failed evaluation correctly', () => {
    const evaluation: PolicyEvaluation = {
      passed: false,
      stage: 'declared',
      checksRun: ['checkChain'],
      rejectionReason: 'chain_not_allowed',
    }
    const output = formatPolicyEvaluation(evaluation)
    expect(output).toContain('FAILED')
    expect(output).toContain('chain_not_allowed')
  })
})

describe('formatExecutionResult', () => {
  it('formats a success result correctly', () => {
    const receipt: SuccessReceipt = {
      status: 'success',
      action: swapAction,
      policyEvaluation: { passed: true, stage: 'measured', checksRun: ['checkChain'] },
      simulation: baseSimulation,
      txHash: '0xabc',
      confirmedAtBlock: 100,
      confirmedAtMs: Date.now(),
      gasUsed: 21000n,
    }
    const result: ExecutionResult = { status: 'success', receipt }
    const output = formatExecutionResult(result)
    expect(output).toContain('SUCCESS')
    expect(output).toContain('0xabc')
    expect(output).toContain('100')
  })

  it('formats a policy_rejected result correctly', () => {
    const result: ExecutionResult = {
      status: 'policy_rejected',
      action: swapAction,
      evaluation: {
        passed: false,
      stage: 'declared',
        checksRun: ['checkSpend'],
        rejectionReason: 'spend_exceeds_cap',
      },
    }
    const output = formatExecutionResult(result)
    expect(output).toContain('REJECTED')
    expect(output).toContain('spend_exceeds_cap')
  })

  it('formats an execution_failed result correctly', () => {
    const result: ExecutionResult = {
      status: 'execution_failed',
      action: swapAction,
      reason: { code: 'signing_failed', message: 'the wallet is locked' },
    }
    const output = formatExecutionResult(result)
    expect(output).toContain('FAILED')
    expect(output).toContain('nothing was sent: the wallet is locked')
  })

  it('never makes a reverted or unknown outcome look like a success', () => {
    const sent = { action: swapAction, txHash: '0xabc' }
    const reverted = formatExecutionResult({ status: 'reverted', ...sent, blockNumber: 5, gasUsed: 1n })
    expect(reverted).toContain('REVERTED')
    const unknown = formatExecutionResult({
      status: 'unknown', ...sent, heldCapLocks: [], reason: { code: 'not_confirmed', message: 'no answer' },
    })
    expect(unknown).toContain('UNKNOWN')
    expect(unknown).toContain('Do not submit it again')
    expect(unknown).toContain('npx @txfence/cli receipt --chain ethereum --hash 0xabc')
    for (const output of [reverted, unknown]) {
      expect(output).toContain('0xabc')
      expect(output).not.toContain('SUCCESS')
    }
    expect([exitCodeOf('success'), exitCodeOf('reverted'), exitCodeOf('policy_rejected'), exitCodeOf('unknown')]).toEqual([0, 1, 1, 3])
  })

  it('prints commands that a shell reads as they were meant', () => {
    expect(commandLine('dry-run', '--to', '0x12', '--args', '["1"]', '--method', "it's()"))
      .toBe(`npx @txfence/cli dry-run --to 0x12 --args '["1"]' --method 'it'\\''s()'`)
    const result = { status: 'unknown', action: swapAction, txHash: '0xabc', heldCapLocks: [], reason: { code: 'not_confirmed', message: 'no answer' } } satisfies ExecutionResult
    expect(formatExecutionResult(result, './my config.ts'))
      .toContain(`npx @txfence/cli receipt --chain ethereum --hash 0xabc --config './my config.ts'`)
  })

  it('formats a simulation_stale result correctly', () => {
    const result: ExecutionResult = {
      status: 'simulation_stale',
      action: swapAction,
      simulation: baseSimulation,
      stalenessMs: 45000,
    }
    const output = formatExecutionResult(result)
    expect(output).toContain('STALE')
    expect(output).toContain('45000')
  })
})
