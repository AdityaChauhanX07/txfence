import { existsSync } from 'node:fs'
import { describeError, validateConfig } from '@txfence/core'
import type { AgentOptions, Signer } from '@txfence/core'
import type { AuditLog } from '@txfence/audit'
import { privateKeySigner } from '@txfence/evm'
import { require as requireTs } from 'tsx/cjs/api'
import { z } from 'zod'

// Everything createAgent takes. The signer may be missing: checks that need no
// wallet still work then, everything else says that it is missing.
export type TxfenceConfig = Omit<AgentOptions, 'signer' | 'auditLog'> & {
  signer?: Signer | undefined
  auditLog?: AuditLog
}

export function defineConfig(config: TxfenceConfig): TxfenceConfig {
  return config
}

export function env(key: string): string {
  const value = process.env[key]
  if (value === undefined || value === '') {
    throw new Error(
      `required environment variable "${key}" is not set. ` +
      `Set it in the shell that starts txfence.`,
    )
  }
  return value
}

export function envOptional(key: string): string | undefined {
  return process.env[key]
}

// A signer for the private key in an environment variable, or undefined when the
// variable is not set.
export function signerFromEnv(key: string): Signer | undefined {
  const value = process.env[key]?.trim()
  if (value === undefined || value === '') return undefined
  try {
    return privateKeySigner(value)
  } catch (error) {
    throw new Error(`the environment variable "${key}": ${describeError(error)}`)
  }
}

const provider = z.object({}).passthrough()
const method = z.custom(value => typeof value === 'function', 'must be a function')

// Checks the outline only. validateConfig checks the policy itself.
const configSchema = z.object({
  policy: z.object({ chains: z.array(z.string()) }).passthrough(),
  policyNode: provider.optional(),
  adapters: z.record(z.string(), z.object({
    prepare: method,
    simulate: method,
    sign: method,
    send: method,
    confirm: method,
  }).passthrough()),
  rpcUrls: z.record(z.string(), z.string().url('must be a URL')),
  signer: z.object({ address: z.string(), sign: method }).passthrough().optional(),
  capLockProvider: provider.optional(),
  metadataVerifier: provider.optional(),
  eventStore: provider.optional(),
  notificationProvider: provider.optional(),
  approvalProvider: provider.optional(),
  receiptStore: provider.optional(),
  auditLog: provider.optional(),
  telemetryProvider: provider.optional(),
  agentId: z.string().optional(),
}).strict()

export async function loadConfig(configPath: string): Promise<TxfenceConfig> {
  if (!existsSync(configPath)) {
    throw new Error(`there is no config at ${configPath}. Create one with "npx @txfence/cli init" in that folder, or name it with --config`)
  }

  let raw: unknown
  try {
    // Works for every "type" in the package.json next to the config. A plain import
    // fails when it is "commonjs", which is what npm init writes.
    raw = (requireTs(configPath, import.meta.url) as { default?: unknown }).default
  } catch (error) {
    const missing = /Cannot find (?:package|module) '(@txfence\/[a-z]+)/.exec(error instanceof Error ? error.message : '')
    throw new Error(
      `failed to load the txfence config at ${configPath}: ${describeError(error)}` +
      (missing !== null ? `. Install it in that folder: npm install ${missing[1]}` : ''),
    )
  }

  const invalid = (lines: string[]): Error =>
    new Error(`invalid txfence config at ${configPath}:\n${lines.map(line => `  ${line}`).join('\n')}`)

  if (raw === undefined) throw invalid(['the file has no default export. Write "export default defineConfig({ ... })"'])
  const outline = configSchema.safeParse(raw)
  if (!outline.success) throw invalid(outline.error.issues.map(i => `${i.path.join('.') || 'config'}: ${i.message}`))

  const config = raw as TxfenceConfig
  const { errors } = validateConfig(config.policy)
  if (errors.length > 0) throw invalid(errors.map(e => `policy.${e.field}: ${e.message}`))
  return config
}
