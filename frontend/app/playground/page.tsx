"use client";

import { useState } from "react";
import { Nav } from "@/components/homepage/nav";
import NetworkBackground from "@/components/playground/NetworkBackground";

type ChainId = "ethereum" | "arbitrum" | "optimism" | "base";
type Token = "ETH" | "USDC" | "USDT";
type ActionKind = "transfer" | "swap" | "contract_call";
type ResultStatus = "policy_rejected" | "would_be_simulated";

const CHAINS: ChainId[] = ["ethereum", "arbitrum", "optimism", "base"];
const TOKENS: Token[] = ["ETH", "USDC", "USDT"];

interface PolicyConfig {
  chain: ChainId;
  allowedAddress: string;
  maxSpendAmount: number;
  maxSpendToken: Token;
  approvalThreshold: number;
}

interface ActionConfig {
  kind: ActionKind;
  toAddress: string;
  token: Token;
  amount: number;
  maxSlippage: number;
}

interface CheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

interface SimResult {
  status: ResultStatus;
  checks: CheckResult[];
  asksPerson: boolean;
}

// The first checks in a simplified form. The real ones are in @txfence/core.
function checkDeclared(policy: PolicyConfig, action: ActionConfig): SimResult {
  const list = action.kind === "transfer" ? "allowedRecipients" : "allowedContracts";
  const isAddress = /^0x[0-9a-fA-F]{40}$/.test(action.toAddress);
  const isListed = isAddress && action.toAddress.toLowerCase() === policy.allowedAddress.toLowerCase();
  const hasLimit = action.token === policy.maxSpendToken;

  const checks: CheckResult[] = [
    { name: "Address", passed: isListed, detail: !isAddress ? "not an address" : isListed ? `on the list ${list}` : `not on the list ${list}` },
    { name: "Amount", passed: action.amount > 0, detail: action.amount > 0 ? `${action.amount} ${action.token}` : "must be more than 0" },
    { name: "Limit", passed: hasLimit && action.amount <= policy.maxSpendAmount, detail: !hasLimit
      ? `${action.token} has no limit, so it cannot be spent`
      : `${action.amount} ${action.token}, at most ${policy.maxSpendAmount}` },
    ...(action.kind === "swap"
      ? [{ name: "Slippage", passed: action.maxSlippage > 0, detail: action.maxSlippage > 0 ? `${action.maxSlippage} bps declared` : "has to be declared" }]
      : []),
  ];
  const passed = checks.every((check) => check.passed);
  return {
    status: passed ? "would_be_simulated" : "policy_rejected",
    checks,
    asksPerson: passed && action.amount > policy.approvalThreshold,
  };
}

const SECTION_HEAD: React.CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: 10,
  letterSpacing: "0.12em",
  textTransform: "uppercase",
  color: "var(--color-text-tertiary)",
  marginBottom: "1.25rem",
};

const DATA_ROW: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  fontFamily: "var(--font-mono)",
  fontSize: 12,
  padding: "0.25rem 0",
};

