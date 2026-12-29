/**
 * Output budget + one-shot retry for `/api/translate` model calls.
 * Only translation call sites use this wrapper, so chat, Practice Partner, email,
 * bug reports, Details enrich and camera translations keep their own limits.
 */
import type OpenAI from 'openai'

type CompletionParams = OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming
type Completion = OpenAI.Chat.Completions.ChatCompletion

/** Source length in English-equivalent characters. At or below this the call site's limit stays. */
export const SHORT_SOURCE_UNITS = 120
/**
 * Up to this length (about a short paragraph) the prompt's usual 2–3 alternatives stay.
 * Output budget still grows from SHORT_SOURCE_UNITS, so they are not cut off.
 */
export const FULL_ALTERNATIVES_UNITS = 500
/**
 * Up to this length one alternative is requested; beyond it none.
 * Keep `MAX_ALTERNATIVES_SOURCE_CHARS` in apps/web/src/lib/storeTranslate.ts in sync.
 */
export const MEDIUM_SOURCE_UNITS = 800
export const MAX_TRANSLATE_TOKENS = 6000
export const MAX_TRANSLATE_RETRY_TOKENS = 8000
export const MAX_BREAKDOWN_TOKENS = 4000

const JSON_OVERHEAD_TOKENS = 160
/** Ceiling, not spend. DeepSeek measured ~0.3/char into English and ~1.4/char into Amharic. */
const TOKENS_PER_UNIT = 2
const ROMANIZATION_FACTOR = 1.5

const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const DENSE_SCRIPT_RE =
  /[\p{Script=Ethiopic}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Lao}\p{Script=Thai}\p{Script=Georgian}]/u

function charUnits(ch: string): number {
  if (ch.charCodeAt(0) < 0x0530) return 1
  if (CJK_RE.test(ch)) return 3
  if (DENSE_SCRIPT_RE.test(ch)) return 1.5
  return 1
}

/** Length of the user's text, weighted so dense scripts get proportionally more room. */
export function sourceUnits(text: string): number {
  let units = 0
  for (const ch of text.trim()) units += charUnits(ch)
  return Math.ceil(units)
}

/** Alternative cap for this input; `null` = leave the prompt's own 2–3. */
export function alternativeCap(units: number): 0 | 1 | null {
  if (units <= FULL_ALTERNATIVES_UNITS) return null
  return units <= MEDIUM_SOURCE_UNITS ? 1 : 0
}

function wantsAlternatives(system: string): boolean {
  return /"alternatives"\s*:\s*\[\s*"/.test(system)
}

export function scaledTranslateMaxTokens(
  base: number,
  source: string,
  opts: { alternatives?: 0 | 1 | null | false; romanization?: boolean } = {},
): number {
  const units = sourceUnits(source)
  if (units <= SHORT_SOURCE_UNITS) return base
  const cap = opts.alternatives === undefined ? alternativeCap(units) : opts.alternatives
  const copies = cap === false ? 1 : 1 + (cap ?? 3)
  const perCopy = units * TOKENS_PER_UNIT * (opts.romanization ? ROMANIZATION_FACTOR : 1)
  const scaled = Math.ceil(JSON_OVERHEAD_TOKENS + perCopy * copies)
  return Math.max(base, Math.min(MAX_TRANSLATE_TOKENS, scaled))
}

/** Breakdown emits one JSON row per character (CJK) or per word. */
export function scaledBreakdownMaxTokens(base: number, source: string): number {
  const text = source.trim()
  let cjk = 0
  let other = 0
  for (const ch of text) {
    if (/\s/.test(ch)) continue
    if (CJK_RE.test(ch)) cjk += 1
    else other += 1
  }
  const scaled = Math.ceil(120 + cjk * 28 + other * 6)
  return Math.max(base, Math.min(MAX_BREAKDOWN_TOKENS, scaled))
}

export function limitAlternativesPrompt(system: string, cap: 0 | 1 | null): string {
  if (cap === null) return system
  const list = (item: string) => (cap === 0 ? '[]' : `["${item}"]`)
  const rewritten = system
    .replace(/"alternatives"\s*:\s*\[[^\]]*\]/, `"alternatives":${list('<other natural variant>')}`)
    .replace(
      /"alternativeRomanizations"\s*:\s*\[[^\]]*\]/,
      `"alternativeRomanizations":${list('<romanization for alt0>')}`,
    )
    .replace(
      /\b[Pp]refer \d\s*[–-]\s*\d [^\n.]*?variants?[^\n.]*\./g,
      cap === 0 ? 'Do not give alternatives.' : 'Give at most one alternative.',
    )
  const rule =
    cap === 0
      ? 'This is a long passage: translate ALL of it in "primary" and return "alternatives": []. This overrides any earlier instruction about alternatives.'
      : 'This is a longer passage: translate ALL of it in "primary" and return at most ONE alternative. This overrides any earlier instruction about alternatives.'
  return `${rewritten}\n${rule}`
}

