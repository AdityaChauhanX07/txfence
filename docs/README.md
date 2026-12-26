# txfence documentation

> **Beta. Not audited.** txfence works on Ethereum-type chains only: Ethereum, Arbitrum, Optimism and Base, and the test networks Sepolia and Base Sepolia. Use a wallet that holds only what you can afford to lose.

txfence checks what a transaction really does before an autonomous agent sends it. You write a policy: which tokens, how much per transaction, to whom, and when a person has to agree. txfence simulates the exact transaction, measures what would leave the wallet, and refuses everything the policy does not allow. If something is missing, unknown or cannot be checked, the answer is no.

- [Guide](guide.md): the policy, actions, approvals, caps, results and logs
- [Command line](cli.md): all `txfence` commands
- [MCP server](mcp.md): use txfence from an assistant
- [Security model](security-model.md): what it protects against and what it cannot
- [Runbook](runbook.md): what each refusal and result means and what to do
- [How agents fail](failure-taxonomy.md): the failures txfence was built for
- [Why it is built this way](design.md)

The [quick start](https://github.com/AdityaChauhanX07/txfence#quick-start) takes a few minutes on a local test chain, without real money.
