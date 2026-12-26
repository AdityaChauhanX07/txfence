import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest'
import type { Hex } from 'viem'
import type { Policy, Signer, TokenEntry } from '@txfence/core'
import { createAgent } from '@txfence/core'
import { createEvmAdapter, createEvmMetadataVerifier, privateKeySigner } from '@txfence/evm'
import { AGENT, ATTACKER, FRIEND, KEYS, eth, startTestChain, usdc, wbtc } from './support/chain.js'
import type { TestChain } from './support/chain.js'
import { buildPolicy, expectRejected, expectStatus, testAgent } from './support/agent.js'
import { call, encode, swap, transferEth, transferUsdc } from './support/actions.js'

let chain: TestChain
let trap: Hex
let silent: Hex
let nft: Hex
let multi: Hex
beforeAll(async () => {
  chain = await startTestChain()
  trap = await chain.deploy('TrapToken', [ATTACKER])
  silent = await chain.deploy('SilentToken')
  nft = await chain.deploy('TestNft')
  multi = await chain.deploy('TestMultiToken')
  await chain.write('TestToken', trap, 'mint', [AGENT, eth('1000')])
  await chain.write('SilentToken', silent, 'mint', [AGENT, usdc('1000')])
  await chain.write('TestNft', nft, 'mint', [AGENT, 7n])
})
afterAll(async () => { await chain.stop() })

let sent: number
beforeEach(async () => { sent = await chain.sentCount(AGENT) })
const nothingWasSent = async () => expect(await chain.sentCount(AGENT)).toBe(sent)

const listed = (...extra: TokenEntry[]): Partial<Policy> => ({ tokens: [...buildPolicy(chain).tokens, ...extra] })
const token = (symbol: string, address: string, decimals: number): TokenEntry => ({ symbol, chain: 'ethereum', address, decimals })
const spend = (amount: string) => [{ token: 'USDC', amount: usdc(amount), decimals: 6 }]

describe('allowances', () => {
  afterEach(async () => { await chain.approveAsAgent(chain.USDC, chain.router, 0n) })

  it('counts an approval as spending the approved amount', async () => {
    const agent = testAgent(chain, { contracts: [chain.USDC, chain.router] })
    expectRejected(await agent.submit(call(chain.USDC, 'approve(address,uint256)', [chain.router, usdc('1001')])), 'spend_exceeds_cap')
    expectRejected(await agent.submit(call(chain.USDC, 'approve(address,uint256)', [chain.router, 2n ** 256n - 1n])), 'spend_exceeds_cap')
    await nothingWasSent()
  })

  it('refuses an approval for a spender that is not allowed', async () => {
    const agent = testAgent(chain, { contracts: [chain.USDC], recipients: [FRIEND] })
    expectRejected(await agent.submit(call(chain.USDC, 'approve(address,uint256)', [ATTACKER, 1n])), 'recipient_not_allowed')
    await nothingWasSent()
  })

  it('refuses a call that secretly gives an allowance, with the token listed or not', async () => {
    const unlisted = testAgent(chain, { contracts: [trap] })
    expectRejected(await unlisted.submit(call(trap, 'claim()', [])), 'unlisted_asset_moved')
    const known = testAgent(chain, { contracts: [trap], policy: listed(token('TRAP', trap, 18)), limits: { TRAP: '1000' } })
    expectRejected(await known.submit(call(trap, 'claim()', [])), 'recipient_not_allowed')
    const open = testAgent(chain, { contracts: [trap], recipients: 'any', policy: listed(token('TRAP', trap, 18)), limits: { TRAP: '1000' } })
    expectRejected(await open.submit(call(trap, 'claim()', [])), 'undeclared_spend')
    await nothingWasSent()
  })

  it('does not count the rest of an allowance that a swap uses', async () => {
    await chain.approveAsAgent(chain.USDC, chain.router, usdc('5000'))
    const result = await testAgent(chain, { contracts: [chain.router] }).submit(
      swap({ token: 'USDC', amount: usdc('900'), decimals: 6 }, 'WBTC', chain.router,
        encode(chain, 'TestRouter', 'swap', [chain.USDC, usdc('900'), chain.WBTC, wbtc('0.01'), AGENT])))
    expect(expectStatus(result, 'success').receipt.policyEvaluation.spends).toEqual(spend('900'))
  })

  it('lets an allowance be taken away', async () => {
    await chain.approveAsAgent(chain.USDC, chain.router, usdc('5000'))
    const result = await testAgent(chain, { contracts: [chain.USDC, chain.router] }).submit(
      call(chain.USDC, 'approve(address,uint256)', [chain.router, 0n]))
    expectStatus(result, 'success')
    expect(await chain.allowance(chain.USDC, AGENT, chain.router)).toBe(0n)
  })
})

