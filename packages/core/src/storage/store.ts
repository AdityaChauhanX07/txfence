import type { ChainId } from '../types/policy.js'
import type { SuccessReceipt } from '../types/receipt.js'

export type ReceiptFilter = {
  chain?: ChainId
  // Block numbers, both included.
  from?: number
  to?: number
}

export type ReceiptStore = {
  save: (receipt: SuccessReceipt) => Promise<void>
  get: (txHash: string) => Promise<SuccessReceipt | null>
  list: (filter?: ReceiptFilter) => Promise<SuccessReceipt[]>
}

export const matchesFilter = (receipt: SuccessReceipt, filter?: ReceiptFilter): boolean =>
  (filter?.chain === undefined || receipt.action.chain === filter.chain) &&
  (filter?.from === undefined || receipt.confirmedAtBlock >= filter.from) &&
  (filter?.to === undefined || receipt.confirmedAtBlock <= filter.to)
