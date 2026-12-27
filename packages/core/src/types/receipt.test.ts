import { describe, expect, it } from 'vitest'
import { formatExecutionFailureReason } from './receipt.js'
import type { ExecutionFailureReason } from './receipt.js'

describe('formatExecutionFailureReason', () => {
  it.each<ExecutionFailureReason['code']>(['signing_failed', 'nonce_changed', 'approval_failed', 'unexpected_error'])(
    'says for %s that nothing was sent, and why',
    code => {
      const output = formatExecutionFailureReason({ code, message: 'key not found' })
      expect(output).toMatch(/nothing was sent/i)
      expect(output).toContain('key not found')
    },
  )
})
