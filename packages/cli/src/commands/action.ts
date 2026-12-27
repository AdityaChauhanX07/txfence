import { evaluateDeclared, validateConfig } from '@txfence/core'
import { createConfiguredAgent } from '@txfence/mcp'
import type { TxfenceConfig } from '@txfence/mcp'
import { Command } from 'commander'
import { addActionOptions, buildActionFromOptions } from '../action-options.js'
import type { ActionOptions } from '../action-options.js'
import { commandLine, describeAction, exitCodeOf, formatDryRun, formatExecutionResult, formatPolicyEvaluation, formatSimulationResult } from '../format.js'
import { command, DEFAULT_CONFIG, readConfig } from '../run.js'

type Options = ActionOptions & { config: string }

const withConfig = (name: string, description: string): Command =>
  addActionOptions(new Command(name).description(description).option('--config <path>', 'path to the config', DEFAULT_CONFIG))

export const makeCheckPolicyCommand = (): Command =>
  withConfig('check-policy', 'Check the config and, if you describe an action, check it against the policy. Needs no wallet and no RPC endpoint')
    .action(command(async (opts: Options) => {
      const { policy } = await readConfig(opts.config)
      for (const { field, message } of validateConfig(policy).warnings) console.warn(`[WARN] policy.${field}: ${message}`)
      console.log('Config: VALID')
      if (opts.kind === undefined) {
        const described = (Object.keys(opts) as Array<keyof Options>).filter(key => key !== 'config')
        if (described.length > 0) throw new Error('--kind is needed to check an action: transfer, swap or contract_call')
        return 0
      }

      const action = buildActionFromOptions(opts, policy)
      const evaluation = evaluateDeclared({ action, policy })
      console.log(`\nAction: ${describeAction(action)}\n${formatPolicyEvaluation(evaluation)}`)
      console.log(`\nOnly what the action says was checked. This also measures what it really does:\n${commandLine('dry-run', ...process.argv.slice(3))}`)
      return evaluation.passed ? 0 : 1
    }))

async function dryRun(config: TxfenceConfig, opts: Options): Promise<number> {
  const result = await createConfiguredAgent(config).dryRun(buildActionFromOptions(opts, config.policy))
  console.log(formatDryRun(result))
  return result.wouldProceed ? 0 : 1
}

export const makeDryRunCommand = (): Command =>
  withConfig('dry-run', 'Run every check, including a simulation of the real transaction, without sending it')
    .action(command(async (opts: Options) => dryRun(await readConfig(opts.config), opts)))

export const makeSimulateCommand = (): Command =>
  withConfig('simulate', 'Show only the simulation of an action, without sending it')
    .action(command(async (opts: Options) => {
      const config = await readConfig(opts.config)
      const result = await createConfiguredAgent(config).dryRun(buildActionFromOptions(opts, config.policy))
      console.log(result.simulation !== undefined ? formatSimulationResult(result.simulation) : formatPolicyEvaluation(result.evaluation))
      return result.simulation?.success === true ? 0 : 1
    }))

export const makeSubmitCommand = (): Command =>
  withConfig('submit', 'Run every check and, with --execute, sign and send the transaction. Without it this is a dry run')
    .option('--execute', 'sign and send. Needs a wallet in the config')
    .option('--dry-run', 'only check (default)')
    .action(command(async (opts: Options & { execute?: boolean; dryRun?: boolean }) => {
      if (opts.execute === true && opts.dryRun === true) throw new Error('use either --execute or --dry-run')
      const config = await readConfig(opts.config)
      if (opts.execute !== true) return dryRun(config, opts)

      const action = buildActionFromOptions(opts, config.policy)
      const result = await createConfiguredAgent(config, { oneShot: true }).submit(action)
      console.log(formatExecutionResult(result, opts.config))
      return exitCodeOf(result.status)
    }))
