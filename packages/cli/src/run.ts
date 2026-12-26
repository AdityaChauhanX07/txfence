import { resolve } from 'node:path'
import { describeError } from '@txfence/core'
import { loadConfig } from '@txfence/mcp'
import type { TxfenceConfig } from '@txfence/mcp'

export const DEFAULT_CONFIG = './txfence.config.ts'

export const readConfig = (path: string = DEFAULT_CONFIG): Promise<TxfenceConfig> => loadConfig(resolve(path))

// Runs a command and turns its result into the exit code. Errors become one
// readable message without a stack trace.
export const command = <A extends unknown[]>(work: (...args: A) => Promise<number> | number) =>
  async (...args: A): Promise<void> => {
    try {
      process.exitCode = await work(...args)
    } catch (error) {
      console.error(error instanceof Error && error.message.includes('\n') ? error.message : describeError(error))
      process.exitCode = 1
    }
  }
