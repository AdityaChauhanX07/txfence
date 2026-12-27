# Runbook

What each answer of txfence means and what to do. `result.evaluation.message` has the details of the case, usually with the field to change.

Before you widen a policy, ask why the agent wanted this. A refusal is often the protection doing its job.

## Refused by the policy

`status: 'policy_rejected'`. Nothing was sent. `rejectionReason` is one of these:

### The action itself

| Reason | Meaning | What to do |
|---|---|---|
| `invalid_action`, `invalid_address`, `invalid_amount` | The action is incomplete or has a wrong type | Correct the action. Amounts are `bigint` in base units |
| `chain_not_allowed` | The chain is not in the policy, or has no adapter or endpoint | Add the chain to `chains`, `adapters` and `rpcUrls` |
| `token_not_listed` | The token is not in `tokens` for this chain | Add it with its address and decimals |
| `token_decimals_mismatch` | The action has other decimals than the policy | Use the decimals of the policy |
| `contract_not_allowed` | The contract is not in `allowedContracts` | Check the contract, then add it |
| `recipient_not_allowed` | The recipient, somebody a token contract sends to, or the spender of an allowance is not on a list | Add recipients to `allowedRecipients`, spenders there or to `allowedContracts` |
| `no_spend_limit` | The token has no entry in `maxSpendPerTx` | Add a limit |
| `spend_exceeds_cap` | More than the limit per transaction | Spend less or raise `maxSpendPerTx` |
| `slippage_not_declared` | A swap without `maxSlippage` | Declare it in basis points |
| `calldata_not_allowed` | A transfer with its own calldata | Remove `calldata`. txfence builds transfers itself |
| `calldata_missing` | A swap without a router call | Set `calldata` |
| `calldata_mismatch` | `calldata` is not `method` with `args` | Remove `calldata` or correct it |
| `method_not_encodable` | The method or its arguments cannot be encoded | Use a full signature such as `approve(address,uint256)` |

### What the transaction really does

| Reason | Meaning | What to do |
|---|---|---|
| `undeclared_spend` | It would take more, or another token, than the action says | Do not send it. If a contract call is meant to take tokens, declare them in `spend` |
| `unlisted_asset_moved` | It would move or approve an asset that is not in the policy | Do not send it, unless you know the asset |
| `nothing_moved` | A transfer that takes nothing from the wallet | Check the token's address |
| `swap_output_missing` | A swap that brings nothing of the wanted token | Check the router call, above all its recipient |
| `effect_not_measurable` | The effect could not be determined | Read the message. The endpoint may lack `eth_simulateV1`, or cannot simulate a payment while the one before waits for its block, or a token address or its decimals are wrong |
| `changed_since_check` | Checked again before signing, it would take more than before or than the person agreed to | Look at what changed, then submit it again |
| `transaction_mismatch` | The built transaction is not the action | Report it as a bug |
| `simulation_required_but_failed` | The simulation failed | See [below](#the-simulation-failed) |
| `gas_buffer_insufficient` | The gas limit is too close to the estimate | Report it as a bug, unless you wrote your own adapter |

### Pinned contracts and the endpoint

| Reason | Meaning | What to do |
|---|---|---|
| `contract_entry_expired` | `expiresAt` has passed | Review the contract and renew the entry |
| `bytecode_hash_mismatch` | Other code is deployed than you pinned | Stop. Find out who changed the contract and why |
| `owner_address_mismatch` | The contract has another owner | The same |
| `contract_not_verified` | The pin could not be checked | Configure a `metadataVerifier` and check the endpoint |
| `chain_id_mismatch` | The endpoint is connected to another chain | Correct `rpcUrls` |

### Caps, rules and approval

| Reason | Meaning | What to do |
|---|---|---|
| `cap_lock_unavailable` | The cap is used up or reserved | Wait for the window to move on. Reservations of `unknown` transactions stay until the process ends |
| `temporal_rule_triggered` | A rule about recent behaviour refused | Look at the last entries of the audit log |
| `approval_provider_missing` | It needs approval, but nobody can be asked. The message says why: the amount, a rule, or a call that brings nothing back | Configure an `approvalProvider` or lower the amount. For a contract that keeps the money for you, see [contract calls](guide.md#actions) |

## The simulation failed

`status: 'simulation_failed'`. Nothing was sent. `result.simulation.failure.kind` says why:

- `reverted`: the transaction would fail on chain. The usual causes are too little balance, a missing allowance for the router, and an expired router call.
- `rpc_error`: the endpoint did not answer or refused. Check the address and its limits. Free public endpoints often answer only a few requests per second.

`status: 'simulation_stale'`: even a repeated check was older than `simulationStalenessMs` when it was time to sign. The endpoint is slow, or the value is too low.

## Approval

- `approval_timeout`: nobody decided in time. Nothing was sent and the cap was given back. If the person did decide, read `result.detail`, and compare the secret and the clocks of both machines.
- `approval_rejected`: the person said no.

## Not sent

`status: 'execution_failed'`. Nothing was sent.

| Code | Meaning | What to do |
|---|---|---|
| `signing_failed` | The signer refused, or its answer was not the checked transaction | Check the key and the signer |
| `nonce_changed` | Several tries were not enough, because something else keeps using this wallet, or the endpoint does not know the payment before this one | Submit again a little later. Give each agent its own wallet |
| `approval_failed` | The approval could not be requested | Check the address and the secret of the approval server |
| `unexpected_error` | Something else failed before sending | Read the message |

## Sent, but it did not work

`status: 'reverted'`. The transaction was mined and failed. Only gas was spent, and the cap was given back. The chain changed between the check and the block. Look the hash up before you try again.

## Unknown outcome

`status: 'unknown'`. **Do not submit it again yet.** The transaction may have worked.

1. Look it up: `npx @txfence/cli receipt --chain ethereum --hash 0x…`, or in a block explorer.
2. If it was mined, the money has moved. Record it by hand.
3. If it cannot be found, wait. It may still be mined. It can only be ruled out once another transaction with the same nonce has been mined.
4. The amount stays reserved in the caps, listed in `result.heldCapLocks`. When you are sure that nothing moved, release it with `capLockProvider.release(capId, lockId, amount)`.

| Code | Meaning |
|---|---|
| `send_failed` | The endpoint reported an error while sending. It may have passed the transaction on |
| `not_confirmed` | No receipt in time, or another transaction took its place |
| `receipt_not_saved` | It was mined, but the receipt store failed |
| `cap_not_committed` | It was mined, but the cap provider failed |
| `not_logged` | It was mined, but the audit log or the event store failed |
| `unexpected_error` | Something else failed after sending |

## The agent cannot be created

`createAgent` lists every problem at once. Common ones: caps without a provider or with different numbers in the policy and the provider, rules without an `eventStore`, a pinned contract without a `metadataVerifier`, `mevProtection` on another chain than Ethereum, and `capLockMode: 'shared'` with a provider that lives in one process.
