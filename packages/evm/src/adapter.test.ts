import { NonceChangedError } from '@txfence/core'
import type { AdapterContext, PreparedTransaction, Signer, SimulationResult } from '@txfence/core'
import { keccak256 } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEvmAdapter } from './adapter.js'
import { getViemChain } from './chains.js'
import { classifyEstimateError, classifyFailedCall, classifySimulateError, describeRevert } from './errors.js'
import { applyGasMultiplier, digestOf, unsignedFields } from './prepare.js'
import { relayUrl } from './send.js'
import { privateKeySigner } from './signers.js'
import { addTenderlyTrace } from './tenderly.js'

// Published test key of anvil.
const KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
const OWNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const FRIEND = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const RPC = 'http://rpc.test/'

const fields = {
  chainId: 1, to: FRIEND, value: 5n, data: '0x', gas: 21_000n, nonce: 0, maxFeePerGas: 2n, maxPriorityFeePerGas: 1n,
} as const
const transaction: PreparedTransaction = {
  ...fields, chain: 'ethereum', from: OWNER, gasEstimate: 21_000n, digest: digestOf(fields),
}
const context: AdapterContext = {
  rpcUrl: RPC,
  from: OWNER,
  tokens: [{ symbol: 'ETH', chain: 'ethereum', address: 'native', decimals: 18 }],
  gasBufferMultiplier: 1.2,
}

type Answer = unknown | ((params: unknown[]) => unknown)
const requests: Array<{ url: string; method: string; params: unknown[] }> = []

// Answers JSON-RPC requests. A value of { error } becomes an error of the node.
function answer(answers: Record<string, Answer>): void {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init)
    const { id, method, params } = await request.json() as { id: number; method: string; params: unknown[] }
    requests.push({ url: request.url, method, params })
    if (!(method in answers)) return new Response('no', { status: 503 })
    const entry = answers[method]
    const value = typeof entry === 'function' ? (entry as (p: unknown[]) => unknown)(params) : entry
    const body = value !== null && typeof value === 'object' && 'error' in value ? value : { result: value }
    return Response.json({ jsonrpc: '2.0', id, ...body })
  }))
}

beforeEach(() => { requests.length = 0 })
afterEach(() => { vi.unstubAllGlobals() })

describe('chains', () => {
  it('knows the four supported chains only', () => {
    expect(['ethereum', 'arbitrum', 'optimism', 'base'].map(c => getViemChain(c as 'base').id)).toEqual([1, 42161, 10, 8453])
    expect(() => getViemChain('solana' as 'base')).toThrow('not supported')
    expect(() => getViemChain('toString' as 'base')).toThrow('not supported')
  })
})

describe('gas', () => {
  it('applies the multiplier and rounds up', () => {
    expect(applyGasMultiplier(100_000n, 1.2)).toBe(120_000n)
    expect(applyGasMultiplier(3n, 1.5)).toBe(5n)
    expect(applyGasMultiplier(21_000n, 1)).toBe(21_000n)
  })

  it('stops at the most gas the network accepts, but never goes below the estimate', () => {
    expect(applyGasMultiplier(16_000_000n, 2)).toBe(16_777_216n)
    expect(applyGasMultiplier(20_000_000n, 2)).toBe(20_000_000n)
  })
})

describe('prepare', () => {
  const node = {
    eth_chainId: '0x1',
    eth_estimateGas: '0x5208',
    eth_getTransactionCount: '0x7',
    eth_getBalance: '0xde0b6b3a7640000',
    eth_maxPriorityFeePerGas: '0x1',
    eth_getBlockByNumber: { number: '0x10', baseFeePerGas: '0xa', transactions: [] },
  }
  const action = { kind: 'transfer' as const, chain: 'ethereum' as const, token: { token: 'ETH', amount: 5n, decimals: 18 }, to: FRIEND }

  it('fills in every field of the transaction', async () => {
    answer(node)
    const result = await createEvmAdapter().prepare(action, context)
    expect(result).toMatchObject({
      ok: true,
      transaction: { chainId: 1, nonce: 7, value: 5n, gas: 25_200n, maxFeePerGas: 21n, maxPriorityFeePerGas: 1n, from: OWNER },
    })
  })

  it('refuses an endpoint of another chain', async () => {
    answer({ ...node, eth_chainId: '0x2105' })
    expect(await createEvmAdapter().prepare(action, context)).toMatchObject({ ok: false, reason: 'chain_id_mismatch' })
  })

  it('refuses when the wallet cannot pay for the gas', async () => {
    answer({ ...node, eth_getBalance: '0x5' })
    expect(await createEvmAdapter().prepare(action, context)).toMatchObject({ ok: false, failure: { kind: 'reverted' } })
  })
})

