import { describe, it, expect } from 'vitest'
import { noopTelemetry } from './noop.js'
import { runPipeline } from '../agent/pipeline.js'
import type { TelemetryProvider, Span } from './types.js'
import type { AgentOptions } from '../agent/options.js'
import { makeAdapter, makeOptions, makePolicy, makeTransfer } from '../testing/fixtures.js'

// ── noopTelemetry ─────────────────────────────────────────────────────────────

describe('noopTelemetry', () => {
  it('startSpan returns a span with working no-op methods', () => {
    const span = noopTelemetry.startSpan('test')
    expect(() => span.setAttribute('key', 'value')).not.toThrow()
    expect(() => span.setStatus('ok')).not.toThrow()
    expect(() => span.end()).not.toThrow()
  })

  it('startSpan with attributes does not throw', () => {
    expect(() => noopTelemetry.startSpan('test', {
      'string': 'value',
      'number': 42,
      'boolean': true,
    })).not.toThrow()
  })
})

// ── TelemetryProvider — pipeline integration ──────────────────────────────────

function makeMockTelemetry(): {
  provider: TelemetryProvider
  spans: Array<{ name: string; attributes: Record<string, string | number | boolean>; ended: boolean }>
} {
  const spans: Array<{
    name: string
    attributes: Record<string, string | number | boolean>
    ended: boolean
  }> = []

  const provider: TelemetryProvider = {
    startSpan: (name, attributes = {}) => {
      const span = { name, attributes: { ...attributes }, ended: false }
      spans.push(span)
      const spanRef: Span = {
        setAttribute: (key, value) => { span.attributes[key] = value },
        setStatus: (status, message) => {
          span.attributes['_status'] = status
          if (message !== undefined) span.attributes['_status_message'] = message
        },
        end: () => { span.ended = true },
      }
      return spanRef
    },
  }

  return { provider, spans }
}

const run = (telemetryProvider?: TelemetryProvider, overrides: Partial<AgentOptions> = {}) =>
  runPipeline(makeTransfer(), makeOptions({ ...(telemetryProvider !== undefined ? { telemetryProvider } : {}), ...overrides }))

describe('TelemetryProvider — pipeline integration', () => {
  it('starts and ends a pipeline span', async () => {
    const { provider, spans } = makeMockTelemetry()
    await run(provider)
    const pipelineSpan = spans.find(s => s.name === 'txfence.pipeline')
    expect(pipelineSpan).toBeDefined()
    expect(pipelineSpan?.ended).toBe(true)
  })

  it('records the chain and action kind on the pipeline span', async () => {
    const { provider, spans } = makeMockTelemetry()
    await run(provider)
    const pipelineSpan = spans.find(s => s.name === 'txfence.pipeline')
    expect(pipelineSpan?.attributes['txfence.chain']).toBe('ethereum')
    expect(pipelineSpan?.attributes['txfence.action.kind']).toBe('transfer')
  })

  it('records policy_rejected status on pipeline span', async () => {
    const { provider, spans } = makeMockTelemetry()
    await run(provider, { policy: makePolicy({ chains: ['base'] }) })
    const pipelineSpan = spans.find(s => s.name === 'txfence.pipeline')
    expect(pipelineSpan?.attributes['txfence.status']).toBe('policy_rejected')
    expect(pipelineSpan?.ended).toBe(true)
  })

  it('ends every span even when signing fails', async () => {
    const { provider, spans } = makeMockTelemetry()
    await run(provider, { adapters: { ethereum: makeAdapter({ sign: () => Promise.reject(new Error('no')) }) } })
    expect(spans.every(s => s.ended)).toBe(true)
    const pipelineSpan = spans.find(s => s.name === 'txfence.pipeline')
    expect(pipelineSpan?.ended).toBe(true)
  })

  it('starts an eval span', async () => {
    const { provider, spans } = makeMockTelemetry()
    await run(provider)
    const evalSpan = spans.find(s => s.name === 'txfence.policy.evaluate')
    expect(evalSpan).toBeDefined()
    expect(evalSpan?.ended).toBe(true)
  })

  it('works correctly with no telemetry provider (no regression)', async () => {
    const result = await run()
    expect(result.status).toBe('success')
  })
})
