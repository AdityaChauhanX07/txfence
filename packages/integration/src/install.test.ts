import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { blocksOf, root, serverSettings } from './support/documents.js'
import { startRegistry } from './support/registry.js'
import type { Registry } from './support/registry.js'

const bash = promisify(execFile)
const versionOf = (name: string): string =>
  (JSON.parse(readFileSync(join(root, 'packages', name, 'package.json'), 'utf8')) as { version: string }).version

// Outside of this repository, with an empty home folder and no program of the workspace
// in PATH, as on the computer of somebody who has just found txfence.
describe('installed from a registry', () => {
  const base = mkdtempSync(join(tmpdir(), 'txfence-install-'))
  const [project, elsewhere, home, packed] = ['project', 'elsewhere', 'home', 'packed'].map(name => join(base, name)) as [string, string, string, string]
  const config = join(project, 'txfence.config.ts')
  let registry: Registry
  let env: Record<string, string>
  const run = async (line: string, cwd: string): Promise<string> => (await bash('bash', ['-c', line], { cwd, env })).stdout

  beforeAll(async () => {
    for (const folder of [project, elsewhere, home, packed]) mkdirSync(folder)
    registry = await startRegistry(packed)
    env = {
      PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
      HOME: home,
      npm_config_registry: registry.url,
      npm_config_cache: join(home, 'cache'),
      npm_config_audit: 'false',
      npm_config_fund: 'false',
      npm_config_update_notifier: 'false',
    }
    const setup = blocksOf('README.md').find(b => b.language === 'bash' && b.code.includes('@txfence/mcp') && b.code.includes('init'))!
    expect(await run(setup.code, project)).toContain('Created txfence.config.ts')
  }, 120_000)
  afterAll(async () => {
    await registry.stop()
    rmSync(base, { recursive: true, force: true })
  })

  it.concurrent('the server starts from another folder with the settings in the README', async ({ expect }) => {
    const { command, args } = serverSettings()
    const given = args.map(arg => arg.replace('/path/to/txfence.config.ts', config))
    expect(given).toContain(config)
    const client = new Client({ name: 'test', version: '1' })
    await client.connect(new StdioClientTransport({ command, args: given, cwd: elsewhere, env, stderr: 'ignore' }), { timeout: 100_000 })
    try {
      expect(client.getServerVersion()).toMatchObject({ name: 'txfence', version: versionOf('mcp') })
      expect((await client.listTools()).tools).toHaveLength(10)
    } finally {
      await client.close()
    }
  }, 120_000)

  it.concurrent('the command line works in the folder of the config and in another one', async ({ expect }) => {
    expect(await run('npx @txfence/cli --version', project)).toBe(`${versionOf('cli')}\n`)
    expect(await run('npx @txfence/mcp --version', project)).toBe(`${versionOf('mcp')}\n`)
    expect(await run(`npx @txfence/cli check-policy --config '${config}'`, elsewhere)).toContain('Config: VALID')
  }, 120_000)

  it('never asks for a package of somebody else', () => {
    expect(registry.missing.filter(name => name.includes('txfence'))).toEqual([])
  })
})
