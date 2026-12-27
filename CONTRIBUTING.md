# Contributing to txfence

## Setup

You need Node.js 22 or newer and pnpm 10.

```bash
git clone https://github.com/AdityaChauhanX07/txfence.git
cd txfence
pnpm install
pnpm build
```

## Project structure

| Folder | Content |
|---|---|
| `packages/core` | policy, checks, agent, approvals, caps |
| `packages/evm` | building, simulating, signing and sending on Ethereum-type chains |
| `packages/audit` | audit log |
| `packages/mcp` | MCP server and config file |
| `packages/cli` | the `txfence` command |
| `packages/integration` | end-to-end tests on a local chain, not published |
| `docs` | documentation, also shown on the website |
| `frontend` | website |

The other packages are paused. They are not built or tested, and many of them no longer match the current types.

## Checks

```bash
pnpm typecheck
pnpm test
pnpm test:e2e
```

`pnpm test:e2e` starts its own local chain with anvil, which is installed with the other dependencies. It needs no endpoint and no real key. Never use a real key or a public network in a test.

The tests also run every code block of the README and type check those in `docs/` and in the package READMEs.

## Before you propose a change

- The three commands above pass on Node.js 22 and 24.
- A fix comes with a test that fails without it.
- When something is missing, unknown or cannot be checked, the answer is no. A protection is never skipped silently.
- Nothing that sends a transaction accepts a policy from its caller.
- `@txfence/core` stays free of code for a particular chain.

[Why it is built this way](docs/design.md) explains the reasons.

## Release process

txfence uses [Changesets](https://github.com/changesets/changesets) for version management.

**When making a change that should be released:**

1. Run `pnpm changeset` in the repo root
2. Select which packages changed
3. Select the bump type (patch, minor, major)
4. Write a summary of the change
5. Commit the generated `.changeset/*.md` file with your PR

**To release:**

```bash
# Update versions and changelogs
pnpm version-packages

# Build and publish to npm
pnpm release
```

**Bump type guide:**
- `patch` — bug fixes, documentation, internal refactors with no API change
- `minor` — new features and, before version 1.0, breaking changes
- `major` — breaking changes from version 1.0 on

**Do not manually edit package.json versions.** Let changesets manage them.

## License

By contributing, you agree that your contributions will be licensed under the MIT License.
