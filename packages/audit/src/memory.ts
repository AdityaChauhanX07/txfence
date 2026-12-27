import { clonePolicy } from './serialization.js'
import { matchesFilter } from './types.js'
import type { AuditEntry, AuditLog } from './types.js'

export function createMemoryAuditLog(): AuditLog {
  const entries: AuditEntry[] = []

  return {
    async record(entry) {
      entries.push({ ...entry, policySnapshot: clonePolicy(entry.policySnapshot) })
    },
    query: async filter => entries.filter(e => matchesFilter(e, filter)),
    get: async id => entries.find(e => e.id === id) ?? null,
  }
}
