import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runPipeline } from '../agent/pipeline.js'
import { makeAdapter, makeOptions, makePolicy, makeTransfer, usdc } from '../testing/fixtures.js'
import { createApprovalServer } from './server.js'
import { digestOfApproval, signDecision, SIGNATURE_HEADER, signRequest } from './signature.js'
import type { SignedDecision } from './signature.js'
import type { ApprovalRequest } from './types.js'
import { createWebhookApprovalProvider } from './webhook.js'

const SECRET = 'a secret that is long enough for a test'

let server: Server
let url: string
let reviews: Array<{ reviewUrl: string; request: ApprovalRequest }>

const listen = (s: Server): Promise<string> => new Promise(resolve => {
  s.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(s.address() as AddressInfo).port}`))
})

const shown = {
  transaction: { chain: 'ethereum' as const, from: '0x1', to: '0x2', value: '0', data: '0x' },
  spends: [{ token: 'USDC', amount: '500' }],
}
const makeRequest = (overrides: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  token: 'token-1',
  digest: digestOfApproval(shown),
  ...shown,
  reasons: ['500 USDC is above the threshold'],
  action: makeTransfer(usdc(500n), { to: '<script>alert(1)</script>' }),
  simulation: { gasEstimate: '1', coverageLevel: 'measured', caveats: [] },
  policyContext: { maxSpendPerTx: [], humanApprovalThreshold: [] },
  requestedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 5000).toISOString(),
  ...overrides,
})

const provider = (secret = SECRET, at = url) => createWebhookApprovalProvider({ url: at, secret, pollIntervalMs: 10 })

const formOf = async (reviewUrl: string): Promise<string> =>
  /name="form" value="([0-9a-f]+)"/.exec(await (await fetch(reviewUrl)).text())?.[1] ?? ''

const press = async (reviewUrl: string, decision: string, form?: string): Promise<number> =>
  (await fetch(reviewUrl, { method: 'POST', body: new URLSearchParams({ decision, form: form ?? await formOf(reviewUrl) }) })).status

beforeEach(async () => {
  reviews = []
  server = createApprovalServer({ secret: SECRET, publicUrl: 'http://placeholder', onRequest: event => { reviews.push(event) } })
  url = await listen(server)
})
afterEach(() => { server.close(); server.closeAllConnections() })

const reviewUrl = () => reviews[0]!.reviewUrl.replace('http://placeholder', url)

describe('approval server and webhook provider', () => {
  it('opening the link decides nothing, pressing the button does, once', async () => {
    const approvals = provider()
    await approvals.request(makeRequest())
    for (let i = 0; i < 3; i++) {
      const page = await fetch(reviewUrl())
      expect(page.status).toBe(200)
      expect(await page.text()).not.toContain('<script>')
    }
    expect((await fetch(reviewUrl(), { method: 'HEAD' })).status).toBe(200)
    expect(await approvals.poll('token-1')).toBeNull()

    const form = await formOf(reviewUrl())
    expect(await press(reviewUrl(), 'approved', form)).toBe(200)
    expect(await press(reviewUrl(), 'rejected', form)).toBe(409)
    expect(await approvals.poll('token-1')).toBe('approved')
    // A decision can be used once.
    expect(await approvals.poll('token-1')).toBeNull()
  })

  it('refuses a decision that does not come from the page', async () => {
    const approvals = provider()
    await approvals.request(makeRequest())
    expect(await press(reviewUrl(), 'approved', 'ab'.repeat(32))).toBe(400)
    expect(await press(reviewUrl(), 'maybe')).toBe(400)
    expect(await press(`${url}/review/other-token`, 'approved')).toBe(404)
    expect(await approvals.poll('token-1')).toBeNull()
  })

  it('accepts requests only from the agent, once and in time', async () => {
    const post = (body: string, signature?: string) => fetch(`${url}/requests`, {
      method: 'POST', body, headers: signature !== undefined ? { [SIGNATURE_HEADER]: signature } : {},
    }).then(r => r.status)
    const body = JSON.stringify(makeRequest(), (_k, v: unknown) => typeof v === 'bigint' ? v.toString() : v)
    expect(await post(body)).toBe(401)
    expect(await post(body, signRequest('another secret that is long enough too', body))).toBe(401)
    expect(await post(`${body} `, signRequest(SECRET, body))).toBe(401)
    expect(await post(body, signRequest(SECRET, body))).toBe(201)
    expect(await post(body, signRequest(SECRET, body))).toBe(409)
    const late = JSON.stringify({ ...makeRequest({ token: 'late', expiresAt: new Date(0).toISOString() }), action: null })
    expect(await post(late, signRequest(SECRET, late))).toBe(400)
    expect(reviews).toHaveLength(1)
  })

  it('needs a secret of a sensible length', () => {
    expect(() => provider('short')).toThrow('32 characters')
    expect(() => createApprovalServer({ secret: '', publicUrl: url, onRequest: () => undefined })).toThrow('32 characters')
  })
})

describe('what a decision is for', () => {
  const digest = digestOfApproval(shown)

  it.each<[string, Pick<ApprovalRequest, 'transaction' | 'spends'>]>([
    ['chain', { ...shown, transaction: { ...shown.transaction, chain: 'base' } }],
    ['sender', { ...shown, transaction: { ...shown.transaction, from: '0x3' } }],
    ['receiver', { ...shown, transaction: { ...shown.transaction, to: '0x3' } }],
    ['value', { ...shown, transaction: { ...shown.transaction, value: '1' } }],
    ['data', { ...shown, transaction: { ...shown.transaction, data: '0x01' } }],
    ['amount', { ...shown, spends: [{ token: 'USDC', amount: '501' }] }],
  ])('includes the %s', (_, changed) => {
    expect(digestOfApproval(changed)).not.toBe(digest)
  })

  it('the server refuses a request whose digest is for something else', async () => {
    await expect(provider().request(makeRequest({ spends: [{ token: 'USDC', amount: '5' }] }))).rejects.toThrow('status 400')
    expect(reviews).toHaveLength(0)
  })
})

describe('webhook provider with a dishonest server', () => {
  const request = makeRequest()
  const { token, digest, expiresAt } = request
  const valid = signDecision(SECRET, { token, digest, decision: 'approved', expiresAt })

  const answerWith = async (decision: unknown): Promise<string | null> => {
    const fake = createServer((req, res) => res.end(JSON.stringify(req.method === 'POST' ? {} : decision)))
    try {
      const approvals = provider(SECRET, await listen(fake))
      await approvals.request(request)
      return await approvals.poll(token)
    } finally {
      fake.close()
      fake.closeAllConnections()
    }
  }

  it('accepts a decision signed for this request', async () => {
    expect(await answerWith(valid)).toBe('approved')
  })

  it.each<[string, Partial<SignedDecision> | { decision: string }]>([
    ['without a signature', { ...valid, signature: '' }],
    ['as in 0.1.x, a bare word', { decision: 'approved' }],
    ['signed with another secret', signDecision('another secret that is long enough too', valid)],
    ['turned from no to yes', { ...signDecision(SECRET, { ...valid, decision: 'rejected' }), decision: 'approved' }],
    ['made for another transaction', signDecision(SECRET, { ...valid, digest: '0x00' })],
    ['made for another request', signDecision(SECRET, { ...valid, token: 'token-0' })],
    ['with a longer lifetime', signDecision(SECRET, { ...valid, expiresAt: new Date(Date.now() + 1e9).toISOString() })],
  ])('refuses a decision %s', async (_name, decision) => {
    await expect(answerWith(decision)).rejects.toThrow('not validly signed')
  })
})

describe('a submission that needs approval over the webhook', () => {
  const submit = async (decide: (url: string) => Promise<unknown>, humanApprovalTimeoutMs = 3000) => {
    const adapter = makeAdapter()
    const running = runPipeline(makeTransfer(), makeOptions({
      policy: makePolicy({ humanApprovalThreshold: [usdc(1n)], humanApprovalTimeoutMs }),
      adapters: { ethereum: adapter },
      approvalProvider: provider(),
    }))
    while (reviews.length === 0) await new Promise(resolve => setTimeout(resolve, 5))
    await decide(reviewUrl())
    return { result: await running, adapter }
  }

  it('is sent after a yes', async () => {
    const { result, adapter } = await submit(link => press(link, 'approved'))
    expect(result.status).toBe('success')
    expect(adapter.send).toHaveBeenCalledOnce()
  })

  it('returns approval_rejected after a no', async () => {
    const { result, adapter } = await submit(link => press(link, 'rejected'))
    expect(result.status).toBe('approval_rejected')
    expect(adapter.sign).not.toHaveBeenCalled()
  })

  it('returns approval_timeout when the link is only opened', async () => {
    const { result, adapter } = await submit(link => fetch(link), 300)
    expect(result.status).toBe('approval_timeout')
    expect(adapter.sign).not.toHaveBeenCalled()
  })
})
