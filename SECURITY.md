# Security Policy

txfence is a beta and has not been audited. The [security model](docs/security-model.md) says what it protects against and what it cannot.

## Reporting a Vulnerability

If you discover a security vulnerability in txfence, please report it
privately via GitHub's security advisory feature:

https://github.com/AdityaChauhanX07/txfence/security/advisories/new

Do not open a public GitHub issue for security vulnerabilities.

## Response Time

- Acknowledgment within 48 hours
- Initial assessment within 7 days
- Fix timeline communicated within 14 days

## Scope

In scope:
- Policy engine evaluation logic (packages/core/src/engine/)
- Cap lock race conditions (packages/core/src/caps/)
- Measurement and signing (packages/evm/src/)
- The MCP server and the config file (packages/mcp/src/)
- Signed approvals (packages/core/src/approval/)
- Any vulnerability that could cause a policy to approve a transaction it should reject

Out of scope:
- The paused packages (solana, cosmos, react, monitor, provenance, verify, redis, storage-pg, storage-sqlite)
- Vulnerabilities in third-party dependencies (report to the dependency maintainer)
- Issues requiring physical access to infrastructure
- Social engineering attacks

## Supported Versions

| Version | Supported |
|---|---|
| 0.2.x | Yes |
| 0.1.x | No. These versions do not measure what a transaction does. Please move to 0.2 |

## Disclosure Policy

Coordinated disclosure. We ask for 90 days before public disclosure
to give us time to fix and release a patch.
