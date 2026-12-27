# How agents fail

These are the failures txfence was built for: how each one happens, and what version 0.2 does about it. "Reduces" means that it can still happen.

| # | Failure | txfence |
|---|---|---|
| 1 | [The transaction is not what the agent says](#1-the-transaction-is-not-what-the-agent-says) | prevents, as far as the simulation shows it |
| 2 | [The chain changes after the check](#2-the-chain-changes-after-the-check) | reduces |
| 3 | [A swap at a bad price](#3-a-swap-at-a-bad-price) | reduces a little |
| 4 | [Two agents spend the same budget](#4-two-agents-spend-the-same-budget) | prevents, in one process |
| 5 | [No answer is taken as yes](#5-no-answer-is-taken-as-yes) | prevents |
| 6 | [A forged approval](#6-a-forged-approval) | prevents, as long as secret and link stay private |
| 7 | [An outdated list of contracts](#7-an-outdated-list-of-contracts) | reduces |
| 8 | [The wrong chain](#8-the-wrong-chain) | prevents |
| 9 | [Too little gas](#9-too-little-gas) | reduces |
| 10 | [Many small transactions](#10-many-small-transactions) | prevents, in one process and with caps or rules |
| 11 | [Half of a plan is carried out](#11-half-of-a-plan-is-carried-out) | reduces |
| 12 | [A lost result leads to a second payment](#12-a-lost-result-leads-to-a-second-payment) | reduces |
| 13 | [A policy that says the wrong thing](#13-a-policy-that-says-the-wrong-thing) | reduces |

## 1. The transaction is not what the agent says

The agent proposes a small swap, but the calldata approves an unlimited amount. It may have copied the data from a hostile page.

txfence does not trust the description. It simulates the exact transaction and measures what leaves the wallet, including allowances. If that is more than declared or allowed, it is refused.

What a contract on your list does with the money it receives is another matter. A call that brings nothing back needs a person, but a router can return a tiny amount and send the rest elsewhere. Allowing a contract means the agent can lose up to its limits and caps through it.

## 2. The chain changes after the check

Between the check and the block, prices move and contracts change. A contract can also behave differently in a simulation.

txfence simulates on the latest block and sends right after the check. When a person was asked or the last check is older than `simulationStalenessMs`, every check runs again first. The gap remains.

## 3. A swap at a bad price

A swap goes through at a much worse price than expected, because the pool moved or somebody traded around it.

The limit has to be inside the router call. txfence refuses swaps without a declared slippage and swaps that bring in nothing, but it does not check the minimum in the call. `mevProtection` sends through a private relay on Ethereum.

## 4. Two agents spend the same budget

Both read "2000 left", and both spend 2000.

Caps are reserved before anything is sent, one after another. In memory that covers all agents of one process that share a provider. Two processes do not see each other.

## 5. No answer is taken as yes

A person is asked and does not answer, and the program goes ahead.

In txfence no answer always means no. That cannot be configured.

## 6. A forged approval

Somebody answers the approval request instead of the person, or the agent approves itself.

Decisions are signed with a shared secret for one request, with its receiver, data and measured amounts. The agent never sees the link. Whoever has the link or the secret can approve, so keep both away from it.

## 7. An outdated list of contracts

A contract on the list was upgraded, sold or attacked.

Entries can expire and can pin the code and the owner. The code behind a proxy is not covered.

## 8. The wrong chain

A transaction meant for one chain is sent on another.

Every transaction carries the ID of its chain, and the endpoint is asked which chain it serves before each one.

## 9. Too little gas

The estimate was too low, and the transaction fails after paying for gas.

The gas limit is the estimate of the real transaction times `gasBufferMultiplier`, and the simulation runs with exactly that limit.

## 10. Many small transactions

Each one is below the limit. Together they empty the wallet.

Caps limit the sum, and rules can refuse or ask a person when spending gets fast or failures pile up. Both count payments that are still on their way. In memory both are forgotten after a restart.

## 11. Half of a plan is carried out

The first of three steps works, and the second fails.

An intent stops at the first failure and says which steps were done. It cannot undo them: on Ethereum, separate transactions are not one unit.

## 12. A lost result leads to a second payment

The transaction was sent, but the answer got lost. The agent reads "failed" and pays again.

txfence reports `unknown` with the hash and never "failed" when money may have moved. The cap stays reserved. The agent still has to respect that answer.

## 13. A policy that says the wrong thing

A limit has a zero too many, or a list is too long.

`createAgent` refuses policies with mistakes it can recognise. `npx @txfence/cli diff` and `npx @txfence/cli replay` show what a change would do. Whether the numbers are what you want, only you know.
