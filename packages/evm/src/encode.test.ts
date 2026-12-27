import { encodeFunctionData, erc20Abi, parseAbi } from 'viem'
import { describe, expect, it } from 'vitest'
import type { Action, TokenEntry } from '@txfence/core'
import { decodeTokenCall, encodeAction, encodeCall, NotEncodable } from './encode.js'

const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const FRIEND = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const ROUTER = '0xE592427A0AEce92De3Edee1F18E0157C05861564'
const tokens: TokenEntry[] = [
  { symbol: 'ETH', chain: 'ethereum', address: 'native', decimals: 18 },
  { symbol: 'USDC', chain: 'ethereum', address: USDC, decimals: 6 },
]
const usdc = { token: 'USDC', amount: 5n, decimals: 6 }
const eth = { token: 'ETH', amount: 5n, decimals: 18 }

const reasonOf = (work: () => unknown): string | undefined => {
  try {
    work()
  } catch (error) {
    if (error instanceof NotEncodable) return error.reason
    throw error
  }
  return undefined
}

describe('encodeAction', () => {
  it('sends a token by calling the token contract and a coin as value', () => {
    expect(encodeAction({ kind: 'transfer', chain: 'ethereum', token: usdc, to: FRIEND }, tokens)).toEqual({
      to: USDC.toLowerCase(),
      value: 0n,
      data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [FRIEND, 5n] }),
      decoded: { kind: 'transfer', recipient: FRIEND, amount: 5n },
    })
    expect(encodeAction({ kind: 'transfer', chain: 'ethereum', token: eth, to: FRIEND }, tokens)).toEqual({
      to: FRIEND.toLowerCase(), value: 5n, data: '0x',
    })
  })

  it('refuses a token that is not listed for the chain', () => {
    const action: Action = { kind: 'transfer', chain: 'base', token: usdc, to: FRIEND }
    expect(reasonOf(() => encodeAction(action, tokens))).toBe('token_not_listed')
  })

  it('sends a swap to the router with the supplied calldata, and coins only for the native coin', () => {
    const swap = { kind: 'swap' as const, chain: 'ethereum' as const, to: 'USDC', via: ROUTER, maxSlippage: 50, calldata: '0x12345678' as const }
    expect(encodeAction({ ...swap, from: eth }, tokens)).toEqual({ to: ROUTER.toLowerCase(), value: 5n, data: '0x12345678' })
    expect(encodeAction({ ...swap, from: usdc }, tokens).value).toBe(0n)
    const { calldata: _, ...without } = swap
    expect(reasonOf(() => encodeAction({ ...without, from: eth }, tokens))).toBe('calldata_missing')
  })

  it('builds a contract call from the method and refuses other calldata', () => {
    const call = {
      kind: 'contract_call' as const, chain: 'ethereum' as const, contract: USDC, method: 'approve(address,uint256)', args: [ROUTER, '7'],
    }
    const encoded = encodeAction(call, tokens)
    expect(encoded.decoded).toEqual({ kind: 'approve', spender: ROUTER, amount: 7n })
    expect(encodeAction({ ...call, calldata: `0x${encoded.data.slice(2).toUpperCase()}` }, tokens)).toEqual(encoded)
    expect(reasonOf(() => encodeAction({ ...call, calldata: '0x12345678' }, tokens))).toBe('calldata_mismatch')
  })
})

describe('encodeCall', () => {
  it('encodes values as they arrive from JSON', () => {
    const abi = parseAbi(['function f(uint256,int8,bool,bytes4,string,address[],(uint256 a,address b))'])
    expect(encodeCall(
      'f(uint256,int8,bool,bytes4,string,address[],(uint256 a,address b))',
      ['115792089237316195423570985008687907853269984665640564039457584007913129639935', -1, true, '0x12345678', 'hi', [FRIEND], { a: 1, b: ROUTER }],
    )).toBe(encodeFunctionData({ abi, args: [2n ** 256n - 1n, -1, true, '0x12345678', 'hi', [FRIEND], { a: 1n, b: ROUTER }] }))
  })

  it.each<[string, string, unknown[]]>([
    ['a name without types', 'approve', []],
    ['nonsense', 'approve(', []],
    ['an event', 'event Transfer(address)', [FRIEND]],
    ['too few arguments', 'approve(address,uint256)', [ROUTER]],
    ['too many arguments', 'approve(address,uint256)', [ROUTER, 1, 2]],
    ['a number too large to be exact', 'f(uint256)', [2 ** 60]],
    ['a fraction', 'f(uint256)', [1.5]],
    ['an empty number', 'f(uint256)', ['']],
    ['a negative unsigned number', 'f(uint256)', [-1n]],
    ['a number that does not fit', 'f(uint8)', [256]],
    ['a name instead of an address', 'f(address)', ['vitalik.eth']],
    ['a word for a boolean', 'f(bool)', ['false']],
    ['bytes of another length', 'f(bytes4)', ['0x12']],
    ['a list of another length', 'f(address[2])', [[FRIEND]]],
    ['a value instead of a list', 'f(address[])', [FRIEND]],
    ['a tuple with an unknown field', 'f((uint256 a))', [{ a: 1, b: 2 }]],
  ])('refuses %s', (_name, method, args) => {
    expect(reasonOf(() => encodeCall(method, args))).toBe('method_not_encodable')
  })
})

describe('decodeTokenCall', () => {
  it('reads transferFrom, and nothing else that it does not know', () => {
    const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transferFrom', args: [ROUTER, FRIEND, 9n] })
    expect(decodeTokenCall(data)).toEqual({ kind: 'transfer_from', owner: ROUTER, recipient: FRIEND, amount: 9n })
    expect(decodeTokenCall('0x12345678')).toBeUndefined()
    expect(decodeTokenCall('0x')).toBeUndefined()
  })
})
