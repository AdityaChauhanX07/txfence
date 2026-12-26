import type { PreparedTransaction, SimulationResult } from '@txfence/core'

export type TenderlyConfig = {
  accountSlug: string
  projectSlug: string
  accessKey: string
}

type TenderlyResponse = {
  simulation?: { status?: boolean; gas_used?: number }
  transaction?: { call_trace?: unknown; state_diff?: unknown; logs?: unknown[] }
}

// Adds a Tenderly trace of the same transaction to a finished simulation. The
// decision never depends on it: it only gives people more to look at.
export async function addTenderlyTrace(
  simulation: SimulationResult,
  tx: PreparedTransaction,
  { accountSlug, projectSlug, accessKey }: TenderlyConfig,
): Promise<SimulationResult> {
  const unavailable: SimulationResult = { ...simulation, caveats: [...simulation.caveats, 'tenderly_unavailable'] }
  try {
    const path = `${encodeURIComponent(accountSlug)}/project/${encodeURIComponent(projectSlug)}`
    const response = await fetch(`https://api.tenderly.co/api/v1/account/${path}/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Access-Key': accessKey },
      body: JSON.stringify({
        network_id: String(tx.chainId),
        from: tx.from,
        to: tx.to,
        input: tx.data,
        value: tx.value.toString(),
        gas: Number(tx.gas),
        block_number: simulation.simulatedAtBlock,
        save_if_fails: false,
        simulation_type: 'full',
      }),
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) return unavailable

    const { simulation: result, transaction } = await response.json() as TenderlyResponse
    if (typeof result?.status !== 'boolean') return unavailable
    return {
      ...simulation,
      coverageLevel: 'deep',
      caveats: result.status ? simulation.caveats : [...simulation.caveats, 'tenderly_disagrees'],
      trace: {
        callTrace: transaction?.call_trace ?? null,
        stateDiff: transaction?.state_diff ?? null,
        logs: transaction?.logs ?? [],
        gasUsed: result.gas_used ?? 0,
      },
    }
  } catch {
    return unavailable
  }
}
