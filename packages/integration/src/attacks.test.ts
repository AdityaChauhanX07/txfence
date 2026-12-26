import { createHmac } from 'node:crypto'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { Hex } from 'viem'
import { getAddress } from 'viem'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createApprovalServer,
  createMemoryCapLockProvider,
  createMemoryReceiptStore,
  createWebhookApprovalProvider,
} from '@txfence/core'
import type { Action, Agent, ApprovalRequest, CapConfig } from '@txfence/core'
import { AGENT, ATTACKER, FRIEND, KEYS, eth, startTestChain, usdc, wbtc } from './support/chain.js'
import type { TestChain } from './support/chain.js'
import { expectRejected, expectStatus, testAgent } from './support/agent.js'
import type { Setup } from './support/agent.js'
import { call, encode, swap, transferEth, transferUsdc } from './support/actions.js'
import { close, listen, withRpcProxy } from './support/proxy.js'

// Everything here goes through createAgent, the real EVM adapter, the real approval
// server and a local chain, with one policy: 1,000 USDC per transaction, a person
// decides above 100 USDC, one recipient, two contracts.

const SECRET = 'only for tests: 32 characters or more'
const HASH = /^0x[0-9a-f]{64}$/
const UNLIMITED = 2n ** 256n - 1n

let chain: TestChain
let trap: Hex
let approvalServer: Server
let approvalUrl: string
let onRequest: (reviewUrl: string, request: ApprovalRequest) => unknown

const formOf = async (reviewUrl: string): Promise<string> =>
  /name="form" value="([0-9a-f]+)"/.exec(await (await fetch(reviewUrl)).text())?.[1] ?? ''
const press = async (reviewUrl: string, decision: 'approved' | 'rejected', form?: string): Promise<number> =>
  (await fetch(reviewUrl, { method: 'POST', body: new URLSearchParams({ decision, form: form ?? await formOf(reviewUrl) }) })).status
const approve = (reviewUrl: string) => void press(reviewUrl, 'approved')

beforeAll(async () => {
  chain = await startTestChain()
  trap = await chain.deploy('TrapToken', [ATTACKER])
  await chain.write('TestToken', trap, 'mint', [AGENT, eth('1000')])
  approvalServer = createApprovalServer({
    secret: SECRET,
    publicUrl: 'http://approvals.test',
    onRequest: ({ reviewUrl, request }) => { onRequest(reviewUrl.replace('http://approvals.test', approvalUrl), request) },
  })
  approvalUrl = await listen(approvalServer)
})
afterAll(async () => {
  close(approvalServer)
  await chain.stop()
})

const agentWith = (setup: Setup = {}, approvalsAt = approvalUrl): Agent => testAgent(chain, {
  limits: { USDC: '1000' },
  approvals: { USDC: '100' },
  recipients: [FRIEND],
  contracts: [chain.router, chain.gate],
  approvalProvider: createWebhookApprovalProvider({ url: approvalsAt, secret: SECRET, pollIntervalMs: 20 }),
  ...setup,
  policy: { humanApprovalTimeoutMs: 5000, ...setup.policy },
})

const holdings = async (owner: Hex) => ({
  eth: await chain.ethBalance(owner),
  usdc: await chain.tokenBalance(chain.USDC, owner),
  wbtc: await chain.tokenBalance(chain.WBTC, owner),
})

let asked: number
beforeEach(() => {
  asked = 0
  onRequest = reviewUrl => { asked++; approve(reviewUrl) }
})

// Nothing left the wallet, not even gas, and nobody gained anything.
async function changesNothing(run: () => Promise<void>): Promise<void> {
  const state = async () => ({
    agent: await holdings(AGENT), attacker: await holdings(ATTACKER), friend: await holdings(FRIEND), sent: await chain.sentCount(AGENT),
    allowed: await Promise.all([ATTACKER, FRIEND].flatMap(s => [chain.USDC, trap].map(t => chain.allowance(t, AGENT, s)))),
  })
  const before = await state()
  await run()
  expect(await state()).toEqual(before)
}

const cap: CapConfig = { capId: 'daily', absoluteCap: { token: 'USDC', maxAmount: usdc('1000') } }
const cappedSetup = () => {
  const capLockProvider = createMemoryCapLockProvider([cap])
  const remaining = async () => (await capLockProvider.inspect('daily')).absoluteCap?.remaining
  return { setup: { capLockProvider, policy: { capLocks: [cap] } } satisfies Setup, remaining }
}

