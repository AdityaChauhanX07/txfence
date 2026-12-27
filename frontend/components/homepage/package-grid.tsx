"use client";

import { useState, useRef, useEffect } from "react";
import { Clipboard, Check } from "lucide-react";

// ─── Data ─────────────────────────────────────────────────────────────────────

type PkgTag = "Core" | "Chain" | "Tooling";

interface Pkg {
  name: string;
  role: string;
  tag: PkgTag;
}

const PACKAGES: Pkg[] = [
  { name: "@txfence/core",  role: "Policy, checks, approvals, caps and results", tag: "Core" },
  { name: "@txfence/evm",   role: "Builds, simulates, signs and sends on Ethereum, Arbitrum, Optimism and Base", tag: "Chain" },
  { name: "@txfence/audit", role: "A log of every decision", tag: "Tooling" },
  { name: "@txfence/mcp",   role: "MCP server that lets an assistant propose transactions within your policy", tag: "Tooling" },
  { name: "@txfence/cli",   role: "The txfence command: check, simulate and send from the terminal", tag: "Tooling" },
];

// ─── PackageGrid ──────────────────────────────────────────────────────────────

export function PackageGrid() {
  const listRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.05 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const handleCopy = async (i: number, name: string) => {
    await navigator.clipboard.writeText(`npm install ${name}`);
    setCopiedIndex(i);
    setTimeout(() => setCopiedIndex(null), 2000);
  };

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
          Five packages.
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
          The packages for Solana, Cosmos, React and others are paused.
        </p>

        {/* Package list */}
        <div ref={listRef}>
          {PACKAGES.map((pkg, i) => {
            const isHovered = hoveredIndex === i;
            const isCopied = copiedIndex === i;
            const showInstall = isHovered;

            return (
              <div
                key={pkg.name}
                onMouseEnter={() => setHoveredIndex(i)}
                onMouseLeave={() => setHoveredIndex(null)}
                style={{
                  padding: "0.75rem 0",
                  borderBottom: "1px solid var(--color-border-primary)",
                  borderTop: i === 0 ? "1px solid var(--color-border-primary)" : undefined,
                  cursor: "default",
                  opacity: visible ? 1 : 0,
                  transform: visible ? "translateY(0)" : "translateY(3px)",
                  transition: `opacity 0.3s ease ${i * 40}ms, transform 0.3s ease ${i * 40}ms`,
                }}
              >
                {/* Line 1: name + tag */}
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "baseline",
                    gap: "1rem",
                  }}
                >
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: 13,
                      color: isHovered
                        ? "var(--color-text-primary)"
                        : "var(--color-text-secondary)",
                      transition: "color 0.15s ease",
                    }}
                  >
                    {pkg.name}
                  </span>
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: 11,
                      color: "var(--color-text-tertiary)",
                      flexShrink: 0,
                    }}
                  >
                    {pkg.tag}
                  </span>
                </div>

                {/* Line 2: role */}
                <div
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: 11,
                    color: "var(--color-text-tertiary)",
                    marginTop: "0.25rem",
                    lineHeight: 1.6,
                  }}
                >
                  {pkg.role}
                </div>

                {/* Line 3: install command on hover */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.5rem",
                    marginTop: showInstall ? "0.375rem" : 0,
                    opacity: showInstall ? 1 : 0,
                    transform: showInstall ? "translateY(0)" : "translateY(2px)",
                    transition: "opacity 0.2s ease, transform 0.2s ease",
                    pointerEvents: showInstall ? "auto" : "none",
                  }}
                >
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: 11,
                      color: "var(--color-text-tertiary)",
                    }}
                  >
                    npm install {pkg.name}
                  </span>
                  <button
                    onClick={() => handleCopy(i, pkg.name)}
                    style={{
                      background: "none",
                      border: "none",
                      padding: 0,
                      cursor: "pointer",
                      color: "var(--color-text-tertiary)",
                      display: "flex",
                      alignItems: "center",
                    }}
                    aria-label={`Copy npm install ${pkg.name}`}
                  >
                    {isCopied ? (
                      <Check size={11} style={{ color: "var(--color-success)" }} />
                    ) : (
                      <Clipboard size={11} />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
