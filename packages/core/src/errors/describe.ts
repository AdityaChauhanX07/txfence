// Error text that is safe to log and to return. RPC addresses often contain an
// API key, and signing errors must never repeat a private key.
export function describeError(error: unknown): string {
  const known = error as { shortMessage?: unknown; details?: unknown; message?: unknown } | null
  const parts = [known?.shortMessage ?? known?.message ?? String(error), known?.details]
  const text = [...new Set(parts.filter((p): p is string => typeof p === 'string' && p.length > 0))].join(' ')
  return redact(text).slice(0, 500)
}

export function redact(text: string): string {
  return text
    .replace(/\b(?:https?|wss?):\/\/[^\s"'<>)\]]+/gi, '[url]')
    .replace(/\b(?:0x)?[0-9a-fA-F]{64}\b/g, '[redacted]')
}
