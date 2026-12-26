import { serializeWithBigInt } from '../serialization/bigint.js'
import { isSignedDecision, requireSecret, signRequest, SIGNATURE_HEADER } from './signature.js'
import type { SignedDecision } from './signature.js'
import type { ApprovalProvider, ApprovalRequest, ApprovalDecision } from './types.js'

export type WebhookApprovalOptions = {
  // Address of the approval server, see createApprovalServer.
  url: string
  // Shared with the approval server. At least 32 characters, from the environment.
  secret: string
  pollIntervalMs?: number
  timeoutMs?: number
}

// Asks a separate approval server for decisions. A decision only counts when it is
// signed with the secret, names this request and this exact transaction, has not
// expired and was not used before.
export function createWebhookApprovalProvider(options: WebhookApprovalOptions): ApprovalProvider {
  const secret = requireSecret(options.secret)
  const base = options.url.replace(/\/+$/, '')
  const timeoutMs = options.timeoutMs ?? 10_000
  const open = new Map<string, ApprovalRequest>()

  return {
    pollIntervalMs: options.pollIntervalMs ?? 2000,

    async request(req: ApprovalRequest): Promise<void> {
      const body = serializeWithBigInt(req)
      const response = await fetch(`${base}/requests`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [SIGNATURE_HEADER]: signRequest(secret, body) },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!response.ok) throw new Error(`the approval server refused the request with status ${response.status}`)
      open.set(req.token, req)
    },

    async poll(token: string): Promise<ApprovalDecision | null> {
      const req = open.get(token)
      if (req === undefined) return null
      if (Date.parse(req.expiresAt) <= Date.now()) {
        open.delete(token)
        return null
      }

      const response = await fetch(`${base}/decisions/${encodeURIComponent(token)}`, {
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (response.status === 404) return null
      if (!response.ok) throw new Error(`the approval server answered with status ${response.status}`)

      const answer = await response.json() as SignedDecision | { decision: null } | null
      if (answer === null || answer.decision === null) return null

      const valid =
        (answer.decision === 'approved' || answer.decision === 'rejected') &&
        answer.token === req.token &&
        answer.transactionDigest === req.transactionDigest &&
        answer.expiresAt === req.expiresAt &&
        isSignedDecision(secret, answer)
      if (!valid) throw new Error('the approval server returned a decision that is not validly signed for this transaction')
      if (Date.parse(req.expiresAt) <= Date.now()) return null

      open.delete(token)
      return answer.decision
    },
  }
}
