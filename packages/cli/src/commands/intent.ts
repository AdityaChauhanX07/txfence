import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { bigintReplacer, evaluateIntent } from '@txfence/core'
import type { Intent, IntentEvaluationResult } from '@txfence/core'
import { createConfiguredAgent, parseIntent } from '@txfence/mcp'
import { Command } from 'commander'
import { exitCodeOf, formatIntentResult } from '../format.js'
import { command, DEFAULT_CONFIG, readConfig } from '../run.js'

type Options = { config: string; intent: string; json?: boolean; execute?: boolean; dryRun?: boolean }

const readIntent = (path: string): Intent => parseIntent(JSON.parse(readFileSync(resolve(path), 'utf-8')))

const evaluationText = (evaluation: IntentEvaluationResult): string => [
  `Intent ${evaluation.intentId}: ${evaluation.passed ? 'PASSED' : 'REJECTED'}`,
  ...(evaluation.rejectionReason !== undefined ? [`Reason: ${evaluation.rejectionReason}`] : []),
  ...evaluation.stepEvaluations
    .filter(s => !s.evaluation.passed)
    .map(s => `  x ${s.stepId}: ${s.evaluation.message ?? s.evaluation.rejectionReason ?? 'refused by the policy'}`),
  `Order: ${evaluation.executionPlan.join(' -> ') || 'none'}`,
  'Only what the steps say was checked. Each step is measured before it is sent.',
].join('\n')

async function check(opts: Options): Promise<number> {
  const { policy } = await readConfig(opts.config)
  const evaluation = evaluateIntent(readIntent(opts.intent), policy)
  console.log(opts.json === true ? JSON.stringify(evaluation, bigintReplacer, 2) : evaluationText(evaluation))
  return evaluation.passed ? 0 : 1
}

const subcommand = (name: string, description: string): Command =>
  new Command(name)
    .description(description)
    .option('--config <path>', 'path to the config', DEFAULT_CONFIG)
    .requiredOption('--intent <path>', 'JSON file with the intent')
    .option('--json', 'print JSON')

export const makeIntentCommand = (): Command =>
  new Command('intent')
    .description('Several actions that belong together, run in order')
    .addCommand(subcommand('validate', 'Check the steps, their order and the policy').action(command(check)))
    .addCommand(
      subcommand('submit', 'Check the steps and, with --execute, send them one after another. Without it nothing is sent')
        .option('--execute', 'sign and send. Needs a wallet in the config')
        .option('--dry-run', 'only check (default)')
        .action(command(async (opts: Options) => {
          if (opts.execute === true && opts.dryRun === true) throw new Error('use either --execute or --dry-run')
          if (opts.execute !== true) return check(opts)
          const agent = createConfiguredAgent(await readConfig(opts.config), { oneShot: true })
          const result = await agent.executeIntent(readIntent(opts.intent))
          console.log(opts.json === true ? JSON.stringify(result, bigintReplacer, 2) : formatIntentResult(result))
          return exitCodeOf(result.status)
        })),
    )
