import type { SuccessReceipt } from '../types/receipt.js'

// Turns amounts that were written to JSON as strings back into bigint values. The
// functions change the object they are given.

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

function reviveFields(value: unknown, ...fields: string[]): void {
  if (!isObject(value)) return
  for (const field of fields) {
    const raw = value[field]
    if (typeof raw === 'string' && /^-?\d+$/.test(raw)) value[field] = BigInt(raw)
  }
}

const each = (value: unknown, revive: (item: Json) => void): void => {
  if (Array.isArray(value)) value.filter(isObject).forEach(revive)
}

export function reviveTokenAmount(obj: Json): void {
  reviveFields(obj, 'amount')
}

export function revivePolicy(obj: Json): void {
  for (const field of ['maxSpendPerTx', 'humanApprovalThreshold']) {
    const value = obj[field]
    // Audit logs written by 0.1 have one amount here instead of a list.
    if (isObject(value)) reviveTokenAmount(value)
    each(value, reviveTokenAmount)
  }
  each(obj['capLocks'], cap => {
    reviveFields(cap['absoluteCap'], 'maxAmount')
    reviveFields(cap['rollingWindow'], 'maxAmount')
  })
  each(obj['temporalRules'], rule => reviveFields(rule['predicate'], 'maxAmount'))
}

export function reviveAction(obj: Json): void {
  for (const field of ['token', 'from', 'value']) reviveFields(obj[field], 'amount')
  each(obj['spend'], reviveTokenAmount)
}

export function reviveEvaluation(obj: Json): void {
  each(obj['spends'], reviveTokenAmount)
}

export function reviveSimulationResult(obj: Json): void {
  reviveFields(obj, 'gasEstimate')
  const { transaction, effects } = obj
  if (isObject(transaction)) {
    reviveFields(transaction, 'value', 'gas', 'gasEstimate', 'maxFeePerGas', 'maxPriorityFeePerGas')
    reviveFields(transaction['decoded'], 'amount')
  }
  if (isObject(effects)) {
    each(effects['balanceChanges'], change => reviveFields(change, 'change', 'reported'))
    each(effects['allowances'], reviveTokenAmount)
  }
}

export function reviveSuccessReceipt(obj: Json): SuccessReceipt {
  reviveFields(obj, 'gasUsed')
  if (isObject(obj['action'])) reviveAction(obj['action'])
  if (isObject(obj['policyEvaluation'])) reviveEvaluation(obj['policyEvaluation'])
  if (isObject(obj['simulation'])) reviveSimulationResult(obj['simulation'])
  if (isObject(obj['policySnapshot'])) revivePolicy(obj['policySnapshot'])
  return obj as unknown as SuccessReceipt
}
