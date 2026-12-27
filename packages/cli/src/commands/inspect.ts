import { createPolicyVersion, serializeWithBigInt } from '@txfence/core'
import { getTransactionReceipt } from '@txfence/evm'
import { Command } from 'commander'
import { parseChain } from '../action-options.js'
import { amountText } from '../format.js'
import { command, DEFAULT_CONFIG, readConfig } from '../run.js'

export const makeReceiptCommand = (): Command =>
  new Command('receipt')
    .description('Look up a transaction by its hash')
    .option('--config <path>', 'path to the config', DEFAULT_CONFIG)
    .requiredOption('--hash <hash>', 'transaction hash')
    .requiredOption('--chain <chain>', 'chain it was sent on')
    .option('--rpc <url>', 'RPC endpoint to ask instead of the configured one')
    .action(command(async (opts: { config: string; hash: string; chain: string; rpc?: string }) => {
      const chain = parseChain(opts.chain)
      if (!/^0x[0-9a-fA-F]{64}$/.test(opts.hash)) throw new Error('--hash must be 0x followed by 64 hex characters')
      const rpcUrl = opts.rpc ?? (await readConfig(opts.config)).rpcUrls[chain]
      if (rpcUrl === undefined) throw new Error(`no rpcUrl is configured for ${chain}`)
      const receipt = await getTransactionReceipt(chain, rpcUrl, opts.hash as `0x${string}`)
      console.log([
        `Transaction: ${receipt.txHash}`,
        `Chain:       ${chain}`,
        `Status:      ${receipt.status}`,
        `Block:       ${receipt.blockNumber}`,
        `Gas used:    ${receipt.gasUsed}`,
      ].join('\n'))
      return 0
    }))

export const makePolicySnapshotCommand = (): Command =>
  new Command('policy-snapshot')
    .description('Print the version ID of the configured policy. The same policy always has the same ID')
    .option('--config <path>', 'path to the config', DEFAULT_CONFIG)
    .option('--label <label>', 'name for this version')
    .option('--author <author>', 'who made this version')
    .option('--json', 'print JSON')
    .action(command(async (opts: { config: string; label?: string; author?: string; json?: boolean }) => {
      const { policy } = await readConfig(opts.config)
      const version = createPolicyVersion(policy, {
        ...(opts.label !== undefined ? { label: opts.label } : {}),
        ...(opts.author !== undefined ? { author: opts.author } : {}),
      })
      if (opts.json === true) {
        console.log(JSON.stringify(JSON.parse(serializeWithBigInt(version)), null, 2))
        return 0
      }
      console.log([
        `ID:                ${version.id}`,
        ...(version.label !== undefined ? [`Label:             ${version.label}`] : []),
        ...(version.author !== undefined ? [`Author:            ${version.author}`] : []),
        `Created:           ${new Date(version.createdAt).toISOString()}`,
        `Chains:            ${policy.chains.join(', ')}`,
        `Limits:            ${policy.maxSpendPerTx.map(amountText).join(', ') || 'none'}`,
        `Approval above:    ${policy.humanApprovalThreshold.map(amountText).join(', ') || 'always'}`,
        `Allowed contracts: ${policy.allowedContracts.length}`,
      ].join('\n'))
      return 0
    }))
