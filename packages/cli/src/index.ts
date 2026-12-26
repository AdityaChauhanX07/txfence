#!/usr/bin/env node

import { Command } from 'commander'
import { makeCheckPolicyCommand, makeDryRunCommand, makeSimulateCommand, makeSubmitCommand } from './commands/action.js'
import { makeDiffCommand, makeReplayCommand } from './commands/compare.js'
import { makeInitCommand } from './commands/init.js'
import { makePolicySnapshotCommand, makeReceiptCommand } from './commands/inspect.js'
import { makeIntentCommand } from './commands/intent.js'
import { packageVersion } from './version.js'

await new Command()
  .name('txfence')
  .description('Checks transactions against a policy before an agent sends them')
  .version(packageVersion)
  .addCommand(makeInitCommand())
  .addCommand(makeCheckPolicyCommand())
  .addCommand(makeSimulateCommand())
  .addCommand(makeDryRunCommand())
  .addCommand(makeSubmitCommand())
  .addCommand(makeIntentCommand())
  .addCommand(makeReceiptCommand())
  .addCommand(makeDiffCommand())
  .addCommand(makeReplayCommand())
  .addCommand(makePolicySnapshotCommand())
  .parseAsync(process.argv)
