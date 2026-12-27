# Command line

```bash
npm install @txfence/cli @txfence/core @txfence/evm @txfence/mcp
npx @txfence/cli init
```

`init` writes `txfence.config.ts`. It starts strict: at most 1000 USDC or 0.1 ETH per transaction, approval above 100 USDC or 0.01 ETH, and nobody may receive anything until you add them. `npx @txfence/cli check-policy` passes on it as it is.

The private key and the endpoint come from the environment, never from the file:

| Variable | Meaning |
|---|---|
| `AGENT_PRIVATE_KEY` | Key of the agent's wallet. Not needed for `check-policy` |
| `ETHEREUM_RPC_URL` | Endpoint that supports `eth_simulateV1`. Without it `http://127.0.0.1:8545` is used |

```bash
export AGENT_PRIVATE_KEY=0x…
export ETHEREUM_RPC_URL=http://127.0.0.1:8545
```

In PowerShell on Windows:

```powershell
$env:AGENT_PRIVATE_KEY = "0x…"
$env:ETHEREUM_RPC_URL = "http://127.0.0.1:8545"
```

The config is for Ethereum. The guide says how to change it to [a test network](guide.md#trying-it-on-a-test-network), where coins are worth nothing.

## Commands

| Command | What it does | Sends? |
|---|---|---|
| `init` | Creates a config | no |
| `check-policy` | Checks the config and, if you describe one, an action. Needs no wallet and no endpoint | no |
| `simulate` | Shows only the simulation of an action | no |
| `dry-run` | Runs every check, with the simulation | no |
| `submit` | The same as `dry-run`. With `--execute` it signs and sends | only with `--execute` |
| `intent validate` | Checks a file with several steps | no |
| `intent submit` | The same. With `--execute` it sends the steps one after another | only with `--execute` |
| `receipt` | Looks up a transaction by its hash | no |
| `diff` | Shows which actions a changed policy treats differently | no |
| `replay` | Checks an audit log against another policy | no |
| `policy-snapshot` | Prints the version ID of the policy | no |

`npx @txfence/cli <command> --help` lists the options.

## Describing an action

Write amounts the way you say them. The decimals come from the policy.

```bash
npx @txfence/cli dry-run --kind transfer --chain ethereum --token USDC --amount 25 --to 0x70997970C51812dc3A010C7d01b50e0d17dc79C8
```

```bash
npx @txfence/cli dry-run --kind contract_call --chain ethereum --contract 0x5FbDB2315678afecb367f032d93F642f64180aa3 --method "deposit(uint256)" --args '["25000000"]' --spend-token USDC --spend-amount 25
```

Arguments in `--args` are passed on as they are, so amounts there are in base units.

A swap needs `--from-token`, `--from-amount`, `--to` (the token you want), `--via` (the router), `--slippage` in basis points and `--calldata` with the router call.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | It worked, or it would be sent |
| 1 | Refused, not sent, reverted, or an error in the input. For `diff` and `replay`: something is newly refused |
| 2 | Only some steps of an intent were done |
| 3 | The outcome is unknown. Look up the hash before you try again |

## Caps and rules

Each command is a new process, so caps and rules in memory would start at zero every time. `submit --execute` and `intent submit --execute` therefore refuse a policy with `capLocks` or `temporalRules`, unless their provider says that it works across processes. Use the [MCP server](mcp.md) or your own long-running program for these policies.
