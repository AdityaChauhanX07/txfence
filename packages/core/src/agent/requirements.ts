import { isAddress } from '../address.js'
import type { CapConfig } from '../caps/provider.js'
import { listPolicies } from '../engine/composite.js'
import type { PolicyNode } from '../engine/composite.js'
import type { Policy } from '../types/policy.js'
import { validateConfig } from '../validation/validate.js'
import type { AgentOptions } from './options.js'

const sameCap = (a: CapConfig, b: CapConfig): boolean =>
  a.absoluteCap?.maxAmount === b.absoluteCap?.maxAmount &&
  a.absoluteCap?.token === b.absoluteCap?.token &&
  a.rollingWindow?.maxAmount === b.rollingWindow?.maxAmount &&
  a.rollingWindow?.token === b.rollingWindow?.token &&
  a.rollingWindow?.windowMs === b.rollingWindow?.windowMs

const hasEmptyBranch = (node: PolicyNode): boolean =>
  node.kind !== 'leaf' && (node.children.length === 0 || node.children.some(hasEmptyBranch))

// Everything the policy asks for that these options cannot deliver. A protection
// that cannot work must stop the agent from being created, not be skipped.
export function findProblems(options: AgentOptions): string[] {
  const { policy, policyNode, adapters, rpcUrls, signer } = options
  const problems: string[] = []

  const checkPolicy = (p: Policy, name: string): void => {
    for (const { field, message } of validateConfig(p).errors) problems.push(`${name}.${field}: ${message}`)
    const pinned = p.allowedContracts.some(c => c.bytecodeHash !== undefined || c.ownerAddress !== undefined)
    if (pinned && options.metadataVerifier === undefined) {
      problems.push(`${name}.allowedContracts pins a bytecodeHash or ownerAddress, but no metadataVerifier is given`)
    }
  }
  checkPolicy(policy, 'policy')

  if (policyNode !== undefined) {
    if (hasEmptyBranch(policyNode)) problems.push('policyNode has an AND or OR without children')
    for (const leaf of listPolicies(policyNode)) {
      checkPolicy(leaf, 'policyNode')
      const unused = (['capLocks', 'temporalRules', 'mevProtection'] as const).filter(k => leaf[k] !== undefined)
      if (unused.length > 0) problems.push(`policyNode uses ${unused.join(', ')}, which only work in the main policy`)
    }
  }

  if (!isAddress(signer?.address)) problems.push('signer.address is not an address')

  for (const chain of policy.chains) {
    if (adapters[chain] === undefined) problems.push(`no adapter is given for ${chain}`)
    if (rpcUrls[chain] === undefined) problems.push(`no rpcUrl is given for ${chain}`)
  }

  const { capLockProvider } = options
  const capLocks = policy.capLocks ?? []
  if (capLocks.length > 0 && capLockProvider === undefined) {
    problems.push('policy.capLocks is set, but no capLockProvider is given')
  }
  if (capLocks.length > 0 && capLockProvider !== undefined) {
    for (const cap of capLocks) {
      const enforced = capLockProvider.caps?.find(c => c.capId === cap.capId)
      if (enforced === undefined) problems.push(`the capLockProvider does not enforce cap "${cap.capId}"`)
      else if (!sameCap(cap, enforced)) problems.push(`cap "${cap.capId}" differs between the policy and the capLockProvider`)
    }
  }
  if (policy.capLockMode === 'shared' && capLockProvider?.scope !== 'shared') {
    problems.push(
      'policy.capLockMode is "shared", but the capLockProvider does not share caps between processes. ' +
      'Use "per-agent", or a provider that declares scope "shared"',
    )
  }

  const rules = policy.temporalRules ?? []
  if (rules.length > 0 && options.eventStore === undefined) {
    problems.push('policy.temporalRules is set, but no eventStore is given')
  }
  const { eventStore } = options
  if (eventStore !== undefined && (typeof eventStore.atomically !== 'function' || typeof eventStore.remove !== 'function')) {
    problems.push('the eventStore has no "atomically" and "remove", which are needed to count payments that are on their way')
  }
  const retentionMs = eventStore?.retentionMs
  for (const { predicate, consequence, label } of rules) {
    const name = `temporal rule "${label ?? predicate.kind}"`
    if (consequence.kind === 'require_approval' && options.approvalProvider === undefined) {
      problems.push(`${name} asks for approval, but no approvalProvider is given`)
    }
    if (consequence.kind === 'flag_for_review' && options.notificationProvider === undefined) {
      problems.push(`${name} flags for review, but no notificationProvider is given`)
    }
    if (retentionMs !== undefined && 'windowMs' in predicate && predicate.windowMs > retentionMs) {
      problems.push(`${name} looks back ${predicate.windowMs}ms, but the eventStore keeps events for ${retentionMs}ms`)
    }
  }

  const { mevProtection } = policy
  if (mevProtection !== undefined && mevProtection !== 'none') {
    for (const chain of policy.chains) {
      if (adapters[chain] !== undefined && adapters[chain].supportsMevProtection?.(mevProtection, chain) !== true) {
        problems.push(`policy.mevProtection is "${mevProtection}", which is not available on ${chain}`)
      }
    }
  }
  return [...new Set(problems)]
}
