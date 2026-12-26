import { describeError } from '../errors/describe.js'
import type { TokenAmount } from '../types/policy.js'
import { capToken } from './provider.js'
import type { CapConfig, CapLockProvider } from './provider.js'

export type HeldCapLock = {
  capId: string
  lockId: string
  token: string
  amount: bigint
}

export type CapReservation = {
  // Reserved amounts that are neither given back nor counted as spent.
  held: () => HeldCapLock[]
  // Gives everything back. Never throws. A lock that cannot be given back stays reserved.
  release: () => Promise<void>
  // Counts everything as spent.
  commit: () => Promise<void>
}

export type ReservationResult =
  | { granted: true; reservation: CapReservation }
  | { granted: false; message: string }

// Reserves the measured spending in every cap for the same token, or nothing at all.
export async function reserveCaps(
  capLocks: CapConfig[],
  spends: TokenAmount[],
  provider: CapLockProvider | undefined,
): Promise<ReservationResult> {
  let locks: HeldCapLock[] = []

  const settle = async (action: 'release' | 'commit', lock: HeldCapLock): Promise<void> => {
    await provider?.[action](lock.capId, lock.lockId, lock.amount)
    locks = locks.filter(l => l !== lock)
  }

  const reservation: CapReservation = {
    held: () => [...locks],
    async release() {
      for (const lock of [...locks]) {
        try {
          await settle('release', lock)
        } catch (error) {
          console.error(`[txfence] cap "${lock.capId}" could not be given back: ${describeError(error)}`)
        }
      }
    },
    async commit() {
      for (const lock of [...locks]) await settle('commit', lock)
    },
  }

  const refuse = async (message: string): Promise<ReservationResult> => {
    await reservation.release()
    return { granted: false, message }
  }

  for (const cap of capLocks) {
    for (const spend of spends.filter(s => s.token === capToken(cap))) {
      if (provider === undefined) return refuse(`cap "${cap.capId}" needs a capLockProvider`)
      try {
        const result = await provider.acquire(cap.capId, spend.amount, spend.token)
        if (!result.granted) {
          return await refuse(
            result.reason === 'rolling_window_exceeded'
              ? `cap "${cap.capId}" has no room for this in the current time window`
              : result.reason === 'absolute_cap_exceeded'
                ? `cap "${cap.capId}" has no room for this`
                : `cap "${cap.capId}" counts a different token`,
          )
        }
        locks.push({ capId: cap.capId, lockId: result.lockId, token: spend.token, amount: spend.amount })
      } catch (error) {
        return await refuse(`cap "${cap.capId}" could not be reserved: ${describeError(error)}`)
      }
    }
  }
  return { granted: true, reservation }
}
