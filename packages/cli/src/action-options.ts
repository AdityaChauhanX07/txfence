import { CHAIN_IDS, tokenAmount } from '@txfence/core'
import type { Action, ChainId, Policy, TokenAmount, TokenEntry } from '@txfence/core'
import type { Command } from 'commander'

export type ActionOptions = Partial<Record<
  | 'kind' | 'chain' | 'to' | 'token' | 'amount' | 'fromToken' | 'fromAmount' | 'via' | 'slippage' | 'calldata'
  | 'contract' | 'method' | 'args' | 'valueToken' | 'valueAmount' | 'spendToken' | 'spendAmount',
  string
>>

export function addActionOptions(cmd: Command): Command {
  return cmd
    .option('--kind <kind>', 'transfer, swap or contract_call')
    .option('--chain <chain>', CHAIN_IDS.join(', '))
    .option('--to <value>', 'transfer: address of the recipient. swap: symbol of the token to receive')
    .option('--token <symbol>', 'transfer: token to send, as listed in the policy')
    .option('--amount <amount>', 'transfer: how much to send, for example 25 or 0.5')
    .option('--from-token <symbol>', 'swap: token to give')
    .option('--from-amount <amount>', 'swap: how much to give, for example 25 or 0.5')
    .option('--via <address>', 'swap: address of the router')
    .option('--slippage <bps>', 'swap: maximum slippage in basis points, 50 is 0.5%')
    .option('--calldata <hex>', 'swap: the router call')
    .option('--contract <address>', 'contract_call: address of the contract')
    .option('--method <signature>', 'contract_call: full signature, for example "approve(address,uint256)"')
    .option('--args <json>', 'contract_call: arguments as a JSON list, for example \'["0x...", "1000000"]\'')
    .option('--value-token <symbol>', 'contract_call: coin to send with the call')
    .option('--value-amount <amount>', 'contract_call: how much of it, for example 0.1')
    .option('--spend-token <symbol>', 'contract_call: token the call takes from the wallet')
    .option('--spend-amount <amount>', 'contract_call: how much of it, for example 25')
}

const flag = (name: keyof ActionOptions): string => `--${name.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`

export function parseChain(value: string | undefined): ChainId {
  const chain = CHAIN_IDS.find(id => id === value)
  if (chain === undefined) throw new Error(`--chain must be one of ${CHAIN_IDS.join(', ')}`)
  return chain
}

function parseArgs(value: string): unknown[] {
  let args: unknown
  try {
    args = JSON.parse(value)
  } catch {
    args = undefined
  }
  if (!Array.isArray(args)) throw new Error('--args must be a JSON list, for example \'["0x...", "1000000"]\'')
  return args as unknown[]
}

// Amounts are read the way people write them. The decimals come from the policy.
export function buildActionFromOptions(opts: ActionOptions, policy: Policy): Action {
  const { kind } = opts
  if (kind !== 'transfer' && kind !== 'swap' && kind !== 'contract_call') {
    throw new Error('--kind must be one of transfer, swap, contract_call')
  }
  const chain = parseChain(opts.chain)

  const need = (name: keyof ActionOptions): string => {
    const value = opts[name]
    if (value === undefined) throw new Error(`a ${kind} needs ${flag(name)}`)
    return value
  }
  const listed = (symbol: string): TokenEntry => {
    const tokens = policy.tokens.filter(t => t.chain === chain)
    const token = tokens.find(t => t.symbol === symbol)
    if (token === undefined) {
      throw new Error(
        `${symbol} is not in policy.tokens for ${chain}, so it cannot be used. ` +
        `Listed: ${tokens.map(t => t.symbol).join(', ') || 'none'}`,
      )
    }
    return token
  }
  const amount = (tokenName: keyof ActionOptions, amountName: keyof ActionOptions): TokenAmount => {
    const token = listed(need(tokenName))
    try {
      return tokenAmount(need(amountName), token)
    } catch (error) {
      throw new Error(`${flag(amountName)}: ${(error as Error).message}`)
    }
  }
  const optional = (tokenName: 'valueToken' | 'spendToken', amountName: 'valueAmount' | 'spendAmount'): TokenAmount | undefined =>
    opts[tokenName] === undefined && opts[amountName] === undefined ? undefined : amount(tokenName, amountName)

  switch (kind) {
    case 'transfer':
      return { kind, chain, token: amount('token', 'amount'), to: need('to') }
    case 'swap':
      return {
        kind,
        chain,
        from: amount('fromToken', 'fromAmount'),
        to: need('to'),
        via: need('via'),
        maxSlippage: Number(need('slippage')),
        calldata: need('calldata') as `0x${string}`,
      }
    case 'contract_call': {
      const value = optional('valueToken', 'valueAmount')
      const spend = optional('spendToken', 'spendAmount')
      return {
        kind,
        chain,
        contract: need('contract'),
        method: need('method'),
        args: parseArgs(opts.args ?? '[]'),
        ...(value !== undefined ? { value } : {}),
        ...(spend !== undefined ? { spend: [spend] } : {}),
      }
    }
  }
}