describe('sign', () => {
  const sign = (signer: Signer) =>
    createEvmAdapter().sign(transaction, signer, context)

  it('returns the signed transaction and its hash', async () => {
    answer({ eth_getTransactionCount: '0x0' })
    const { raw, hash } = await createEvmAdapter().sign(transaction, privateKeySigner(KEY), context)
    expect(hash).toBe(keccak256(raw))
  })

  it('refuses when the nonce was used in the meantime', async () => {
    answer({ eth_getTransactionCount: '0x1' })
    await expect(createEvmAdapter().sign(transaction, privateKeySigner(KEY), context)).rejects.toThrow(NonceChangedError)
  })

  it('refuses a signer that returns something else', async () => {
    answer({ eth_getTransactionCount: '0x0' })
    const account = privateKeyToAccount(KEY)
    const stranger = privateKeyToAccount(generatePrivateKey())
    const signed = [
      () => account.signTransaction({ ...unsignedFields(transaction), value: 6n }),
      () => account.signTransaction({ ...unsignedFields(transaction), to: OWNER }),
      () => account.signTransaction({ ...unsignedFields(transaction), accessList: [{ address: FRIEND, storageKeys: [] }] }),
      () => account.signTransaction({ type: 'legacy', to: FRIEND, value: 5n, gas: 21_000n, gasPrice: 2n, nonce: 0, chainId: 1 }),
      () => stranger.signTransaction(unsignedFields(transaction)),
      async () => '0x1234' as const,
    ]
    for (const wrong of signed) await expect(sign({ address: OWNER, sign: wrong })).rejects.toThrow('did not return this transaction')
  })

  it('never repeats an invalid key', () => {
    const wrong = `${KEY.slice(0, -2)}zz`
    expect(() => privateKeySigner(wrong)).toThrow(/not valid/)
    try {
      privateKeySigner(wrong)
    } catch (error) {
      expect(`${String(error)}${JSON.stringify(error)}${(error as Error).stack ?? ''}`).not.toContain(wrong.slice(4, 20))
    }
    expect(privateKeySigner(KEY.slice(2)).address).toBe(OWNER)
    expect(JSON.stringify(privateKeySigner(KEY))).not.toContain(KEY.slice(4, 20))
  })
})

describe('send', () => {
  const raw = '0x02aa'
  const hash = keccak256(raw)
  const send = (mevProtection: 'none' | 'flashbots' | 'mev-blocker', chain: 'ethereum' | 'base' = 'ethereum', adapter = createEvmAdapter()) =>
    adapter.send({ raw, hash }, { chain, rpcUrl: RPC, mevProtection })

  it('uses the private relay that the policy names, or another address for it', () => {
    expect(relayUrl('flashbots')).toBe('https://rpc.flashbots.net')
    expect(relayUrl('mev-blocker')).toBe('https://rpc.mevblocker.io')
    expect(relayUrl('flashbots', { flashbots: { rpcUrl: 'https://a.test' } })).toBe('https://a.test')
    expect(relayUrl('mev-blocker', { mevBlocker: { rpcUrl: 'https://b.test' } })).toBe('https://b.test')
  })

  it('sends the signed bytes once, to the relay only', async () => {
    answer({ eth_sendRawTransaction: hash })
    const adapter = createEvmAdapter({ mev: { flashbots: { rpcUrl: 'http://relay.test/' } } })
    await send('flashbots', 'ethereum', adapter)
    await send('none')
    expect(requests).toEqual([
      { url: 'http://relay.test/', method: 'eth_sendRawTransaction', params: [raw] },
      { url: RPC, method: 'eth_sendRawTransaction', params: [raw] },
    ])
  })

  it('does not fall back to the public network when the relay has a problem', async () => {
    for (const answers of [{}, { eth_sendRawTransaction: { error: { code: -32000, message: 'nonce too low' } } }]) {
      requests.length = 0
      answer(answers)
      await expect(send('mev-blocker')).rejects.toThrow()
      expect(requests.map(r => r.url)).toEqual(['https://rpc.mevblocker.io/'])
    }
    await expect(send('flashbots', 'base')).rejects.toThrow('not available on base')
    expect(createEvmAdapter().supportsMevProtection?.('flashbots', 'base')).toBe(false)
  })

  it('throws when the endpoint names another transaction', async () => {
    answer({ eth_sendRawTransaction: keccak256('0x01') })
    await expect(send('none')).rejects.toThrow('another transaction')
  })
})

