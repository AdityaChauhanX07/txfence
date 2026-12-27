import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import type { Abi, Hex } from 'viem'

export type Artifact = { abi: Abi; bytecode: Hex }
export type Artifacts = Record<string, Artifact>

type SolcOutput = {
  errors?: Array<{ severity: string; formattedMessage: string }>
  contracts: Record<string, Record<string, { abi: Abi; evm: { bytecode: { object: string } } }>>
}

export function compileContracts(): Artifacts {
  const solc = createRequire(import.meta.url)('solc') as { compile: (input: string) => string }
  const file = 'TestContracts.sol'
  const content = readFileSync(new URL(`../../contracts/${file}`, import.meta.url), 'utf8')
  const output = JSON.parse(solc.compile(JSON.stringify({
    language: 'Solidity',
    sources: { [file]: { content } },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: 'cancun',
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
    },
  }))) as SolcOutput

  const errors = (output.errors ?? []).filter(e => e.severity === 'error')
  if (errors.length > 0) throw new Error(errors.map(e => e.formattedMessage).join('\n'))

  return Object.fromEntries(
    Object.entries(output.contracts[file] ?? {}).map(([name, c]) => [
      name,
      { abi: c.abi, bytecode: `0x${c.evm.bytecode.object}` as Hex },
    ]),
  )
}
