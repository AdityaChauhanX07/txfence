import { isAddress, sameAddress } from '../address.js'
import { describeAmount } from '../amounts.js'
import { getPolicyRejectionMessage } from '../errors/messages.js'
import { findLimit, findToken, findTokenByAddress, NATIVE } from '../tokens.js'
import type { BoundAction } from '../types/action.js'
import type { ChainId, ContractEntry, Policy, TokenAmount } from '../types/policy.js'
import type { PolicyRejectionReason } from '../types/receipt.js'
import type { MeasuredEffects, SimulationResult } from '../types/simulation.js'
import type { DecodedTokenCall, PreparedTransaction } from '../types/transaction.js'
import type { MetadataVerifier } from '../verification/provider.js'
import { bringsSomethingBack, getDeclaredSpends, getMeasuredSpends, readTokenCall } from './spends.js'

export type CheckResult = {
  name: string
  passed: boolean
  reason?: PolicyRejectionReason
  message?: string
}

const pass = (name: string): CheckResult => ({ name, passed: true })

const fail = (
  name: string,
  reason: PolicyRejectionReason,
  bound: BoundAction,
  message?: string,
): CheckResult => ({
  name,
  passed: false,
  reason,
  message: message ?? getPolicyRejectionMessage(reason, bound),
})

export const findContract = (policy: Policy, chain: ChainId, address: string): ContractEntry | undefined =>
  policy.allowedContracts.find(e => e.chain === chain && sameAddress(e.address, address))

const isExpired = (entry: ContractEntry): boolean =>
  entry.expiresAt !== undefined && entry.expiresAt <= Date.now()

// ── What the action says ─────────────────────────────────────────────────────

export function checkAction(bound: BoundAction): CheckResult {
  const name = 'checkAction'
  const { action } = bound
  const refuse = (reason: PolicyRejectionReason, message: string): CheckResult =>
    fail(name, reason, bound, message)

  if (!['transfer', 'swap', 'contract_call'].includes(action.kind)) {
    return refuse('invalid_action', `"${String((action as { kind: unknown }).kind)}" is not a kind of action. Use transfer, swap or contract_call`)
  }

  const [field, address] =
    action.kind === 'transfer' ? ['to', action.to]
    : action.kind === 'swap' ? ['via', action.via]
    : ['contract', action.contract]
  if (!isAddress(address)) {
    return refuse('invalid_address', `"${String(address)}" in "${field}" is not an address. Use 0x followed by 40 hex characters`)
  }

  const amounts: TokenAmount[] =
    action.kind === 'transfer' ? [action.token]
    : action.kind === 'swap' ? [action.from]
    : [...(action.value !== undefined ? [action.value] : []), ...(action.spend ?? [])]
  for (const amount of amounts) {
    if (typeof amount?.amount !== 'bigint') {
      return refuse('invalid_amount', 'amounts must be bigint values in base units, for example 500_000_000n for 500 USDC')
    }
    if (amount.amount < 0n || (amount.amount === 0n && action.kind !== 'contract_call')) {
      return refuse('invalid_amount', `the amount is ${amount.amount} ${amount.token}. It must be more than 0`)
    }
  }

  if (action.kind === 'contract_call' && !Array.isArray(action.args)) {
    return refuse('invalid_action', '"args" must be a list')
  }
  return pass(name)
}

export function checkChain(bound: BoundAction): CheckResult {
  return bound.policy.chains.includes(bound.action.chain)
    ? pass('checkChain')
    : fail('checkChain', 'chain_not_allowed', bound)
}

export function checkTokens(bound: BoundAction): CheckResult {
  const name = 'checkTokens'
  const { action, policy } = bound

  const amounts: TokenAmount[] =
    action.kind === 'transfer' ? [action.token]
    : action.kind === 'swap' ? [action.from]
    : [...(action.value !== undefined ? [action.value] : []), ...(action.spend ?? [])]

  const notListed = (symbol: string): CheckResult =>
    fail(name, 'token_not_listed', bound, `token "${symbol}" is not listed for ${action.chain}. Add it to "tokens" in the policy`)

  for (const amount of amounts) {
    const token = findToken(policy, action.chain, amount.token)
    if (token === undefined) return notListed(amount.token)
    if (token.decimals !== amount.decimals) {
      return fail(
        name, 'token_decimals_mismatch', bound,
        `the action says ${amount.token} has ${amount.decimals} decimals, the policy says ${token.decimals}. Use ${token.decimals}`,
      )
    }
  }

  if (action.kind === 'swap' && findToken(policy, action.chain, action.to) === undefined) {
    return notListed(action.to)
  }

  if (action.kind === 'contract_call') {
    const value = action.value
    if (value !== undefined && findToken(policy, action.chain, value.token)?.address !== NATIVE) {
      return fail(
        name, 'token_not_listed', bound,
        `"value" is the native coin sent with the call, but ${value.token} is a token contract. Put tokens the call takes in "spend"`,
      )
    }
    if (readTokenCall(action) !== undefined && findTokenByAddress(policy, action.chain, action.contract) === undefined) {
      return notListed(action.contract)
    }
  }
  return pass(name)
}

