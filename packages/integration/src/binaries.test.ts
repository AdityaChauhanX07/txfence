import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

const run = promisify(execFile)
const packageDir = (name: string) => fileURLToPath(new URL('../', import.meta.resolve(name)))

describe('published programs (H1)', () => {
  it.each([
    ['@txfence/cli', 'dist/index.js'],
    ['@txfence/mcp', 'dist/bin.js'],
  ])('H1: %s has one interpreter line and starts', async (name, file) => {
    const path = packageDir(name) + file
    const lines = readFileSync(path, 'utf8').split('\n')
    expect(lines[0]).toBe('#!/usr/bin/env node')
    expect(lines.filter(line => line.startsWith('#!'))).toHaveLength(1)

    const { version } = JSON.parse(readFileSync(packageDir(name) + 'package.json', 'utf8')) as { version: string }
    const { stdout } = await run(process.execPath, [path, '--version'])
    expect(stdout.trim()).toBe(version)
  })
})
