import { NonceChangedError, sameAddress } from '@txfence/core'
import type { AdapterContext, PreparedTransaction, SignedTransaction, Signer } from '@txfence/core'
import { keccak256, parseTransaction, recoverTransactionAddress } from 'viem'
import type { TransactionSerializedEIP1559 } from 'viem'
import { connect } from './chains.js'
import { digestOf } from './prepare.js'

// Signs the prepared transaction and checks that the result is that transaction,
// signed by the expected wallet.
export async function signTransaction(
  tx: PreparedTransaction,
  signer: Signer,
  context: AdapterContext,
): Promise<SignedTransaction> {
  const nonce = await connect(tx.chain, context.rpcUrl).getTransactionCount({ address: tx.from, blockTag: 'pending' })
  if (nonce !== tx.nonce) throw new NonceChangedError()

  const raw = await signer.sign(tx)

  let matches = false
  try {
    const serializedTransaction = raw as TransactionSerializedEIP1559
    const signed = parseTransaction(serializedTransaction)
    const { chainId, to, gas, maxFeePerGas, accessList } = signed
    matches =
      chainId !== undefined && to != null && gas !== undefined && maxFeePerGas !== undefined &&
      (accessList === undefined || accessList.length === 0) &&
      digestOf({
        chainId,
        to,
        gas,
        maxFeePerGas,
        maxPriorityFeePerGas: signed.maxPriorityFeePerGas ?? 0n,
        value: signed.value ?? 0n,
        data: signed.data ?? '0x',
        nonce: signed.nonce ?? 0,
      }) === tx.digest &&
      sameAddress(await recoverTransactionAddress({ serializedTransaction }), tx.from)
  } catch {
    // Not a signed transaction at all.
  }
  if (!matches) throw new Error('the signer did not return this transaction signed by its own address')
  return { raw, hash: keccak256(raw) }
}