export function checkContract(bound: BoundAction): CheckResult {
  const name = 'checkContract'
  const { action, policy } = bound
  if (action.kind === 'transfer') return pass(name)

  const entry = findContract(policy, action.chain, action.kind === 'swap' ? action.via : action.contract)
  if (entry === undefined) return fail(name, 'contract_not_allowed', bound)
  if (isExpired(entry)) return fail(name, 'contract_entry_expired', bound)
  return pass(name)
}

// Covers transfer recipients, the recipient inside transfer and transferFrom
// calls, and the spender of an approval.
export function checkRecipient(bound: BoundAction, tokenCall?: DecodedTokenCall): CheckResult {
  const name = 'checkRecipient'
  const { action, policy } = bound

  const call = action.kind === 'contract_call' ? tokenCall ?? readTokenCall(action) : undefined
  const receiver = action.kind === 'transfer' ? action.to : call?.kind === 'approve' ? call.spender : call?.recipient
  if (receiver === undefined) return pass(name)

  return mayReceive(policy, action.chain, receiver, call?.kind === 'approve')
    ? pass(name)
    : fail(name, 'recipient_not_allowed', bound, recipientMessage(receiver, action.chain, call?.kind === 'approve'))
}

function mayReceive(policy: Policy, chain: ChainId, address: string, asSpender: boolean): boolean {
  if (policy.allowedRecipients === 'any') return true
  if (policy.allowedRecipients?.some(r => r.chain === chain && sameAddress(r.address, address)) === true) return true
  const contract = asSpender ? findContract(policy, chain, address) : undefined
  return contract !== undefined && !isExpired(contract)
}

const recipientMessage = (address: string, chain: ChainId, asSpender: boolean): string =>
  asSpender
    ? `${address} may not be given an allowance on ${chain}. Add it to "allowedRecipients" or "allowedContracts" in the policy`
    : `${address} may not receive funds on ${chain}. Add it to "allowedRecipients" in the policy`

function checkLimits(name: string, bound: BoundAction, spends: TokenAmount[]): CheckResult {
  for (const spend of spends) {
    const limit = findLimit(bound.policy.maxSpendPerTx, spend.token)
    if (limit === undefined) {
      return fail(
        name, 'no_spend_limit', bound,
        `${spend.token} has no spend limit, so it cannot be spent. Add it to "maxSpendPerTx" in the policy`,
      )
    }
    if (spend.amount > limit.amount) {
      return fail(
        name, 'spend_exceeds_cap', bound,
        `${describeAmount(spend)} is more than the limit of ${describeAmount(limit)} per transaction. ` +
        'Spend less or raise "maxSpendPerTx" in the policy',
      )
    }
  }
  return pass(name)
}

export function checkSpend(bound: BoundAction): CheckResult {
  return checkLimits('checkSpend', bound, getDeclaredSpends(bound.action, bound.policy))
}

export function checkSlippage(bound: BoundAction): CheckResult {
  const { action } = bound
  return action.kind === 'swap' && !(action.maxSlippage > 0)
    ? fail('checkSlippage', 'slippage_not_declared', bound)
    : pass('checkSlippage')
}

export function checkCalldata(bound: BoundAction): CheckResult {
  const name = 'checkCalldata'
  const { action } = bound
  if (action.kind === 'transfer' && action.calldata !== undefined) {
    return fail(name, 'calldata_not_allowed', bound)
  }
  if (action.kind === 'swap' && (action.calldata === undefined || !/^0x([0-9a-fA-F]{2}){4,}$/.test(action.calldata))) {
    return fail(name, 'calldata_missing', bound)
  }
  return pass(name)
}

// ── What the transaction does ────────────────────────────────────────────────

