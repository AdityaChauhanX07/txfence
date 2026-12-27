"use client";

import { useRef, useEffect, useState } from "react";

// ─── Constants ────────────────────────────────────────────────────────────────

const FAILURE_MODES = [
  { mode: "calldata that does something else",  protection: "prevented", detail: "the exact transaction is simulated and measured. spending that was not declared is refused." },
  { mode: "hidden unlimited allowance",         protection: "prevented", detail: "an allowance counts as spending and needs an allowed spender." },
  { mode: "transfer to an unknown address",     protection: "prevented", detail: "recipients have to be on your list." },
  { mode: "no answer taken as yes",             protection: "prevented", detail: "an approval that times out is a no." },
  { mode: "forged or reused approval",          protection: "prevented", detail: "decisions are signed for one transaction, as long as the secret and the link stay private." },
  { mode: "wrong chain",                        protection: "prevented", detail: "the chain is checked before every transaction." },
  { mode: "two agents, one budget",             protection: "reduced",   detail: "caps are reserved before sending. in memory they cover one running process." },
  { mode: "many small transactions",            protection: "reduced",   detail: "caps and rules limit the sum, until the process restarts." },
  { mode: "chain changes after the check",      protection: "reduced",   detail: "an old check is repeated before sending. a gap of seconds always remains." },
  { mode: "contract was upgraded",              protection: "reduced",   detail: "code and owner can be pinned. the code behind a proxy is not covered." },
  { mode: "paying twice after a lost answer",   protection: "reduced",   detail: "an uncertain result is called unknown and keeps the budget reserved." },
  { mode: "swap at a bad price",                protection: "reduced",   detail: "the minimum amount has to be inside the router call. txfence does not check it." },
  { mode: "leaked private key",                 protection: "not covered", detail: "whoever has the key can sign without txfence." },
  { mode: "malicious contract you allowed",     protection: "not covered", detail: "allowing a contract means the agent can lose up to its limits and caps through it." },
] satisfies Array<{ mode: string; protection: "prevented" | "reduced" | "not covered"; detail: string }>;

// ─── FailureGrid ──────────────────────────────────────────────────────────────

export function FailureGrid() {
  const tableRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  useEffect(() => {
    const el = tableRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.1 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <section style={{ padding: "6rem 1.5rem" }}>
      <div style={{ maxWidth: 640, margin: "0 auto" }}>
        {/* Headline */}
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
          What it prevents, and what it does not
        </h2>

        {/* Subheadline */}
        <p
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 12,
            color: "var(--color-text-tertiary)",
            marginBottom: "2.5rem",
          }}
        >
          What txfence prevents, what it only reduces, and what it cannot help with.
        </p>

        {/* Column headers */}
        <div
          style={{
            display: "flex",
            marginBottom: "0.75rem",
            paddingBottom: "0.75rem",
            borderBottom: "1px solid var(--color-border-primary)",
          }}
        >
          <span
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 10,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              color: "var(--color-text-tertiary)",
              flex: 1,
            }}
          >
            failure mode
          </span>
          <span
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 10,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              color: "var(--color-text-tertiary)",
              minWidth: 88,
              textAlign: "right",
            }}
          >
            protection
          </span>
        </div>

        {/* Rows */}
        <div ref={tableRef}>
          {FAILURE_MODES.map((item, i) => (
            <div
              key={item.mode}
              onMouseEnter={() => setHoveredIndex(i)}
              onMouseLeave={() => setHoveredIndex(null)}
              style={{
                display: "flex",
                padding: "0.625rem 0",
                borderBottom: "1px solid var(--color-border-primary)",
                gap: "1.5rem",
                alignItems: "baseline",
                opacity: visible ? 1 : 0,
                transform: visible ? "translateY(0)" : "translateY(3px)",
                transition: `opacity 0.3s ease ${i * 60}ms, transform 0.3s ease ${i * 60}ms`,
              }}
            >
              <span
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: 13,
                  color:
                    hoveredIndex === i
                      ? "var(--color-text-primary)"
                      : "var(--color-text-secondary)",
                  flex: 1,
                  transition: "color 0.15s ease",
                }}
              >
                {item.mode}
              </span>
              <span
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: 12,
                  minWidth: 88,
                  textAlign: "right",
                  color:
                    item.protection === "prevented"
                      ? "var(--color-success)"
                      : item.protection === "reduced"
                      ? "var(--color-amber)"
                      : "var(--color-danger)",
                }}
              >
                {item.protection}
              </span>
            </div>
          ))}
        </div>

        {/* Closing note */}
        <p
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 11,
            color: "var(--color-text-tertiary)",
            marginTop: "1.5rem",
          }}
        >
          prevented, as far as the simulation shows it. more in the security model
        </p>
      </div>
    </section>
  );
}
