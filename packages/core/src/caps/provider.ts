export type CapLockResult =
  | { granted: true; lockId: string }
  | { granted: false; reason: 'absolute_cap_exceeded' | 'rolling_window_exceeded' | 'token_mismatch' }

export type RollingWindowConfig = {
  windowMs: number
  maxAmount: bigint
  token: string
}

export type AbsoluteCapConfig = {
  maxAmount: bigint
  token: string
}

export type CapConfig = {
  capId: string
  absoluteCap?: AbsoluteCapConfig
  rollingWindow?: RollingWindowConfig
  warningThresholdPct?: number   // 0-100, triggers onCapWarning when this % is reached
}

export type CapWarningEvent = {
  capId: string
  type: 'absolute' | 'rolling_window'
  currentAmount: bigint
  capAmount: bigint
  pctUsed: number
  token: string
}

export type AbsoluteCapInspection = {
  maxAmount: bigint
  token: string
  totalCommitted: bigint
  totalPending: bigint
  remaining: bigint
  pctUsed: number
}

export type RollingWindowInspection = {
  maxAmount: bigint
  token: string
  windowMs: number
  windowStart: number
  totalInWindow: bigint
  totalPending: bigint
  remaining: bigint
  pctUsed: number
  resetsAt: number
}

export type CapInspection = {
  capId: string
  absoluteCap?: AbsoluteCapInspection
  rollingWindow?: RollingWindowInspection
  activeLocks: number
}

export type CapLockProvider = {
  // 'process': the caps live in this process only. 'shared': they hold across processes.
  scope: 'process' | 'shared'
  // The caps this provider enforces. They must match the policy.
  caps: CapConfig[]
  acquire: (capId: string, amount: bigint, token: string) => Promise<CapLockResult>
  // Gives a reservation back. Doing it twice has no further effect.
  release: (capId: string, lockId: string, amount: bigint) => Promise<void>
  // Turns a reservation into spending. Doing it twice has no further effect.
  commit: (capId: string, lockId: string, amount: bigint) => Promise<void>
  onCapWarning?: (event: CapWarningEvent) => void
  inspect?: (capId: string) => Promise<CapInspection>
}

export const capToken = (cap: CapConfig): string | undefined =>
  cap.absoluteCap?.token ?? cap.rollingWindow?.token
