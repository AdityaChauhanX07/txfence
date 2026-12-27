import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { deserializeEntry, serializeEntry } from './serialization.js'
import { matchesFilter } from './types.js'
import type { AuditEntry, AuditLog } from './types.js'

// One entry per line. Only the owner of the file can read it.
export function createFileAuditLog(filePath: string): AuditLog {
  const readAll = (): AuditEntry[] =>
    existsSync(filePath)
      ? readFileSync(filePath, 'utf-8').split('\n').filter(line => line.length > 0).map(deserializeEntry)
      : []

  return {
    async record(entry) {
      mkdirSync(dirname(filePath), { recursive: true })
      appendFileSync(filePath, serializeEntry(entry) + '\n', { encoding: 'utf-8', mode: 0o600 })
    },
    query: async filter => readAll().filter(e => matchesFilter(e, filter)),
    get: async id => readAll().find(e => e.id === id) ?? null,
  }
}
