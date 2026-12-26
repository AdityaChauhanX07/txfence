import type { ApprovalProvider, ApprovalDecision, ApprovalRequest } from './types.js'

export type MemoryApprovalProvider = ApprovalProvider & {
  // Decides a pending request. Ignored when there is no such request, when it
  // has expired or when it was decided before.
  decide: (token: string, decision: ApprovalDecision) => void
  // Requests that wait for a decision.
  pending: () => ApprovalRequest[]
}

// Approvals inside this process, for tests and for programs with their own
// approval screen. Do not give the agent access to it.
export function createMemoryApprovalProvider(): MemoryApprovalProvider {
  const requests = new Map<string, ApprovalRequest>()
  const decisions = new Map<string, ApprovalDecision>()

  const isOpen = (req: ApprovalRequest): boolean =>
    Date.parse(req.expiresAt) > Date.now() && !decisions.has(req.token)

  return {
    pollIntervalMs: 50,

    async request(req: ApprovalRequest): Promise<void> {
      for (const old of requests.values()) {
        if (Date.parse(old.expiresAt) <= Date.now()) requests.delete(old.token)
      }
      requests.set(req.token, req)
    },

    async poll(token: string): Promise<ApprovalDecision | null> {
      const decision = decisions.get(token)
      if (decision === undefined) return null
      decisions.delete(token)
      requests.delete(token)
      return decision
    },

    decide(token: string, decision: ApprovalDecision): void {
      const req = requests.get(token)
      if (req !== undefined && isOpen(req)) decisions.set(token, decision)
    },

    pending(): ApprovalRequest[] {
      return [...requests.values()].filter(isOpen)
    },
  }
}
