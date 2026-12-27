import { isAddress } from '@txfence/core'
import type { Action, DecodedTokenCall, PolicyRejectionReason, TokenEntry } from '@txfence/core'
import { decodeFunctionData, encodeFunctionData, erc20Abi, parseAbiItem } from 'viem'
import type { AbiFunction, AbiParameter, Hex } from 'viem'

export type EncodedCall = { to: Hex; value: bigint; data: Hex; decoded?: DecodedTokenCall }

export class NotEncodable extends Error {
  constructor(readonly reason: PolicyRejectionReason, message: string) {
    super(message)
  }
}

// viem refuses mixed case addresses with a wrong checksum. Case has no meaning here.
const lower = (address: string): Hex => address.toLowerCase() as Hex

export function encodeAction(action: Action, tokens: TokenEntry[]): EncodedCall {
  const isNative = (symbol: string): boolean =>
    tokens.some(t => t.chain === action.chain && t.symbol === symbol && t.address === 'native')

  switch (action.kind) {
    case 'transfer': {
      const { token, amount } = action.token
      if (isNative(token)) return { to: lower(action.to), value: amount, data: '0x' }
      const entry = tokens.find(t => t.chain === action.chain && t.symbol === token)
      if (entry === undefined) throw new NotEncodable('token_not_listed', `${token} is not listed for ${action.chain}`)
      return withDecoded({
        to: lower(entry.address),
        value: 0n,
        data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [lower(action.to), amount] }),
      })
    }
    case 'swap':
      if (action.calldata === undefined) throw new NotEncodable('calldata_missing', 'a swap needs the calldata of the router call')
      return withDecoded({
        to: lower(action.via),
        value: isNative(action.from.token) ? action.from.amount : 0n,
        data: lower(action.calldata),
      })
    case 'contract_call': {
      const data = encodeCall(action.method, action.args)
      if (action.calldata !== undefined && action.calldata.toLowerCase() !== data) {
        throw new NotEncodable(
          'calldata_mismatch',
          `the supplied calldata is not the encoding of ${action.method} with these arguments. Remove "calldata" or correct it`,
        )
      }
      return withDecoded({ to: lower(action.contract), value: action.value?.amount ?? 0n, data })
    }
  }
}

export function encodeCall(method: string, args: unknown[]): Hex {
  const refuse = (detail: string): NotEncodable =>
    new NotEncodable('method_not_encodable', `the call cannot be encoded: ${detail}`)

  let abi: AbiFunction
  try {
    const signature = method.trim().replace(/^function\s+/, '')
    abi = parseAbiItem(`function ${signature}` as string) as AbiFunction
    if (abi.type !== 'function') throw new Error('not a function')
  } catch {
    throw refuse(`"${method}" is not a full signature such as "approve(address,uint256)"`)
  }
  if (abi.inputs.length !== args.length) {
    throw refuse(`${method} takes ${abi.inputs.length} arguments, ${args.length} were given`)
  }
  try {
    return encodeFunctionData({ abi: [abi], functionName: abi.name, args: abi.inputs.map((p, i) => convert(p, args[i])) })
  } catch (error) {
    throw refuse(error instanceof BadArgument ? error.message : `the arguments do not fit ${method}`)
  }
}

class BadArgument extends Error {}

// Arguments often come from JSON, where large numbers are strings. Anything that is
// not clearly a value of the expected type is refused.
function convert(param: AbiParameter, value: unknown): unknown {
  const { type } = param
  const bad = (): BadArgument =>
    new BadArgument(`${typeof value === 'bigint' ? value : JSON.stringify(value) ?? 'undefined'} is not a valid ${type}`)

  const array = /^(.*)\[(\d*)\]$/.exec(type)
  if (array !== null) {
    if (!Array.isArray(value) || (array[2] !== '' && value.length !== Number(array[2]))) throw bad()
    return value.map(item => convert({ ...param, type: array[1] ?? '' } as AbiParameter, item))
  }
  if (type === 'tuple') {
    const components = 'components' in param ? param.components : []
    if (value === null || typeof value !== 'object') throw bad()
    const entries = Array.isArray(value) ? value : components.map(c => (value as Record<string, unknown>)[c.name ?? ''])
    if (Object.keys(value).length !== components.length) throw bad()
    // Unnamed components can only be encoded from a list.
    return components.map((c, i) => convert(c, entries[i]))
  }
  if (/^u?int\d*$/.test(type)) {
    if (typeof value === 'bigint') return value
    if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value)
    if (typeof value === 'string' && /^(-?\d+|0x[0-9a-fA-F]+)$/.test(value)) return BigInt(value)
    throw bad()
  }
  if (type === 'address') {
    if (!isAddress(value)) throw bad()
    return lower(value)
  }
  if (type === 'bool') {
    if (typeof value !== 'boolean') throw bad()
    return value
  }
  if (/^bytes\d*$/.test(type)) {
    if (typeof value !== 'string' || !/^0x([0-9a-fA-F]{2})*$/.test(value)) throw bad()
    return value
  }
  if (type === 'string') {
    if (typeof value !== 'string') throw bad()
    return value
  }
  throw bad()
}

const withDecoded = (call: EncodedCall): EncodedCall => {
  const decoded = decodeTokenCall(call.data)
  return decoded === undefined ? call : { ...call, decoded }
}

// Recognises transfer, transferFrom and approve in the final calldata.
export function decodeTokenCall(data: Hex): DecodedTokenCall | undefined {
  try {
    const call = decodeFunctionData({ abi: erc20Abi, data })
    switch (call.functionName) {
      case 'transfer':
        return { kind: 'transfer', recipient: call.args[0], amount: call.args[1] }
      case 'transferFrom':
        return { kind: 'transfer_from', owner: call.args[0], recipient: call.args[1], amount: call.args[2] }
      case 'approve':
        return { kind: 'approve', spender: call.args[0], amount: call.args[1] }
      default:
        return undefined
    }
  } catch {
    return undefined
  }
}
