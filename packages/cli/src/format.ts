import { formatAmount, formatExecutionFailureReason } from '@txfence/core'
import type {
  Action,
  DryRunBlocker,
  DryRunResult,
  ExecutionResult,
  IntentExecutionResult,
  PolicyEvaluation,
  SimulationResult,
  StepExecutionResult,
  TokenAmount,
} from '@txfence/core'

export const amountText = ({ token, amount, decimals }: TokenAmount): string => `${formatAmount(amount, decimals)} ${token}`

const amountsText = (amounts: TokenAmount[] | undefined): string =>
  amounts === undefined ? 'not measured' : amounts.map(amountText).join(', ') || 'nothing'

export function describeAction(action: Action): string {
  switch (action.kind) {
    case 'transfer':
      return `transfer ${amountText(action.token)} to ${action.to} on ${action.chain}`
    case 'swap':
      return `swap ${amountText(action.from)} to ${action.to} on ${action.chain}`
    case 'contract_call':
      return `call ${action.method} of ${action.contract} on ${action.chain}`
  }
}

export function formatSimulationResult(result: SimulationResult): string {
  return [
    `Simulation: ${result.success ? 'SUCCESS' : 'FAILED'}`,
    ...(result.failure !== undefined ? [`Reason:     ${result.failure.message}`] : []),
    `Chain:      ${result.chain}`,
    `Block:      ${result.simulatedAtBlock}`,
    `Gas:        ${result.gasEstimate} (limit: ${result.transaction?.gas ?? 'none'})`,
    `Coverage:   ${result.coverageLevel}`,
    `Caveats:    ${result.caveats.length > 0 ? result.caveats.join(', ') : 'none'}`,
  ].join('\n')
}

export function formatPolicyEvaluation(evaluation: PolicyEvaluation): string {
  return [
    `Policy: ${evaluation.passed ? 'PASSED' : 'FAILED'}`,
    `Checks: ${evaluation.checksRun.join(', ')}`,
    ...(evaluation.stage === 'measured' ? [`Leaves the wallet: ${amountsText(evaluation.spends)}`] : []),
    ...(!evaluation.passed ? [`Reason: ${evaluation.rejectionReason ?? 'unknown'}`] : []),
    ...(evaluation.message !== undefined ? [evaluation.message] : []),
  ].join('\n')
}

const blockerText = (blocker: DryRunBlocker): string =>
  blocker.kind === 'approval_required'
    ? `a person has to approve it: ${blocker.reasons.join('. ')}`
    : blocker.message

export function formatDryRun(result: DryRunResult): string {
  return [
    `Dry run of: ${describeAction(result.action)}`,
    `Would be sent now: ${result.wouldProceed ? 'YES' : 'NO'}`,
    ...result.blockers.map(b => `- ${b.kind}: ${blockerText(b)}`),
    '',
    formatPolicyEvaluation(result.evaluation),
    ...(result.simulation !== undefined ? ['', formatSimulationResult(result.simulation)] : []),
    '',
    'Nothing was sent.',
  ].join('\n')
}

// A command to copy. It names the package, so npx finds it from every folder.
export const commandLine = (...args: string[]): string =>
  ['npx @txfence/cli', ...args.map(arg => /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`)].join(' ')

export function formatExecutionResult(result: ExecutionResult, config?: string): string {
  switch (result.status) {
    case 'success': {
      const { txHash, confirmedAtBlock, gasUsed, policyEvaluation } = result.receipt
      return [
        'Transaction: SUCCESS',
        `Hash:        ${txHash}`,
        `Block:       ${confirmedAtBlock}`,
        `Gas used:    ${gasUsed}`,
        formatPolicyEvaluation(policyEvaluation),
      ].join('\n')
    }
    case 'policy_rejected':
      return ['Status: REJECTED BY POLICY, nothing was sent', formatPolicyEvaluation(result.evaluation)].join('\n')
    case 'simulation_failed':
      return [
        'Status: SIMULATION FAILED, nothing was sent',
        result.simulation.failure?.message ?? 'no reason given',
      ].join('\n')
    case 'simulation_stale':
      return [
        'Status: STALE SIMULATION, nothing was sent',
        `The simulation was ${result.stalenessMs}ms old when the transaction was ready. Submit it again.`,
      ].join('\n')
    case 'approval_timeout':
      return [
        'Status: NOT APPROVED IN TIME, nothing was sent',
        ...(result.detail !== undefined ? [`Last problem with the approval provider: ${result.detail}`] : []),
      ].join('\n')
    case 'approval_rejected':
      return 'Status: REFUSED BY A PERSON, nothing was sent'
    case 'execution_failed':
      return ['Status: FAILED', formatExecutionFailureReason(result.reason)].join('\n')
    case 'reverted':
      return [
        'Status: REVERTED. The transaction was mined but did nothing. Only gas was spent',
        `Hash:   ${result.txHash}`,
        `Block:  ${result.blockNumber}`,
      ].join('\n')
    case 'unknown':
      return [
        'Status: UNKNOWN. The transaction was sent and may have worked. Do not submit it again',
        `Hash:   ${result.txHash}`,
        `Reason: ${result.reason.message}`,
        `Look it up with: ${commandLine('receipt', '--chain', result.action.chain, '--hash', result.txHash, ...(config !== undefined ? ['--config', config] : []))}`,
      ].join('\n')
  }
}

function stepText(step: StepExecutionResult): string {
  switch (step.status) {
    case 'success':
      return `+ ${step.stepId}: ${step.receipt.txHash}`
    case 'unknown':
      return `? ${step.stepId}: sent as ${step.txHash}, outcome not known. ${step.reason}`
    case 'failed':
      return `x ${step.stepId}: ${step.reason}`
    case 'skipped':
      return `- ${step.stepId}: not started, ${step.reason}`
    case 'abandoned':
      return `- ${step.stepId}: not started, out of time`
  }
}

export const formatIntentResult = (result: IntentExecutionResult): string => [
  `Intent ${result.intentId}: ${result.status.toUpperCase()} after ${result.durationMs}ms`,
  ...(result.intentEvaluation.passed ? [] : [`Reason: ${result.intentEvaluation.rejectionReason ?? 'refused by the policy'}`]),
  ...result.stepResults.map(step => `  ${stepText(step)}`),
].join('\n')

// 0: done. 1: nothing was sent, or it reverted. 3: sent, outcome not known.
export const exitCodeOf = (status: ExecutionResult['status'] | IntentExecutionResult['status']): number =>
  status === 'success' || status === 'completed' ? 0
  : status === 'partial' ? 2
  : status === 'unknown' ? 3
  : 1
