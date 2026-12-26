# Treasury agent

An agent that pays a supplier within a policy: at most 1000 USDC per payment, 2000 USDC per hour and 10,000 USDC in total. Above 100 USDC a person has to agree.

Run it against a local copy of Ethereum, not with real money. You need [Foundry](https://getfoundry.sh) and an endpoint for Ethereum:

```bash
anvil --fork-url <an Ethereum endpoint> --chain-id 1
```

Build the packages once in the main folder:

```bash
pnpm install && pnpm build
```

Then, in this folder, with the public test key of anvil:

```bash
export AGENT_PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
npx tsx run.ts
```

This only checks. The test account has no USDC on a copy of Ethereum, so the first payment is reported as one that would fail, until you give it some. `npx tsx run.ts --execute` sends for real, to the chain in `ETHEREUM_RPC_URL`.

```bash
npx tsx simulate-policy-change.ts
```

shows what a stricter policy would refuse. It needs no chain.

`data/` holds the receipts and the audit log.
