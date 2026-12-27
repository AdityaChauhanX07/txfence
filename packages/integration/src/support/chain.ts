import { createPublicClient, createWalletClient, http, parseUnits } from 'viem'
import type { Chain, Hex } from 'viem'
import { mainnet } from 'viem/chains'
import { privateKeyToAccount } from 'viem/accounts'
import { inject } from 'vitest'
import { startAnvil } from './anvil.js'

// Published anvil test keys. They hold nothing on any public network.
export const KEYS = [
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
  '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a',
  '0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6',
] as const

export const AGENT = privateKeyToAccount(KEYS[0]).address
export const FRIEND = privateKeyToAccount(KEYS[1]).address
export const ATTACKER = privateKeyToAccount(KEYS[2]).address
export const OPERATOR = privateKeyToAccount(KEYS[3])

export const usdc = (value: string): bigint => parseUnits(value, 6)
export const wbtc = (value: string): bigint => parseUnits(value, 8)
export const eth = (value: string): bigint => parseUnits(value, 18)

export type TestChain = Awaited<ReturnType<typeof startTestChain>>

export async function startTestChain(network: Chain = mainnet) {
  const anvil = await startAnvil([], network.id)
  const artifacts = inject('artifacts')
  const transport = http(anvil.rpcUrl)
  const publicClient = createPublicClient({ chain: network, transport, pollingInterval: 50 })
  const wallet = createWalletClient({ account: OPERATOR, chain: network, transport })

  async function deploy(name: string, constructorArgs: unknown[] = []): Promise<Hex> {
    const artifact = artifacts[name]
    if (artifact === undefined) throw new Error(`unknown contract ${name}`)
    const hash = await wallet.deployContract({ ...artifact, args: constructorArgs })
    const receipt = await publicClient.waitForTransactionReceipt({ hash })
    if (receipt.contractAddress == null) throw new Error(`${name} was not deployed`)
    return receipt.contractAddress
  }

  async function write(name: string, address: Hex, functionName: string, args: unknown[]): Promise<void> {
    const hash = await wallet.writeContract({ address, abi: artifacts[name]!.abi, functionName, args })
    const receipt = await publicClient.waitForTransactionReceipt({ hash })
    if (receipt.status !== 'success') throw new Error(`${name}.${functionName} reverted`)
  }

  function read<T>(name: string, address: Hex, functionName: string, args: unknown[] = []): Promise<T> {
    return publicClient.readContract({ address, abi: artifacts[name]!.abi, functionName, args }) as Promise<T>
  }

  const USDC = await deploy('TestToken', ['USDC', 6])
  const WBTC = await deploy('TestToken', ['WBTC', 8])
  const router = await deploy('TestRouter')
  const vault = await deploy('TestVault')
  const gate = await deploy('TestGate')
  await write('TestToken', USDC, 'mint', [AGENT, usdc('1000000')])
  await write('TestToken', WBTC, 'mint', [AGENT, wbtc('100')])
  await write('TestToken', WBTC, 'mint', [router, wbtc('100')])
  await write('TestToken', USDC, 'mint', [router, usdc('1000000')])

  return {
    ...anvil,
    artifacts,
    publicClient,
    USDC,
    WBTC,
    router,
    vault,
    gate,
    deploy,
    write,
    read,
    tokenBalance: (token: Hex, owner: Hex) => read<bigint>('TestToken', token, 'balanceOf', [owner]),
    allowance: (token: Hex, owner: Hex, spender: Hex) => read<bigint>('TestToken', token, 'allowance', [owner, spender]),
    ethBalance: (owner: Hex) => publicClient.getBalance({ address: owner }),
    sentCount: (owner: Hex) => publicClient.getTransactionCount({ address: owner }),
    // Puts a test token at a fixed address, for example that of the real USDC.
    placeToken: async (address: Hex, decimals: number) => {
      const model = await deploy('TestToken', ['USDC', decimals])
      await anvil.rpc('anvil_setCode', [address, await publicClient.getCode({ address: model })])
      for (let slot = 0; slot < 4; slot++) {
        const key = `0x${slot.toString(16).padStart(64, '0')}` as const
        await anvil.rpc('anvil_setStorageAt', [address, key, await publicClient.getStorageAt({ address: model, slot: key })])
      }
    },
    // From now on one block every few seconds, like a real chain. 0 mines at once again.
    mineEvery: async (seconds: number) => {
      await anvil.rpc('evm_setIntervalMining', [seconds])
      await anvil.rpc('evm_setAutomine', [seconds === 0])
      if (seconds === 0) await anvil.rpc('evm_mine')
    },
    // Sets an allowance directly from the agent wallet, outside txfence.
    approveAsAgent: async (token: Hex, spender: Hex, amount: bigint) => {
      const hash = await createWalletClient({ account: privateKeyToAccount(KEYS[0]), chain: network, transport })
        .writeContract({ address: token, abi: artifacts['TestToken']!.abi, functionName: 'approve', args: [spender, amount] })
      await publicClient.waitForTransactionReceipt({ hash })
    },
  }
}
