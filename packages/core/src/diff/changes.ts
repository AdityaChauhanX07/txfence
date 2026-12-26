import type { PolicyEvaluation, PolicyRejectionReason } from '../types/receipt.js'
import type { ActionDiffDirection, ChangedCheck } from './types.js'

const CHECK_OF_REASON: Record<PolicyRejectionReason, string> = {
  invalid_action: 'checkAction',
  invalid_address: 'checkAction',
  invalid_amount: 'checkAction',
  chain_not_allowed: 'checkChain',
  chain_id_mismatch: 'checkChain',
  token_not_listed: 'checkTokens',
  token_decimals_mismatch: 'checkTokens',
  contract_not_allowed: 'checkContract',
  contract_entry_expired: 'checkContract',
  contract_not_verified: 'checkMetadata',
  bytecode_hash_mismatch: 'checkMetadata',
  owner_address_mismatch: 'checkMetadata',
  recipient_not_allowed: 'checkRecipient',
  no_spend_limit: 'checkSpend',
  spend_exceeds_cap: 'checkSpend',
  slippage_not_declared: 'checkSlippage',
  calldata_not_allowed: 'checkCalldata',
  calldata_missing: 'checkCalldata',
  calldata_mismatch: 'checkCalldata',
  method_not_encodable: 'checkCalldata',
  simulation_required_but_failed: 'checkSimulationRequired',
  gas_buffer_insufficient: 'checkGasBuffer',
  transaction_mismatch: 'checkTransaction',
  undeclared_spend: 'checkEffect',
  unlisted_asset_moved: 'checkEffect',
  nothing_moved: 'checkEffect',
  swap_output_missing: 'checkEffect',
  effect_not_measurable: 'checkEffect',
  cap_lock_unavailable: 'checkCapLock',
  temporal_rule_triggered: 'evaluateTemporalRules',
  approval_provider_missing: 'checkApproval',
  changed_since_check: 'checkAgain',
}

// What changes for one action when policy A is replaced by policy B.
export function compareEvaluations(
  a: PolicyEvaluation,
  b: PolicyEvaluation,
): { changed: boolean; direction?: ActionDiffDirection; changedChecks: ChangedCheck[] } {
  const changed = a.passed !== b.passed || a.rejectionReason !== b.rejectionReason
  const direction: ActionDiffDirection | undefined =
    !changed ? undefined
    : !a.passed && b.passed ? 'newly_allowed'
    : a.passed && !b.passed ? 'newly_rejected'
    : 'rejection_reason_changed'

  const refusedBy = (evaluation: PolicyEvaluation, checkName: string): PolicyRejectionReason | undefined =>
    !evaluation.passed && evaluation.rejectionReason !== undefined && CHECK_OF_REASON[evaluation.rejectionReason] === checkName
      ? evaluation.rejectionReason
      : undefined

  const changedChecks: ChangedCheck[] = []
  for (const checkName of new Set([...a.checksRun, ...b.checksRun])) {
    const inA = a.checksRun.includes(checkName)
    const inB = b.checksRun.includes(checkName)
    const reasonA = refusedBy(a, checkName)
    const reasonB = refusedBy(b, checkName)
    if (inA !== inB || (reasonA === undefined) !== (reasonB === undefined)) {
      changedChecks.push({
        checkName,
        inA,
        inB,
        ...(reasonA !== undefined ? { rejectionReasonA: reasonA } : {}),
        ...(reasonB !== undefined ? { rejectionReasonB: reasonB } : {}),
      })
    }
  }
  return { changed, ...(direction !== undefined ? { direction } : {}), changedChecks }
}
