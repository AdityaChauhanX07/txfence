import type { Signer } from '@txfence/core'
import { privateKeyToAccount } from 'viem/accounts'
import type { PrivateKeyAccount } from 'viem/accounts'
import { unsignedFields } from './prepare.js'

// Signs with a key held in memory. Read the key from the environment, never from a
// file in your project. For larger amounts implement Signer with a KMS or a hardware
// wallet.
export function privateKeySigner(privateKey: string): Signer {
  let account: PrivateKeyAccount
  try {
    account = privateKeyToAccount((privateKey.startsWith('0x') ? privateKey : `0x${privateKey}`) as `0x${string}`)
  } catch {
    // The original error can contain the key.
    throw new Error('the private key is not valid. It must be 0x followed by 64 hex characters')
  }
  return {
    address: account.address,
    sign: tx => account.signTransaction(unsignedFields(tx)),
  }
}