describe('simulate', () => {
  it('fails when the node does not know eth_simulateV1', async () => {
    answer({
      eth_getBlockByNumber: { number: '0x10', baseFeePerGas: '0xa', transactions: [] },
      eth_simulateV1: { error: { code: -32601, message: 'the method eth_simulateV1 does not exist' } },
    })
    const result = await createEvmAdapter().simulate(transaction, context)
    expect(result).toMatchObject({ success: false, wouldRevert: false, coverageLevel: 'none', failure: { kind: 'not_measurable' } })
  })

  // The pipeline turns this into a failed simulation.
  it('throws when the node does not answer at all', async () => {
    answer({})
    await expect(createEvmAdapter().simulate(transaction, context)).rejects.toThrow()
  }, 15_000)
})

describe('errors of a node', () => {
  it('tells a revert from an endpoint with a problem', () => {
    const reason = '0x08c379a0'
      + '0000000000000000000000000000000000000000000000000000000000000020'
      + '0000000000000000000000000000000000000000000000000000000000000002'
      + '6e6f000000000000000000000000000000000000000000000000000000000000'
    expect(classifyEstimateError({ code: 3, data: reason, message: 'execution reverted' })).toEqual({ kind: 'reverted', message: 'no' })
    expect(classifyEstimateError(new Error('fetch failed')).kind).toBe('rpc_error')
    expect(classifySimulateError({ status: 429, message: 'slow down' }).kind).toBe('rpc_error')
    expect(classifySimulateError({ code: -32601, message: 'unknown method' }).kind).toBe('not_measurable')
    expect(describeRevert('0xdeadbeef', '')).toBe('custom error 0xdeadbeef')
  })

  it('does not call a nonce that does not fit a revert', () => {
    for (const failure of [
      classifySimulateError({ code: -38011, message: 'nonce too high' }),
      classifyFailedCall({ code: -38011, message: 'nonce too high' }, '0x'),
      classifyFailedCall({ code: -32000, message: 'invalid nonce: have 6, want 5' }, '0x'),
    ]) {
      expect(failure.kind).toBe('not_measurable')
      expect(failure.message).toContain('still waits for its block')
    }
    expect(classifyFailedCall({ code: 3, message: 'execution reverted: no nonce for you', data: '0xdeadbeef' }, '0x').kind).toBe('reverted')
    expect(classifyFailedCall(undefined, '0x')).toEqual({ kind: 'reverted', message: 'the transaction reverts without a reason' })
  })
})

describe('Tenderly', () => {
  const simulation: SimulationResult = {
    success: true, wouldRevert: false, chain: 'ethereum', simulatedAtBlock: 16, gasEstimate: 21_000n, gasBufferApplied: 1.2,
    coverageLevel: 'measured', caveats: ['state_may_diverge'], provider: 'eth_simulateV1', transaction,
  }
  const config = { accountSlug: 'me', projectSlug: 'a/b', accessKey: 'secret-access-key' }
  const respond = (response: () => Response | Promise<Response>) => {
    const fetchMock = vi.fn((_url: string, _init: RequestInit) => Promise.resolve().then(response))
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('traces the same transaction', async () => {
    const fetchMock = respond(() => Response.json({
      simulation: { status: true, gas_used: 21_000 },
      transaction: { call_trace: ['call'], state_diff: ['diff'], logs: [] },
    }))
    const result = await addTenderlyTrace(simulation, transaction, config)
    expect(result).toMatchObject({ coverageLevel: 'deep', caveats: ['state_may_diverge'], trace: { callTrace: ['call'], stateDiff: ['diff'] } })
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://api.tenderly.co/api/v1/account/me/project/a%2Fb/simulate')
    expect((init.headers as Record<string, string>)['X-Access-Key']).toBe('secret-access-key')
    expect(JSON.parse(init.body as string)).toMatchObject({
      network_id: '1', from: OWNER, to: FRIEND, input: '0x', value: '5', gas: 21_000, block_number: 16,
    })
  })

  it('says so when Tenderly expects another result', async () => {
    respond(() => Response.json({ simulation: { status: false } }))
    expect((await addTenderlyTrace(simulation, transaction, config)).caveats).toContain('tenderly_disagrees')
  })

  it.each<[string, () => Response]>([
    ['an error status', () => new Response('no', { status: 401 })],
    ['a response without a result', () => Response.json({})],
    ['a network error', () => { throw new Error('offline') }],
  ])('keeps the measured result and says so on %s', async (_name, response) => {
    respond(response)
    expect(await addTenderlyTrace(simulation, transaction, config)).toEqual({
      ...simulation, caveats: ['state_may_diverge', 'tenderly_unavailable'],
    })
  })
})
