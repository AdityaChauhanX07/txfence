# Why it is built this way

Programs that decide on their own are starting to hold wallets. Most of what goes wrong with them is not a stolen key or a broken contract. The agent does something nobody wanted: it spends too much, trusts the wrong data, or tries again when it should not. [How agents fail](failure-taxonomy.md) lists the cases.

Tests do not help much here, because the agent decides anew each time. A rule in the prompt does not help either, because the agent can be talked out of it. The limit has to sit outside the agent, at the point where a transaction is signed. That is all txfence does.

## The decisions

**Measure, do not trust.** An action is a description, and descriptions can be wrong. txfence builds the transaction, simulates that exact one and measures what leaves the wallet. The description only says what the agent believed. If the two differ, the transaction is refused.

**One transaction from start to end.** The signed transaction is exactly the one that was simulated last. A person agrees to a chain, sender, receiver, value, data and measured amounts, tied together by one hash. If the nonce or the fees have to change after that, everything is checked again, and it may not take more than the person agreed to. A check of something similar would be worth nothing.

**No means no, and so does silence.** A missing limit, an endpoint that does not answer, an approval that times out, a contract that cannot be verified: each ends in a refusal. An agent is not even created if its policy asks for a protection that is not there.

**The policy belongs to the owner.** The agent receives it when it is created. No function that sends a transaction accepts another one, and the MCP tools do not either.

**Honest results.** After a transaction has been handed to the network, "failed" is a dangerous word. txfence says `reverted` when it knows that, and `unknown` when it does not. Budgets stay reserved until it is clear that nothing moved.

**Small.** Version 0.1 had many packages, and some of them claimed more than they did. Version 0.2 has five, for one family of chains. The rest is paused until it meets the same standard.

## How the code is divided

`@txfence/core` holds the policy, the checks and the order in which things happen. It knows nothing about a particular chain. `@txfence/evm` builds, simulates, signs and sends. `@txfence/mcp` and `@txfence/cli` both turn the same config file into the same agent, so there is one path to a sent transaction, in `packages/core/src/agent/pipeline.ts`.

Older choices are recorded in [docs/decisions](https://github.com/AdityaChauhanX07/txfence/tree/main/docs/decisions).
