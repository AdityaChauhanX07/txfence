import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { serializeWithBigInt } from '../serialization/bigint.js'
import { reviveSuccessReceipt } from '../serialization/revival.js'
import type { SuccessReceipt } from '../types/receipt.js'
import { matchesFilter } from './store.js'
import type { ReceiptStore } from './store.js'

// One receipt per line. Only the owner of the file can read it.
export function createFileReceiptStore(filePath: string): ReceiptStore {
  const readAll = (): SuccessReceipt[] =>
    existsSync(filePath)
      ? readFileSync(filePath, 'utf-8')
          .split('\n')
          .filter(line => line.length > 0)
          .map(line => reviveSuccessReceipt(JSON.parse(line) as Record<string, unknown>))
      : []

  return {
    async save(receipt) {
      mkdirSync(dirname(filePath), { recursive: true })
      appendFileSync(filePath, serializeWithBigInt(receipt) + '\n', { encoding: 'utf-8', mode: 0o600 })
    },
    get: async txHash => readAll().find(r => r.txHash === txHash) ?? null,
    list: async filter => readAll().filter(r => matchesFilter(r, filter)),
  }
}
