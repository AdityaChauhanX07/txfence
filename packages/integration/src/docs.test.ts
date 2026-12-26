import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { token } from '@txfence/core'
import type { Hex } from 'viem'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startAnvil } from './support/anvil.js'
import type { Anvil } from './support/anvil.js'
import { AGENT, KEYS, startTestChain, usdc } from './support/chain.js'
import { CLI, makeFolder, MCP } from './support/programs.js'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const require = createRequire(import.meta.url)

type Block = { language: string; code: string }
const blocksOf = (file: string): Block[] =>
  [...readFileSync(join(root, file), 'utf8').matchAll(/^```(\w+)\n(.*?)^```$/gms)]
    .map(([, language = '', code = '']) => ({ language, code: code.trimEnd() }))

const released = ['core', 'evm', 'audit', 'mcp', 'cli'].map(name => `packages/${name}/README.md`)
const documents = [
  'README.md', 'MIGRATION.md', 'CONTRIBUTING.md', 'SECURITY.md', 'examples/treasury-agent/README.md',
  ...readdirSync(join(root, 'docs')).filter(f => f.endsWith('.md')).map(f => `docs/${f}`),
  ...released,
]

// Runs a command line as written, with the programs of this workspace behind npx.
function run(line: string, cwd: string, env: Record<string, string> = {}): { code: number | null; output: string } {
  const script = `npx() { local name=$1; shift; case $name in txfence) node '${CLI}' "$@";; txfence-mcp) node '${MCP}' "$@";; *) return 99;; esac; }\n${line}`
  const { status, stdout, stderr } = spawnSync('bash', ['-c', script], { cwd, env: { PATH: `${dirname(process.execPath)}:${process.env['PATH']}`, ...env }, encoding: 'utf8' })
  return { code: status, output: stdout + stderr }
}

