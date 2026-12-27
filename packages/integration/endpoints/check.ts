// Prepares and simulates a small USDC transfer on public endpoints with the real
// adapter. It has no key, signs nothing and sends nothing. The wallet in the
// simulation is a public address that recently moved USDC.
//
//   pnpm --filter @txfence/integration endpoints

import { appendFileSync } from 'node:fs'
import { sameAddress, token, tokenAmount } from '@txfence/core'
import type { ChainId } from '@txfence/core'
import { createEvmAdapter, getViemChain } from '@txfence/evm'
import { createPublicClient, erc20Abi, http, parseEther } from 'viem'
import type { Hex } from 'viem'

const ENDPOINTS: Record<ChainId, string[]> = {
  ethereum: [
    'https://ethereum-rpc.publicnode.com',
    'https://eth.drpc.org',
    'https://eth.llamarpc.com',
    'https://1rpc.io/eth',
    'https://gateway.tenderly.co/public/mainnet',
  ],
  base: [
    'https://mainnet.base.org',
    'https://base-rpc.publicnode.com',
    'https://base.drpc.org',
    'https://gateway.tenderly.co/public/base',
  ],
  optimism: [
    'https://mainnet.optimism.io',
    'https://optimism-rpc.publicnode.com',
    'https://optimism.drpc.org',
    'https://gateway.tenderly.co/public/optimism',
  ],
  arbitrum: [
    'https://arb1.arbitrum.io/rpc',
    'https://arbitrum-one-rpc.publicnode.com',
    'https://arbitrum.drpc.org',
    'https://gateway.tenderly.co/public/arbitrum',
  ],
  sepolia: [
    'https://ethereum-sepolia-rpc.publicnode.com',
    'https://sepolia.drpc.org',
    'https://1rpc.io/sepolia',
    'https://gateway.tenderly.co/public/sepolia',
  ],
  'base-sepolia': [
    'https://sepolia.base.org',
    'https://base-sepolia-rpc.publicnode.com',
    'https://base-sepolia.drpc.org',
    'https://gateway.tenderly.co/public/base-sepolia',
  ],
}

const RECEIVER = '0x000000000000000000000000000000000000dEaD'

// About a minute on the busy networks, longer on the test networks.
const RECENT_BLOCKS: Record<ChainId, bigint> = {
  ethereum: 5n, base: 30n, optimism: 90n, arbitrum: 240n, sepolia: 400n, 'base-sepolia': 400n,
}

type Row = { chain: ChainId; endpoint: string; works: boolean; coin: string; second: string; error: string }

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const oneLine = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').replaceAll('|', '/').slice(0, 220)