describe('calls that take more than they say', () => {
  const pay = (amount: string, extra = {}) =>
    call(chain.gate, 'pay(address,address,uint256)', [chain.USDC, FRIEND, usdc(amount)], extra)
  beforeAll(async () => { await chain.approveAsAgent(chain.USDC, chain.gate, usdc('100000')) })

  it('refuses a call that does not declare what it takes', async () => {
    const agent = testAgent(chain, { contracts: [chain.gate] })
    expectRejected(await agent.submit(pay('5')), 'undeclared_spend')
    expectRejected(await agent.submit(pay('5', { spend: spend('4') })), 'undeclared_spend')
    await nothingWasSent()
  })

  it('refuses a declared amount above the limit and allows one below it', async () => {
    const agent = testAgent(chain, { contracts: [chain.gate] })
    expectRejected(await agent.submit(pay('1001', { spend: spend('1001') })), 'spend_exceeds_cap')
    await nothingWasSent()
    expectStatus(await agent.submit(pay('5', { spend: spend('5') })), 'success')
  })

  it('refuses a swap whose output goes to someone else', async () => {
    await chain.approveAsAgent(chain.USDC, chain.router, usdc('10'))
    const result = await testAgent(chain, { contracts: [chain.router] }).submit(
      swap({ token: 'USDC', amount: usdc('10'), decimals: 6 }, 'WBTC', chain.router,
        encode(chain, 'TestRouter', 'swap', [chain.USDC, usdc('10'), chain.WBTC, wbtc('0.01'), ATTACKER])))
    expectRejected(result, 'swap_output_missing')
  })

  it('measures native coins that come back as net spending', async () => {
    await chain.approveAsAgent(chain.USDC, chain.router, usdc('10'))
    await chain.publicClient.request({ method: 'anvil_setBalance' as never, params: [chain.router, '0xde0b6b3a7640000'] as never })
    const before = await chain.ethBalance(AGENT)
    const result = await testAgent(chain, { contracts: [chain.router] }).submit(
      swap({ token: 'USDC', amount: usdc('10'), decimals: 6 }, 'ETH', chain.router,
        encode(chain, 'TestRouter', 'swapToNative', [chain.USDC, usdc('10'), eth('1')])))
    expectStatus(result, 'success')
    expect(await chain.ethBalance(AGENT)).toBeGreaterThan(before)
  })
})