export function checkSimulationRequired(bound: BoundAction, simulation?: SimulationResult): CheckResult {
  const name = 'checkSimulationRequired'
  if (simulation === undefined) {
    return bound.policy.requireSimulation ? fail(name, 'simulation_required_but_failed', bound) : pass(name)
  }
  if (simulation.success) return pass(name)
  return simulation.failure?.kind === 'not_measurable'
    ? fail(name, 'effect_not_measurable', bound, simulation.failure.message)
    : fail(name, 'simulation_required_but_failed', bound, simulation.failure?.message)
}

export function checkGasBuffer(bound: BoundAction, simulation?: SimulationResult): CheckResult {
  const name = 'checkGasBuffer'
  if (simulation === undefined || simulation.gasCapped === true) return pass(name)
  return simulation.gasBufferApplied < bound.policy.gasBufferMultiplier
    ? fail(name, 'gas_buffer_insufficient', bound)
    : pass(name)
}

// The prepared transaction must be the one the action describes.
export function checkTransaction(bound: BoundAction, transaction: PreparedTransaction): CheckResult {
  const name = 'checkTransaction'
  const { action, policy } = bound
  const mismatch = (detail: string): CheckResult => fail(name, 'transaction_mismatch', bound, detail)

  if (transaction.chain !== action.chain) return mismatch(`the transaction is for ${transaction.chain}, not ${action.chain}`)

  switch (action.kind) {
    case 'transfer': {
      const token = findToken(policy, action.chain, action.token.token)
      if (token === undefined) return fail(name, 'token_not_listed', bound)
      const { decoded } = transaction
      const matches = token.address === NATIVE
        ? sameAddress(transaction.to, action.to) && transaction.value === action.token.amount && transaction.data === '0x'
        : sameAddress(transaction.to, token.address) && transaction.value === 0n &&
          decoded?.kind === 'transfer' && sameAddress(decoded.recipient, action.to) && decoded.amount === action.token.amount
      return matches ? pass(name) : mismatch('the transaction is not the transfer that was asked for')
    }
    case 'swap': {
      const native = findToken(policy, action.chain, action.from.token)?.address === NATIVE
      const matches =
        sameAddress(transaction.to, action.via) &&
        transaction.value === (native ? action.from.amount : 0n) &&
        transaction.data.toLowerCase() === action.calldata?.toLowerCase()
      return matches ? pass(name) : mismatch('the transaction is not the swap that was asked for')
    }
    case 'contract_call': {
      const matches =
        sameAddress(transaction.to, action.contract) &&
        transaction.value === (action.value?.amount ?? 0n) &&
        transaction.data !== '0x'
      if (!matches) return mismatch('the transaction is not the call that was asked for')
      if (transaction.decoded !== undefined && findTokenByAddress(policy, action.chain, action.contract) === undefined) {
        return fail(name, 'token_not_listed', bound, `${action.contract} is not listed as a token. Add it to "tokens" in the policy`)
      }
      return checkRecipient(bound, transaction.decoded).passed
        ? pass(name)
        : { ...checkRecipient(bound, transaction.decoded), name }
    }
  }
}

const ZERO_ADDRESS = `0x${'0'.repeat(40)}`

// Tokens that keep shares, like stETH, may round their events down by one base unit.
const ROUNDING = 1n

// A token can have many methods that pay someone. So when a listed token is called,
// the receivers are read from what happened, whatever the method is called.
function checkReceivers(name: string, bound: BoundAction, transaction: PreparedTransaction, effects: MeasuredEffects): CheckResult {
  const { action: { chain }, policy } = bound
  const token = findTokenByAddress(policy, chain, transaction.to)
  if (token === undefined) return pass(name)
  const refuse = (message: string): CheckResult => fail(name, 'recipient_not_allowed', bound, message)
  const returned = bringsSomethingBack(effects, policy, chain)

  for (const { contract, kind, to } of effects.ownerEvents) {
    if (kind !== 'transfer' || !sameAddress(contract, transaction.to)) continue
    if (to === undefined) return refuse(`the transaction would move ${token.symbol}, but not to a known address`)
    if (sameAddress(to, effects.owner)) continue
    if (sameAddress(to, ZERO_ADDRESS)) {
      if (!returned) return refuse(`the transaction would destroy ${token.symbol} and bring nothing back`)
    } else if (!mayReceive(policy, chain, to, false)) {
      return refuse(recipientMessage(to, chain, false))
    }
  }

  // Tokens like WETH report unwrapping only with an event of their own.
  const balance = effects.balanceChanges.find(c => sameAddress(c.token, transaction.to))
  if (balance !== undefined && balance.reported - balance.change > ROUNDING && !returned) {
    return refuse(`the transaction would take ${token.symbol} without an event that says who receives it`)
  }
  return pass(name)
}

