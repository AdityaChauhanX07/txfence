import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { ApprovalDecision, ApprovalRequest } from './types.js'

export const SIGNATURE_HEADER = 'x-txfence-signature'

export type SignedDecision = {
  token: string
  digest: string
  decision: ApprovalDecision
  expiresAt: string
  signature: string
}

// What a person agrees to: chain, sender, receiver, value, data and the measured amounts.
export function digestOfApproval({ transaction, spends }: Pick<ApprovalRequest, 'transaction' | 'spends'>): string {
  const { chain, from, to, value, data } = transaction
  const parts = [chain, from.toLowerCase(), to.toLowerCase(), value, data.toLowerCase(), spends.map(s => [s.token, s.amount])]
  return `0x${createHash('sha256').update(JSON.stringify(['txfence:approval:v1', ...parts])).digest('hex')}`
}

const MIN_SECRET_LENGTH = 32

export function requireSecret(secret: unknown): string {
  if (typeof secret !== 'string' || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`approvals need a secret of at least ${MIN_SECRET_LENGTH} characters, shared by the agent and the approval server`)
  }
  return secret
}

// `purpose` keeps a signature made for one thing from being used for another.
const sign = (secret: string, purpose: string, parts: string[]): string =>
  createHmac('sha256', secret).update(JSON.stringify([`txfence:${purpose}:v1`, ...parts])).digest('hex')

function matches(expected: string, given: unknown): boolean {
  if (typeof given !== 'string') return false
  const a = Buffer.from(expected)
  const b = Buffer.from(given)
  return a.length === b.length && timingSafeEqual(a, b)
}

export const signRequest = (secret: string, body: string): string => sign(secret, 'approval-request', [body])

export const isRequestSignature = (secret: string, body: string, signature: unknown): boolean =>
  matches(signRequest(secret, body), signature)

export function signDecision(secret: string, decision: Omit<SignedDecision, 'signature'>): SignedDecision {
  const { token, digest, decision: verdict, expiresAt } = decision
  return { ...decision, signature: sign(secret, 'approval-decision', [token, digest, verdict, expiresAt]) }
}

export const isSignedDecision = (secret: string, decision: SignedDecision): boolean =>
  matches(signDecision(secret, decision).signature, decision.signature)

export const signForm = (secret: string, token: string): string => sign(secret, 'approval-form', [token])

export const isFormSignature = (secret: string, token: string, signature: unknown): boolean =>
  matches(signForm(secret, token), signature)