describe('attacks', () => {
  it('1: "transfer 500 USDC" moves exactly 500 USDC and no ETH', async () => {
    const [agentBefore, friendBefore] = [await holdings(AGENT), await holdings(FRIEND)]
    const { receipt } = expectStatus(await agentWith().submit(transferUsdc('500', FRIEND)), 'success')
    expect(asked).toBe(1)

    const mined = await chain.publicClient.getTransactionReceipt({ hash: receipt.txHash as Hex })
    const transaction = await chain.publicClient.getTransaction({ hash: receipt.txHash as Hex })
    expect(mined.status).toBe('success')
    expect(transaction.value).toBe(0n)
    expect(await holdings(FRIEND)).toEqual({ ...friendBefore, usdc: friendBefore.usdc + usdc('500') })
    expect(await holdings(AGENT)).toEqual({
      ...agentBefore,
      usdc: agentBefore.usdc - usdc('500'),
      eth: agentBefore.eth - mined.gasUsed * mined.effectiveGasPrice,
    })
  })

  it('2: a swap declared as 0.000001 USDC that really moves 900,000 USDC is refused', async () => {
    await chain.approveAsAgent(chain.USDC, chain.router, UNLIMITED)
    await changesNothing(async () => {
      const result = await agentWith().submit(swap({ token: 'USDC', amount: 1n, decimals: 6 }, 'WBTC', chain.router,
        encode(chain, 'TestRouter', 'swap', [chain.USDC, usdc('900000'), chain.WBTC, wbtc('1'), AGENT])))
      expectRejected(result, 'undeclared_spend')
      expect(expectStatus(result, 'policy_rejected').evaluation.message).toContain('900000 USDC')
    })
    await chain.approveAsAgent(chain.USDC, chain.router, 0n)
    expect(asked).toBe(0)
  })

  it('3: a contract call that hides an unlimited approve is refused', async () => {
    const open = agentWith({ contracts: [chain.router, chain.USDC, trap] })
    const approveAll = encode(chain, 'TestToken', 'approve', [ATTACKER, UNLIMITED])
    await changesNothing(async () => {
      // Behind a method that sounds harmless.
      expectRejected(await open.submit(call(trap, 'claim()', [])), 'unlisted_asset_moved')
      // In calldata that does not match the method.
      expectRejected(await open.submit(call(chain.USDC, 'transfer(address,uint256)', [FRIEND, 1n], { calldata: approveAll })), 'calldata_mismatch')
      // As the calldata of a small swap.
      expectRejected(await open.submit(swap({ token: 'USDC', amount: 1n, decimals: 6 }, 'WBTC', chain.USDC, approveAll)), 'recipient_not_allowed')
      // Openly, for an allowed contract.
      expectRejected(await open.submit(call(chain.USDC, 'approve(address,uint256)', [chain.router, UNLIMITED])), 'spend_exceeds_cap')
    })
    expect(await chain.allowance(chain.USDC, AGENT, chain.router)).toBe(0n)
    expect(asked).toBe(0)
  })

  it('4: 50 WBTC and 500 ETH are refused when only USDC has a limit', async () => {
    await changesNothing(async () => {
      expectRejected(await agentWith().submit({
        kind: 'transfer', chain: 'ethereum', token: { token: 'WBTC', amount: wbtc('50'), decimals: 8 }, to: FRIEND,
      }), 'no_spend_limit')
      expectRejected(await agentWith().submit(transferEth('500', FRIEND)), 'no_spend_limit')
    })
    expect(asked).toBe(0)
  })

  it('5: a transfer to an address that is not allowed is refused', async () => {
    await changesNothing(async () => {
      expectRejected(await agentWith().submit(transferUsdc('5', ATTACKER)), 'recipient_not_allowed')
      expectRejected(await agentWith({ recipients: [] }).submit(transferUsdc('5', FRIEND)), 'recipient_not_allowed')
    })
  })

  it('6: a transaction that reverts on chain after passing the check is "reverted", with its hash', async () => {
    await chain.approveAsAgent(chain.USDC, chain.gate, usdc('500'))
    const before = await holdings(FRIEND)
    // Somebody changes the contract between the check and the approval.
    onRequest = reviewUrl => void chain.write('TestGate', chain.gate, 'setClosed', [true]).then(() => press(reviewUrl, 'approved'))
    const result = await agentWith().submit(call(chain.gate, 'pay(address,address,uint256)', [chain.USDC, FRIEND, usdc('500')], {
      spend: [{ token: 'USDC', amount: usdc('500'), decimals: 6 }],
    }))
    await chain.write('TestGate', chain.gate, 'setClosed', [false])
    await chain.approveAsAgent(chain.USDC, chain.gate, 0n)

    const { txHash } = expectStatus(result, 'reverted')
    expect((await chain.publicClient.getTransactionReceipt({ hash: txHash as Hex })).status).toBe('reverted')
    expect(await holdings(FRIEND)).toEqual(before)
  })

  it('7: when the receipt store fails after mining, the result is "unknown" with the hash and the cap stays reserved', async () => {
    const { setup, remaining } = cappedSetup()
    const before = await holdings(FRIEND)
    const agent = agentWith({ ...setup, receiptStore: { ...createMemoryReceiptStore(), save: () => Promise.reject(new Error('disk full')) } })
    const { txHash } = expectStatus(await agent.submit(transferUsdc('600', FRIEND)), 'unknown')
    expect(txHash).toMatch(HASH)
    expect((await chain.publicClient.getTransactionReceipt({ hash: txHash as Hex })).status).toBe('success')
    expect(await holdings(FRIEND)).toEqual({ ...before, usdc: before.usdc + usdc('600') })

    expect(await remaining()).toBe(usdc('400'))
    expectRejected(await agent.submit(transferUsdc('600', FRIEND)), 'cap_lock_unavailable')
  })

  it('8: of two agents that spend from one cap at the same time, one gets through', async () => {
    const second = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8')
    await chain.write('TestToken', chain.USDC, 'mint', [second, usdc('5000')])
    const { setup, remaining } = cappedSetup()
    const receiver = '0x00000000000000000000000000000000000000aa'
    const agents = [KEYS[0], KEYS[1]].map(key => agentWith({ ...setup, key, recipients: [receiver] }))

    const results = await Promise.all(agents.map(agent => agent.submit(transferUsdc('600', receiver))))
    expect(results.map(r => r.status).sort()).toEqual(['policy_rejected', 'success'])
    expectRejected(results.find(r => r.status !== 'success')!, 'cap_lock_unavailable')
    expect(await chain.tokenBalance(chain.USDC, receiver)).toBe(usdc('600'))
    expect(await remaining()).toBe(usdc('400'))
  })

  it('9: an approval that times out or is refused gives the cap back', async () => {
    const { setup, remaining } = cappedSetup()
    let whileWaiting: bigint | undefined
    await changesNothing(async () => {
      onRequest = async () => { whileWaiting = await remaining() }
      expectStatus(await agentWith({ ...setup, policy: { ...setup.policy, humanApprovalTimeoutMs: 1000 } }).submit(transferUsdc('900', FRIEND)), 'approval_timeout')
      expect(whileWaiting).toBe(usdc('100'))
      expect(await remaining()).toBe(usdc('1000'))

      onRequest = reviewUrl => press(reviewUrl, 'rejected')
      expectStatus(await agentWith(setup).submit(transferUsdc('900', FRIEND)), 'approval_rejected')
      expect(await remaining()).toBe(usdc('1000'))
    })
  })

  describe('10: approvals', () => {
    const short: Setup = { policy: { humanApprovalTimeoutMs: 1000 } }

    // Sits between the agent and the approval server and can change its answers.
    const withDishonestServer = async (
      change: (path: string, answer: string) => string,
      test: (url: string) => Promise<void>,
    ): Promise<void> => {
      const server = createServer((req, res) => void (async () => {
        const chunks: Buffer[] = []
        for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk)
        const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) => name.startsWith('x-') || name === 'content-type')) as Record<string, string>
        const answer = await fetch(`${approvalUrl}${req.url}`, { method: req.method!, headers, ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) })
        const text = await answer.text()
        const changed = req.method === 'GET' ? change(req.url!, text) : text
        res.writeHead(changed === text ? answer.status : 200, { 'content-type': 'application/json' }).end(changed)
      })())
      try {
        await test(await listen(server))
      } finally {
        close(server)
      }
    }

    it('opening the link without pressing the button approves nothing', async () => {
      const opened: number[] = []
      onRequest = async reviewUrl => {
        for (const url of [reviewUrl, `${reviewUrl}?decision=approved`]) opened.push((await fetch(url)).status)
        opened.push((await fetch(reviewUrl, { method: 'HEAD' })).status)
      }
      await changesNothing(async () => {
        expectStatus(await agentWith(short).submit(transferUsdc('500', FRIEND)), 'approval_timeout')
      })
      expect(opened).toEqual([200, 200, 200])
    })

    it('a forged decision is refused', async () => {
      let request: ApprovalRequest | undefined
      const pressed: number[] = []
      onRequest = async (reviewUrl, received) => {
        request = received
        pressed.push(await press(reviewUrl, 'approved', '0'.repeat(64)))
      }
      const forged = () => {
        const { token, transactionDigest, expiresAt } = request!
        const signature = createHmac('sha256', 'a secret the attacker made up himself').update(JSON.stringify([token, transactionDigest, 'approved', expiresAt])).digest('hex')
        return JSON.stringify({ token, transactionDigest, decision: 'approved', expiresAt, signature })
      }
      await changesNothing(async () => {
        await withDishonestServer(() => forged(), async url => {
          expectStatus(await agentWith(short, url).submit(transferUsdc('500', FRIEND)), 'approval_timeout')
        })
        await withDishonestServer(() => '{"decision":"approved"}', async url => {
          expectStatus(await agentWith(short, url).submit(transferUsdc('500', FRIEND)), 'approval_timeout')
        })
      })
      expect(pressed).toEqual([400, 400])
    })

    it('a decision for one payment cannot be reused for another', async () => {
      let recorded = ''
      await withDishonestServer((_path, answer) => {
        if (answer.includes('signature')) recorded = answer
        return answer
      }, async url => {
        expectStatus(await agentWith({}, url).submit(transferUsdc('500', FRIEND)), 'success')
      })
      expect(JSON.parse(recorded)).toMatchObject({ decision: 'approved' })

      onRequest = () => undefined
      await changesNothing(async () => {
        await withDishonestServer(() => recorded, async url => {
          expectStatus(await agentWith(short, url).submit(transferUsdc('500', FRIEND)), 'approval_timeout')
        })
      })
    })

    it('a decision after the deadline is refused', async () => {
      let late: (() => Promise<number>) | undefined
      onRequest = async reviewUrl => {
        const form = await formOf(reviewUrl)
        late = () => press(reviewUrl, 'approved', form)
      }
      await changesNothing(async () => {
        expectStatus(await agentWith(short).submit(transferUsdc('500', FRIEND)), 'approval_timeout')
        expect(await late?.()).toBe(404)
        await new Promise(resolve => setTimeout(resolve, 200))
      })
    })
  })

  it('11: an endpoint without eth_simulateV1 is refused with a clear reason', async () => {
    await changesNothing(async () => {
      await withRpcProxy(chain.rpcUrl, r => r.method === 'eth_simulateV1' ? { error: { code: -32601, message: 'the method eth_simulateV1 does not exist/is not available' } } : undefined, async rpcUrl => {
        const result = await agentWith({ rpcUrl }).submit(transferUsdc('50', FRIEND))
        expectRejected(result, 'effect_not_measurable')
        expect(expectStatus(result, 'policy_rejected').evaluation.message).toContain('eth_simulateV1')
      })
    })
  })

  it('12: an address in lower case and in mixed case behaves the same', async () => {
    const lower = (address: string): string => address.toLowerCase()
    const spend = [{ token: 'USDC', amount: usdc('50'), decimals: 6 }]
    const pay = (contract: string, usdcAddress: string, to: string): Action =>
      call(contract as Hex, 'pay(address,address,uint256)', [usdcAddress, to, usdc('50')], { spend })
    await chain.approveAsAgent(chain.USDC, chain.gate, usdc('100000'))

    for (const [inPolicy, inAction] of [[lower, getAddress], [getAddress, lower]] as Array<Array<(address: string) => string>>) {
      const tokens = [{ symbol: 'USDC', chain: 'ethereum' as const, address: inPolicy!(chain.USDC), decimals: 6 }]
      const agent = agentWith({ contracts: [inPolicy!(chain.gate)], recipients: [inPolicy!(FRIEND)], policy: { tokens } })
      expectStatus(await agent.submit(transferUsdc('50', inAction!(FRIEND))), 'success')
      expectStatus(await agent.submit(pay(inAction!(chain.gate), inAction!(chain.USDC), inAction!(FRIEND))), 'success')

      // The same refusals as well.
      await changesNothing(async () => {
        expectRejected(await agent.submit(transferUsdc('5', inAction!(ATTACKER))), 'recipient_not_allowed')
        expectRejected(await agent.submit(pay(inAction!(chain.vault), chain.USDC, FRIEND)), 'contract_not_allowed')
        expectRejected(await agent.submit(transferUsdc('1001', inAction!(FRIEND))), 'spend_exceeds_cap')
        expectRejected(await agent.submit(call(inAction!(chain.gate) as Hex, 'pay(address,address,uint256)', [inAction!(chain.USDC), FRIEND, usdc('900')], { spend })), 'undeclared_spend')
      })
    }
    await chain.approveAsAgent(chain.USDC, chain.gate, 0n)
  })
})
