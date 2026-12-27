import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('../../../../', import.meta.url))

export type Block = { language: string; code: string }
export const blocksOf = (file: string): Block[] =>
  [...readFileSync(join(root, file), 'utf8').matchAll(/^```(\w+)\n(.*?)^```$/gms)]
    .map(([, language = '', code = '']) => ({ language, code: code.trimEnd() }))

export const released = ['core', 'evm', 'audit', 'mcp', 'cli'].map(name => `packages/${name}/README.md`)
export const documents = [
  'README.md', 'MIGRATION.md', 'CONTRIBUTING.md', 'SECURITY.md', 'examples/treasury-agent/README.md',
  ...readdirSync(join(root, 'docs')).filter(f => f.endsWith('.md')).map(f => `docs/${f}`),
  ...released,
]

// The settings for an assistant, as the README shows them.
export function serverSettings(): { command: string; args: string[] } {
  const { code } = blocksOf('README.md').find(b => b.language === 'json')!
  return (JSON.parse(code) as { mcpServers: { txfence: { command: string; args: string[] } } }).mcpServers.txfence
}
