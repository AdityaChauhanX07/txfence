import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { basename, join } from 'node:path'
import { root } from './documents.js'

type Manifest = { name: string; version: string }
type Found = { manifest: Manifest; tarball: () => Buffer }
const OWN = ['core', 'evm', 'audit', 'mcp', 'cli']

export type Registry = { url: string; missing: string[]; stop: () => Promise<void> }

// Answers like the npm registry, from this machine only. It has the packages of this
// workspace as they would be published and, taken from node_modules, what they depend on.
// Nothing else exists here, so a wrong package name fails.
export async function startRegistry(folder: string): Promise<Registry> {
  const found = new Map<string, Found[]>()
  for (const name of OWN) {
    execFileSync('pnpm', ['pack', '--pack-destination', folder], { cwd: join(root, 'packages', name), stdio: 'ignore' })
    const { version } = JSON.parse(readFileSync(join(root, 'packages', name, 'package.json'), 'utf8')) as Manifest
    const file = join(folder, `txfence-${name}-${version}.tgz`)
    const manifest = JSON.parse(execFileSync('tar', ['-xzOf', file, 'package/package.json'], { encoding: 'utf8' })) as Manifest
    found.set(manifest.name, [{ manifest, tarball: () => readFileSync(file) }])
  }

  const store = join(root, 'node_modules/.pnpm')
  const stored = readdirSync(store)
  function lookUp(name: string): Found[] {
    const known = found.get(name)
    if (known !== undefined) return known
    const versions = new Map<string, Found>()
    for (const entry of stored.filter(e => e.startsWith(`${name.replace('/', '+')}@`))) {
      const source = join(store, entry, 'node_modules', name)
      if (!existsSync(join(source, 'package.json'))) continue
      const manifest = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8')) as Manifest
      versions.set(manifest.version, {
        manifest,
        // Packed from a copy: files that share their content are links in the store, and npm drops links.
        tarball: () => {
          const copy = join(folder, `${entry}-files`, 'package')
          cpSync(source, copy, { recursive: true, filter: path => basename(path) !== 'node_modules' })
          return execFileSync('tar', ['-cf', '-', '-C', join(copy, '..'), 'package'], { maxBuffer: 2 ** 28 })
        },
      })
    }
    found.set(name, [...versions.values()])
    return found.get(name)!
  }

  const missing: string[] = []
  const server = createServer((request, response) => {
    const [name = '', version] = decodeURIComponent((request.url ?? '').slice(1)).split('/-/')
    const packages = lookUp(name)
    const wanted = packages.find(p => p.manifest.version === version)
    if (wanted !== undefined) return void response.end(wanted.tarball())
    if (packages.length === 0 || version !== undefined) {
      missing.push(name)
      return void response.writeHead(404).end('{}')
    }
    const url = `http://${request.headers.host}/${name}/-/`
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({
      name,
      'dist-tags': { latest: packages.at(-1)!.manifest.version },
      versions: Object.fromEntries(packages.map(({ manifest }) =>
        [manifest.version, { ...manifest, dist: { tarball: url + manifest.version } }])),
    }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    missing,
    stop: () => new Promise(resolve => { server.close(() => resolve()); server.closeAllConnections() }),
  }
}
