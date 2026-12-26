import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { token } from '@txfence/core'
import type { Hex } from 'viem'
import { AGENT, ATTACKER, FRIEND, KEYS, startTestChain, usdc } from './support/chain.js'
import type { TestChain } from './support/chain.js'
import { makeFolder, txfence } from './support/programs.js'

// The config of "txfence init" names the real USDC contract. A test token is placed
// at that address on the local chain.
const USDC = token('USDC', 'ethereum').address as Hex

let chain: TestChain
beforeAll(async () => {
  chain = await startTestChain()
  await chain.placeToken(USDC, 6)
  await chain.write('TestToken', USDC, 'mint', [AGENT, usdc('5000')])
})
afterAll(() => chain.stop())

const transfer = (amount: string, to: string = FRIEND) =>
  ['--kind', 'transfer', '--chain', 'ethereum', '--token', 'USDC', '--amount', amount, '--to', to]

describe('txfence init', () => {
  const folder = makeFolder()
  const file = join(folder, 'txfence.config.ts')
  const wallet = () => ({ ETHEREUM_RPC_URL: chain.rpcUrl, AGENT_PRIVATE_KEY: KEYS[0] })

  it('creates a config that check-policy accepts without any further setup', async () => {
    const init = await txfence(folder, ['init'])
    expect(init.output).toContain('Created txfence.config.ts')
    const check = await txfence(folder, ['check-policy'])
    expect(check).toMatchObject({ code: 0 })
    expect(check.output).toContain('Config: VALID')
    expect(check.output).not.toContain('WARN')
    expect((await txfence(folder, ['init'])).code).toBe(1)
  })

  it('sends nothing to anybody until a recipient is added', async () => {
    const before = await txfence(folder, ['check-policy', ...transfer('25')])
    expect(before.code).toBe(1)
    expect(before.output).toContain(`${FRIEND} may not receive funds on ethereum. Add it to "allowedRecipients"`)

    const config = readFileSync(file, 'utf8')
    const edited = config.replace("allowedRecipients: [\n      // { address: '0x...'", `allowedRecipients: [\n      { address: '${FRIEND}'`)
    expect(edited).not.toBe(config)
    writeFileSync(file, edited)
    const after = await txfence(folder, ['check-policy', ...transfer('25')])
    expect(after.code).toBe(0)
    expect(after.output).toContain('transfer 25 USDC')
    expect(after.output).toContain('Policy: PASSED')
  })

  it('needs a wallet to simulate', async () => {
    const result = await txfence(folder, ['dry-run', ...transfer('25')])
    expect(result.code).toBe(1)
    expect(result.output).toContain('no wallet is configured')
  })

  it('checks and then sends 25 USDC', async () => {
    const friendBefore = await chain.tokenBalance(USDC, FRIEND)
    const dryRuns = ['dry-run', 'submit'].map(command => txfence(folder, [command, ...transfer('25')], wallet()))
    for (const dry of await Promise.all(dryRuns)) {
      expect(dry.output).toContain('Would be sent now: YES')
      expect(dry.output).toContain('Leaves the wallet: 25 USDC')
      expect(dry.code).toBe(0)
    }
    expect(await chain.tokenBalance(USDC, FRIEND)).toBe(friendBefore)

    const sent = await txfence(folder, ['submit', '--execute', ...transfer('25')], wallet())
    expect(sent.output).toContain('Transaction: SUCCESS')
    expect(sent.code).toBe(0)
    expect(await chain.tokenBalance(USDC, FRIEND) - friendBefore).toBe(usdc('25'))

    const hash = /Hash:\s+(0x[0-9a-f]{64})/.exec(sent.output)?.[1] ?? ''
    const receipt = await txfence(folder, ['receipt', '--chain', 'ethereum', '--hash', hash], wallet())
    expect(receipt.output).toContain('Status:      success')
  })

  it('refuses what the policy does not allow, and never prints the key', async () => {
    const outputs = await Promise.all([
      txfence(folder, ['submit', '--execute', ...transfer('1001')], wallet()),
      txfence(folder, ['submit', '--execute', ...transfer('101')], wallet()),
      txfence(folder, ['submit', '--execute', ...transfer('5', ATTACKER)], wallet()),
      txfence(folder, ['submit', '--execute', ...transfer('5')], { ...wallet(), ETHEREUM_RPC_URL: 'http://127.0.0.1:9/secret-api-key' }),
      txfence(folder, ['submit', '--execute', ...transfer('5')], { ...wallet(), AGENT_PRIVATE_KEY: `${KEYS[0]}00` }),
    ])
    expect(outputs.map(o => o.code)).toEqual([1, 1, 1, 1, 1])
    expect(outputs[0]?.output).toContain('1001 USDC is more than the limit of 1000 USDC')
    expect(outputs[1]?.output).toContain('approval')
    expect(outputs[2]?.output).toContain('may not receive funds')
    expect(outputs[4]?.output).toContain('"AGENT_PRIVATE_KEY"')
    for (const { output } of outputs) {
      expect(output).not.toContain(KEYS[0].slice(2, 20))
      expect(output).not.toContain('secret-api-key')
      expect(output).not.toMatch(/\n\s+at .*\.js/)
    }
  })

  it('does not pretend that caps in memory protect separate runs', async () => {
    const capped = join(folder, 'capped.config.ts')
    writeFileSync(capped, readFileSync(file, 'utf8')
      .replace("import { maxSpend, token } from '@txfence/core'", "import { createMemoryCapLockProvider, maxSpend, token } from '@txfence/core'\nconst caps = [{ capId: 'day', absoluteCap: { token: 'USDC', maxAmount: 30_000_000n } }]")
      .replace("capLockMode: 'per-agent',", "capLockMode: 'per-agent', capLocks: caps,")
      .replace('  rpcUrls,', '  rpcUrls, capLockProvider: createMemoryCapLockProvider(caps),'))
    const args = ['--config', capped, ...transfer('1')]
    expect((await txfence(folder, ['dry-run', ...args], wallet())).code).toBe(0)
    const sent = await txfence(folder, ['submit', '--execute', ...args], wallet())
    expect(sent.code).toBe(1)
    expect(sent.output).toContain('the policy uses capLocks')
  })

  it('runs an intent, and only with --execute', async () => {
    const step = (id: string, amount: string, dependsOn: string[] = []) => ({
      id, dependsOn, action: { kind: 'transfer', chain: 'ethereum', token: { token: 'USDC', amount, decimals: 6 }, to: FRIEND },
    })
    writeFileSync(join(folder, 'intent.json'), JSON.stringify({ id: 'two', steps: [step('a', '1000000'), step('b', '2000000', ['a'])] }))
    const before = await chain.tokenBalance(USDC, FRIEND)
    const dry = await txfence(folder, ['intent', 'submit', '--intent', 'intent.json', '--json'], wallet())
    expect(JSON.parse(dry.stdout)).toMatchObject({ passed: true, executionPlan: ['a', 'b'] })
    expect(await chain.tokenBalance(USDC, FRIEND)).toBe(before)

    const sent = await txfence(folder, ['intent', 'submit', '--intent', 'intent.json', '--execute'], wallet())
    expect(sent.output).toContain('COMPLETED')
    expect(await chain.tokenBalance(USDC, FRIEND) - before).toBe(3_000_000n)
  })

  it('compares policies and names their version', async () => {
    const stricter = join(folder, 'stricter.config.ts')
    writeFileSync(stricter, readFileSync(file, 'utf8').replace("maxSpend('1000', 'USDC'", "maxSpend('500', 'USDC'"))
    const diff = await txfence(folder, ['diff', '--config-a', 'txfence.config.ts', '--config-b', stricter, '--generate-actions'])
    expect(diff.code).toBe(1)
    expect(diff.output).toContain('[NEWLY REJECTED] transfer 1000 USDC')
    const snapshot = await txfence(folder, ['policy-snapshot', '--json'])
    expect(JSON.parse(snapshot.stdout)).toMatchObject({ id: expect.stringMatching(/^[0-9a-f]{64}$/) as string })
  })
})

describe.concurrent('a config with a mistake', () => {
  it.each([
    ['is missing', undefined, 'there is no config at'],
    ['does not compile', 'export default {', 'failed to load the txfence config'],
    ['needs a package that is not installed', "import '@txfence/nothing'\nexport default {}", 'npm install @txfence/nothing'],
    ['has an unknown field', 'export default { policy: { chains: [] }, adapters: {}, rpcUrls: {}, capLockprovider: {} }', 'capLockprovider'],
  ])('says what is wrong when it %s', async (_name, content, message) => {
    const folder = makeFolder(content !== undefined ? { 'txfence.config.ts': content } : {})
    const result = await txfence(folder, ['check-policy'])
    expect(result.code).toBe(1)
    expect(result.output).toContain(message)
  })
})