async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer in ${ms / 1000} seconds`)), ms) })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

// A normal address that sent USDC in the last blocks and holds enough of both.
async function findHolder(chain: ChainId): Promise<Hex> {
  const problems: string[] = []
  for (const url of ENDPOINTS[chain]) {
    try {
      const client = createPublicClient({ chain: getViemChain(chain), transport: http(url, { timeout: 8000, retryCount: 1 }) })
      const address = token('USDC', chain).address as Hex
      const latest = await client.getBlockNumber()
      const logs = await client.getContractEvents({ address, abi: erc20Abi, eventName: 'Transfer', fromBlock: latest - RECENT_BLOCKS[chain], toBlock: latest })
      const senders = [...new Set(logs.map(l => l.args.from).filter(a => a !== undefined))].slice(0, 40)
      for (const holder of senders) {
        const [coins, usdc, code] = await Promise.all([
          client.getBalance({ address: holder }),
          client.readContract({ address, abi: erc20Abi, functionName: 'balanceOf', args: [holder] }),
          client.getCode({ address: holder }),
        ])
        if (code === undefined && coins >= parseEther('0.002') && usdc >= 1_000_000n) return holder
      }
      problems.push(`${url}: none of ${senders.length} recent senders holds enough`)
    } catch (error) {
      problems.push(`${url}: ${oneLine(error)}`)
    }
  }
  throw new Error(`no address to simulate with was found. ${problems.join('; ')}`)
}

// Throws when anything is measured differently from what the transaction does.
async function measure(chain: ChainId, rpcUrl: string, from: Hex, symbol: 'USDC' | 'ETH', amount: string, nonceAhead = 0): Promise<void> {
  const adapter = createEvmAdapter()
  const tokens = [token('USDC', chain), token('ETH', chain)]
  const context = { rpcUrl, from, tokens, gasBufferMultiplier: 1.2 }
  const sent = tokenAmount(amount, token(symbol, chain))

  const prepared = await adapter.prepare({ kind: 'transfer', chain, token: sent, to: RECEIVER }, context)
  if (!prepared.ok) throw new Error('failure' in prepared ? prepared.failure.message : prepared.message)
  const transaction = { ...prepared.transaction, nonce: prepared.transaction.nonce + nonceAhead }
  const { success, failure, effects } = await adapter.simulate(transaction, context)
  if (!success || effects === undefined) throw new Error(failure?.message ?? 'the effect was not measured')

  for (const { symbol: name, address } of tokens) {
    const expected = name === symbol ? -sent.amount : 0n
    const balance = effects.balanceChanges.find(c => sameAddress(c.token, address))
    if (balance?.change !== expected || balance.reported !== expected) {
      throw new Error(`measured ${balance?.change} ${name} with events for ${balance?.reported}, expected ${expected}`)
    }
  }
  const receivers = effects.ownerEvents.map(e => e.to)
  if (symbol === 'USDC' && !(receivers.length === 1 && sameAddress(receivers[0] ?? '', RECEIVER))) throw new Error('the receiver was not measured')
}

async function check(chain: ChainId, endpoint: string, from: Hex): Promise<Pick<Row, 'coin' | 'second'>> {
  await measure(chain, endpoint, from, 'USDC', '0.123456')
  const attempt = (work: Promise<void>): Promise<string> => work.then(() => 'yes', error => `no: ${oneLine(error)}`)
  return {
    coin: await attempt(measure(chain, endpoint, from, 'ETH', '0.000001234')),
    // As if another payment of this wallet waited for its block.
    second: await attempt(measure(chain, endpoint, from, 'USDC', '0.123456', 1)),
  }
}

async function checkNetwork(chain: ChainId): Promise<Row[]> {
  let holder: Hex
  try {
    holder = await within(60_000, findHolder(chain))
  } catch (error) {
    return ENDPOINTS[chain].map(endpoint => ({ chain, endpoint, works: false, coin: '', second: '', error: `not checked: ${oneLine(error)}` }))
  }
  return Promise.all(ENDPOINTS[chain].map(async endpoint => {
    let problem = ''
    // Free endpoints limit how much they answer, so everything is tried twice.
    for (const pause of [0, 5000]) {
      await wait(pause)
      try {
        return { chain, endpoint, works: true, error: '', ...await within(40_000, check(chain, endpoint, holder)) }
      } catch (error) {
        problem = oneLine(error)
      }
    }
    return { chain, endpoint, works: false, coin: '', second: '', error: problem }
  }))
}

const chains = Object.keys(ENDPOINTS) as ChainId[]
const rows = (await Promise.all(chains.map(checkNetwork))).flat()
const missing = chains.filter(chain => !rows.some(r => r.chain === chain && r.works))
const report = [
  `### Public endpoints, ${new Date().toISOString().slice(0, 10)}`,
  '',
  'A transfer of 0.123456 USDC was prepared and simulated with the real adapter. It works when exactly that amount was measured.',
  'Nothing was signed or sent.',
  '',
  '| Network | Endpoint | Works | Native coin exact | Second payment while one waits | Error |',
  '| --- | --- | --- | --- | --- | --- |',
  ...rows.map(r => `| ${r.chain} | ${r.endpoint} | ${r.works ? 'yes' : '**no**'} | ${r.coin} | ${r.second} | ${r.error} |`),
  '',
  missing.length === 0 ? 'Every network works with at least one endpoint.' : `No endpoint works for: ${missing.join(', ')}.`,
  '',
].join('\n')
console.log(report)
const summary = process.env['GITHUB_STEP_SUMMARY']
if (summary !== undefined && summary !== '') appendFileSync(summary, report)
process.exit(missing.length === 0 ? 0 : 1)
