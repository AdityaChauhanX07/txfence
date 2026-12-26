import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createFileAuditLog } from '@txfence/audit'
import { bigintReplacer, createTestActions, diffPolicies, replayAuditLog } from '@txfence/core'
import type { Action, PolicyEvaluation } from '@txfence/core'
import { parseActions } from '@txfence/mcp'
import { Command } from 'commander'
import { parseChain } from '../action-options.js'
import { describeAction } from '../format.js'
import { command, readConfig } from '../run.js'

type Change = { direction?: string; action: Action; before: PolicyEvaluation; after: PolicyEvaluation; checks: string[] }

const verdict = (evaluation: PolicyEvaluation): string =>
  evaluation.passed ? 'PASSED' : `REJECTED (${evaluation.rejectionReason ?? 'unknown'})`

const changeText = ({ direction, action, before, after, checks }: Change): string => [
  `\n[${(direction ?? 'changed').toUpperCase().replaceAll('_', ' ')}] ${describeAction(action)}`,
  `  Before: ${verdict(before)}`,
  `  After:  ${verdict(after)}`,
  ...(checks.length > 0 ? [`  Changed checks: ${checks.join(', ')}`] : []),
].join('\n')

type Summary = { total: number; changed: number; newlyAllowed: number; newlyRejected: number; rejectionReasonChanged: number }

const summaryText = (summary: Summary): string => [
  `Actions checked:          ${summary.total}`,
  `Changed:                  ${summary.changed}`,
  `  Newly allowed:          ${summary.newlyAllowed}`,
  `  Newly rejected:         ${summary.newlyRejected}`,
  `  Other reason to reject: ${summary.rejectionReasonChanged}`,
].join('\n')

export const makeDiffCommand = (): Command =>
  new Command('diff')
    .description('Show which actions a changed policy treats differently. Exits with 1 when something is newly rejected')
    .requiredOption('--config-a <path>', 'the current config')
    .requiredOption('--config-b <path>', 'the changed config')
    .option('--actions-file <path>', 'JSON file with a list of actions to check')
    .option('--generate-actions', 'check typical actions around the limits of the current policy')
    .action(command(async (opts: { configA: string; configB: string; actionsFile?: string; generateActions?: boolean }) => {
      const [{ policy: policyA }, { policy: policyB }] = await Promise.all([readConfig(opts.configA), readConfig(opts.configB)])
      if (opts.actionsFile === undefined && opts.generateActions !== true) throw new Error('give --actions-file or --generate-actions')
      const actions = opts.actionsFile !== undefined
        ? parseActions(JSON.parse(readFileSync(resolve(opts.actionsFile), 'utf-8'))).map(action => ({ action }))
        : createTestActions(policyA)

      const { summary, results } = diffPolicies({ policyA, policyB, actions })
      console.log(summaryText(summary))
      console.log('Only what the actions say was compared, not what a simulation would measure.')
      for (const r of results.filter(r => r.changed)) {
        console.log(changeText({ ...r, before: r.evaluationA, after: r.evaluationB, checks: r.changedChecks.map(c => c.checkName) }))
      }
      return summary.newlyRejected > 0 ? 1 : 0
    }))

type ReplayFlags = {
  auditLog: string
  config: string
  from?: string
  to?: string
  kind?: string
  chain?: string
  onlyChanged?: boolean
  json?: boolean
}

function parseTimestamp(name: string, value: string): number {
  if (!/^\d+$/.test(value)) throw new Error(`${name} must be a number of milliseconds since 1970`)
  return Number(value)
}

function parseKind(value: string): Action['kind'] {
  if (value !== 'transfer' && value !== 'swap' && value !== 'contract_call') {
    throw new Error('--kind must be one of transfer, swap, contract_call')
  }
  return value
}

export const makeReplayCommand = (): Command =>
  new Command('replay')
    .description('Check the entries of an audit log against another policy. Exits with 1 when something would be newly rejected')
    .requiredOption('--audit-log <path>', 'path to the audit log')
    .requiredOption('--config <path>', 'path to the config to check against')
    .option('--from <timestamp>', 'only entries from this time on, in milliseconds since 1970')
    .option('--to <timestamp>', 'only entries up to this time, in milliseconds since 1970')
    .option('--kind <kind>', 'only transfer, swap or contract_call')
    .option('--chain <chain>', 'only this chain')
    .option('--only-changed', 'with --json: only list entries that changed')
    .option('--json', 'print JSON')
    .action(command(async (opts: ReplayFlags) => {
      const { policy } = await readConfig(opts.config)
      const result = await replayAuditLog(createFileAuditLog(resolve(opts.auditLog)), policy, {
        ...(opts.from !== undefined ? { from: parseTimestamp('--from', opts.from) } : {}),
        ...(opts.to !== undefined ? { to: parseTimestamp('--to', opts.to) } : {}),
        ...(opts.kind !== undefined ? { actionKind: parseKind(opts.kind) } : {}),
        ...(opts.chain !== undefined ? { chain: parseChain(opts.chain) } : {}),
        ...(opts.onlyChanged === true ? { onlyChanged: true } : {}),
      })
      if (opts.json === true) {
        console.log(JSON.stringify(result, bigintReplacer, 2))
      } else {
        console.log(summaryText(result.summary))
        if (result.summary.skipped > 0) console.log(`Skipped, nothing recorded: ${result.summary.skipped}`)
        for (const e of result.entries.filter(e => e.changed)) {
          console.log(changeText({ ...e, before: e.originalEvaluation, after: e.replayEvaluation, checks: e.changedChecks.map(c => c.checkName) }))
          console.log(`  Recorded: ${new Date(e.timestamp).toISOString()}`)
        }
      }
      return result.summary.newlyRejected > 0 ? 1 : 0
    }))
