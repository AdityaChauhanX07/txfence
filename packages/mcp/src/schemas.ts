import { CHAIN_IDS } from '@txfence/core'
import type { Action, Intent, Policy } from '@txfence/core'
import { z } from 'zod'

// Unknown fields are refused everywhere, so that nobody believes they had an effect.

const units = z.string().regex(/^\d+$/, 'must be a whole number in base units, as text')
  .describe('in base units, as text: 25 USDC with 6 decimals is "25000000"')

const tokenAmount = z.object({
  token: z.string().describe('symbol from the policy, for example USDC'),
  amount: units,
  decimals: z.number().int().describe('must equal the decimals of the token in the policy'),
}).strict()

const chain = z.enum(CHAIN_IDS)
const hex = z.string().regex(/^0x([0-9a-fA-F]{2})*$/, 'must be hex data starting with 0x')

const transfer = z.object({
  kind: z.literal('transfer'),
  chain,
  token: tokenAmount,
  to: z.string().describe('address of the recipient'),
}).strict()

const swap = z.object({
  kind: z.literal('swap'),
  chain,
  from: tokenAmount,
  to: z.string().describe('symbol of the token to receive'),
  via: z.string().describe('address of the router'),
  maxSlippage: z.number().describe('in basis points: 50 is 0.5%'),
  calldata: hex.describe('the router call. txfence does not build swap routes'),
}).strict()

const contractCall = z.object({
  kind: z.literal('contract_call'),
  chain,
  contract: z.string(),
  method: z.string().describe('full signature, for example approve(address,uint256)'),
  args: z.array(z.unknown()).describe('arguments in order. Write large numbers as text'),
  value: tokenAmount.optional().describe('native coin sent with the call'),
  spend: z.array(tokenAmount).optional().describe('tokens the call takes from the wallet. Undeclared spending is refused'),
}).strict()

export const actionSchema = z.discriminatedUnion('kind', [transfer, swap, contractCall])

export const intentSchema = z.object({
  id: z.string(),
  label: z.string().optional(),
  steps: z.array(z.object({
    id: z.string(),
    action: actionSchema,
    dependsOn: z.array(z.string()).optional(),
    optional: z.boolean().optional(),
    label: z.string().optional(),
  }).strict()).min(1),
  intentPolicy: z.object({
    maxTotalGrossSpend: tokenAmount.optional(),
    maxNetSpend: tokenAmount.optional(),
    maxIntermediateExposure: tokenAmount.optional(),
    maxSteps: z.number().int().optional(),
    requireAllSteps: z.boolean().optional(),
    maxDurationMs: z.number().int().optional(),
    allowedChains: z.array(chain).optional(),
  }).strict().optional().describe('extra limits for this intent, on top of the configured policy'),
}).strict()

const limits = z.array(tokenAmount)

export const policySchema = z.object({
  chains: z.array(chain),
  tokens: z.array(z.object({ symbol: z.string(), chain, address: z.string(), decimals: z.number().int() }).strict()),
  maxSpendPerTx: limits,
  humanApprovalThreshold: limits,
  humanApprovalTimeoutMs: z.number(),
  allowedContracts: z.array(z.object({
    address: z.string(),
    chain,
    bytecodeHash: z.string().optional(),
    ownerAddress: z.string().optional(),
    expiresAt: z.number().optional(),
    allowPaymentsWithoutReturn: z.boolean().optional(),
  }).strict()),
  allowedRecipients: z.union([z.literal('any'), z.array(z.object({ address: z.string(), chain }).strict())]).optional(),
  requireSimulation: z.boolean().default(true),
  gasBufferMultiplier: z.number(),
  capLockMode: z.enum(['per-agent', 'shared']).default('per-agent'),
  simulationStalenessMs: z.number().optional(),
}).strict()

type Units<T> = T extends { token: string; amount: string; decimals: number }
  ? Omit<T, 'amount'> & { amount: bigint }
  : T extends ReadonlyArray<infer U> ? Array<Units<U>>
  : T extends object ? { [K in keyof T]: Units<T[K]> }
  : T

// Turns the amounts of a checked input into bigint and drops absent fields.
function withUnits<T>(value: T): Units<T> {
  const walk = (node: unknown, key?: string): unknown => {
    if (Array.isArray(node)) return key === 'args' ? node : node.map(item => walk(item))
    if (node === null || typeof node !== 'object') return node
    const entries = Object.entries(node).filter(([, v]) => v !== undefined)
    const isAmount = entries.length === 3 && 'token' in node && 'amount' in node && 'decimals' in node
    return Object.fromEntries(entries.map(([k, v]) => [k, isAmount && k === 'amount' ? BigInt(v as string) : walk(v, k)]))
  }
  return walk(value) as Units<T>
}

export const toAction = (input: z.output<typeof actionSchema>): Action => withUnits(input) as Action
export const toIntent = (input: z.output<typeof intentSchema>): Intent => withUnits(input) as Intent
export const toPolicy = (input: z.output<typeof policySchema>): Policy => withUnits(input) as Policy

function parse<S extends z.ZodTypeAny>(schema: S, raw: unknown, what: string): z.output<S> {
  const result = schema.safeParse(raw)
  if (result.success) return result.data as z.output<S>
  const issues = result.error.issues.map(i => `  ${i.path.join('.') || what}: ${i.message}`)
  throw new Error(`the ${what} is not valid:\n${issues.join('\n')}`)
}

// For JSON files.
export const parseIntent = (raw: unknown): Intent => toIntent(parse(intentSchema, raw, 'intent'))
export const parseActions = (raw: unknown): Action[] => parse(z.array(actionSchema), raw, 'list of actions').map(toAction)
