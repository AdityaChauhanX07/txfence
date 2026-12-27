import type { Action } from '../types/action.js'
import type { Policy } from '../types/policy.js'
import type { PolicyEvaluation, PolicyRejectionReason } from '../types/receipt.js'
import type { SimulationResult } from '../types/simulation.js'
import { evaluate, evaluateDeclared } from './evaluate.js'

export type PolicyLeaf = {
  kind: 'leaf'
  policy: Policy
  label?: string
}

export type PolicyAnd = {
  kind: 'and'
  children: PolicyNode[]
  label?: string
}

export type PolicyOr = {
  kind: 'or'
  children: PolicyNode[]
  label?: string
}

export type PolicyNode = PolicyLeaf | PolicyAnd | PolicyOr

export type PolicyNodeEvaluation = {
  passed: boolean
  nodeKind: 'leaf' | 'and' | 'or'
  label?: string
  leaf?: PolicyEvaluation
  children?: PolicyNodeEvaluation[]
  // The first failing reason in the tree. Undefined when passed.
  firstRejectionReason?: PolicyRejectionReason
}

export function policyLeaf(policy: Policy, label?: string): PolicyLeaf {
  return label !== undefined ? { kind: 'leaf', policy, label } : { kind: 'leaf', policy }
}

export function policyAnd(children: PolicyNode[], label?: string): PolicyAnd {
  return label !== undefined ? { kind: 'and', children, label } : { kind: 'and', children }
}

export function policyOr(children: PolicyNode[], label?: string): PolicyOr {
  return label !== undefined ? { kind: 'or', children, label } : { kind: 'or', children }
}

export function listPolicies(node: PolicyNode): Policy[] {
  return node.kind === 'leaf' ? [node.policy] : node.children.flatMap(listPolicies)
}

export type LeafResult = { policy: Policy; evaluation: PolicyEvaluation }

function walk(
  node: PolicyNode,
  evaluateLeaf: (policy: Policy) => PolicyEvaluation,
  leaves: LeafResult[],
): PolicyNodeEvaluation {
  const label = node.label !== undefined ? { label: node.label } : {}

  if (node.kind === 'leaf') {
    const leaf = evaluateLeaf(node.policy)
    leaves.push({ policy: node.policy, evaluation: leaf })
    return {
      passed: leaf.passed,
      nodeKind: 'leaf',
      leaf,
      ...label,
      ...(leaf.rejectionReason !== undefined ? { firstRejectionReason: leaf.rejectionReason } : {}),
    }
  }

  const children = node.children.map(child => walk(child, evaluateLeaf, leaves))
  // An AND without children checked nothing, so it does not pass.
  const passed = children.length > 0 && (node.kind === 'and' ? children.every(c => c.passed) : children.some(c => c.passed))
  const reason = passed ? undefined : children.find(c => !c.passed)?.firstRejectionReason
  return {
    passed,
    nodeKind: node.kind,
    children,
    ...label,
    ...(reason !== undefined ? { firstRejectionReason: reason } : {}),
  }
}

export function evaluateNode(
  node: PolicyNode,
  action: Action,
  simulation?: SimulationResult,
): PolicyNodeEvaluation {
  return walk(node, policy => evaluate({ action, policy }, simulation), [])
}

// The same tree with the result of each leaf. Without a simulation only what the
// action declares is checked.
export function evaluateTree(
  node: PolicyNode,
  action: Action,
  simulation?: SimulationResult,
): { result: PolicyNodeEvaluation; leaves: LeafResult[] } {
  const leaves: LeafResult[] = []
  const result = walk(
    node,
    policy => simulation === undefined ? evaluateDeclared({ action, policy }) : evaluate({ action, policy }, simulation),
    leaves,
  )
  return { result, leaves }
}