describe('README', () => {
  const [install, startChain, quickstart, runIt, answer, installCli, commands, mcp, ...others] = blocksOf('README.md')
  let chain: Anvil
  beforeAll(async () => { chain = await startAnvil() })
  afterAll(() => chain.stop())

  it('has only code that is run here', () => {
    expect(others).toEqual([])
    expect(install?.code).toBe('npm install @txfence/core @txfence/evm')
    expect(startChain?.code).toBe('anvil --chain-id 1')
    expect(installCli?.code).toBe('npm install @txfence/cli @txfence/core @txfence/evm @txfence/mcp')
  })

  it('the quick start does what the README says', () => {
    const local = 'http://127.0.0.1:8545'
    expect(quickstart?.code).toContain(local)
    const folder = makeFolder({ 'quickstart.mjs': quickstart!.code.replace(local, chain.rpcUrl) })
    const { code, output } = run(runIt!.code, folder)
    expect(output.trimEnd().replace(/0x[0-9a-f]{64}/, '0x…')).toBe(answer?.code)
    expect(code).toBe(0)
  })

  it('is what the website shows', () => {
    const page = readFileSync(join(root, 'frontend/components/homepage/quick-start.tsx'), 'utf8')
    const literal = /const quickStartCode = `(.*?[^\\])`;/s.exec(page)?.[1] ?? ''
    expect(literal.replace(/\\([\\`$])/g, '$1')).toBe(quickstart?.code)

    const start = readFileSync(join(root, 'frontend/components/homepage/hero.tsx'), 'utf8').replace(/\s+/g, ' ')
    for (const words of ['Beta. Not audited.', 'Ethereum-type chains only', 'only what you can afford to lose']) expect(start).toContain(words)
  })

  it('the commands work in this order', () => {
    const folder = makeFolder()
    const [init, check, action] = commands!.code.split('\n').map(line => run(line, folder))
    expect(init).toMatchObject({ code: 0 })
    expect(check).toMatchObject({ code: 0, output: expect.stringContaining('Config: VALID') as string })
    expect(action).toMatchObject({ code: 1, output: expect.stringContaining('Add it to "allowedRecipients"') as string })
  })

  it('the server starts with the given settings and has ten tools', async () => {
    const folder = makeFolder()
    run('npx txfence init', folder)
    const { command, args } = (JSON.parse(mcp!.code) as { mcpServers: { txfence: { command: string; args: string[] } } }).mcpServers.txfence
    expect([command, args[0]]).toEqual(['npx', 'txfence-mcp'])
    const client = new Client({ name: 'test', version: '1' })
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [MCP, ...args.slice(1).map(a => a.replace('/path/to', folder))],
      env: { PATH: process.env['PATH'] ?? '' },
      stderr: 'ignore',
    }))
    expect((await client.listTools()).tools).toHaveLength(10)
    await client.close()
  })
})

describe('the other documents', () => {
  it('have TypeScript that matches the packages', () => {
    const folder = makeFolder({
      'package.json': '{ "type": "module" }',
      'names.d.ts': `import type { Agent, AgentOptions, Policy } from '@txfence/core'
declare global {
  const policy: Policy
  const options: AgentOptions
  const agent: Agent
  function sendToApprover(message: string): Promise<void>
  function getRouterCall(): Promise<\`0x\${string}\`>
}`,
      'tsconfig.json': JSON.stringify({
        extends: relative(dirname(join(root, 'packages/integration/.tmp/x/tsconfig.json')), join(root, 'tsconfig.json')),
        compilerOptions: { noEmit: true, declaration: false, declarationMap: false, types: ['node'], noUnusedLocals: false },
        include: ['*.ts'],
      }),
    })
    let count = 0
    for (const file of documents) {
      blocksOf(file).filter(b => b.language === 'ts').forEach(({ code }, i) => {
        writeFileSync(join(folder, `${file.replace(/\W/g, '_')}_${i + 1}.ts`), `${code}\nexport {}\n`)
        count++
      })
    }
    expect(count).toBeGreaterThan(15)
    const { status, stdout } = spawnSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', folder], { encoding: 'utf8' })
    expect(stdout).toBe('')
    expect(status).toBe(0)
  })

  it('have commands with options that exist', () => {
    const folder = makeFolder()
    run('npx txfence init', folder)
    const lines = [...new Set(documents.flatMap(blocksOfBash).flatMap(code => code.split('\n')).filter(l => l.startsWith('npx txfence') && !l.includes(' init')))]
    expect(lines.length).toBeGreaterThan(3)
    for (const line of lines) {
      const { output } = run(line, folder)
      expect(output, line).not.toMatch(/error: |is needed|needs --|must be/)
    }
  })

  it('have links that lead somewhere', () => {
    const slug = (heading: string) => heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-')
    const broken: string[] = []
    for (const file of documents) {
      const text = readFileSync(join(root, file), 'utf8')
      for (const [, target = ''] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
        const own = target.replace(/^https:\/\/github\.com\/AdityaChauhanX07\/txfence(\/(blob|tree)\/main\/)?/, '/')
        if (/^(https?:|mailto:)/.test(own) || own.startsWith('/actions') || own.startsWith('//')) continue
        if (own.startsWith('/security') || own.startsWith('/issues')) continue
        const [path = '', anchor] = own.split('#')
        const destination = path === '/' ? 'README.md' : path === '' ? file : path.startsWith('/') ? path.slice(1) : join(dirname(file), path)
        const full = join(root, destination)
        const headings = () => [...readFileSync(full, 'utf8').matchAll(/^#+ (.*)$/gm)].map(([, h = '']) => slug(h))
        if (!existsSync(full) || (anchor !== undefined && !headings().includes(anchor))) broken.push(`${file}: ${target}`)
      }
    }
    expect(broken).toEqual([])
  })

  it('do not claim what is not there', () => {
    for (const file of documents.filter(f => !['MIGRATION.md', 'CONTRIBUTING.md', 'SECURITY.md'].includes(f))) {
      const text = readFileSync(join(root, file), 'utf8')
      expect(text, file).not.toMatch(/formal(ly)? verif|\d+\+? tests|v0\.\d+\.\d+|production.ready|merkle/i)
    }
    for (const file of ['README.md', 'docs/README.md', ...released]) {
      const start = readFileSync(join(root, file), 'utf8').slice(0, 2500)
      for (const words of ['Beta. Not audited.', 'Ethereum-type chains only', 'only what you can afford to lose']) expect(start, file).toContain(words)
    }
  })
})

const blocksOfBash = (file: string): string[] => blocksOf(file).filter(b => b.language === 'bash').map(b => b.code)

describe('the treasury example', () => {
  const folder = join(root, 'examples/treasury-agent')
  const tsx = require.resolve('tsx/cli')

  it('pays, asks and refuses as described', async () => {
    const chain = await startTestChain()
    try {
      const address = token('USDC', 'ethereum').address as Hex
      await chain.placeToken(address, 6)
      await chain.write('TestToken', address, 'mint', [AGENT, usdc('5000')])
      const env = { ...process.env, AGENT_PRIVATE_KEY: KEYS[0], ETHEREUM_RPC_URL: chain.rpcUrl }
      const copy = makeFolder({ 'package.json': '{ "type": "module" }' })
      for (const name of ['run.ts', 'policy.ts']) writeFileSync(join(copy, name), readFileSync(join(folder, name)))
      mkdirSync(join(copy, 'data'))

      const dry = execFileSync(process.execPath, [tsx, 'run.ts'], { cwd: copy, env, encoding: 'utf8' })
      expect(dry.match(/would be sent$/gm)).toHaveLength(1)
      const sent = execFileSync(process.execPath, [tsx, 'run.ts', '--execute'], { cwd: copy, env, encoding: 'utf8' })
      expect(sent.match(/ {2}(success|policy_rejected)/g)).toEqual(['  success', '  success', '  policy_rejected', '  policy_rejected'])
      expect(sent).toContain('approved by hand: 500 USDC')
    } finally {
      await chain.stop()
    }
  })

  it('compares two policies', () => {
    const output = execFileSync(process.execPath, [tsx, join(folder, 'simulate-policy-change.ts')], { encoding: 'utf8' })
    expect(output).toContain('transfer 1000 USDC: allowed -> refused (spend_exceeds_cap)')
  })

  it('has an intent that can be read', () => {
    const cwd = makeFolder()
    run('npx txfence init', cwd)
    const { output } = run(`npx txfence intent validate --intent '${join(folder, 'example-intent.json')}'`, cwd)
    expect(output).toContain('may not receive funds')
  })
})
