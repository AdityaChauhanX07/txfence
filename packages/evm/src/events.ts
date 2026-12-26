import type { OwnerEvent } from '@txfence/core'
import { pad, toEventSelector } from 'viem'
import type { Hex } from 'viem'

export type Log = { address: Hex; topics: Hex[]; data: Hex }

// Movements of the native coin look like Transfer events of one of these addresses. The
// first is written by the network itself (EIP-7708), the second is added by the node
// when eth_simulateV1 is called with traceTransfers. No contract can exist at either.
export const NATIVE_LOG_ADDRESSES = [
  '0xfffffffffffffffffffffffffffffffffffffffe',
  '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
] as const
export type NativeLogAddress = (typeof NATIVE_LOG_ADDRESSES)[number]

const TRANSFER = toEventSelector('Transfer(address,address,uint256)')
const APPROVAL = toEventSelector('Approval(address,address,uint256)')
const APPROVAL_FOR_ALL = toEventSelector('ApprovalForAll(address,address,bool)')
const TRANSFER_SINGLE = toEventSelector('TransferSingle(address,address,address,uint256,uint256)')
const TRANSFER_BATCH = toEventSelector('TransferBatch(address,address,address,uint256[],uint256[])')

const word = (address: Hex): Hex => pad(address.toLowerCase() as Hex)
const addressOf = (topic: Hex | undefined): Hex => `0x${(topic ?? '').slice(-40)}`

const isNativeLog = (log: Log): boolean =>
  NATIVE_LOG_ADDRESSES.some(a => a === log.address.toLowerCase()) && log.topics[0] === TRANSFER && log.topics.length === 3

// What the transfer events of one contract add up to for the owner.
export function reportedChange(logs: Log[], token: string, owner: Hex): bigint {
  let change = 0n
  for (const { address, topics, data } of logs) {
    if (address.toLowerCase() !== token.toLowerCase() || topics[0] !== TRANSFER || topics.length !== 3 || data.length !== 66) continue
    if (topics[2]?.toLowerCase() === word(owner)) change += BigInt(data)
    if (topics[1]?.toLowerCase() === word(owner)) change -= BigInt(data)
  }
  return change
}

// Which address this node uses, found with a call that sends exactly `amount` coins. A
// node that reports a movement in both ways is read once, not twice.
export const findNativeLogAddress = (logs: Log[], sender: Hex, amount: bigint): NativeLogAddress | undefined =>
  NATIVE_LOG_ADDRESSES.find(address => reportedChange(logs, address, sender) === -amount)

export type OwnerEvents = {
  events: OwnerEvent[]
  // Contracts and spenders named in approvals by the owner.
  approvals: Array<{ token: Hex; spender: Hex }>
}

// Finds every transfer and approval in which `owner` gives something away. An event
// with a known name but an unusual layout is reported as unreadable.
export function readOwnerEvents(logs: Log[], owner: Hex): OwnerEvents {
  const events: OwnerEvent[] = []
  const approvals: OwnerEvents['approvals'] = []
  const me = word(owner)

  for (const log of logs) {
    if (isNativeLog(log)) continue
    const [name, ...rest] = log.topics.map(t => t.toLowerCase() as Hex)
    const contract = log.address.toLowerCase() as Hex
    const mentionsOwner = rest.includes(me) || log.data.toLowerCase().slice(2).includes(me.slice(2))

    const add = (kind: OwnerEvent['kind'], shape: OwnerEvent['shape'], to?: Hex): void => {
      events.push({ contract, kind, shape, ...(to !== undefined ? { to } : {}) })
    }

    if (name === TRANSFER || name === APPROVAL) {
      const kind = name === TRANSFER ? 'transfer' : 'approval'
      const fungible = rest.length === 2 && log.data.length === 66
      const nft = rest.length === 3 && log.data === '0x'
      if (!fungible && !nft) {
        if (mentionsOwner) add(kind, 'unreadable')
      } else if (rest[0] === me) {
        add(kind, fungible ? 'fungible' : 'nft', kind === 'transfer' ? addressOf(rest[1]) : undefined)
        if (fungible && kind === 'approval') approvals.push({ token: contract, spender: addressOf(rest[1]) })
      }
    } else if (name === APPROVAL_FOR_ALL) {
      if (rest[0] === me || (rest.length < 2 && mentionsOwner)) add('approval_for_all', 'nft')
    } else if (name === TRANSFER_SINGLE || name === TRANSFER_BATCH) {
      if (rest[1] === me || (rest.length < 3 && mentionsOwner)) add('transfer', 'nft')
    }
  }
  return { events, approvals }
}