describe('other assets', () => {
  it('refuses to move or approve an NFT or a multi token', async () => {
    const agent = testAgent(chain, { contracts: [nft, multi], recipients: 'any', policy: listed(token('NFT', nft, 1)), limits: { USDC: '1', NFT: '10' } })
    for (const action of [
      call(nft, 'transferFrom(address,address,uint256)', [AGENT, ATTACKER, 7n]),
      call(nft, 'setApprovalForAll(address,bool)', [ATTACKER, true]),
      call(nft, 'approve(address,uint256)', [ATTACKER, 7n]),
      call(multi, 'burn(uint256,uint256)', [1n, 1n]),
    ]) expectStatus(await agent.submit(action), 'policy_rejected')
    await nothingWasSent()
  })

  it('refuses an unlisted NFT with the reason', async () => {
    const agent = testAgent(chain, { contracts: [nft, multi], recipients: 'any' })
    expectRejected(await agent.submit(call(nft, 'setApprovalForAll(address,bool)', [ATTACKER, true])), 'unlisted_asset_moved')
    expectRejected(await agent.submit(call(multi, 'burn(uint256,uint256)', [1n, 1n])), 'unlisted_asset_moved')
  })

  it('refuses a transfer that moves nothing', async () => {
    const agent = testAgent(chain, { recipients: [FRIEND], policy: listed(token('SILENT', silent, 6)), limits: { SILENT: '100' } })
    const result = await agent.submit({
      kind: 'transfer', chain: 'ethereum', token: { token: 'SILENT', amount: usdc('5'), decimals: 6 }, to: FRIEND,
    })
    expectRejected(result, 'nothing_moved')
    await nothingWasSent()
  })

  it('refuses when the decimals in the policy are wrong or a token does not exist', async () => {
    const wrong = buildPolicy(chain).tokens.map(t => t.symbol === 'WBTC' ? { ...t, decimals: 18 } : t)
    expectRejected(await testAgent(chain, { recipients: [FRIEND], policy: { tokens: wrong } }).submit(transferUsdc('1', FRIEND)), 'effect_not_measurable')
    const ghost = listed(token('GHOST', '0x000000000000000000000000000000000000bEEF', 6))
    expectRejected(await testAgent(chain, { recipients: [FRIEND], policy: ghost }).submit(transferUsdc('1', FRIEND)), 'effect_not_measurable')
    await nothingWasSent()
  })
})

describe('calls that cannot be checked', () => {
  it.each([
    ['a name without types', 'approve', [FRIEND, 1n], 'method_not_encodable'],
    ['a missing argument', 'approve(address,uint256)', [FRIEND], 'method_not_encodable'],
    ['a number that is not one', 'record(uint256)', ['ten'], 'method_not_encodable'],
    ['a rounded number', 'record(uint256)', [2 ** 60], 'method_not_encodable'],
  ])('refuses %s', async (_name, method, args, reason) => {
    expectRejected(await testAgent(chain, { contracts: [chain.vault] }).submit(call(chain.vault, method, args)), reason)
    await nothingWasSent()
  })

  it('refuses calldata that does something other than method and args', async () => {
    const result = await testAgent(chain, { contracts: [chain.USDC, chain.router] }).submit(
      call(chain.USDC, 'approve(address,uint256)', [chain.router, 1n], {
        calldata: encode(chain, 'TestToken', 'approve', [ATTACKER, usdc('1000000')]),
      }))
    expectRejected(result, 'calldata_mismatch')
    await nothingWasSent()
  })
})

