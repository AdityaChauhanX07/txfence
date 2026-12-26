import type { TestProject } from 'vitest/node'
import { compileContracts } from './compile.js'
import type { Artifacts } from './compile.js'

declare module 'vitest' {
  export interface ProvidedContext {
    artifacts: Artifacts
  }
}

export default function setup(project: TestProject): void {
  project.provide('artifacts', compileContracts())
}
