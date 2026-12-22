/**
 * Map upstream / thrown errors into short client-safe strings for #/chat.
 * Keeps intentional validation messages; strips secrets, HTML, and long dumps.
 */

const MAX_CHARS = 220

const SECRETISH =
  /\b(?:sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._~+/=-]{8,}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9._-]{10,}\.[A-Za-z0-9._-]{10,}|whsec_[A-Za-z0-9]+|sb_secret_[A-Za-z0-9]+)\b/gi

export function clientSafeErrorMessage(err: unknown, fallback = 'Chat failed.'): string {
  const raw = err instanceof Error ? err.message : String(err ?? '')
  return sanitizeClientErrorText(raw, fallback)
}

export function sanitizeClientErrorText(raw: string, fallback = 'Request failed.'): string {
  let text = String(raw || '').replace(/^Error:\s*/i, '').trim()
  if (!text) return fallback
  if (
    /Vercel Security Checkpoint/i.test(text) ||
    /<!DOCTYPE\s+html/i.test(text) ||
    /^<html[\s>]/i.test(text)
  ) {
    return fallback
  }
  text = text.replace(SECRETISH, '[redacted]')
  if (/</.test(text)) {
    text = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  }
  if (!text) return fallback
  if (text.length > MAX_CHARS) return `${text.slice(0, MAX_CHARS).trimEnd()}…`
  return text
}