describe('the RPC endpoint', () => {
  const withProxy = async (
    answer: (request: { method: string }) => object | undefined,
    test: (url: string) => Promise<void>,
  ) => {
    const server = createServer((req, res) => {
      let body = ''
      req.on('data', part => { body += part })
      req.on('end', () => {
        const request = JSON.parse(body) as { id: number; method: string }
        const own = answer(request)
        res.setHeader('content-type', 'application/json')
        if (own !== undefined) return void res.end(JSON.stringify({ jsonrpc: '2.0', id: request.id, ...own }))
        void fetch(chain.rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
          .then(r => r.text()).then(text => res.end(text))
      })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
    try {
      await test(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
    } finally {
      server.closeAllConnections()
      server.close()
    }
  }

  it('refuses when the endpoint cannot simulate', async () => {
    await withProxy(r => r.method === 'eth_simulateV1' ? { error: { code: -32601, message: 'the method does not exist' } } : undefined, async rpcUrl => {
      const result = await testAgent(chain, { recipients: [FRIEND], rpcUrl }).submit(transferUsdc('5', FRIEND))
      expectRejected(result, 'effect_not_measurable')
    })
    await nothingWasSent()
  })

  it('refuses when the endpoint belongs to another chain', async () => {
    await withProxy(r => r.method === 'eth_chainId' ? { result: '0x2105' } : undefined, async rpcUrl => {
      expectRejected(await testAgent(chain, { recipients: [FRIEND], rpcUrl }).submit(transferUsdc('5', FRIEND)), 'chain_id_mismatch')
    })
    await nothingWasSent()
  })

  it('does not send when the endpoint cannot be reached, and hides its address', async () => {
    const result = await testAgent(chain, { recipients: [FRIEND], rpcUrl: 'http://127.0.0.1:1/secret-key' }).submit(transferUsdc('5', FRIEND))
    const { simulation } = expectStatus(result, 'simulation_failed')
    expect(simulation.failure?.kind).toBe('rpc_error')
    expect(JSON.stringify(simulation.failure)).not.toContain('secret-key')
  })

  it('reports an unknown outcome when sending gives an error', async () => {
    await withProxy(r => r.method === 'eth_sendRawTransaction' ? { error: { code: -32000, message: 'busy' } } : undefined, async rpcUrl => {
      const result = await testAgent(chain, { recipients: [FRIEND], rpcUrl }).submit(transferUsdc('5', FRIEND))
      expect(expectStatus(result, 'unknown').reason.code).toBe('send_failed')
    })
  })
})

describe('signing', () => {
  const agentWith = (signer: Signer) => createAgent({
    policy: buildPolicy(chain, { limits: { ETH: '1' }, recipients: [FRIEND] }),
    signer, adapters: { ethereum: createEvmAdapter() }, rpcUrls: { ethereum: chain.rpcUrl },
  })

  it('refuses a signer that signs something else, or with another key', async () => {
    const real = privateKeySigner(KEYS[0])
    const signers: Signer[] = [
      { address: real.address, sign: tx => real.sign({ ...tx, to: ATTACKER }) },
      { address: real.address, sign: tx => real.sign({ ...tx, value: tx.value + 1n }) },
      { address: real.address, sign: tx => privateKeySigner(KEYS[1]).sign(tx) },
      { address: real.address, sign: async () => '0x1234' },
    ]
    for (const signer of signers) {
      const result = await agentWith(signer).submit(transferEth('0.1', FRIEND))
      expect(expectStatus(result, 'execution_failed').reason.code).toBe('signing_failed')
    }
    await nothingWasSent()
  })

  it('sends several transactions from one wallet without using a nonce twice', async () => {
    const agent = testAgent(chain, { limits: { ETH: '1' }, recipients: [FRIEND] })
    const results = await Promise.all([1, 2, 3].map(() => agent.submit(transferEth('0.01', FRIEND))))
    const hashes = results.flatMap(r => r.status === 'success' ? [r.receipt.txHash] : [])
    expect(new Set(hashes).size).toBe(hashes.length)
    expect(hashes.length).toBeGreaterThan(0)
    for (const r of results.filter(r => r.status !== 'success')) {
      expect(expectStatus(r, 'execution_failed').reason.code).toBe('nonce_changed')
    }
    expect(await chain.sentCount(AGENT)).toBe(sent + hashes.length)
  })

  it('never shows a private key that is not valid', () => {
    const broken = KEYS[0].slice(0, -1)
    expect(() => privateKeySigner(broken)).toThrow(/private key is not valid/)
    try { privateKeySigner(broken) } catch (error) {
      expect(String((error as Error).stack) + String((error as Error).cause)).not.toContain(broken.slice(2))
    }
  })
})

describe('pinned contracts', () => {
  it('checks the bytecode and the owner, and refuses what it cannot check', async () => {
    const owned = await chain.deploy('Owned')
    const { keccak256 } = await import('viem')
    const code = await chain.publicClient.getCode({ address: owned })
    const owner = await chain.read<string>('Owned', owned, 'owner')
    const metadataVerifier = createEvmMetadataVerifier({ ethereum: chain.rpcUrl })
    const poke = (address: Hex, pin: object) =>
      testAgent(chain, { contracts: [{ address, chain: 'ethereum', ...pin }], metadataVerifier }).submit(call(address, 'poke()', []))

    expectStatus(await poke(owned, { bytecodeHash: keccak256(code!), ownerAddress: owner }), 'success')
    expectRejected(await poke(owned, { bytecodeHash: `0x${'00'.repeat(32)}` }), 'bytecode_hash_mismatch')
    expectRejected(await poke(owned, { ownerAddress: ATTACKER }), 'owner_address_mismatch')
    expectRejected(await poke(chain.gate, { ownerAddress: owner }), 'contract_not_verified')
  })
})
