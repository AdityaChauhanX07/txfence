import { CodeBlock } from "@/components/ui/code-block";

// ─── Code sample ──────────────────────────────────────────────────────────────

// The same code as in the README, where a test runs it.
const quickStartCode = `import { createAgent, token, tokenAmount } from '@txfence/core'
import { createEvmAdapter, privateKeySigner } from '@txfence/evm'

const ETH = token('ETH', 'ethereum')
const friend = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const stranger = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'

const agent = createAgent({
  policy: {
    chains: ['ethereum'],
    tokens: [ETH],
    maxSpendPerTx: [tokenAmount('0.5', ETH)],
    humanApprovalThreshold: [tokenAmount('0.1', ETH)],
    humanApprovalTimeoutMs: 300_000,
    allowedRecipients: [{ address: friend, chain: 'ethereum' }],
    allowedContracts: [],
    requireSimulation: true,
    gasBufferMultiplier: 1.2,
    capLockMode: 'per-agent',
  },
  rpcUrls: { ethereum: 'http://127.0.0.1:8545' },
  adapters: { ethereum: createEvmAdapter() },
  signer: privateKeySigner(process.env.AGENT_PRIVATE_KEY),
})

async function send(amount, to) {
  const result = await agent.submit({
    kind: 'transfer',
    chain: 'ethereum',
    token: tokenAmount(amount, ETH),
    to,
  })
  const detail = result.status === 'policy_rejected' ? result.evaluation.message : result.receipt?.txHash
  console.log(\`\${amount} ETH: \${result.status}\\n  \${detail}\`)
}

await send('0.05', friend)
await send('0.6', friend)
await send('0.05', stranger)
await send('0.2', friend)`;

// ─── QuickStart ───────────────────────────────────────────────────────────────

export function QuickStart() {
  return (
    <section style={{ padding: "6rem 1.5rem" }}>
      <style>{".qs-docs-link:hover { color: var(--color-text-secondary); }"}</style>
      <div style={{ maxWidth: 640, margin: "0 auto" }}>
        <h2
          style={{
            fontFamily: "var(--font-sans)",
            fontSize: "clamp(1.5rem, 3vw, 2rem)",
            fontWeight: 600,
            color: "var(--color-text-primary)",
            marginBottom: "0.75rem",
            lineHeight: 1.3,
          }}
        >
          A first agent.
        </h2>

        <p
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 12,
            color: "var(--color-text-tertiary)",
            marginBottom: "2rem",
          }}
        >
          For a local test chain: anvil --chain-id 1
        </p>

        <CodeBlock code={quickStartCode} language="javascript" filename="quickstart.mjs" />

        <a
          href="/docs"
          className="qs-docs-link"
          style={{
            display: "inline-block",
            marginTop: "1.5rem",
            fontFamily: "var(--font-mono)",
            fontSize: 12,
            color: "var(--color-text-tertiary)",
            textDecoration: "none",
            transition: "color 0.15s ease",
          }}
        >
          read the full documentation →
        </a>
      </div>
    </section>
  );
}
