// Keeps recent pipeline events in the memory of this process. A restart forgets
// them, and agents in other processes do not see them.

import { sameAddress } from '../address.js'
import type { EventStore, PipelineEvent, EventFilter } from './types.js'

export function createMemoryEventStore(options?: {
  maxWindowMs?: number
  maxEvents?: number
}): EventStore {
  const maxWindowMs = options?.maxWindowMs ?? 24 * 60 * 60 * 1000
  const maxEvents = options?.maxEvents ?? 10_000

  const events: PipelineEvent[] = []
  const pending = new Map<string, PipelineEvent>()

  function pruneIfNeeded(): void {
    const cutoff = Date.now() - maxWindowMs
    while (events.length > 0 && events[0]!.timestamp < cutoff) {
      events.shift()
    }
    // Payments stay, so that many refused attempts cannot push them out.
    for (let i = 0; events.length > maxEvents && i < events.length;) {
      if (events[i]!.spends === undefined) events.splice(i, 1)
      else i++
    }
  }

  function record(event: PipelineEvent): void {
    if (event.outcome.status === 'pending') {
      pending.set(event.id, event)
      return
    }
    events.push(event)
    pruneIfNeeded()
  }

  function remove(id: string): void {
    pending.delete(id)
    const index = events.findIndex(e => e.id === id)
    if (index >= 0) events.splice(index, 1)
  }

  function prune(olderThan: number): void {
    let i = 0
    while (i < events.length && events[i]!.timestamp < olderThan) {
      i++
    }
    events.splice(0, i)
  }

  function applyFilter(
    pool: PipelineEvent[],
    filter?: EventFilter,
  ): PipelineEvent[] {
    if (filter === undefined) return [...pool]

    const now = Date.now()
    const from =
      filter.from ??
      (filter.windowMs !== undefined ? now - filter.windowMs : undefined)
    const to = filter.to

    return pool.filter(e => {
      if (filter.agentId !== undefined && e.agentId !== filter.agentId) {
        return false
      }
      if (filter.chain !== undefined && e.chain !== filter.chain) return false
      if (filter.status !== undefined && e.outcome.status !== filter.status) {
        return false
      }
      if (from !== undefined && e.timestamp < from) return false
      if (to !== undefined && e.timestamp > to) return false
      if (filter.contractAddress !== undefined) {
        if (e.action.kind === 'transfer') return false
        const called = e.action.kind === 'swap' ? e.action.via : e.action.contract
        if (!sameAddress(called, filter.contractAddress)) return false
      }
      return true
    })
  }

  function query(filter?: EventFilter): PipelineEvent[] {
    return applyFilter([...events, ...pending.values()], filter)
  }

  function recent(
    n: number,
    filter?: Omit<EventFilter, 'from' | 'to' | 'windowMs'>,
  ): PipelineEvent[] {
    const filtered = applyFilter(events, filter as EventFilter | undefined)
    return filtered.slice(-n).reverse()
  }

  return {
    record,
    remove,
    // Nothing else runs in this process while `work` does.
    atomically: work => work(),
    query,
    prune,
    recent,
    retentionMs: maxWindowMs,
    scope: 'process',
  }
}
