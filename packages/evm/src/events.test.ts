import { encodeAbiParameters, encodeEventTopics, pad, parseAbi } from 'viem'
import type { Hex } from 'viem'
import { describe, expect, it } from 'vitest'
import { findNativeLogAddress, NATIVE_LOG_ADDRESSES, readOwnerEvents, reportedChange } from './events.js'
import type { Log } from './events.js'

const OWNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const OTHER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const CONTRACT = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
const abi = parseAbi([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event Approval(address indexed owner, address indexed spender, uint256 value)',
  'event ApprovalForAll(address indexed owner, address indexed operator, bool approved)',
  'event TransferSingle(address indexed operator, address indexed from, address indexed to, uint256 id, uint256 value)',
])
const number = (value: bigint): Hex => encodeAbiParameters([{ type: 'uint256' }], [value])
const word = (address: Hex): Hex => pad(address.toLowerCase() as Hex)
const topics = (eventName: 'Transfer' | 'Approval' | 'ApprovalForAll' | 'TransferSingle', args: object): Hex[] =>
  encodeEventTopics({ abi, eventName, args } as never) as Hex[]

const transfer = (from: Hex, to: Hex, value = 1n, address: Hex = CONTRACT): Log =>
  ({ address, topics: topics('Transfer', { from, to }), data: number(value) })

const eventsOf = (...logs: Log[]) => readOwnerEvents(logs, OWNER).events.map(e => `${e.kind} ${e.shape}`)

describe('readOwnerEvents', () => {
  it('reports what the owner gives away and ignores the rest', () => {
    expect(eventsOf(transfer(OWNER, OTHER), transfer(OTHER, OWNER), transfer(OTHER, CONTRACT))).toEqual(['transfer fungible'])
  })

  it('names the receiver of a transfer', () => {
    expect(readOwnerEvents([transfer(OWNER, OTHER)], OWNER).events[0]?.to).toBe(OTHER.toLowerCase())
  })

  it('tells a token approval with its spender', () => {
    const log: Log = { address: CONTRACT, topics: topics('Approval', { owner: OWNER, spender: OTHER }), data: number(1n) }
    expect(eventsOf(log)).toEqual(['approval fungible'])
    expect(readOwnerEvents([log], OWNER).approvals).toEqual([{ token: CONTRACT, spender: OTHER.toLowerCase() }])
  })

  it('tells the approvals and transfers of an NFT', () => {
    const [name, from, to] = topics('Transfer', { from: OWNER, to: OTHER }) as [Hex, Hex, Hex]
    expect(eventsOf(
      { address: CONTRACT, topics: [name, from, to, number(1n)], data: '0x' },
      { address: CONTRACT, topics: topics('ApprovalForAll', { owner: OWNER, operator: OTHER }), data: number(1n) },
      { address: CONTRACT, topics: topics('TransferSingle', { operator: OTHER, from: OWNER, to: OTHER }), data: `${number(1n)}${number(1n).slice(2)}` },
    )).toEqual(['transfer nft', 'approval_for_all nft', 'transfer nft'])
  })

  it('reports a known event with an unknown layout when the owner is in it', () => {
    const [name] = topics('Transfer', {}) as [Hex]
    const withData = (...words: Hex[]): Log =>
      ({ address: CONTRACT, topics: [name], data: `0x${words.map(w => w.slice(2)).join('')}` })
    expect(eventsOf(withData(word(OWNER), word(OTHER), number(1n)))).toEqual(['transfer unreadable'])
    expect(eventsOf(withData(word(CONTRACT), word(OTHER), number(1n)))).toEqual([])
  })
})

describe('reportedChange', () => {
  it('adds up the events of one token only', () => {
    const logs = [transfer(OWNER, OTHER, 10n), transfer(OTHER, OWNER, 3n), transfer(OWNER, OTHER, 100n, OTHER), transfer(OTHER, CONTRACT, 5n)]
    expect(reportedChange(logs, CONTRACT.toUpperCase().replace('X', 'x'), OWNER)).toBe(-7n)
  })
})

describe('the native coin', () => {
  it.each(NATIVE_LOG_ADDRESSES)('is read from %s', address => {
    const logs = [transfer(OWNER, OTHER, 10n, address), transfer(OTHER, OWNER, 3n, address), transfer(OWNER, OTHER, 100n)]
    expect(findNativeLogAddress([logs[0]!], OWNER, 10n)).toBe(address)
    expect(reportedChange(logs, address, OWNER)).toBe(-7n)
    expect(eventsOf(logs[0]!)).toEqual([])
  })

  it('is read once when a node reports it in both ways, and not at all when it reports nothing', () => {
    const [real, simulated] = NATIVE_LOG_ADDRESSES
    expect(findNativeLogAddress([transfer(OWNER, OTHER, 1n, simulated), transfer(OWNER, OTHER, 1n, real)], OWNER, 1n)).toBe(real)
    expect(findNativeLogAddress([transfer(OWNER, OTHER, 1n)], OWNER, 1n)).toBeUndefined()
  })
})
