import { describeError, sameAddress } from '@txfence/core'
import type { ChainId, ContractEntry, MetadataVerificationResult, MetadataVerifier } from '@txfence/core'
import { keccak256, parseAbi } from 'viem'
import type { Hex } from 'viem'
import { connect } from './chains.js'

const abi = parseAbi(['function owner() view returns (address)'])

// Checks the pinned bytecode and owner of a contract. A pin that cannot be checked
// counts as wrong. For a proxy only the code of the proxy itself is compared.
export function createEvmMetadataVerifier(rpcUrls: Partial<Record<ChainId, string>>): MetadataVerifier {
  return {
    async verifyContract(entry: ContractEntry): Promise<MetadataVerificationResult> {
      const notVerified = (message: string): MetadataVerificationResult => ({
        verified: false,
        reason: 'contract_not_verified',
        message: `the pinned contract ${entry.address} could not be checked: ${message}`,
      })
      const rpcUrl = rpcUrls[entry.chain]
      if (rpcUrl === undefined) return notVerified(`no rpcUrl is given for ${entry.chain}`)
      const client = connect(entry.chain, rpcUrl)
      const address = entry.address.toLowerCase() as Hex

      if (entry.bytecodeHash !== undefined) {
        try {
          const code = await client.getCode({ address })
          if (code === undefined || keccak256(code) !== entry.bytecodeHash.toLowerCase()) {
            return { verified: false, reason: 'bytecode_hash_mismatch' }
          }
        } catch (error) {
          return notVerified(describeError(error))
        }
      }
      if (entry.ownerAddress !== undefined) {
        try {
          const owner = await client.readContract({ address, abi, functionName: 'owner' })
          if (!sameAddress(owner, entry.ownerAddress)) return { verified: false, reason: 'owner_address_mismatch' }
        } catch {
          return notVerified('it does not answer owner()')
        }
      }
      return { verified: true }
    },
  }
}
