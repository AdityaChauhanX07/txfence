import { isAddress } from '../address.js'
import { findLimit, NATIVE } from '../tokens.js'
import { CHAIN_IDS } from '../types/policy.js'
import type { Policy, TokenAmount } from '../types/policy.js'
import type { ConfigValidationResult, ConfigWarning } from './types.js'

const KNOWN_DECIMALS: Record<string, number> = {
  ETH: 18,
  WETH: 18,
  WBTC: 8,
  USDC: 6,
  USDT: 6,
  DAI: 18,
}

const MEV_MODES = ['none', 'flashbots', 'mev-blocker']

const duplicates = (keys: string[]): string[] => [...new Set(keys.filter((k, i) => keys.indexOf(k) !== i))]

// Checks a policy before it is used. Errors stop an agent from being created.
// The input often comes from a config file, so nothing about its shape is assumed.
export function validateConfig(policy: Policy): ConfigValidationResult {
  const errors: ConfigWarning[] = []
  const warnings: ConfigWarning[] = []
  const addError = (field: string, message: string): void => {
    errors.push({ field, severity: 'error', message })
  }
  const addWarning = (field: string, message: string): void => {
    warnings.push({ field, severity: 'warning', message })
  }

  // ── Shape ─────────────────────────────────────────────────────────────────

  if (policy === null || typeof policy !== 'object') {
    addError('policy', 'the policy is missing')
    return { valid: false, errors, warnings }
  }
  for (const field of ['maxSpendPerTx', 'humanApprovalThreshold'] as const) {
    if (!Array.isArray(policy[field])) {
      addError(field, 'must be a list with one amount per token. In 0.1 this was a single amount, see MIGRATION.md')
    }
  }
  for (const field of ['chains', 'tokens', 'allowedContracts'] as const) {
    if (!Array.isArray(policy[field])) addError(field, 'must be a list')
  }
  const recipients = policy.allowedRecipients
  if (recipients !== undefined && recipients !== 'any' && !Array.isArray(recipients)) {
    addError('allowedRecipients', 'must be a list of address and chain, or the word "any"')
  }
  if (errors.length > 0) return { valid: false, errors, warnings }

  // ── Chains ────────────────────────────────────────────────────────────────

  if (policy.chains.length === 0) addError('chains', 'the list is empty, so no action can ever pass')
  for (const chain of policy.chains) {
    if (!CHAIN_IDS.includes(chain)) addError('chains', `"${chain}" is not supported. Use ${CHAIN_IDS.join(', ')}`)
  }

  // ── Tokens ────────────────────────────────────────────────────────────────

  const { tokens } = policy
  if (tokens.length === 0) addWarning('tokens', 'no tokens are listed, so nothing can be spent')
  for (const { symbol, chain, address, decimals } of tokens) {
    const name = `${symbol} on ${chain}`
    if (typeof symbol !== 'string' || symbol === '') addError('tokens', 'a token has no symbol')
    if (!CHAIN_IDS.includes(chain)) addError('tokens', `${name}: the chain is not supported`)
    if (address !== NATIVE && !isAddress(address)) addError('tokens', `${name}: "${address}" is neither a contract address nor "native"`)
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) addError('tokens', `${name}: ${decimals} is not a number of decimals`)
    if (address === NATIVE && decimals !== 18) addError('tokens', `${name}: the native coin has 18 decimals, not ${decimals}`)
  }
  for (const key of duplicates(tokens.map(t => `${t.symbol} on ${t.chain}`))) addError('tokens', `${key} is listed twice`)
  for (const key of duplicates(tokens.map(t => `${String(t.address).toLowerCase()} on ${t.chain}`))) addError('tokens', `${key} is listed twice`)

  // ── Limits and thresholds ─────────────────────────────────────────────────

  const checkAmounts = (field: 'maxSpendPerTx' | 'humanApprovalThreshold'): void => {
    for (const { token, amount, decimals } of policy[field]) {
      if (typeof amount !== 'bigint' || amount < 0n) {
        addError(field, `${token}: the amount must be a bigint of 0 or more, in base units`)
      }
      const listed = tokens.filter(t => t.symbol === token)
      if (listed.length === 0) addError(field, `${token} is not in "tokens"`)
      if (decimals === 0) {
        addError(`${field}.decimals`, `${token}: 0 decimals is almost certainly wrong. USDC uses 6, ETH uses 18`)
      }
      const different = listed.find(t => t.decimals !== decimals)
      if (different !== undefined) {
        addError(`${field}.decimals`, `${token} has ${decimals} decimals here and ${different.decimals} in "tokens" for ${different.chain}`)
      }
      const known = KNOWN_DECIMALS[String(token).toUpperCase()]
      if (known !== undefined && decimals !== known) {
        addWarning(
          `${field}.decimals`,
          `${token} usually has ${known} decimals, not ${decimals}. If this is wrong, the amount is off by a factor of 10^${Math.abs(decimals - known)}`,
        )
      }
    }
    for (const token of duplicates(policy[field].map(a => a.token))) addError(field, `${token} is listed twice`)
  }
  checkAmounts('maxSpendPerTx')
  checkAmounts('humanApprovalThreshold')

  const thresholdOf = (limit: TokenAmount): TokenAmount | undefined => findLimit(policy.humanApprovalThreshold, limit.token)
  for (const limit of policy.maxSpendPerTx) {
    const threshold = thresholdOf(limit)
    if (threshold !== undefined && threshold.decimals !== limit.decimals) {
      addError('humanApprovalThreshold.decimals', `${limit.token} has ${threshold.decimals} decimals here and ${limit.decimals} in "maxSpendPerTx"`)
    }
    if (threshold === undefined) {
      addWarning('humanApprovalThreshold', `${limit.token} has no approval threshold, so spending it always needs approval`)
    } else if (threshold.amount >= limit.amount) {
      addWarning('humanApprovalThreshold.amount', `${limit.token}: the threshold is not below the limit in "maxSpendPerTx", so nobody is ever asked`)
    }
  }
  for (const symbol of new Set(tokens.map(t => t.symbol))) {
    if (findLimit(policy.maxSpendPerTx, symbol) === undefined) {
      addWarning('maxSpendPerTx', `${symbol} has no spend limit, so it cannot be spent`)
    }
  }

  // ── Approval ──────────────────────────────────────────────────────────────

  if (!(policy.humanApprovalTimeoutMs >= 1000)) {
    addError('humanApprovalTimeoutMs', `${policy.humanApprovalTimeoutMs}ms is too short for a person. Use at least 1000`)
  }
  const { simulationStalenessMs } = policy
  if (simulationStalenessMs !== undefined && !(simulationStalenessMs > 0)) {
    addError('simulationStalenessMs', 'must be more than 0')
  }

  // ── Gas and simulation ────────────────────────────────────────────────────

  const { gasBufferMultiplier } = policy
  if (!Number.isFinite(gasBufferMultiplier) || gasBufferMultiplier < 1) {
    addError('gasBufferMultiplier', `${gasBufferMultiplier} is not possible. Use 1 or more, for example 1.2`)
  } else if (gasBufferMultiplier > 3) {
    addWarning('gasBufferMultiplier', `${gasBufferMultiplier} is unusually high. The wallet needs enough coins for the whole gas limit`)
  }
  if (policy.requireSimulation !== true) {
    addWarning('requireSimulation', 'false has no effect. Every transaction is simulated and measured before it is sent')
  }

  // ── Contracts and recipients ──────────────────────────────────────────────

  for (const entry of policy.allowedContracts) {
    const field = `allowedContracts[${entry.address}]`
    if (!isAddress(entry.address)) addError(field, `"${entry.address}" is not an address`)
    if (!policy.chains.includes(entry.chain)) addWarning(field, `is for ${entry.chain}, which is not in "chains"`)
    if (entry.ownerAddress !== undefined && !isAddress(entry.ownerAddress)) addError(field, `the owner "${entry.ownerAddress}" is not an address`)
    if (entry.bytecodeHash !== undefined && !/^0x[0-9a-fA-F]{64}$/.test(entry.bytecodeHash)) addError(field, 'the bytecodeHash is not 0x followed by 64 hex characters')
    if (entry.allowPaymentsWithoutReturn !== undefined && typeof entry.allowPaymentsWithoutReturn !== 'boolean') {
      addError(field, 'allowPaymentsWithoutReturn must be true or false')
    }
    if (entry.expiresAt !== undefined && entry.expiresAt <= Date.now()) {
      addWarning(`${field}.expiresAt`, `expired at ${new Date(entry.expiresAt).toISOString()}, so calls to this contract are rejected`)
    }
  }
  if (recipients === undefined) {
    addWarning('allowedRecipients', 'is not set, so every transfer is rejected')
  } else if (recipients === 'any') {
    addWarning('allowedRecipients', 'is "any", so the agent can send funds to every address within the limits')
  } else {
    for (const { address, chain } of recipients) {
      if (!isAddress(address)) addError('allowedRecipients', `"${address}" is not an address`)
      if (!CHAIN_IDS.includes(chain)) addError('allowedRecipients', `${address}: "${chain}" is not a supported chain`)
    }
  }

  // ── Cap locks ─────────────────────────────────────────────────────────────

  if (policy.capLockMode !== 'per-agent' && policy.capLockMode !== 'shared') {
    addError('capLockMode', 'must be "per-agent" or "shared"')
  }
  const capLocks = policy.capLocks ?? []
  for (const { capId, absoluteCap, rollingWindow } of capLocks) {
    const field = `capLocks[${capId}]`
    const parts = [absoluteCap, rollingWindow].filter(c => c !== undefined)
    if (parts.length === 0) addError(field, 'has neither an absoluteCap nor a rollingWindow')
    if (new Set(parts.map(c => c.token)).size > 1) addError(field, 'uses two different tokens. Use one cap per token')
    for (const { token, maxAmount } of parts) {
      if (!tokens.some(t => t.symbol === token)) addError(field, `${token} is not in "tokens"`)
      if (typeof maxAmount !== 'bigint' || maxAmount < 0n) addError(field, 'maxAmount must be a bigint of 0 or more, in base units')
    }
    if (rollingWindow !== undefined && !(rollingWindow.windowMs > 0)) addError(field, 'windowMs must be more than 0')
  }
  if (policy.allowedContracts.length > 0 && capLocks.length === 0) {
    addWarning(
      'capLocks',
      'is empty, but "allowedContracts" is not. Through an allowed contract the agent can lose up to its limit in every ' +
      'transaction, again and again. A cap limits the total',
    )
  }
  for (const capId of duplicates(capLocks.map(c => c.capId))) addError('capLocks', `"${capId}" is listed twice`)

  // ── Temporal rules and MEV ────────────────────────────────────────────────

  for (const { predicate, label } of policy.temporalRules ?? []) {
    const field = `temporalRules[${label ?? predicate.kind}]`
    if (predicate.kind === 'spend_velocity' && !tokens.some(t => t.symbol === predicate.token)) {
      addError(field, `${predicate.token} is not in "tokens"`)
    }
    if (predicate.kind === 'contract_call_frequency' && !isAddress(predicate.contractAddress)) {
      addError(field, `"${predicate.contractAddress}" is not an address`)
    }
    if ('windowMs' in predicate && !(predicate.windowMs > 0)) addError(field, 'windowMs must be more than 0')
  }
  if (policy.mevProtection !== undefined && !MEV_MODES.includes(policy.mevProtection)) {
    addError('mevProtection', `"${policy.mevProtection}" is not known. Use ${MEV_MODES.join(', ')}`)
  }

  return { valid: errors.length === 0, errors, warnings }
}
