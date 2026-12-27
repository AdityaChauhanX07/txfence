import { existsSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Command } from 'commander'
import { command } from '../run.js'

const TEMPLATE = `import { maxSpend, token } from '@txfence/core'
import { createEvmAdapter, createEvmMetadataVerifier } from '@txfence/evm'
import { defineConfig, envOptional, signerFromEnv } from '@txfence/mcp'

// The endpoint has to support eth_simulateV1. The default is a local copy of the chain:
// anvil --fork-url <an Ethereum endpoint>
const rpcUrls = {
  ethereum: envOptional('ETHEREUM_RPC_URL') ?? 'http://127.0.0.1:8545',
}

export default defineConfig({
  policy: {
    chains: ['ethereum'],

    // Every token the agent may touch. Anything else is refused.
    tokens: [token('USDC', 'ethereum'), token('ETH', 'ethereum')],

    // The most one transaction may spend. A token without a limit cannot be spent.
    maxSpendPerTx: [
      maxSpend('1000', 'USDC', 'ethereum'),
      maxSpend('0.1', 'ETH', 'ethereum'),
    ],

    // Above this a person has to approve. Without an approvalProvider (see the
    // documentation) everything above it is refused.
    humanApprovalThreshold: [
      maxSpend('100', 'USDC', 'ethereum'),
      maxSpend('0.01', 'ETH', 'ethereum'),
    ],
    humanApprovalTimeoutMs: 300_000,

    // Who may receive transfers and token allowances. Nobody, until you add them.
    allowedRecipients: [
      // { address: '0x...', chain: 'ethereum' },
    ],

    // Contracts the agent may call, for example the router for swaps. Through each of
    // them the agent can lose up to its limits and caps, so set capLocks as well (see
    // the documentation). bytecodeHash and ownerAddress pin what is deployed there.
    allowedContracts: [
      // { address: '0x...', chain: 'ethereum' },
    ],

    // Every transaction is simulated and measured before it is signed.
    requireSimulation: true,
    // If the last check is older than this when the transaction is signed, it is repeated.
    simulationStalenessMs: 60_000,
    // Gas limit as a multiple of the estimate.
    gasBufferMultiplier: 1.2,
    capLockMode: 'per-agent',
  },

  rpcUrls,
  adapters: { ethereum: createEvmAdapter() },
  metadataVerifier: createEvmMetadataVerifier(rpcUrls),

  // The private key is read from the environment, never from this file. Use a wallet
  // that holds only what you can afford to lose.
  signer: signerFromEnv('AGENT_PRIVATE_KEY'),
})
`

export const makeInitCommand = (): Command =>
  new Command('init')
    .description('Create a txfence.config.ts in this folder')
    .option('--force', 'overwrite an existing config')
    .action(command((opts: { force?: boolean }) => {
      const path = resolve('./txfence.config.ts')
      if (existsSync(path) && opts.force !== true) {
        throw new Error('txfence.config.ts already exists. Use --force to overwrite it')
      }
      writeFileSync(path, TEMPLATE, 'utf-8')
      console.log([
        'Created txfence.config.ts',
        '',
        'Next steps:',
        '  1. Check it: npx @txfence/cli check-policy',
        '  2. Add who may receive money to policy.allowedRecipients',
        '  3. Check an action, with your own address after --to:',
        '     npx @txfence/cli check-policy --kind transfer --chain ethereum --token USDC --amount 25 --to 0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
        '  4. Set AGENT_PRIVATE_KEY and ETHEREUM_RPC_URL in your shell, then run the last command with dry-run instead of check-policy',
      ].join('\n'))
      return 0
    }))
