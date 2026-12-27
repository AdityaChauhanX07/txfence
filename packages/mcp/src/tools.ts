import {
  CHAIN_IDS,
  createTestActions,
  describeError,
  diffPolicies,
  evaluateDeclared,
  evaluateIntent,
  getPolicyRejectionMessage,
  replayAuditLog,
  serializeWithBigInt,
  validateConfig,
} from '@txfence/core'
import type { Agent, PolicyRejectionReason } from '@txfence/core'
import { getTransactionReceipt } from '@txfence/evm'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { createConfiguredAgent } from './agent.js'
import type { TxfenceConfig } from './config.js'
import { actionSchema, intentSchema, policySchema, toAction, toIntent, toPolicy } from './schemas.js'

const chain = z.enum(CHAIN_IDS)
const DECLARED_ONLY = 'Only what the action says was checked. What it really does is measured before anything is sent.'

// Every tool works with the policy, wallet and endpoints of the config. None of them
// lets the caller replace these, and none can answer an approval request.
export function registerTools(server: McpServer, config: TxfenceConfig): void {
  // One agent for all calls, so that caps and rules see every submission. Creating
  // it now makes a config that asks for missing protections fail at the start.
  const configured = config.signer === undefined ? undefined : createConfiguredAgent(config)
  const agent = (): Agent => configured ?? createConfiguredAgent(config)

  function tool<S extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: S,
    run: (input: z.output<z.ZodObject<S>>) => unknown,
  ): void {
    server.registerTool(name, { description, inputSchema: z.object(shape).strict() as z.ZodTypeAny }, async (input: unknown) => {
      try {
        const result = await run(input as z.output<z.ZodObject<S>>)
        return { content: [{ type: 'text' as const, text: JSON.stringify(JSON.parse(serializeWithBigInt(result)), null, 2) }] }
      } catch (error) {
        return { content: [{ type: 'text' as const, text: describeError(error) }], isError: true as const }
      }
    })
  }

  tool(
    'txfence_check_policy',
    `Check an action against the configured policy. ${DECLARED_ONLY}`,
    { action: actionSchema },
    ({ action }) => ({ ...evaluateDeclared({ action: toAction(action), policy: config.policy }), note: DECLARED_ONLY }),
  )

  tool(
    'txfence_simulate',
    'Simulate an action with the configured wallet, without sending it. Shows what would leave the wallet and what the policy says.',
    { action: actionSchema },
    ({ action }) => agent().dryRun(toAction(action)),
  )

  tool(
    'txfence_submit',
    'Run an action through the configured policy. By default this is a dry run. With dryRun false the transaction is signed and sent if every check passes. A status of "unknown" means it was sent and may have worked: look up the hash and do not submit it again.',
    { action: actionSchema, dryRun: z.boolean().default(true) },
    ({ action, dryRun }) => (dryRun ? agent().dryRun(toAction(action)) : agent().submit(toAction(action))),
  )

  tool(
    'txfence_validate_intent',
    `Check the steps of an intent, their order and the configured policy. ${DECLARED_ONLY}`,
    { intent: intentSchema },
    ({ intent }) => ({ ...evaluateIntent(toIntent(intent), config.policy), note: DECLARED_ONLY }),
  )

  tool(
    'txfence_execute_intent',
    'Run several actions in order. Every step passes the same checks as txfence_submit. By default nothing is sent and only what the steps say is checked. With dryRun false the steps are sent.',
    { intent: intentSchema, dryRun: z.boolean().default(true) },
    ({ intent, dryRun }) => dryRun
      ? { dryRun: true, ...evaluateIntent(toIntent(intent), config.policy), note: DECLARED_ONLY }
      : agent().executeIntent(toIntent(intent)),
  )

  tool(
    'txfence_get_receipt',
    'Look up a transaction by its hash, through the configured endpoint.',
    { txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/, 'must be a transaction hash'), chain },
    async ({ txHash, chain: id }) => {
      const rpcUrl = config.rpcUrls[id]
      if (rpcUrl === undefined) throw new Error(`no rpcUrl is configured for ${id}`)
      return getTransactionReceipt(id, rpcUrl, txHash as `0x${string}`)
    },
  )

  tool(
    'txfence_explain_rejection',
    'Explain why the configured policy refused an action and what would have to change.',
    { rejectionReason: z.string(), action: actionSchema },
    ({ rejectionReason, action }) => {
      const explanation = getPolicyRejectionMessage(rejectionReason as PolicyRejectionReason, { action: toAction(action), policy: config.policy })
      if (typeof explanation !== 'string') throw new Error(`"${rejectionReason}" is not a rejection reason of txfence`)
      return { explanation }
    },
  )

  tool(
    'txfence_validate_config',
    'Check a proposed policy for mistakes, or the configured one if none is given. Changes nothing.',
    { proposedPolicy: policySchema.optional() },
    ({ proposedPolicy }) => validateConfig(proposedPolicy !== undefined ? toPolicy(proposedPolicy) : config.policy),
  )

  tool(
    'txfence_diff_policies',
    'Show which actions a proposed policy would treat differently from the configured one. Changes nothing.',
    { proposedPolicy: policySchema, actions: z.array(actionSchema).optional() },
    ({ proposedPolicy, actions }) => {
      const { summary, results } = diffPolicies({
        policyA: config.policy,
        policyB: toPolicy(proposedPolicy),
        actions: actions?.map(a => ({ action: toAction(a) })) ?? createTestActions(config.policy),
      })
      return { summary, changed: results.filter(r => r.changed), note: DECLARED_ONLY }
    },
  )

  tool(
    'txfence_replay_audit_log',
    'Check the entries of the configured audit log against a proposed policy, or the configured one if none is given. Changes nothing.',
    {
      proposedPolicy: policySchema.optional(),
      from: z.number().int().optional().describe('milliseconds since 1970'),
      to: z.number().int().optional().describe('milliseconds since 1970'),
      actionKind: z.enum(['transfer', 'swap', 'contract_call']).optional(),
      chain: chain.optional(),
    },
    async ({ proposedPolicy, from, to, actionKind, chain: id }) => {
      if (config.auditLog === undefined) throw new Error('no auditLog is configured')
      const { summary, entries } = await replayAuditLog(
        config.auditLog,
        proposedPolicy !== undefined ? toPolicy(proposedPolicy) : config.policy,
        {
          ...(from !== undefined ? { from } : {}),
          ...(to !== undefined ? { to } : {}),
          ...(actionKind !== undefined ? { actionKind } : {}),
          ...(id !== undefined ? { chain: id } : {}),
        },
      )
      return { summary, changed: entries.filter(e => e.changed) }
    },
  )
}