export default function PlaygroundPage() {
  const [policy, setPolicy] = useState<PolicyConfig>({
    chain: "ethereum",
    allowedAddress: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
    maxSpendAmount: 1000,
    maxSpendToken: "USDC",
    approvalThreshold: 100,
  });

  const [action, setAction] = useState<ActionConfig>({
    kind: "transfer",
    toAddress: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
    token: "USDC",
    amount: 25,
    maxSlippage: 50,
  });

  const [running, setRunning] = useState(false);
  const [lines, setLines] = useState<Array<{ prefix: string; text: string; status: "pass" | "fail" | "warn" | "dim" }>>([]);
  const [done, setDone] = useState(false);
  const [cursorVisible, setCursorVisible] = useState(false);
  const [simResult, setSimResult] = useState<SimResult | null>(null);

  function handleRun() {
    setLines([]);
    setDone(false);
    setCursorVisible(true);
    setSimResult(null);
    setRunning(true);

    const sim = checkDeclared(policy, action);
    setSimResult(sim);

    const sequence: Array<{ prefix: string; text: string; status: "pass" | "fail" | "warn" | "dim" }> = [];

    sequence.push({ prefix: "action  ", text: `${action.kind}, ${action.amount} ${action.token} on ${policy.chain}`, status: "dim" });
    sequence.push({ prefix: "", text: "", status: "dim" });

    for (const check of sim.checks) {
      const mark = check.passed ? "✓" : "✗";
      sequence.push({ prefix: "policy  ", text: `${mark} ${check.name.toLowerCase()}: ${check.detail}`, status: check.passed ? "pass" : "fail" });
      if (!check.passed) break;
    }
    if (sim.status === "would_be_simulated") {
      sequence.push({ prefix: "simulate", text: "— txfence would now measure the real transaction", status: "dim" });
      sequence.push(sim.asksPerson
        ? { prefix: "approve ", text: "— above the threshold, a person has to agree", status: "warn" }
        : { prefix: "approve ", text: "— below the threshold, nobody is asked", status: "dim" });
    }

    sequence.forEach((line, i) => {
      setTimeout(() => {
        setLines(prev => [...prev, line]);
        if (i === sequence.length - 1) {
          setRunning(false);
          setDone(true);
          setTimeout(() => setCursorVisible(false), 800);
        }
      }, 200 + i * 90);
    });
  }

  const PANEL: React.CSSProperties = {
    border: "1px solid var(--color-border-primary)",
    borderRadius: 8,
    padding: "1.5rem",
    background: "var(--color-bg-card)",
  };

  return (
    <>
      <Nav />
      <NetworkBackground />
      <main data-animate style={{ minHeight: "100vh", padding: "7rem 1.5rem 4rem", background: "var(--color-bg-primary)", "--stagger": 1 } as React.CSSProperties}>
        <style>{`
          .pg-label { display: block; font-family: var(--font-mono); font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--color-text-tertiary); margin-bottom: 0.375rem; }
          .pg-input { width: 100%; background: var(--color-bg-primary); border: 1px solid var(--color-border-primary); border-radius: 5px; padding: 0.4rem 0.625rem; font-family: var(--font-mono); font-size: 12px; color: var(--color-text-primary); outline: none; box-sizing: border-box; }
          .pg-input:focus { border-color: var(--color-border-secondary); }
          .pg-select { appearance: none; cursor: pointer; }
          .pg-grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 0.75rem; }
          .pg-fields > * + * { margin-top: 1rem; }
          .pg-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1.5rem; }
          @media (max-width: 768px) { .pg-grid { grid-template-columns: 1fr; } }
          @keyframes spin { to { transform: rotate(360deg); } }
          @keyframes fade-in { from { opacity: 0; } to { opacity: 1; } }
        `}</style>

        <div style={{ position: "relative", zIndex: 1, maxWidth: 900, margin: "0 auto" }}>
          <div style={{ marginBottom: "2.5rem" }}>
            <h1 style={{ fontFamily: "var(--font-sans)", fontSize: "1.5rem", fontWeight: 600, color: "var(--color-text-primary)", marginBottom: "0.375rem" }}>
              Playground
            </h1>
            <p style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--color-text-tertiary)" }}>
              A simplified picture of the first checks. It runs in your browser, reads no chain and sends nothing.
            </p>
          </div>

          <div className="pg-grid">
            {/* Left Panel */}
            <div style={PANEL}>
              <p style={SECTION_HEAD}>Policy</p>
              <div className="pg-fields">
                <Field label="Allowed Chain">
                  <select className="pg-input pg-select" value={policy.chain} onChange={e => setPolicy({ ...policy, chain: e.target.value as ChainId })}>
                    {CHAINS.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </Field>
                <div className="pg-grid-2">
                  <Field label="Max Spend Per Tx">
                    <input type="number" className="pg-input" value={policy.maxSpendAmount} min={0} onChange={e => setPolicy({ ...policy, maxSpendAmount: +e.target.value })} />
                  </Field>
                  <Field label="Token">
                    <select className="pg-input pg-select" value={policy.maxSpendToken} onChange={e => setPolicy({ ...policy, maxSpendToken: e.target.value as Token })}>
                      {TOKENS.map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </Field>
                </div>
                <Field label="Allowed Address">
                  <input type="text" className="pg-input" value={policy.allowedAddress} onChange={e => setPolicy({ ...policy, allowedAddress: e.target.value })} />
                </Field>
                <Field label="A Person Decides Above">
                  <input type="number" className="pg-input" value={policy.approvalThreshold} min={0} onChange={e => setPolicy({ ...policy, approvalThreshold: +e.target.value })} />
                </Field>
              </div>

              <p style={{ ...SECTION_HEAD, paddingTop: "1.25rem", borderTop: "1px solid var(--color-border-primary)", marginTop: "1.5rem" }}>Action</p>
              <div className="pg-fields">
                <Field label="Kind">
                  <select className="pg-input pg-select" value={action.kind} onChange={e => setAction({ ...action, kind: e.target.value as ActionKind })}>
                    <option value="transfer">transfer</option>
                    <option value="swap">swap</option>
                    <option value="contract_call">contract_call</option>
                  </select>
                </Field>
                <Field label={action.kind === "transfer" ? "To Address" : "Contract Address"}>
                  <input type="text" className="pg-input" value={action.toAddress} onChange={e => setAction({ ...action, toAddress: e.target.value })} placeholder="0x..." />
                </Field>
                <div className="pg-grid-2">
                  <Field label="Token">
                    <select className="pg-input pg-select" value={action.token} onChange={e => setAction({ ...action, token: e.target.value as Token })}>
                      {TOKENS.map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </Field>
                  <Field label="Amount">
                    <input type="number" className="pg-input" value={action.amount} min={0} step={0.01} onChange={e => setAction({ ...action, amount: +e.target.value })} />
                  </Field>
                </div>
                {action.kind === "swap" && (
                  <Field label="Max Slippage (bps)">
                    <input type="number" className="pg-input" value={action.maxSlippage} min={0} onChange={e => setAction({ ...action, maxSlippage: +e.target.value })} placeholder="50 = 0.5%" />
                  </Field>
                )}
              </div>

              <button
                onClick={handleRun}
                disabled={running}
                style={{ width: "100%", marginTop: "1.5rem", padding: "0.625rem 1rem", fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--color-bg-primary)", background: "var(--color-text-primary)", border: "none", borderRadius: 6, cursor: running ? "not-allowed" : "pointer", transition: "opacity 0.15s ease", opacity: running ? 0.5 : 1 }}
              >
                {running ? "Checking..." : "Check"}
              </button>
            </div>

            {/* Right Panel */}
            <div style={{ ...PANEL, minHeight: 400, display: "flex", flexDirection: "column" }}>
              <div style={{ fontFamily: "var(--font-mono)", fontSize: 12, lineHeight: 1.9, height: "100%", minHeight: 360, display: "flex", flexDirection: "column", justifyContent: lines.length === 0 && !running ? "center" : "flex-start" }}>

                {lines.length === 0 && !running && (
                  <div style={{ textAlign: "center", color: "var(--color-text-tertiary)" }}>
                    <svg width="24" height="16" viewBox="0 0 28 18" fill="none" aria-hidden="true" style={{ color: "var(--color-text-tertiary)", display: "block", margin: "0 auto 0.75rem" }}>
                      <rect x="5" y="1" width="2" height="16" rx="1" fill="currentColor"/>
                      <rect x="1" y="1" width="10" height="2" rx="1" fill="currentColor"/>
                      <rect x="18" y="1" width="2" height="16" rx="1" fill="currentColor"/>
                      <rect x="18" y="1" width="8" height="2" rx="1" fill="currentColor"/>
                      <rect x="14" y="9" width="12" height="2" rx="1" fill="currentColor"/>
                    </svg>
                    <p style={{ fontSize: 12, color: "var(--color-text-tertiary)", maxWidth: 200, margin: "0 auto", lineHeight: 1.6 }}>
                      configure a policy and action, then click{" "}
                      <span style={{ color: "var(--color-text-secondary)" }}>check</span>
                    </p>
                  </div>
                )}

                {lines.length > 0 && (
                  <div>
                    {lines.map((line, i) => {
                      if (line.prefix === "" && line.text === "") return <div key={i} style={{ height: "0.5rem" }} />;
                      const textColor =
                        line.status === "pass" ? "var(--color-text-secondary)" :
                        line.status === "fail" ? "var(--color-danger)" :
                        line.status === "warn" ? "var(--color-amber)" :
                        "var(--color-text-tertiary)";
                      const hasSymbol = line.text.startsWith("✓") || line.text.startsWith("✗") || line.text.startsWith("—");
                      const symbol = hasSymbol ? line.text[0] : null;
                      const symbolColor = line.status === "pass" ? "var(--color-success)" : line.status === "fail" ? "var(--color-danger)" : line.status === "warn" ? "var(--color-amber)" : "transparent";
                      const rest = hasSymbol ? line.text.slice(2) : line.text;
                      return (
                        <div key={i} style={{ display: "flex", gap: "0.75rem", animation: "fade-in 0.2s ease both" }}>
                          <span style={{ color: "var(--color-text-tertiary)", flexShrink: 0, minWidth: "4.5rem", userSelect: "none" }}>{line.prefix === "$" ? "$" : line.prefix}</span>
                          {symbol && <span style={{ color: symbolColor, flexShrink: 0, width: "0.75rem" }}>{symbol}</span>}
                          <span style={{ color: textColor }}>{rest || line.text}</span>
                        </div>
                      );
                    })}

                    {cursorVisible && (
                      <div style={{ display: "flex", gap: "0.75rem", marginTop: "0.1rem" }}>
                        <span style={{ color: "transparent", minWidth: "4.5rem" }}>·</span>
                        <span style={{ display: "inline-block", width: 2, height: "0.85em", background: "var(--color-text-secondary)", verticalAlign: "text-bottom", animation: "cursor-blink 0.7s ease infinite" }} />
                      </div>
                    )}

                    {done && (
                      <div style={{ marginTop: "1.25rem", paddingTop: "1rem", borderTop: "1px solid var(--color-border-primary)", animation: "fade-in 0.3s ease both" }}>
                        <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: simResult?.status === "policy_rejected" ? "var(--color-danger)" : "var(--color-text-secondary)" }}>
                          {simResult?.status === "policy_rejected" ? "✗ refused" : "not refused so far"}
                        </span>
                        <span style={{ color: "var(--color-text-tertiary)", fontSize: 11, marginLeft: "0.5rem" }}>· nothing was sent</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="pg-label">{label}</label>
      {children}
    </div>
  );
}
