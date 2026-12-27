import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll } from 'vitest'

export const packageDir = (name: string): string =>
  fileURLToPath(new URL('./', import.meta.resolve(`${name}/package.json`)))

export const CLI = join(packageDir('@txfence/cli'), 'dist/index.js')
export const MCP = join(packageDir('@txfence/mcp'), 'dist/bin.js')

// A folder inside this package, so that the config in it finds the workspace packages.
export function makeFolder(files: Record<string, string> = {}): string {
  const root = fileURLToPath(new URL('../../.tmp/', import.meta.url))
  mkdirSync(root, { recursive: true })
  const folder = mkdtempSync(join(root, 'test-'))
  for (const [name, content] of Object.entries({ 'package.json': '{ "type": "commonjs" }', ...files })) {
    writeFileSync(join(folder, name), content)
  }
  afterAll(() => rmSync(folder, { recursive: true, force: true }))
  return folder
}

export type RunResult = { code: number; stdout: string; output: string }

// Runs the CLI in a folder, with only the given variables on top of PATH.
export const txfence = (folder: string, args: string[], env: Record<string, string> = {}): Promise<RunResult> =>
  new Promise(resolve => {
    execFile(process.execPath, [CLI, ...args], { cwd: folder, env: { PATH: process.env['PATH'], ...env } }, (error, stdout, stderr) => {
      resolve({ code: error === null ? 0 : Number(error.code), stdout, output: stdout + stderr })
    })
  })