function stripFence(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
}

const PAYLOAD_KEY = '"(?:primary|translation|text|alternatives|definition|romanization)"\\s*:'
const JSON_START_RE = /^\{\s*(?:"|$)/
const EMBEDDED_JSON_RE = new RegExp(`\\{\\s*${PAYLOAD_KEY}`)

/** True when model output is (or starts as) a JSON object rather than plain prose. */
export function looksLikeJsonPayload(raw: string): boolean {
  const cleaned = stripFence(raw)
  return JSON_START_RE.test(cleaned) || EMBEDDED_JSON_RE.test(cleaned)
}

function tryParseObject(text: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(text) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Escape literal newlines / tabs inside JSON strings (common on multi-paragraph output). */
function escapeControlChars(text: string): string {
  let out = ''
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (inString) {
      if (ch === '\\') {
        out += ch + (text[i + 1] ?? '')
        i++
        continue
      }
      if (ch === '"') inString = false
      else if (ch.charCodeAt(0) < 0x20) {
        out += JSON.stringify(ch).slice(1, -1)
        continue
      }
    } else if (ch === '"') inString = true
    out += ch
  }
  return out
}

const STRING_FIELDS = ['primary', 'translation', 'text', 'definition', 'romanization', 'sandhiHint', 'ipa']

function primaryOf(obj: Record<string, unknown>): string {
  for (const key of ['primary', 'translation', 'text']) {
    const v = obj[key]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return ''
}

/** Pull fully closed string fields out of cut-off or malformed JSON. */
function salvageFields(text: string): Record<string, unknown> | null {
  const out: Record<string, unknown> = {}
  for (const key of STRING_FIELDS) {
    const m = text.match(new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`))
    if (!m) continue
    // Require a real delimiter after the closing quote so stray inner quotes don't cut text short.
    const tail = text.slice((m.index ?? 0) + m[0].length)
    if (!/^\s*(?:\}|,\s*(?:"[A-Za-z]*"?\s*(?::|$)|$)|$)/.test(tail)) continue
    try {
      out[key] = JSON.parse(`"${m[1]}"`) as string
    } catch {
      /* skip malformed field */
    }
  }
  if (!primaryOf(out)) return null
  out.alternatives = []
  return out
}

/**
 * Recover a usable object from output that failed JSON.parse.
 * Returns `null` when no complete translation field can be recovered.
 */
export function recoverTranslatePayload(raw: string): Record<string, unknown> | null {
  const cleaned = stripFence(raw)
  const start = cleaned.search(/\{/)
  if (start < 0) return null
  const body = escapeControlChars(cleaned.slice(start))
  const end = body.lastIndexOf('}')
  return tryParseObject(body) || (end > 0 ? tryParseObject(body.slice(0, end + 1)) : null) || salvageFields(body)
}

type Inspection =
  | { status: 'ok' | 'truncated'; payload: Record<string, unknown>; changed: boolean }
  | { status: 'ok'; text: string }
  | { status: 'empty' | 'unusable'; truncated: boolean }

function inspect(completion: Completion): Inspection {
  const choice = completion.choices?.[0]
  const raw = choice?.message?.content || ''
  const text = stripFence(raw)
  const truncated = choice?.finish_reason === 'length'
  if (!text) return { status: 'empty', truncated }
  const changed = text !== raw.trim()
  const parsed = tryParseObject(text)
  if (parsed) return { status: 'ok', payload: parsed, changed }
  if (!looksLikeJsonPayload(text)) {
    return truncated ? { status: 'unusable', truncated } : { status: 'ok', text }
  }
  const recovered = recoverTranslatePayload(text)
  if (truncated) {
    return recovered && primaryOf(recovered)
      ? { status: 'truncated', payload: recovered, changed: true }
      : { status: 'unusable', truncated }
  }
  return recovered
    ? { status: 'ok', payload: recovered, changed: true }
    : { status: 'unusable', truncated }
}

function withContent(completion: Completion, content: string): Completion {
  const choice = completion.choices?.[0]
  if (!choice?.message) return completion
  return { ...completion, choices: [{ ...choice, message: { ...choice.message, content } }] }
}

function render(completion: Completion, result: Inspection, cap: 0 | 1 | null): Completion {
  if (!('payload' in result)) {
    return 'text' in result ? completion : withContent(completion, '')
  }
  let { payload, changed } = result
  for (const key of ['alternatives', 'alternativeRomanizations']) {
    const list = payload[key]
    if (cap !== null && Array.isArray(list) && list.length > cap) {
      payload = { ...payload, [key]: list.slice(0, cap) }
      changed = true
    }
  }
  return changed ? withContent(completion, JSON.stringify(payload)) : completion
}

function systemOf(params: CompletionParams): string {
  const first = params.messages[0]
  return first?.role === 'system' && typeof first.content === 'string' ? first.content : ''
}

function build(
  params: CompletionParams,
  maxTokens: number,
  hasAlts: boolean,
  cap: 0 | 1 | null,
): CompletionParams {
  if (maxTokens === params.max_tokens && (!hasAlts || cap === null)) return params
  const messages =
    hasAlts && cap !== null
      ? [
          { role: 'system' as const, content: limitAlternativesPrompt(systemOf(params), cap) },
          ...params.messages.slice(1),
        ]
      : params.messages
  return { ...params, max_tokens: maxTokens, messages }
}

/**
 * Drop-in for `client.chat.completions.create` on translation calls.
 * `source` is the text being translated (never prompt boilerplate).
 */
export async function createTranslateCompletion(
  client: OpenAI,
  source: string,
  params: CompletionParams & { max_tokens: number },
): Promise<Completion> {
  const system = systemOf(params)
  const hasAlts = wantsAlternatives(system)
  const cap = hasAlts ? alternativeCap(sourceUnits(source)) : null
  const maxTokens = scaledTranslateMaxTokens(params.max_tokens, source, {
    alternatives: hasAlts ? cap : false,
    romanization: /"romanization"\s*:/.test(system),
  })

  const first = await client.chat.completions.create(build(params, maxTokens, hasAlts, cap))
  const a = inspect(first)
  if (a.status === 'ok') return render(first, a, cap)

  const wasCut = a.status === 'truncated' || ('truncated' in a && a.truncated)
  const retryCap = hasAlts && wasCut ? 0 : cap
  const retryTokens = wasCut
    ? Math.max(maxTokens, Math.min(MAX_TRANSLATE_RETRY_TOKENS, maxTokens * 2))
    : maxTokens

  let second: Completion
  try {
    second = await client.chat.completions.create(build(params, retryTokens, hasAlts, retryCap))
  } catch (e) {
    if (a.status === 'truncated' || a.status === 'empty') return render(first, a, cap)
    throw e
  }
  const b = inspect(second)
  if (b.status === 'ok' || b.status === 'truncated') return render(second, b, retryCap)
  if (a.status === 'truncated') return render(first, a, cap)
  if (wasCut || ('truncated' in b && b.truncated)) {
    throw new Error('The translation was cut off. Please try a shorter passage.')
  }
  return render(second, b, retryCap)
}

/** Plain-text secondary rewrite: keeps the caller's draft ('') if both attempts fail. */
export async function createRewriteCompletion(
  client: OpenAI,
  source: string,
  params: CompletionParams & { max_tokens: number },
): Promise<Completion> {
  const maxTokens = scaledTranslateMaxTokens(params.max_tokens, source, { alternatives: false })
  const usable = (c: Completion) => {
    const choice = c.choices?.[0]
    return Boolean(choice?.message?.content?.trim()) && choice?.finish_reason !== 'length'
  }
  const first = await client.chat.completions.create({ ...params, max_tokens: maxTokens })
  if (usable(first)) return first
  const retryTokens =
    first.choices?.[0]?.finish_reason === 'length'
      ? Math.max(maxTokens, Math.min(MAX_TRANSLATE_RETRY_TOKENS, maxTokens * 2))
      : maxTokens
  const second = await client.chat.completions.create({ ...params, max_tokens: retryTokens })
  return usable(second) ? second : withContent(second, '')
}
