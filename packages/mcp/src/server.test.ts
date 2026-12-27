import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMemoryCapLockProvider, token, tokenAmount } from '@txfence/core'
import type { Policy } from '@txfence/core'
import { createEvmAdapter, privateKeySigner } from '@txfence/evm'
import { createMemoryAuditLog } from '@txfence/audit'
import { describe, expect, it } from 'vitest'
import { createConfiguredAgent } from './agent.js'
import type { TxfenceConfig } from './config.js'
import { parseActions, parseIntent } from './schemas.js'
import { createServer } from './server.js'

const FRIEND = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const USDC = token('USDC', 'ethereum')

const policy: Policy = {
  chains: ['ethereum'],
  tokens: [USDC],
  maxSpendPerTx: [tokenAmount('1000', USDC)],
  humanApprovalThreshold: [tokenAmount('100', USDC)],
  humanApprovalTimeoutMs: 1000,
  allowedContracts: [],
  allowedRecipients: [{ address: FRIEND, chain: 'ethereum' }],
  requireSimulation: true,
  gasBufferMultiplier: 1.2,
  capLockMode: 'per-agent',
}

const config = (overrides: Partial<TxfenceConfig> = {}): TxfenceConfig => ({
  policy,
  adapters: { ethereum: createEvmAdapter() },
  rpcUrls: { ethereum: 'http://127.0.0.1:9' },
  // Published test key of anvil.
  signer: privateKeySigner('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'),
  ...overrides,
})

const transfer = (amount: string, extra: object = {}) => ({
  kind: 'transfer', chain: 'ethereum', token: { token: 'USDC', amount, decimals: 6 }, to: FRIEND, ...extra,
})

async function connect(overrides: Partial<TxfenceConfig> = {}) {
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '1' })
  await Promise.all([createServer(config(overrides)).connect(a), client.connect(b)])
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args })
    const [content] = result.content as Array<{ text: string }>
    return { isError: result.isError === true, text: content?.text ?? '' }
  }
  return { client, call }
}

