// Stops asking an RPC endpoint that keeps failing. While the breaker is open every
// transaction is refused without a request.
//
// Only an endpoint that cannot answer counts as a failure. A transaction that would
// revert does not.
//
//   const breaker = createCircuitBreaker({ failureThreshold: 5 })
//   const adapters = { ethereum: wrapAdapterWithCircuitBreaker(createEvmAdapter(), breaker, 'ethereum') }

import type { ChainAdapter } from '../agent/adapter.js'
import { describeError } from '../errors/describe.js'
import type { ChainId } from '../types/policy.js'
import type { SimulationFailure, SimulationResult } from '../types/simulation.js'
import type { CircuitBreaker } from './types.js'

export function wrapAdapterWithCircuitBreaker(
  adapter: ChainAdapter,
  breaker: CircuitBreaker,
  chain: ChainId,
): ChainAdapter {
  const guard = async <T>(
    work: () => Promise<T>,
    failureOf: (result: T) => SimulationFailure | undefined,
    refuse: (failure: SimulationFailure) => T,
  ): Promise<T> => {
    if (breaker.isOpen()) {
      return refuse({ kind: 'rpc_error', message: `the circuit breaker for ${chain} is open after repeated RPC failures` })
    }
    try {
      const result = await work()
      const failure = failureOf(result)
      if (failure === undefined) breaker.recordSuccess()
      else if (failure.kind === 'rpc_error') breaker.recordFailure()
      return result
    } catch (error) {
      breaker.recordFailure()
      return refuse({ kind: 'rpc_error', message: describeError(error) })
    }
  }

  const failedSimulation = (failure: SimulationFailure): SimulationResult => ({
    success: false,
    wouldRevert: false,
    failure,
    chain,
    simulatedAtBlock: 0,
    gasEstimate: 0n,
    gasBufferApplied: 0,
    coverageLevel: 'none',
    caveats: [],
    provider: 'eth_simulateV1',
  })

  return {
    ...adapter,
    prepare: (action, context) =>
      guard(
        () => adapter.prepare(action, context),
        result => (!result.ok && 'failure' in result ? result.failure : undefined),
        failure => ({ ok: false, failure }),
      ),
    simulate: (transaction, context) =>
      guard(() => adapter.simulate(transaction, context), result => result.failure, failedSimulation),
  }
}
