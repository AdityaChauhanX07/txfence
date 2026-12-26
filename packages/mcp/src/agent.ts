import { createAgent } from '@txfence/core'
import type { Agent } from '@txfence/core'
import type { TxfenceConfig } from './config.js'

export type ConfiguredAgentOptions = {
  // The process ends after one submission, so nothing it remembers can protect the next.
  oneShot?: boolean
}

// The one place where the MCP server and the CLI turn a config into an agent, so
// that every protection in the config applies to both.
export function createConfiguredAgent(config: TxfenceConfig, options: ConfiguredAgentOptions = {}): Agent {
  const { signer, policy, capLockProvider, eventStore } = config
  if (signer === undefined) {
    throw new Error(
      'no wallet is configured. Set the environment variable that "signer" in the txfence config reads the private key from',
    )
  }
  if (options.oneShot === true) {
    const forgotten = [
      ...((policy.capLocks ?? []).length > 0 && capLockProvider?.scope !== 'shared' ? ['capLocks'] : []),
      ...((policy.temporalRules ?? []).length > 0 && eventStore?.scope !== 'shared' ? ['temporalRules'] : []),
    ]
    if (forgotten.length > 0) {
      throw new Error(
        `the policy uses ${forgotten.join(' and ')}, but the configured provider keeps them in memory. ` +
        'This command ends after one submission, so they would never apply. ' +
        'Submit through the MCP server or your own long-running agent, or use a provider with scope "shared"',
      )
    }
  }
  return createAgent({ ...config, signer })
}
