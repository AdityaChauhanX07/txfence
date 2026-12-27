import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { arch, platform } from 'node:process'

const PLATFORM_PACKAGES: Record<string, string> = {
  'linux-x64': 'anvil-linux-amd64',
  'linux-arm64': 'anvil-linux-arm64',
  'darwin-x64': 'anvil-darwin-amd64',
  'darwin-arm64': 'anvil-darwin-arm64',
  'win32-x64': 'anvil-win32-amd64',
}

// The wrapper script behind `npx anvil` does not work in 1.7.1, so the binary
// that ships in the platform package is started directly.
export function anvilBinary(): string {
  const override = process.env['ANVIL_BIN']
  if (override !== undefined && override !== '') return override
  const name = PLATFORM_PACKAGES[`${platform}-${arch}`]
  if (name === undefined) throw new Error(`no anvil binary for ${platform}-${arch}: set ANVIL_BIN`)
  const wrapper = createRequire(import.meta.url).resolve('@foundry-rs/anvil/package.json')
  const file = platform === 'win32' ? 'anvil.exe' : 'anvil'
  return createRequire(wrapper).resolve(`@foundry-rs/${name}/bin/${file}`)
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => {
        if (address === null || typeof address === 'string') reject(new Error('no free port'))
        else resolve(address.port)
      })
    })
  })
}

export type Anvil = {
  rpcUrl: string
  rpc: <T = unknown>(method: string, params?: unknown[]) => Promise<T>
  stop: () => Promise<void>
}

// Chain id 1 unless something else is given, so that it can stand in for "ethereum".
export async function startAnvil(args: string[] = [], chainId = 1): Promise<Anvil> {
  const port = await freePort()
  const rpcUrl = `http://127.0.0.1:${port}`
  const child: ChildProcess = spawn(
    anvilBinary(),
    ['--host', '127.0.0.1', '--port', String(port), '--chain-id', String(chainId), '--silent', ...args],
    { stdio: 'ignore' },
  )
  let failure: Error | undefined
  child.once('error', err => { failure = err })

  const rpc = async <T>(method: string, params: unknown[] = []): Promise<T> => {
    const response = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
    const body = await response.json() as { result?: T; error?: { message: string } }
    if (body.error !== undefined) throw new Error(`${method}: ${body.error.message}`)
    return body.result as T
  }

  const deadline = Date.now() + 15_000
  for (;;) {
    if (failure !== undefined) throw failure
    try {
      await rpc('eth_chainId')
      break
    } catch (err) {
      if (Date.now() > deadline) throw err
      await new Promise(resolve => setTimeout(resolve, 50))
    }
  }

  return {
    rpcUrl,
    rpc,
    stop: () => new Promise(resolve => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve()
      child.once('exit', () => resolve())
      child.kill()
    }),
  }
}
