# Security model

**txfence is a beta and has not been audited.** Use a wallet that holds only what you can afford to lose. This page says what is checked, what is trusted and what can still go wrong.

## What it is for

An autonomous agent proposes transactions. It may be wrong, confused or misled by text it has read. txfence stands between the agent and the wallet and refuses what your policy does not allow. That only works if the agent cannot reach the private key, the policy or the approval secret in another way.

## How a transaction is checked

1. **What the action says.** Chain, tokens, decimals, contract, recipient, amount and slippage are compared with the policy.
2. **One exact transaction.** It is built with its nonce, gas and data. Only this transaction can be signed.
3. **What it does.** The transaction is simulated on the latest block with `eth_simulateV1`. txfence reads the balance of every token in the policy before and after, follows movements of the native coin, reads who receives tokens of the wallet, and reads the allowances behind every approval event.
4. **Comparison.** Whatever leaves the wallet, including allowances, must be declared by the action and within the limit for that token. Assets that are not in the policy may not move at all. NFTs and approvals for whole collections are always refused. If the called contract is a token of the policy, everyone who receives that token from the wallet has to be in `allowedRecipients`, whatever the method is called.
5. **Caps, rules and approval.** The measured amount is reserved from the caps and counted for the rules before anyone is asked. A person has to agree above the threshold, and whenever a contract call takes money and brings back no token or coin of the policy. They see the measured amounts. Their decision is signed for the chain, sender, receiver, value, data and these amounts.
6. **Check again.** After an approval, when the nonce was used, or when the last check is older than `simulationStalenessMs`, the transaction gets a new nonce and new fees and goes through every check again. Chain, sender, receiver, value and data have to stay the same, and it may not take more of any token than the person agreed to. Otherwise nothing is sent.
7. **Signing.** The signed transaction is compared with the checked one before it is sent.
8. **The result.** It is `success` only if the transaction was mined, worked and was recorded.

If a step fails, gives no answer or gives an answer that makes no sense, the transaction is not sent.

## What it cannot protect against

**The chain can change between the check and the send.** The simulation is a snapshot. Prices move, contracts are upgraded, and a contract can tell a simulation from a real block and behave differently. A malicious contract that you allow can do this on purpose, within the allowances and coins you give it. The gap between the last check and the send is kept short, also after a long wait for a person, but it never closes.

**Caps and rules in memory only cover one running process.** They start at zero after a restart. Two programs, or two windows of an assistant, each have their own. This release has no provider that works across processes.

**A leaked key.** Whoever has it can sign without txfence.

**Contracts you allow.** Allowing a contract means the agent can lose up to its limits and caps through it. txfence checks how much a contract takes, not whether it is honest or safe, and not where it passes the money on to. A call that brings nothing back needs a person, but a router call can return a tiny amount and send the rest elsewhere. That is also true for a `swap`. What limits the damage are `maxSpendPerTx`, `humanApprovalThreshold` and `capLocks`. Without `capLocks` the agent can repeat the call until the wallet is empty, so `validateConfig` warns about contracts without caps. With `allowPaymentsWithoutReturn: true` on an entry, no person is asked about one-way payments to that contract below the threshold.

A pinned `bytecodeHash` on a proxy covers only the proxy, not the code behind it.

**Bad prices.** A swap must declare a slippage and bring in some of the wanted token. txfence does not know what a fair price is and does not check that the router call contains the minimum you declared. A private relay (`mevProtection`) hides the transaction from the public waiting list, but promises no price.

**Losses that are not tokens or coins in the wallet.** Debt in a lending protocol, a position that can be liquidated, voting power or the ownership of a contract are not measured. Neither is what a contract does for tokens that report no standard events and are not in your policy.

**Gas.** Fees are not part of the limits. A cheap action can cost a lot of gas when the network is busy.

**The RPC endpoint.** txfence believes its answers. A dishonest endpoint can show a harmless simulation. Use one you trust.

**The approver.** Whoever has the review link can decide. A person who approves without reading is no protection.

**Several submissions at once.** Within one process, signing is done one at a time per wallet, and a payment can be sent while the one before still waits for its block. If the endpoint cannot do that, or another program keeps using the same wallet, the payment is refused with a message that says so. A payment sent through a private relay is not visible to other endpoints, so the next one is refused with `nonce_changed` until the first is mined.

**The logs.** The audit log and the receipts are plain files. Somebody who can write to them can change them.

## Setting it up safely

- Give the agent its own wallet and keep little in it.
- Keep the key in the environment of the program that runs txfence, not where the agent can read files or run commands.
- Start with low limits, a short list of recipients and a low approval threshold. Set `capLocks` as soon as you allow a contract.
- Run the approval server on another machine or under another user.
- Never retry a transaction with the status `unknown` before looking up its hash.
- Test the policy with `npx @txfence/cli dry-run` on a local copy of the chain, then on a [test network](guide.md#trying-it-on-a-test-network).

## What was tested

The release was tested on local anvil chains with its own test contracts. On public endpoints of all six networks, a small transfer was prepared and simulated, but not signed or sent: see [the list](guide.md#the-rpc-endpoint). No payment was made on a public network. Real routers, private relays, Tenderly traces and the tokens in the built-in list other than USDC were not tested.

## Reporting a problem

Please report security problems [privately](https://github.com/AdityaChauhanX07/txfence/security/advisories/new), not as a public issue.
