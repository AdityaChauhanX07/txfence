import { describe, it, expect } from 'vitest'
import type { ApprovalProvider, ApprovalRequest } from '../approval/types.js'

const makeApprovalRequest = (): ApprovalRequest => ({
  token: 'test-token-abc',
  transactionDigest: `0x${'ab'.repeat(32)}`,
  transaction: {
    chain: 'ethereum',
    from: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
    to: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    value: '0',
    data: '0x',
  },
  spends: [{ token: 'USDC', amount: '1000' }],
  reasons: ['1000 USDC is more than the approval threshold of 500 USDC'],
  action: {
    kind: 'transfer',
    chain: 'ethereum',
    token: { token: 'USDC', amount: 1_000_000_000n, decimals: 6 },
    to: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  },
  simulation: { gasEstimate: '21000', coverageLevel: 'measured', caveats: [] },
  policyContext: {
    maxSpendPerTx: [{ token: 'USDC', amount: '10000' }],
    humanApprovalThreshold: [{ token: 'USDC', amount: '500' }],
  },
  requestedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
})

export function approvalProviderContract(
  name: string,
  createProvider: () => ApprovalProvider,
): void {
  describe(name, () => {
    it('request() resolves without throwing', async () => {
      const provider = createProvider()
      await expect(provider.request(makeApprovalRequest())).resolves.toBeUndefined()
    })

    it('poll() returns null for an unknown token', async () => {
      const provider = createProvider()
      expect(await provider.poll('nonexistent-token')).toBeNull()
    })
  })
}
