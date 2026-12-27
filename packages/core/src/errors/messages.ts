import { describeAmount } from '../amounts.js'
import { findLimit } from '../tokens.js'
import type { BoundAction } from '../types/action.js'
import type { TokenAmount } from '../types/policy.js'
import type { PolicyRejectionReason } from '../types/receipt.js'
import type { SimulationResult } from '../types/simulation.js'

// A general explanation of a rejection. `evaluation.message` is more specific
// where the measured numbers matter.
export function getPolicyRejectionMessage(reason: PolicyRejectionReason, bound: BoundAction): string {
  const { action, policy } = bound
  const contract = action.kind === 'swap' ? action.via : action.kind === 'contract_call' ? action.contract : undefined
  const spend: TokenAmount | undefined =
    action.kind === 'swap' ? action.from : action.kind === 'transfer' ? action.token : action.value ?? action.spend?.[0]

  switch (reason) {
    case 'invalid_action':
      return 'the action is not complete or has fields of the wrong type'

    case 'invalid_address':
      return 'the action contains something that is not an address'

    case 'invalid_amount':
      return 'the action contains an amount that is not a positive number of base units'

    case 'chain_not_allowed':
      return `action targets chain "${action.chain}" which is not in the allowed chains: [${policy.chains.join(', ')}]. Add it to "chains" in the policy`

    case 'chain_id_mismatch':
      return `chain ID mismatch: the RPC endpoint for "${action.chain}" is connected to a different chain`

    case 'contract_not_allowed':
      return `contract "${contract}" is not on the allowlist for chain "${action.chain}". Add it to "allowedContracts" in the policy`

    case 'contract_entry_expired':
      return `allowlist entry for contract "${contract ?? 'used by this action'}" has expired. Review the contract and renew "expiresAt"`

    case 'contract_not_verified':
      return `contract "${contract ?? 'used by this action'}" is pinned in the policy but could not be verified. Configure a metadataVerifier`

    case 'bytecode_hash_mismatch':
      return `bytecode hash mismatch for contract "${contract ?? 'used by this action'}": the contract may have been upgraded or replaced`

    case 'owner_address_mismatch':
      return `owner address mismatch for contract "${contract ?? 'used by this action'}": ownership may have been transferred`

    case 'recipient_not_allowed':
      return `${action.kind === 'transfer' ? action.to : 'the recipient or spender'} may not receive funds on ${action.chain}. ` +
        'Add it to "allowedRecipients" in the policy'

    case 'token_not_listed':
      return `the action uses a token that is not listed for ${action.chain}. Add it to "tokens" in the policy`

    case 'token_decimals_mismatch':
      return 'the decimals in the action differ from the decimals in the policy'

    case 'no_spend_limit':
      return `${spend?.token ?? 'the token'} has no spend limit, so it cannot be spent. Add it to "maxSpendPerTx" in the policy`

    case 'spend_exceeds_cap': {
      const limit = spend === undefined ? undefined : findLimit(policy.maxSpendPerTx, spend.token)
      return spend === undefined || limit === undefined
        ? 'the spend is more than the limit per transaction'
        : `${describeAmount(spend)} is more than the limit of ${describeAmount(limit)} per transaction. ` +
          'Spend less or raise "maxSpendPerTx" in the policy'
    }

    case 'undeclared_spend':
      return 'the transaction would take more from the wallet than the action declares'

    case 'unlisted_asset_moved':
      return 'the transaction would move an asset that is not listed in the policy'

    case 'nothing_moved':
      return 'the simulated transfer did not move any tokens out of the wallet'

    case 'swap_output_missing':
      return `the simulated swap did not bring any ${action.kind === 'swap' ? action.to : 'tokens'} into the wallet`

    case 'calldata_not_allowed':
      return 'txfence encodes transfers itself. Remove "calldata" from the action'

    case 'calldata_missing':
      return 'a swap needs the calldata of the router call. txfence does not build swap routes. Set "calldata" in the action'

    case 'calldata_mismatch':
      return 'the supplied calldata is not the encoding of "method" and "args". Remove "calldata" or correct it'

    case 'method_not_encodable':
      return 'the call cannot be encoded. Use a full signature such as "approve(address,uint256)" and matching "args"'

    case 'transaction_mismatch':
      return 'the prepared transaction is not the one the action describes'

    case 'effect_not_measurable':
      return 'the effect of the transaction could not be measured, so it is not sent'

    case 'slippage_not_declared':
      return 'swap action requires a slippage tolerance greater than 0. Set maxSlippage in your action'

    case 'simulation_required_but_failed':
      return 'policy requires simulation but simulation failed or was not provided'

    case 'gas_buffer_insufficient':
      return `gas buffer applied is below the required multiplier of ${policy.gasBufferMultiplier}x`

    case 'cap_lock_unavailable':
      return 'spend cap lock could not be acquired: the cap is used up or reserved by another transaction'

    case 'temporal_rule_triggered':
      return 'temporal rule triggered: the action is rejected because of recent behaviour'

    case 'approval_provider_missing':
      return 'this transaction needs human approval, but no approvalProvider is configured'

    case 'changed_since_check':
      return 'the transaction would now do something else than what was checked or approved before. Submit it again'
  }
}

export function getSimulationFailureMessage(simulation: SimulationResult): string {
  return (
    `simulation failed on chain "${simulation.chain}" at block ${simulation.simulatedAtBlock}` +
    `${simulation.failure !== undefined ? `: ${simulation.failure.message}` : ''}. ` +
    `coverage: ${simulation.coverageLevel}. ` +
    `caveats: ${simulation.caveats.join(', ') || 'none'}`
  )
}
