import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { baseSepolia, sepolia } from 'viem/chains'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAgent, maxSpend, token, tokenAmount } from '@txfence/core'
import { createEvmAdapter, privateKeySigner } from '@txfence/evm'
import type { Hex } from 'viem'
import { AGENT, FRIEND, KEYS, eth, startTestChain, usdc } from './support/chain.js'
import type { TestChain } from './support/chain.js'
import { expectRejected, expectStatus } from './support/agent.js'
import { makeFolder, txfence } from './support/programs.js'

// Local copies that carry the chain id and the USDC address of each test network.
describe.each([['sepolia', sepolia], ['base-sepolia', baseSepolia]] as const)('%s', (name, network) => {
  let chain: TestChain
  const USDC = token('USDC', name)
  const ETH = token('ETH', name)
  beforeAll(async () => {
    chain = await startTestChain(network)
    await chain.placeToken(USDC.address as Hex, USDC.decimals)
    await chain.write('TestToken', USDC.address as Hex, 'mint', [AGENT, usdc('100')])
  })
  afterAll(() => chain.stop())

  const agentAt = (rpcUrl: string) => createAgent({
    policy: {
      chains: [name],
      tokens: [USDC, ETH],
      maxSpendPerTx: [maxSpend('50', 'USDC', name), maxSpend('0.1', 'ETH', name)],
      humanApprovalThreshold: [maxSpend('50', 'USDC', name), maxSpend('0.1', 'ETH', name)],
      humanApprovalTimeoutMs: 1000,
      allowedContracts: [],
      allowedRecipients: [{ address: FRIEND, chain: name }],
      requireSimulation: true,
      gasBufferMultiplier: 1.2,
      capLockMode: 'per-agent',
    },
    adapters: { [name]: createEvmAdapter() },
    rpcUrls: { [name]: rpcUrl },
    signer: privateKeySigner(KEYS[0]),
  })

  it('sends the test token and the native coin', async () => {
    const agent = agentAt(chain.rpcUrl)
    const coins = await chain.ethBalance(FRIEND)
    expectStatus(await agent.submit({ kind: 'transfer', chain: name, token: tokenAmount('25', USDC), to: FRIEND }), 'success')
    expectStatus(await agent.submit({ kind: 'transfer', chain: name, token: tokenAmount('0.05', ETH), to: FRIEND }), 'success')
    expect(await chain.tokenBalance(USDC.address as Hex, FRIEND)).toBe(usdc('25'))
    expect(await chain.ethBalance(FRIEND) - coins).toBe(eth('0.05'))
  })

  // As the guide says it, with one recipient added.
  it('works on the command line', async () => {
    const folder = makeFolder()
    await txfence(folder, ['init'])
    const file = join(folder, 'txfence.config.ts')
    // A name with a hyphen needs quotes where it is a key.
    const config = readFileSync(file, 'utf8').replaceAll('ethereum:', `'${name}':`).replaceAll('ethereum', name)
    writeFileSync(file, config.replace("// { address: '0x...'", `{ address: '${FRIEND}'`))

    const before = await chain.tokenBalance(USDC.address as Hex, FRIEND)
    const action = ['--kind', 'transfer', '--chain', name, '--token', 'USDC', '--amount', '5', '--to', FRIEND]
    const { code, output } = await txfence(folder, ['submit', '--execute', ...action], { ETHEREUM_RPC_URL: chain.rpcUrl, AGENT_PRIVATE_KEY: KEYS[0] })
    expect(output).toContain('5 USDC')
    expect(code).toBe(0)
    expect(await chain.tokenBalance(USDC.address as Hex, FRIEND) - before).toBe(usdc('5'))
  })

  it('refuses an endpoint of another network', async () => {
    const other = await startTestChain()
    try {
      const result = await agentAt(other.rpcUrl).submit({ kind: 'transfer', chain: name, token: tokenAmount('1', USDC), to: FRIEND })
      expectRejected(result, 'chain_id_mismatch')
    } finally {
      await other.stop()
    }
  })
})
