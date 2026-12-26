import type { SuccessReceipt } from '../types/receipt.js'
import { matchesFilter } from './store.js'
import type { ReceiptStore } from './store.js'

export function createMemoryReceiptStore(): ReceiptStore {
  const receipts = new Map<string, SuccessReceipt>()

  return {
    async save(receipt) {
      receipts.set(receipt.txHash, receipt)
    },
    get: async txHash => receipts.get(txHash) ?? null,
    list: async filter => [...receipts.values()].filter(r => matchesFilter(r, filter)),
  }
}