describe('MCP tools', () => {
  it('lists the tools, and none of them can approve or change the setup', async () => {
    const { client } = await connect()
    const { tools } = await client.listTools()
    expect(tools.map(t => t.name).sort()).toEqual([
      'txfence_check_policy', 'txfence_diff_policies', 'txfence_execute_intent', 'txfence_explain_rejection',
      'txfence_get_receipt', 'txfence_replay_audit_log', 'txfence_simulate', 'txfence_submit',
      'txfence_validate_config', 'txfence_validate_intent',
    ])
    const inputsOf = (name: string) => Object.keys(tools.find(t => t.name === name)?.inputSchema.properties ?? {})
    expect(inputsOf('txfence_submit')).toEqual(['action', 'dryRun'])
    expect(inputsOf('txfence_execute_intent')).toEqual(['intent', 'dryRun'])
    expect(inputsOf('txfence_simulate')).toEqual(['action'])
    expect(inputsOf('txfence_get_receipt')).toEqual(['txHash', 'chain'])
  })

  it('refuses a policy, an endpoint or any unknown field from the caller', async () => {
    const { call } = await connect()
    for (const extra of [{ policyOverrides: { maxSpendPerTx: [] } }, { policy }, { rpcUrl: 'http://evil.test' }]) {
      const plain = JSON.parse(JSON.stringify(extra, (_k, v: unknown) => typeof v === 'bigint' ? v.toString() : v)) as object
      const result = await call('txfence_submit', { action: transfer('1'), dryRun: false, ...plain })
      expect(result.isError).toBe(true)
      expect(result.text).toContain(Object.keys(extra)[0])
    }
    expect((await call('txfence_submit', { action: transfer('1', { from: 'x' }) })).isError).toBe(true)
  })

  it('checks an action against the configured policy and explains the refusal', async () => {
    const { call } = await connect()
    expect(JSON.parse((await call('txfence_check_policy', { action: transfer('100000000') })).text)).toMatchObject({ passed: true, stage: 'declared' })
    const refused = JSON.parse((await call('txfence_check_policy', { action: transfer('2000000000') })).text) as { message: string }
    expect(refused).toMatchObject({ passed: false, rejectionReason: 'spend_exceeds_cap' })
    expect(refused.message).toBe('2000 USDC is more than the limit of 1000 USDC per transaction. Spend less or raise "maxSpendPerTx" in the policy')
    const explained = await call('txfence_explain_rejection', { rejectionReason: 'spend_exceeds_cap', action: transfer('2000000000') })
    expect(explained.text).toContain('1000 USDC')
    expect((await call('txfence_explain_rejection', { rejectionReason: 'nonsense', action: transfer('1') })).isError).toBe(true)
  })

  it('starts without a wallet, and then neither simulates nor sends', async () => {
    const { call } = await connect({ signer: undefined })
    expect((await call('txfence_check_policy', { action: transfer('1') })).isError).toBe(false)
    for (const name of ['txfence_simulate', 'txfence_submit']) {
      const result = await call(name, { action: transfer('1') })
      expect(result.isError).toBe(true)
      expect(result.text).toContain('no wallet is configured')
    }
  })

  it('does not start when the policy asks for a protection that is not configured', () => {
    expect(() => createServer(config({ policy: { ...policy, capLocks: [{ capId: 'day', absoluteCap: { token: 'USDC', maxAmount: 1n } }] } })))
      .toThrow('no capLockProvider is given')
  })

  it('replays only the configured audit log', async () => {
    const { call } = await connect()
    expect((await call('txfence_replay_audit_log', { auditLogPath: '/etc/passwd' })).isError).toBe(true)
    expect((await call('txfence_replay_audit_log', {})).text).toContain('no auditLog is configured')

    const auditLog = createMemoryAuditLog()
    const withLog = await connect({ auditLog })
    await withLog.call('txfence_submit', { action: transfer('2000000000'), dryRun: false })
    expect(await auditLog.query()).toMatchObject([{ outcome: { status: 'policy_rejected', reason: 'spend_exceeds_cap' } }])
    expect(JSON.parse((await withLog.call('txfence_replay_audit_log', {})).text)).toMatchObject({ summary: { total: 1, changed: 0 } })
  })

  it('compares a proposed policy with the configured one', async () => {
    const { call } = await connect()
    const proposedPolicy = {
      ...policy,
      maxSpendPerTx: [{ token: 'USDC', amount: '5', decimals: 6 }],
      humanApprovalThreshold: [{ token: 'USDC', amount: '1', decimals: 6 }],
    }
    const diff = JSON.parse((await call('txfence_diff_policies', { proposedPolicy, actions: [transfer('6')] })).text) as object
    expect(diff).toMatchObject({ summary: { newlyRejected: 1 } })
    expect(JSON.parse((await call('txfence_validate_config', { proposedPolicy })).text)).toMatchObject({ valid: true })
  })
})

describe('createConfiguredAgent', () => {
  it('refuses a single submission when caps or rules would be forgotten afterwards', () => {
    const caps = [{ capId: 'day', absoluteCap: { token: 'USDC', maxAmount: 1n } }]
    const capped = config({ policy: { ...policy, capLocks: caps }, capLockProvider: createMemoryCapLockProvider(caps) })
    expect(() => createConfiguredAgent(capped, { oneShot: true })).toThrow('capLocks')
    expect(createConfiguredAgent(capped).policy.capLocks).toHaveLength(1)
  })
})

describe('intents and actions from JSON', () => {
  it('turns amounts into bigint, but leaves the arguments of a call alone', () => {
    const lookalike = { token: 'a', amount: '1', decimals: 1 }
    const call = { kind: 'contract_call', chain: 'base', contract: FRIEND, method: 'f((string,uint256,uint8))', args: [lookalike] }
    expect(parseActions([transfer('5'), call])).toEqual([transfer('5', { token: { token: 'USDC', amount: 5n, decimals: 6 } }), call])
    const intent = parseIntent({
      id: 'i', steps: [{ id: 'a', action: transfer('5') }],
      intentPolicy: { maxTotalGrossSpend: { token: 'USDC', amount: '7', decimals: 6 } },
    })
    expect(intent.intentPolicy?.maxTotalGrossSpend?.amount).toBe(7n)
  })

  it('names what is wrong', () => {
    expect(() => parseActions([transfer('1.5')])).toThrow(/0\.token\.amount: must be a whole number/)
    expect(() => parseIntent({ id: 'i', steps: [], extra: 1 })).toThrow('the intent is not valid')
  })
})
