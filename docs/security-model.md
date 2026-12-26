# Security model

**txfence is a beta and has not been audited.** Use a wallet that holds only what you can afford to lose. This page says what is checked, what is trusted and what can still go wrong.

## What it is for

An autonomous agent proposes transactions. It may be wrong, confused or misled by text it has read. txfence stands between the agent and the wallet and refuses what your policy does not allow. That only works if the agent cannot reach the private key, the policy or the approval secret in another way.

## How a transaction is checked

1. **What the action says.** Chain, tokens, decimals, contract, recipient, amount and slippage are compared with the policy.
2. **One exact transaction.** It is built once, with its nonce, gas and data. It cannot change after this point.
3. **What it does.** The transaction is simulated on the latest block with `eth_simulateV1`. txfence reads the balance of every token in the policy before and after, follows movements of the native coin, and reads the allowances behind every approval event.
4. **Comparison.** Whatever leaves the wallet, including allowances, must be declared by the action and within the limit for that token. Assets that are not in the policy may not move at all. NFTs and approvals for whole collections are always refused.
5. **Caps, rules and approval.** The measured amount is reserved from the caps. If a person has to agree, they see the measured amounts, and their decision is signed for this one transaction.
6. **Signing.** The signed transaction is compared with the checked one before it is sent. If the nonce was used in the meantime, nothing is sent.
7. **The result.** It is `success` only if the transaction was mined, worked and was recorded.

If a step fails, gives no answer or gives an answer that makes no sense, the transaction is not sent.

## What it cannot protect against

**The chain can change between the check and the send.** The simulation is a snapshot. Prices move, contracts are upgraded, and a contract can tell a simulation from a real block and behave differently. A malicious contract that you allow can do this on purpose, within the allowances and coins you give it. `simulationStalenessMs` keeps the gap short but never closes it. After an approval the transaction is not simulated again.

**Caps and rules in memory only cover one running process.** They start at zero after a restart. Two programs, or two windows of an assistant, each have their own. This release has no provider that works across processes.

**A leaked key.** Whoever has it can sign without txfence.

**Contracts you allow.** txfence checks how much they take, not whether they are honest or safe. A pinned `bytecodeHash` on a proxy covers only the proxy, not the code behind it.

**Bad prices.** A swap must declare a slippage and bring in some of the wanted token. txfence does not know what a fair price is and does not check that the router call contains the minimum you declared. A private relay (`mevProtection`) hides the transaction from the public waiting list, but promises no price.

**Losses that are not tokens or coins in the wallet.** Debt in a lending protocol, a position that can be liquidated, voting power or the ownership of a contract are not measured. Neither is what a contract does for tokens that report no standard events and are not in your policy.

**Gas.** Fees are not part of the limits. A cheap action can cost a lot of gas when the network is busy.

**The RPC endpoint.** txfence believes its answers. A dishonest endpoint can show a harmless simulation. Use one you trust.

**The approver.** Whoever has the review link can decide. A person who approves without reading is no protection.

**Several submissions at once.** Within one process, signing is done one at a time per wallet. A transaction that was prepared before another one from the same wallet was sent is refused with `nonce_changed`. Transactions sent from elsewhere with the same wallet can cause the same.

**The logs.** The audit log and the receipts are plain files. Somebody who can write to them can change them.

## Setting it up safely

- Give the agent its own wallet and keep little in it.
- Keep the key in the environment of the program that runs txfence, not where the agent can read files or run commands.
- Start with low limits, a short list of recipients and a low approval threshold.
- Run the approval server on another machine or under another user.
- Never retry a transaction with the status `unknown` before looking up its hash.
- Test the policy with `txfence dry-run` on a local copy of the chain.

## What was tested

The release was tested on local anvil chains with its own test contracts. It was not tested on public networks, with hosted RPC endpoints, with real routers or with every token in the built-in list.

## Reporting a problem

Please report security problems [privately](https://github.com/AdityaChauhanX07/txfence/security/advisories/new), not as a public issue.
