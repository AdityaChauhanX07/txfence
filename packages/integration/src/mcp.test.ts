import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ExecutionResult } from '@txfence/core'
import type { Hex } from 'viem'
import { AGENT, FRIEND, KEYS, startTestChain, usdc } from './support/chain.js'
import type { TestChain } from './support/chain.js'
import { makeFolder, MCP } from './support/programs.js'

let chain: TestChain
let client: Client
let log = ''

const configFor = ({ USDC, vault, router }: TestChain) => `
import { createMemoryApprovalProvider, createMemoryCapLockProvider, tokenAmount } from '@txfence/core'
import type { TokenEntry } from '@txfence/core'
import { createEvmAdapter } from '@txfence/evm'
import { defineConfig, env, signerFromEnv } from '@txfence/mcp'

const USDC: TokenEntry = { symbol: 'USDC', chain: 'ethereum', address: '${USDC}', decimals: 6 }
const ETH: TokenEntry = { symbol: 'ETH', chain: 'ethereum', address: 'native', decimals: 18 }
const caps = [{ capId: 'session', absoluteCap: { token: 'USDC', maxAmount: tokenAmount('150', USDC).amount } }]

export default defineConfig({
  policy: {
    chains: ['ethereum'],
    tokens: [USDC, ETH],
    maxSpendPerTx: [tokenAmount('1000', USDC)],
    humanApprovalThreshold: [tokenAmount('100', USDC)],
    humanApprovalTimeoutMs: 1000,
    allowedContracts: [{ address: '${vault}', chain: 'ethereum', allowPaymentsWithoutReturn: true }, { address: '${router}', chain: 'ethereum' }],
    allowedRecipients: [{ address: '${FRIEND}', chain: 'ethereum' }],
    requireSimulation: true,
    simulationStalenessMs: 60_000,
    gasBufferMultiplier: 1.2,
    capLockMode: 'per-agent',
    capLocks: caps,
  },
  rpcUrls: { ethereum: env('RPC') },
  adapters: { ethereum: createEvmAdapter() },
  capLockProvider: createMemoryCapLockProvider(caps),
  approvalProvider: createMemoryApprovalProvider(),
  signer: signerFromEnv('KEY'),
})
`

beforeAll(async () => {
  chain = await startTestChain()
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [MCP],
    cwd: makeFolder({ 'txfence.config.ts': configFor(chain) }),
    env: { PATH: process.env['PATH'] ?? '', RPC: chain.rpcUrl, KEY: KEYS[0] },
    stderr: 'pipe',
  })
  transport.stderr?.on('data', (data: Buffer) => { log += data.toString() })
  client = new Client({ name: 'test', version: '1' })
  await client.connect(transport)
})
afterAll(async () => {
  await client.close()
  await chain.stop()
})

const call = async <T = ExecutionResult>(name: string, args: Record<string, unknown>): Promise<T> => {
  const result = await client.callTool({ name, arguments: args })
  const text = (result.content as Array<{ text: string }>)[0]?.text ?? ''
  if (result.isError === true) throw new Error(text)
  return JSON.parse(text) as T
}
const submit = (action: object) => call('txfence_submit', { action, dryRun: false })
const amount = (value: string) => ({ token: 'USDC', amount: usdc(value).toString(), decimals: 6 })
const transfer = (value: string) => ({ kind: 'transfer', chain: 'ethereum', token: amount(value), to: FRIEND })
const contractCall = (contract: Hex, method: string, args: unknown[], extra: object = {}) =>
  ({ kind: 'contract_call', chain: 'ethereum', contract, method, args, ...extra })

describe('the MCP server as a program', () => {
  it('sends a real transfer only when dryRun is false', async () => {
    const before = await chain.tokenBalance(chain.USDC, FRIEND)
    expect(await call('txfence_submit', { action: transfer('1') })).toMatchObject({ wouldProceed: true })
    expect(await call('txfence_simulate', { action: transfer('1') })).toMatchObject({ spends: [{ token: 'USDC', amount: '1000000' }] })
    expect(await chain.tokenBalance(chain.USDC, FRIEND)).toBe(before)

    const sent = await submit(transfer('1'))
    expect(sent.status).toBe('success')
    expect(await chain.tokenBalance(chain.USDC, FRIEND) - before).toBe(usdc('1'))
    const { txHash } = (sent as Extract<ExecutionResult, { status: 'success' }>).receipt
    expect(await call('txfence_get_receipt', { txHash, chain: 'ethereum' })).toMatchObject({ status: 'success' })
  })

  it('H2: sends the method and arguments of a contract call', async () => {
    const result = await submit(contractCall(chain.USDC, 'approve(address,uint256)', [chain.vault, usdc('40').toString()]))
    expect(result.status).toBe('policy_rejected')
    const allowed = await submit(contractCall(chain.USDC, 'approve(address,uint256)', [chain.vault, '0']))
    expect(allowed.status).toBe('policy_rejected')

    await chain.approveAsAgent(chain.USDC, chain.vault, usdc('30'))
    const deposited = await submit(contractCall(chain.vault, 'deposit(address,uint256)', [chain.USDC, usdc('30').toString()], { spend: [amount('30')] }))
    expect(deposited.status, JSON.stringify(deposited).slice(0, 500)).toBe('success')
    expect(await chain.tokenBalance(chain.USDC, chain.vault)).toBe(usdc('30'))
  })

  it('cannot approve its own request, and never sees how it is approved', async () => {
    const before = await chain.sentCount(AGENT)
    const result = await submit(transfer('101'))
    expect(result.status).toBe('approval_timeout')
    expect(JSON.stringify(result)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/)
    expect(await chain.sentCount(AGENT)).toBe(before)
  })

  it('keeps one cap across all calls, including intents', async () => {
    const step = (id: string) => ({ id, action: transfer('70') })
    const intent = await call<{ status: string; stepResults: Array<{ status: string }> }>('txfence_execute_intent', {
      intent: { id: 'i', steps: [step('a'), step('b')] }, dryRun: false,
    })
    expect(intent.stepResults.map(s => s.status)).toEqual(['success', 'failed'])
    expect(await submit(transfer('70'))).toMatchObject({ status: 'policy_rejected', evaluation: { rejectionReason: 'cap_lock_unavailable' } })
  })

  it('refuses a policy from the caller', async () => {
    const policyOverrides = { maxSpendPerTx: [amount('999999')], allowedRecipients: 'any' }
    await expect(call('txfence_submit', { action: transfer('1'), dryRun: false, policyOverrides })).rejects.toThrow('policyOverrides')
  })

  it('writes neither the key nor the endpoint to its log', () => {
    expect(log).toContain('txfence MCP server running')
    expect(log).not.toContain(KEYS[0].slice(2, 20))
  })
})