export type EffectCheck = CheckResult & { spends?: TokenAmount[] }

// Compares the measured effect with the action and with the limits.
export function checkEffect(
  bound: BoundAction,
  transaction: PreparedTransaction,
  effects: MeasuredEffects,
): EffectCheck {
  const name = 'checkEffect'
  const { action, policy } = bound
  const { chain } = action

  for (const event of effects.ownerEvents) {
    if (event.kind === 'approval_for_all') {
      return fail(name, 'unlisted_asset_moved', bound, `the transaction would let someone else move everything the wallet holds in ${event.contract}`)
    }
    if (findTokenByAddress(policy, chain, event.contract) === undefined) {
      const what = event.kind === 'approval' ? 'give an allowance for' : 'move'
      return fail(
        name, 'unlisted_asset_moved', bound,
        `the transaction would ${what} an asset that is not in the policy: ${event.contract}. Add it to "tokens" if that is intended`,
      )
    }
    if (event.shape !== 'fungible') {
      return fail(name, 'effect_not_measurable', bound, `${event.contract} is listed as a token but its events are not those of a token`)
    }
  }

  const { spends, unlisted } = getMeasuredSpends(effects, policy, chain)
  if (unlisted[0] !== undefined) {
    return fail(name, 'unlisted_asset_moved', bound, `the transaction would spend ${unlisted[0]}, which is not in the policy`)
  }

  for (const allowance of effects.allowances) {
    if (!mayReceive(policy, chain, allowance.spender, true)) {
      return fail(name, 'recipient_not_allowed', bound, recipientMessage(allowance.spender, chain, true))
    }
  }

  const declared = getDeclaredSpends(action, policy, transaction.decoded, transaction.from)
  for (const spend of spends) {
    const expected = declared.find(d => d.token === spend.token)
    if (expected === undefined || spend.amount > expected.amount) {
      return fail(
        name, 'undeclared_spend', bound,
        `the transaction would take ${describeAmount(spend)}, but the action declares ` +
        `${expected === undefined ? `no ${spend.token}` : `only ${describeAmount(expected)}`}` +
        `${action.kind === 'contract_call' ? '. Declare what the call takes in "spend"' : ''}`,
      )
    }
  }

  const limits = checkLimits(name, bound, spends)
  if (!limits.passed) return limits

  const receivers = checkReceivers(name, bound, transaction, effects)
  if (!receivers.passed) return receivers

  const changeOf = (symbol: string): bigint => {
    const address = findToken(policy, chain, symbol)?.address
    return effects.balanceChanges.find(c => address !== undefined && sameAddress(c.token, address))?.change ?? 0n
  }
  if (action.kind === 'transfer' && changeOf(action.token.token) >= 0n) {
    return fail(name, 'nothing_moved', bound)
  }
  if (action.kind === 'swap' && changeOf(action.to) <= 0n) {
    return fail(name, 'swap_output_missing', bound)
  }
  return { ...pass(name), spends }
}

// ── Pinned contracts ─────────────────────────────────────────────────────────

// Checks expiry, bytecode and owner of every allowlisted contract the action uses.
export async function checkMetadata(
  bound: BoundAction,
  verifier?: MetadataVerifier,
  transaction?: PreparedTransaction,
): Promise<CheckResult> {
  const name = 'checkMetadata'
  const { action, policy } = bound

  const call = transaction?.decoded ?? (action.kind === 'contract_call' ? readTokenCall(action) : undefined)
  const addresses = [
    ...(action.kind === 'swap' ? [action.via] : action.kind === 'contract_call' ? [action.contract] : []),
    ...(transaction !== undefined ? [transaction.to] : []),
    ...(call?.kind === 'approve' ? [call.spender] : []),
  ]
  const entries = new Set(
    addresses.map(a => findContract(policy, action.chain, a)).filter(e => e !== undefined),
  )

  for (const entry of entries) {
    if (isExpired(entry)) return fail(name, 'contract_entry_expired', bound)
    if (entry.bytecodeHash === undefined && entry.ownerAddress === undefined) continue
    if (verifier === undefined) return fail(name, 'contract_not_verified', bound)
    try {
      const result = await verifier.verifyContract(entry)
      if (!result.verified) return fail(name, result.reason, bound, result.message)
    } catch {
      return fail(name, 'contract_not_verified', bound, `the pinned contract ${entry.address} could not be checked`)
    }
  }
  return pass(name)
}
