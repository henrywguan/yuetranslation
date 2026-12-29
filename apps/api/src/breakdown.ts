import { z } from 'zod'
import { env, llmChatExtras } from './env.js'
import { openaiClientWithKey } from './openaiClient.js'
import { scaledBreakdownMaxTokens } from './translateBudget.js'
import { lookupGloss, lookupHeadword } from './canto/gloss.js'
import { hasHan, isHanChar } from './canto/han.js'
import { scrubMandarinToYue } from './canto/scrub.js'
import { cantoneseGlossForEnglish } from './canto/lexiconTranslate.js'
import { isGenericCharGloss } from '@jyut/shared/charGloss'

const Body = z.object({
  text: z.string().min(1).max(500),
  /** Optional focus language; auto-detected from script when omitted. */
  lang: z.enum(['en', 'yue', 'cmn', 'wuu', 'sichuan', 'tl', 'es', 'eses', 'vi', 'th', 'lo', 'ko', 'ja', 'id', 'ms', 'pt', 'fr', 'hi', 'km', 'my', 'jv', 'it', 'de', 'nl', 'ar', 'arsa', 'ta', 'ptpt', 'tr', 'bn', 'te', 'gu', 'kn', 'pl', 'ro', 'cs', 'el', 'hu', 'sv', 'ru', 'uk', 'he', 'fa', 'ur', 'ml', 'mr', 'pa', 'or', 'si', 'ne', 'da', 'nb', 'fi', 'sk', 'hr', 'ca', 'az', 'kk', 'uz', 'bg', 'sr', 'sw', 'af', 'et', 'lv', 'lt', 'ga', 'cy', 'eu', 'gl', 'mt', 'is', 'bs', 'sq', 'zu', 'so', 'as', 'mk', 'mn', 'hy', 'ka', 'am', 'ps', 'ceb', 'ilo', 'bcl', 'hak', 'teo', 'nan']).optional(),
})

export type BreakdownChar = {
  char: string
  /**
   * Yue: Jyutping if known.
   * Cmn: pinyin when provided by client merge (API may leave null).
   * Wuu: citation-form Wugniu (吴语学堂) from the model (never Yue Jyutping).
   * Sichuan: 四川话拼音 with tone numbers (e.g. ni3) from the model.
   * En: IPA if known (same field so the client can reuse the row shape).
   * Tl / Es: accented dictionary form / stress spelling (same field).
   * Null for punctuation / unknown / wuu gloss-only.
   */
  jyutping: string | null
  meaning: string
  glossSource?: string
}

function pickMeaning(...candidates: (string | null | undefined)[]): string {
  for (const raw of candidates) {
    const t = (raw || '').trim()
    if (t && !isGenericCharGloss(t)) return t
  }
  return (candidates.find((c) => (c || '').trim()) || '').trim()
}

/** First learner-friendly sense from CC-Canto-style gloss strings. */
function firstSense(gloss: string): string {
  const t = gloss.trim()
  if (!t) return ''
  return t.replace(/^\([^)]+\)\s*/, '').split(/;\s*/)[0]?.trim() || t
}

type WordSpan = { start: number; end: number; word: string; gloss: string }

/** Longest-match known words (CC-Canto / seed) for phrase-aware char glosses. */
function findWordSpans(text: string): WordSpan[] {
  const chars = [...text]
  const spans: WordSpan[] = []
  let i = 0
  while (i < chars.length) {
    if (!isHanChar(chars[i]!)) {
      i += 1
      continue
    }
    let matched: { len: number; word: string; gloss: string } | null = null
    for (let len = Math.min(6, chars.length - i); len >= 2; len -= 1) {
      const word = chars.slice(i, i + len).join('')
      const hit = lookupGloss(word)
      if (hit?.gloss) {
        matched = { len, word, gloss: firstSense(hit.gloss) }
        break
      }
    }
    if (matched) {
      spans.push({
        start: i,
        end: i + matched.len,
        word: matched.word,
        gloss: matched.gloss,
      })
      i += matched.len
    } else {
      i += 1
    }
  }
  return spans
}

function meaningInWordSpan(index: number, spans: WordSpan[]): string {
  const span = spans.find((s) => index >= s.start && index < s.end)
  if (!span) return ''
  if (span.end - span.start === 1) return span.gloss
  return `in ${span.word} (${span.gloss})`
}

function localYueBreakdown(text: string): BreakdownChar[] {
  const trimmed = text.trim()
  const chars = [...trimmed]
  const spans = findWordSpans(trimmed)
  const rows: BreakdownChar[] = []

  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i]!
    if (ch.trim() === '') continue
    if (!isHanChar(ch) && !/[？！。，、…]/.test(ch)) continue

    const hit = lookupGloss(ch)
    const head = hit || lookupHeadword(ch)
    let meaning = hit?.gloss ? firstSense(hit.gloss) : ''
    if (!meaning && isHanChar(ch)) {
      meaning = meaningInWordSpan(i, spans)
    }
    if (!meaning && !isHanChar(ch)) {
      meaning =
        ch === '？' ? 'question mark' : ch === '！' ? 'exclamation mark' : ch === '。' ? 'full stop' : 'comma'
    }

    rows.push({
      char: ch,
      jyutping: head?.jyutping || null,
      meaning,
      glossSource: hit?.source || (head?.source === 'cc-cedict-readings' ? head.source : undefined),
    })
  }
  return rows
}

function parseYueBreakdownPayload(raw: string, fallback: BreakdownChar[]): BreakdownChar[] {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  try {
    const parsed = JSON.parse(cleaned) as { characters?: unknown }
    if (!Array.isArray(parsed.characters)) return fallback
    const out: BreakdownChar[] = []
    for (const item of parsed.characters) {
      if (!item || typeof item !== 'object') continue
      const row = item as Record<string, unknown>
      const char = typeof row.char === 'string' ? row.char : ''
      if (!char) continue
      const local = lookupGloss(char)
      const jyutping =
        typeof row.jyutping === 'string' && row.jyutping.trim()
          ? row.jyutping.trim()
          : local?.jyutping || null
      const meaning =
        typeof row.meaning === 'string' && row.meaning.trim()
          ? row.meaning.trim()
          : local?.gloss || ''
      out.push({
        char,
        jyutping,
        meaning,
        glossSource: local?.source || 'model',
      })
    }
    return out.length ? out : fallback
  } catch {
    return fallback
  }
}

const SKIP_EN_BREAKDOWN = new Set([
  'a',
  'an',
  'the',
  'to',
  'of',
  'and',
  'or',
  'in',
  'on',
  'at',
  'for',
  'with',
  'from',
  'by',
  'as',
  'is',
  'are',
  'be',
  'been',
  'am',
  'was',
  'were',
  'do',
  'does',
  'did',
  'not',
  'no',
  'it',
  'its',
  'this',
  'that',
  'these',
  'those',
  'i',
  'you',
  'he',
  'she',
  'we',
  'they',
  'me',
  'my',
  'your',
])

function detectBreakdownLang(
  text: string,
  explicit?: 'en' | 'yue' | 'cmn' | 'wuu' | 'sichuan' | 'tl' | 'es' | 'eses' | 'vi' | 'th' | 'lo' | 'ko' | 'ja' | 'id' | 'ms' | 'pt' | 'fr' | 'hi' | 'km' | 'my' | 'jv' | 'it' | 'de' | 'nl' | 'ar' | 'arsa' | 'ta' | 'ptpt' | 'tr' | 'bn' | 'te' | 'gu' | 'kn' | 'pl' | 'ro' | 'cs' | 'el' | 'hu' | 'sv' | 'ru' | 'uk' | 'he' | 'fa' | 'ur' | 'ml' | 'mr' | 'pa' | 'or' | 'si' | 'ne' | 'da' | 'nb' | 'fi' | 'sk' | 'hr' | 'ca' | 'az' | 'kk' | 'uz' | 'bg' | 'sr' | 'sw' | 'af' | 'et' | 'lv' | 'lt' | 'ga' | 'cy' | 'eu' | 'gl' | 'mt' | 'is' | 'bs' | 'sq' | 'zu' | 'so' | 'as' | 'mk' | 'mn' | 'hy' | 'ka' | 'am' | 'ps' | 'ceb' | 'ilo' | 'bcl' | 'hak' | 'teo' | 'nan',
): 'en' | 'yue' | 'cmn' | 'wuu' | 'sichuan' | 'tl' | 'es' | 'eses' | 'vi' | 'th' | 'lo' | 'ko' | 'ja' | 'id' | 'ms' | 'pt' | 'fr' | 'hi' | 'km' | 'my' | 'jv' | 'it' | 'de' | 'nl' | 'ar' | 'arsa' | 'ta' | 'ptpt' | 'tr' | 'bn' | 'te' | 'gu' | 'kn' | 'pl' | 'ro' | 'cs' | 'el' | 'hu' | 'sv' | 'ru' | 'uk' | 'he' | 'fa' | 'ur' | 'ml' | 'mr' | 'pa' | 'or' | 'si' | 'ne' | 'da' | 'nb' | 'fi' | 'sk' | 'hr' | 'ca' | 'az' | 'kk' | 'uz' | 'bg' | 'sr' | 'sw' | 'af' | 'et' | 'lv' | 'lt' | 'ga' | 'cy' | 'eu' | 'gl' | 'mt' | 'is' | 'bs' | 'sq' | 'zu' | 'so' | 'as' | 'mk' | 'mn' | 'hy' | 'ka' | 'am' | 'ps' | 'ceb' | 'ilo' | 'bcl' | 'hak' | 'teo' | 'nan' {
  if (explicit) return explicit
  return hasHan(text) ? 'yue' : 'en'
}

function tokenizeEnglish(text: string): string[] {
  const matches = text.match(/[A-Za-z]+(?:['\u2019][A-Za-z]+)?|[0-9]+|[^\sA-Za-z0-9]+/g)
  return (matches || []).filter((t) => t.trim())
}

function localEnglishBreakdown(text: string): BreakdownChar[] {
  const rows: BreakdownChar[] = []
  for (const tok of tokenizeEnglish(text)) {
    if (/^[^\w\u2019']+$/.test(tok)) {
      rows.push({
        char: tok,
        jyutping: null,
        meaning:
          tok === '?' || tok === '？'
            ? 'question mark'
            : tok === '!' || tok === '！'
              ? 'exclamation mark'
              : tok === '.' || tok === '。'
                ? 'full stop'
                : tok === ',' || tok === '，'
                  ? 'comma'
                  : 'punctuation',
        glossSource: 'seed',
      })
      continue
    }
    const lemma = tok.toLowerCase().replace(/\u2019/g, "'")
    const gloss = !SKIP_EN_BREAKDOWN.has(lemma.replace(/'s$/, ''))
      ? cantoneseGlossForEnglish(lemma) || cantoneseGlossForEnglish(tok)
      : null
    rows.push({
      char: tok,
      jyutping: null,
      meaning: gloss || '',
      glossSource: gloss ? 'lexicon' : undefined,
    })
  }
  return rows
}

function parseEnglishBreakdownPayload(raw: string, fallback: BreakdownChar[]): BreakdownChar[] {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  try {
    const parsed = JSON.parse(cleaned) as { words?: unknown; characters?: unknown }
    const list = Array.isArray(parsed.words)
      ? parsed.words
      : Array.isArray(parsed.characters)
        ? parsed.characters
        : null
    if (!list) return fallback
    const out: BreakdownChar[] = []
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const row = item as Record<string, unknown>
      const char =
        typeof row.word === 'string'
          ? row.word
          : typeof row.char === 'string'
            ? row.char
            : typeof row.text === 'string'
              ? row.text
              : ''
      if (!char) continue
      const ipa =
        typeof row.ipa === 'string' && row.ipa.trim()
          ? row.ipa.trim()
          : typeof row.pronunciation === 'string' && row.pronunciation.trim()
            ? row.pronunciation.trim()
            : typeof row.jyutping === 'string' && row.jyutping.trim()
              ? row.jyutping.trim()
              : null
      const meaning =
        typeof row.meaning === 'string' && row.meaning.trim()
          ? row.meaning.trim()
          : typeof row.gloss === 'string' && row.gloss.trim()
            ? row.gloss.trim()
            : cantoneseGlossForEnglish(char) || ''
      out.push({
        char,
        jyutping: ipa,
        meaning,
        glossSource: 'model',
      })
    }
    return out.length ? out : fallback
  } catch {
    return fallback
  }
}

async function englishBreakdown(text: string) {
  const fallback = localEnglishBreakdown(text)
  if (!env.openaiApiKey) {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'en' as const }
  }

  const client = openaiClientWithKey()
  const system = [
    'You explain English word-by-word for Cantonese-speaking learners.',
    'Given an English phrase, return ONLY valid JSON:',
    '{"words":[{"word":"<token>","ipa":"<IPA without slashes, or null>","meaning":"<short Cantonese (粵語) gloss in this phrase>"}]}',
    'Rules:',
    '- Include every token in order (words and punctuation; skip spaces).',
    '- IPA should be learner-friendly (e.g. həˈloʊ). Null for punctuation.',
    '- Meanings must be concise Hong Kong Cantonese that fit THIS phrase.',
    '- For function words (a/the/to), still give a brief 粵 gloss.',
    '- No markdown.',
  ].join('\n')

  try {
    const completion = await client.chat.completions.create({
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: scaledBreakdownMaxTokens(700, text),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const merged = parseEnglishBreakdownPayload(raw, fallback).map((row, i) => {
      const fb = fallback[i]
      if (!fb || fb.char.toLowerCase() !== row.char.toLowerCase()) {
        const byText = fallback.find((f) => f.char.toLowerCase() === row.char.toLowerCase())
        return {
          ...row,
          meaning: pickMeaning(row.meaning, byText?.meaning, cantoneseGlossForEnglish(row.char)),
          glossSource:
            row.meaning && !isGenericCharGloss(row.meaning)
              ? row.glossSource || 'model'
              : byText?.glossSource,
        }
      }
      return {
        ...row,
        jyutping: row.jyutping || fb.jyutping,
        meaning: pickMeaning(row.meaning, fb.meaning, cantoneseGlossForEnglish(row.char)),
        glossSource:
          row.meaning && !isGenericCharGloss(row.meaning)
            ? row.glossSource || 'model'
            : fb.glossSource,
      }
    })
    return { characters: merged, engine: 'openai' as const, lang: 'en' as const }
  } catch {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'en' as const }
  }
}

async function yueBreakdown(text: string) {
  const trimmed = scrubMandarinToYue(text.trim()).text
  const fallback = localYueBreakdown(trimmed)

  if (!env.openaiApiKey) {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'yue' as const }
  }

  const client = openaiClientWithKey()
  const system = [
    'You explain Hong Kong Cantonese (口語粵語) character-by-character for language learners.',
    'Given a Cantonese phrase, return ONLY valid JSON:',
    '{"characters":[{"char":"<one character>","jyutping":"<syllable+tone or null>","meaning":"<short English gloss in this phrase>"}]}',
    'Rules:',
    '- Include every character in order (skip spaces).',
    '- For punctuation, jyutping null and a brief meaning like “question mark”.',
    '- Meanings must fit THIS phrase (particles, aspect markers).',
    '- Jyutping with tone numbers (e.g. nei5) — optional; client library is authoritative.',
    '- No markdown.',
  ].join('\n')

  try {
    const completion = await client.chat.completions.create({
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: scaledBreakdownMaxTokens(600, trimmed),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: trimmed },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const merged = parseYueBreakdownPayload(raw, fallback).map((row, i) => {
      const fb = fallback[i]
      if (!fb || fb.char !== row.char) return row
      return {
        ...row,
        jyutping: fb.jyutping || row.jyutping,
        meaning: pickMeaning(row.meaning, fb.meaning),
        glossSource:
          row.meaning && !isGenericCharGloss(row.meaning)
            ? row.glossSource || 'model'
            : fb.glossSource,
      }
    })
    return {
      characters: merged,
      engine: 'openai' as const,
      lang: 'yue' as const,
    }
  } catch {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'yue' as const }
  }
}


async function tlBreakdown(text: string) {
  const fallback = localTlBreakdown(text)
  if (!env.openaiApiKey) {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'tl' as const }
  }

  const client = openaiClientWithKey()
  const system = [
    'You explain Tagalog / Filipino word-by-word for English-speaking learners.',
    'Given a Tagalog phrase, return ONLY valid JSON:',
    '{"words":[{"word":"<token>","accented":"<dictionary form with stress/glottal diacritics, or null>","meaning":"<short English gloss in this phrase>"}]}',
    'Rules:',
    '- Include every token in order (words and punctuation; skip spaces).',
    '- accented: use standard Filipino dictionary diacritics (á é í ó ú ñ) when stress/glottal differs from the unmarked form; null when unmarked or for punctuation.',
    '- Meanings must be concise English that fit THIS phrase.',
    '- For function words (ng/sa/ang), still give a brief gloss.',
    '- No markdown.',
  ].join('\n')

  try {
    const completion = await client.chat.completions.create({
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: scaledBreakdownMaxTokens(700, text),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const merged = parseTlBreakdownPayload(raw, fallback).map((row, i) => {
      const fb = fallback[i]
      if (!fb || fb.char.toLowerCase() !== row.char.toLowerCase()) {
        const byText = fallback.find((f) => f.char.toLowerCase() === row.char.toLowerCase())
        return {
          ...row,
          meaning: pickMeaning(row.meaning, byText?.meaning),
          glossSource:
            row.meaning && !isGenericCharGloss(row.meaning)
              ? row.glossSource || 'model'
              : byText?.glossSource,
        }
      }
      return {
        ...row,
        jyutping: row.jyutping || fb.jyutping,
        meaning: pickMeaning(row.meaning, fb.meaning),
        glossSource:
          row.meaning && !isGenericCharGloss(row.meaning)
            ? row.glossSource || 'model'
            : fb.glossSource,
      }
    })
    return { characters: merged, engine: 'openai' as const, lang: 'tl' as const }
  } catch {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'tl' as const }
  }
}

function tokenizeTagalog(text: string): string[] {
  const matches = text.match(/[A-Za-zÀ-ÿÑñ]+(?:'[A-Za-zÀ-ÿÑñ]+)?|[0-9]+|[^\sA-Za-zÀ-ÿÑñ0-9]+/g)
  return (matches || []).filter((t) => t.trim())
}

function localTlBreakdown(text: string): BreakdownChar[] {
  return tokenizeTagalog(text).map((tok) => {
    if (/^[^A-Za-zÀ-ÿÑñ0-9]+$/.test(tok)) {
      return {
        char: tok,
        jyutping: null,
        meaning:
          tok === '?' || tok === '？'
            ? 'question mark'
            : tok === '!' || tok === '！'
              ? 'exclamation mark'
              : tok === '.' || tok === '。'
                ? 'full stop'
                : tok === ',' || tok === '，'
                  ? 'comma'
                  : 'punctuation',
        glossSource: 'seed',
      }
    }
    return {
      char: tok,
      jyutping: null,
      meaning: '',
    }
  })
}

function parseTlBreakdownPayload(raw: string, fallback: BreakdownChar[]): BreakdownChar[] {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  try {
    const parsed = JSON.parse(cleaned) as { words?: unknown; characters?: unknown }
    const list = Array.isArray(parsed.words)
      ? parsed.words
      : Array.isArray(parsed.characters)
        ? parsed.characters
        : null
    if (!list) return fallback
    const out: BreakdownChar[] = []
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const row = item as Record<string, unknown>
      const char =
        typeof row.word === 'string'
          ? row.word
          : typeof row.char === 'string'
            ? row.char
            : typeof row.text === 'string'
              ? row.text
              : ''
      if (!char) continue
      const accented =
        typeof row.accented === 'string' && row.accented.trim()
          ? row.accented.trim()
          : typeof row.jyutping === 'string' && row.jyutping.trim()
            ? row.jyutping.trim()
            : typeof row.pronunciation === 'string' && row.pronunciation.trim()
              ? row.pronunciation.trim()
              : null
      const meaning =
        typeof row.meaning === 'string' && row.meaning.trim()
          ? row.meaning.trim()
          : typeof row.gloss === 'string' && row.gloss.trim()
            ? row.gloss.trim()
            : ''
      out.push({
        char,
        jyutping: accented,
        meaning,
        glossSource: 'model',
      })
    }
    return out.length ? out : fallback
  } catch {
    return fallback
  }
}

const PHILIPPINE_REGIONAL_LABEL: Record<'ceb' | 'ilo' | 'bcl', string> = {
  ceb: 'Cebuano / Bisaya',
  ilo: 'Ilocano / Ilokano',
  bcl: 'Central Bikol / Bikol Naga',
}

/** Soft path for text-only Philippine regional langs — English glosses, Latin tokens. */
async function philippineRegionalBreakdown(text: string, lang: 'ceb' | 'ilo' | 'bcl') {
  const fallback = localTlBreakdown(text)
  const label = PHILIPPINE_REGIONAL_LABEL[lang]
  if (!env.openaiApiKey) {
    return { characters: fallback, engine: 'dictionary' as const, lang }
  }

  const client = openaiClientWithKey()
  const system = [
    `You explain ${label} word-by-word for English-speaking learners.`,
    'Given a phrase in that language, return ONLY valid JSON:',
    '{"words":[{"word":"<token>","accented":null,"meaning":"<short English gloss in this phrase>"}]}',
    'Rules:',
    '- Include every token in order (words and punctuation; skip spaces).',
    '- accented may be null (no stress diacritics required).',
    '- Meanings must be concise English that fit THIS phrase.',
    '- For function words, still give a brief gloss.',
    '- No markdown.',
  ].join('\n')

  try {
    const completion = await client.chat.completions.create({
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: scaledBreakdownMaxTokens(700, text),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const merged = parseTlBreakdownPayload(raw, fallback).map((row, i) => {
      const fb = fallback[i]
      if (!fb || fb.char.toLowerCase() !== row.char.toLowerCase()) {
        const byText = fallback.find((f) => f.char.toLowerCase() === row.char.toLowerCase())
        return {
          ...row,
          meaning: pickMeaning(row.meaning, byText?.meaning),
          glossSource:
            row.meaning && !isGenericCharGloss(row.meaning)
              ? row.glossSource || 'model'
              : byText?.glossSource,
        }
      }
      return {
        ...row,
        jyutping: row.jyutping || fb.jyutping,
        meaning: pickMeaning(row.meaning, fb.meaning),
        glossSource:
          row.meaning && !isGenericCharGloss(row.meaning)
            ? row.glossSource || 'model'
            : fb.glossSource,
      }
    })
    return { characters: merged, engine: 'openai' as const, lang }
  } catch {
    return { characters: fallback, engine: 'dictionary' as const, lang }
  }
}


async function esBreakdown(text: string) {
  const fallback = localEsBreakdown(text)
  if (!env.openaiApiKey) {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'es' as const }
  }

  const client = openaiClientWithKey()
  const system = [
    'You explain Mexican Spanish word-by-word for English-speaking learners.',
    'Given a Mexican Spanish phrase, return ONLY valid JSON:',
    '{"words":[{"word":"<token>","accented":"<form with written accents if needed, or null>","meaning":"<short English gloss in this phrase>"}]}',
    'Rules:',
    '- Include every token in order (words and punctuation; skip spaces).',
    '- accented: use standard Spanish orthographic accents (á é í ó ú ñ ü) when the written form differs from an unmarked token; null when already correct or for punctuation.',
    '- Prefer Mexican Spanish senses when a word differs by region.',
    '- Meanings must be concise English that fit THIS phrase.',
    '- For function words (de/la/el/que), still give a brief gloss.',
    '- No markdown.',
  ].join('\n')

  try {
    const completion = await client.chat.completions.create({
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: scaledBreakdownMaxTokens(700, text),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const merged = parseTlBreakdownPayload(raw, fallback).map((row, i) => {
      const fb = fallback[i]
      if (!fb || fb.char.toLowerCase() !== row.char.toLowerCase()) {
        const byText = fallback.find((f) => f.char.toLowerCase() === row.char.toLowerCase())
        return {
          ...row,
          meaning: pickMeaning(row.meaning, byText?.meaning),
          glossSource:
            row.meaning && !isGenericCharGloss(row.meaning)
              ? row.glossSource || 'model'
              : byText?.glossSource,
        }
      }
      return {
        ...row,
        jyutping: row.jyutping || fb.jyutping,
        meaning: pickMeaning(row.meaning, fb.meaning),
        glossSource:
          row.meaning && !isGenericCharGloss(row.meaning)
            ? row.glossSource || 'model'
            : fb.glossSource,
      }
    })
    return { characters: merged, engine: 'openai' as const, lang: 'es' as const }
  } catch {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'es' as const }
  }
}

async function esesBreakdown(text: string) {
  const fallback = localEsBreakdown(text)
  if (!env.openaiApiKey) {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'eses' as const }
  }

  const client = openaiClientWithKey()
  const system = [
    'You explain Peninsular (Spain) Spanish word-by-word for English-speaking learners.',
    'Given a Peninsular Spanish phrase, return ONLY valid JSON:',
    '{"words":[{"word":"<token>","accented":"<form with written accents if needed, or null>","meaning":"<short English gloss in this phrase>"}]}',
    'Rules:',
    '- Include every token in order (words and punctuation; skip spaces).',
    '- accented: use standard Spanish orthographic accents (á é í ó ú ñ ü) when the written form differs from an unmarked token; null when already correct or for punctuation.',
    '- Prefer Peninsular (Spain) Spanish senses when a word differs by region (e.g. ordenador not computadora, móvil not celular, coger is neutral not vulgar).',
    '- Meanings must be concise English that fit THIS phrase.',
    '- For function words (de/la/el/que), still give a brief gloss.',
    '- No markdown.',
  ].join('\n')

  try {
    const completion = await client.chat.completions.create({
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: scaledBreakdownMaxTokens(700, text),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const merged = parseTlBreakdownPayload(raw, fallback).map((row, i) => {
      const fb = fallback[i]
      if (!fb || fb.char.toLowerCase() !== row.char.toLowerCase()) {
        const byText = fallback.find((f) => f.char.toLowerCase() === row.char.toLowerCase())
        return {
          ...row,
          meaning: pickMeaning(row.meaning, byText?.meaning),
          glossSource:
            row.meaning && !isGenericCharGloss(row.meaning)
              ? row.glossSource || 'model'
              : byText?.glossSource,
        }
      }
      return {
        ...row,
        jyutping: row.jyutping || fb.jyutping,
        meaning: pickMeaning(row.meaning, fb.meaning),
        glossSource:
          row.meaning && !isGenericCharGloss(row.meaning)
            ? row.glossSource || 'model'
            : fb.glossSource,
      }
    })
    return { characters: merged, engine: 'openai' as const, lang: 'eses' as const }
  } catch {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'eses' as const }
  }
}

function tokenizeMexicanSpanish(text: string): string[] {
  const matches = text.match(/[A-Za-zÀ-ÿÜüÑñ]+(?:'[A-Za-zÀ-ÿÜüÑñ]+)?|[0-9]+|[^\sA-Za-zÀ-ÿÜüÑñ0-9]+/g)
  return (matches || []).filter((t) => t.trim())
}

function localEsBreakdown(text: string): BreakdownChar[] {
  return tokenizeMexicanSpanish(text).map((tok) => {
    if (/^[^A-Za-zÀ-ÿÜüÑñ0-9]+$/.test(tok)) {
      return {
        char: tok,
        jyutping: null,
        meaning:
          tok === '?' || tok === '？' || tok === '¿'
            ? 'question mark'
            : tok === '!' || tok === '！' || tok === '¡'
              ? 'exclamation mark'
              : tok === '.' || tok === '。'
                ? 'full stop'
                : tok === ',' || tok === '，'
                  ? 'comma'
                  : 'punctuation',
        glossSource: 'seed',
      }
    }
    return {
      char: tok,
      jyutping: null,
      meaning: '',
    }
  })
}

async function viBreakdown(text: string) {
  const fallback = localViBreakdown(text)
  if (!env.openaiApiKey) {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'vi' as const }
  }

  const client = openaiClientWithKey()
  const system = [
    'You explain Vietnamese word-by-word for English-speaking learners.',
    'Given a Vietnamese phrase, return ONLY valid JSON:',
    '{"words":[{"word":"<token>","accented":"<full Quốc ngữ form with tone + vowel-quality diacritics, or null>","meaning":"<short English gloss in this phrase>"}]}',
    'Rules:',
    '- Include every token in order (words and punctuation; skip spaces).',
    '- accented: use standard Vietnamese Quốc ngữ diacritics (tone marks + vowel-quality marks); null when already correct or for punctuation.',
    '- Do NOT use Chinese characters, Chao tone letters, IPA, or invented ASCII tone digits.',
    '- Meanings must be concise English that fit THIS phrase.',
    '- For function words (là/của/và), still give a brief gloss.',
    '- No markdown.',
  ].join('\n')

  try {
    const completion = await client.chat.completions.create({
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: scaledBreakdownMaxTokens(700, text),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const merged = parseTlBreakdownPayload(raw, fallback).map((row, i) => {
      const fb = fallback[i]
      if (!fb || fb.char.toLowerCase() !== row.char.toLowerCase()) {
        const byText = fallback.find((f) => f.char.toLowerCase() === row.char.toLowerCase())
        return {
          ...row,
          meaning: pickMeaning(row.meaning, byText?.meaning),
          glossSource:
            row.meaning && !isGenericCharGloss(row.meaning)
              ? row.glossSource || 'model'
              : byText?.glossSource,
        }
      }
      return {
        ...row,
        jyutping: row.jyutping || fb.jyutping,
        meaning: pickMeaning(row.meaning, fb.meaning),
        glossSource:
          row.meaning && !isGenericCharGloss(row.meaning)
            ? row.glossSource || 'model'
            : fb.glossSource,
      }
    })
    return { characters: merged, engine: 'openai' as const, lang: 'vi' as const }
  } catch {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'vi' as const }
  }
}

/** Vietnamese words use Latin letters plus Quốc ngữ diacritics (Đ/đ + combining/precomposed marks). */
function tokenizeVietnamese(text: string): string[] {
  const matches = text.match(
    /[A-Za-zÀ-ỹĐđ\u0300-\u036f]+(?:'[A-Za-zÀ-ỹĐđ]+)?|[0-9]+|[^\sA-Za-zÀ-ỹĐđ0-9]+/g,
  )
  return (matches || []).filter((t) => t.trim())
}

function localViBreakdown(text: string): BreakdownChar[] {
  return tokenizeVietnamese(text).map((tok) => {
    if (/^[^A-Za-zÀ-ỹĐđ0-9]+$/.test(tok)) {
      return {
        char: tok,
        jyutping: null,
        meaning:
          tok === '?' || tok === '？'
            ? 'question mark'
            : tok === '!' || tok === '！'
              ? 'exclamation mark'
              : tok === '.' || tok === '。'
                ? 'full stop'
                : tok === ',' || tok === '，'
                  ? 'comma'
                  : 'punctuation',
        glossSource: 'seed',
      }
    }
    return {
      char: tok,
      jyutping: null,
      meaning: '',
    }
  })
}

/** Thai words use native Thai script (Unicode Thai block, U+0E00–U+0E7F). */
function tokenizeThai(text: string): string[] {
  const matches = text.match(/[\u0E00-\u0E7F]+|[0-9]+|[^\s\u0E00-\u0E7F0-9]+/g)
  return (matches || []).filter((t) => t.trim())
}

function localThBreakdown(text: string): BreakdownChar[] {
  return tokenizeThai(text).map((tok) => {
    if (/^[^\u0E00-\u0E7F0-9]+$/.test(tok)) {
      return {
        char: tok,
        jyutping: null,
        meaning:
          tok === '?' || tok === '？'
            ? 'question mark'
            : tok === '!' || tok === '！'
              ? 'exclamation mark'
              : tok === '.' || tok === '。'
                ? 'full stop'
                : tok === ',' || tok === '，'
                  ? 'comma'
                  : 'punctuation',
        glossSource: 'seed',
      }
    }
    return {
      char: tok,
      jyutping: null,
      meaning: '',
    }
  })
}

async function thBreakdown(text: string) {
  const fallback = localThBreakdown(text)
  if (!env.openaiApiKey) {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'th' as const }
  }

  const client = openaiClientWithKey()
  const system = [
    'You explain Central Thai word-by-word for English-speaking learners.',
    'Given a Thai phrase, return ONLY valid JSON:',
    '{"words":[{"word":"<token>","accented":null,"meaning":"<short English gloss in this phrase>"}]}',
    'Rules:',
    '- Include every token in order (words and punctuation; skip spaces).',
    '- accented is always null — the client derives a tone reading from the Thai script itself.',
    '- Do NOT use Chinese characters, RTGS romanization, Chao tone letters, IPA, or invented ASCII tone digits.',
    '- Meanings must be concise English that fit THIS phrase.',
    '- For function words / particles, still give a brief gloss.',
    '- No markdown.',
  ].join('\n')

  try {
    const completion = await client.chat.completions.create({
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: scaledBreakdownMaxTokens(700, text),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const merged = parseTlBreakdownPayload(raw, fallback).map((row, i) => {
      const fb = fallback[i]
      if (!fb || fb.char !== row.char) {
        const byText = fallback.find((f) => f.char === row.char)
        return {
          ...row,
          meaning: pickMeaning(row.meaning, byText?.meaning),
          glossSource:
            row.meaning && !isGenericCharGloss(row.meaning)
              ? row.glossSource || 'model'
              : byText?.glossSource,
        }
      }
      return {
        ...row,
        jyutping: null,
        meaning: pickMeaning(row.meaning, fb.meaning),
        glossSource:
          row.meaning && !isGenericCharGloss(row.meaning)
            ? row.glossSource || 'model'
            : fb.glossSource,
      }
    })
    return { characters: merged, engine: 'openai' as const, lang: 'th' as const }
  } catch {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'th' as const }
  }
}

/** Lao words use native Lao script (Unicode Lao block, U+0E80–U+0EFF). */
function tokenizeLao(text: string): string[] {
  const matches = text.match(/[\u0E80-\u0EFF]+|[0-9]+|[^\s\u0E80-\u0EFF0-9]+/g)
  return (matches || []).filter((t) => t.trim())
}

function localLoBreakdown(text: string): BreakdownChar[] {
  return tokenizeLao(text).map((tok) => {
    if (/^[^\u0E80-\u0EFF0-9]+$/.test(tok)) {
      return {
        char: tok,
        jyutping: null,
        meaning:
          tok === '?' || tok === '？'
            ? 'question mark'
            : tok === '!' || tok === '！'
              ? 'exclamation mark'
              : tok === '.' || tok === '。'
                ? 'full stop'
                : tok === ',' || tok === '，'
                  ? 'comma'
                  : 'punctuation',
        glossSource: 'seed',
      }
    }
    return {
      char: tok,
      jyutping: null,
      meaning: '',
    }
  })
}

async function loBreakdown(text: string) {
  const fallback = localLoBreakdown(text)
  if (!env.openaiApiKey) {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'lo' as const }
  }

  const client = openaiClientWithKey()
  const system = [
    'You explain Vientiane Lao word-by-word for English-speaking learners.',
    'Given a Lao phrase, return ONLY valid JSON:',
    '{"words":[{"word":"<token>","accented":null,"meaning":"<short English gloss in this phrase>"}]}',
    'Rules:',
    '- Include every token in order (words and punctuation; skip spaces).',
    '- accented is always null — the client derives a tone reading from the Lao script itself.',
    '- Do NOT use Chinese characters, a toneless romanization, Chao tone letters, IPA, or invented ASCII tone digits.',
    '- Meanings must be concise English that fit THIS phrase.',
    '- For function words / particles, still give a brief gloss.',
    '- No markdown.',
  ].join('\n')

  try {
    const completion = await client.chat.completions.create({
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: scaledBreakdownMaxTokens(700, text),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const merged = parseTlBreakdownPayload(raw, fallback).map((row, i) => {
      const fb = fallback[i]
      if (!fb || fb.char !== row.char) {
        const byText = fallback.find((f) => f.char === row.char)
        return {
          ...row,
          meaning: pickMeaning(row.meaning, byText?.meaning),
          glossSource:
            row.meaning && !isGenericCharGloss(row.meaning)
              ? row.glossSource || 'model'
              : byText?.glossSource,
        }
      }
      return {
        ...row,
        jyutping: null,
        meaning: pickMeaning(row.meaning, fb.meaning),
        glossSource:
          row.meaning && !isGenericCharGloss(row.meaning)
            ? row.glossSource || 'model'
            : fb.glossSource,
      }
    })
    return { characters: merged, engine: 'openai' as const, lang: 'lo' as const }
  } catch {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'lo' as const }
  }
}

function tokenizeKorean(text: string): string[] {
  const matches = text.match(/[\uAC00-\uD7A3]+|[0-9]+|[^\s\uAC00-\uD7A30-9]+/g)
  return (matches || []).filter((t) => t.trim())
}

function localKoBreakdown(text: string): BreakdownChar[] {
  return tokenizeKorean(text).map((tok) => {
    if (/^[^\uAC00-\uD7A30-9]+$/.test(tok)) {
      return {
        char: tok,
        jyutping: null,
        meaning:
          tok === '?' || tok === '？'
            ? 'question mark'
            : tok === '!' || tok === '！'
              ? 'exclamation mark'
              : tok === '.' || tok === '。'
                ? 'full stop'
                : tok === ',' || tok === '，'
                  ? 'comma'
                  : 'punctuation',
        glossSource: 'seed',
      }
    }
    return {
      char: tok,
      jyutping: null,
      meaning: '',
    }
  })
}

async function koBreakdown(text: string) {
  const fallback = localKoBreakdown(text)
  if (!env.openaiApiKey) {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'ko' as const }
  }

  const client = openaiClientWithKey()
  const system = [
    'You explain Korean word-by-word for English-speaking learners.',
    'Given a Korean phrase, return ONLY valid JSON:',
    '{"words":[{"word":"<token>","accented":null,"meaning":"<short English gloss in this phrase>"}]}',
    'Rules:',
    '- Include every token in order (words and punctuation; skip spaces).',
    '- accented is always null — the client derives Revised Romanization from Hangul.',
    '- Do NOT use Chinese characters, RR romanization in the JSON, Chao tone letters, IPA, or invented ASCII tone digits.',
    '- Meanings must be concise English that fit THIS phrase.',
    '- For function words / particles, still give a brief gloss.',
    '- No markdown.',
  ].join('\n')

  try {
    const completion = await client.chat.completions.create({
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: scaledBreakdownMaxTokens(700, text),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const merged = parseTlBreakdownPayload(raw, fallback).map((row, i) => {
      const fb = fallback[i]
      if (!fb || fb.char !== row.char) {
        const byText = fallback.find((f) => f.char === row.char)
        return {
          ...row,
          meaning: pickMeaning(row.meaning, byText?.meaning),
          glossSource:
            row.meaning && !isGenericCharGloss(row.meaning)
              ? row.glossSource || 'model'
              : byText?.glossSource,
        }
      }
      return {
        ...row,
        jyutping: null,
        meaning: pickMeaning(row.meaning, fb.meaning),
        glossSource:
          row.meaning && !isGenericCharGloss(row.meaning)
            ? row.glossSource || 'model'
            : fb.glossSource,
      }
    })
    return { characters: merged, engine: 'openai' as const, lang: 'ko' as const }
  } catch {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'ko' as const }
  }
}

function tokenizeHindi(text: string): string[] {
  const matches = text.match(/[\u0900-\u097F]+|[0-9]+|[^\s\u0900-\u097F0-9]+/g)
  return (matches || []).filter((t) => t.trim())
}

function localHiBreakdown(text: string): BreakdownChar[] {
  return tokenizeHindi(text).map((tok) => {
    if (/^[^\u0900-\u097F0-9]+$/.test(tok)) {
      return {
        char: tok,
        jyutping: null,
        meaning:
          tok === '?' || tok === '？'
            ? 'question mark'
            : tok === '!' || tok === '！'
              ? 'exclamation mark'
              : tok === '.' || tok === '।' || tok === '॥' || tok === '。'
                ? 'full stop'
                : tok === ',' || tok === '，'
                  ? 'comma'
                  : 'punctuation',
        glossSource: 'seed',
      }
    }
    return {
      char: tok,
      jyutping: null,
      meaning: '',
    }
  })
}

async function hiBreakdown(text: string) {
  const fallback = localHiBreakdown(text)
  if (!env.openaiApiKey) {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'hi' as const }
  }

  const client = openaiClientWithKey()
  const system = [
    'You explain Modern Standard Hindi word-by-word for English-speaking learners.',
    'Given a Hindi phrase in Devanagari, return ONLY valid JSON:',
    '{"words":[{"word":"<token>","accented":null,"meaning":"<short English gloss in this phrase>"}]}',
    'Rules:',
    '- Include every token in order (words and punctuation; skip spaces).',
    '- accented is always null — the client derives optional IAST from Devanagari in Details.',
    '- Do NOT use Chinese characters, IAST romanization in the JSON, Chao tone letters, IPA, or invented ASCII tone digits.',
    '- Meanings must be concise English that fit THIS phrase.',
    '- For postpositions / function words, still give a brief gloss.',
    '- No markdown.',
  ].join('\n')

  try {
    const completion = await client.chat.completions.create({
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: scaledBreakdownMaxTokens(700, text),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const merged = parseTlBreakdownPayload(raw, fallback).map((row, i) => {
      const fb = fallback[i]
      if (!fb || fb.char !== row.char) {
        const byText = fallback.find((f) => f.char === row.char)
        return {
          ...row,
          meaning: pickMeaning(row.meaning, byText?.meaning),
          glossSource:
            row.meaning && !isGenericCharGloss(row.meaning)
              ? row.glossSource || 'model'
              : byText?.glossSource,
        }
      }
      return {
        ...row,
        jyutping: null,
        meaning: pickMeaning(row.meaning, fb.meaning),
        glossSource:
          row.meaning && !isGenericCharGloss(row.meaning)
            ? row.glossSource || 'model'
            : fb.glossSource,
      }
    })
    return { characters: merged, engine: 'openai' as const, lang: 'hi' as const }
  } catch {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'hi' as const }
  }
}


/** Arabic letters + harakat + tatweel (excludes Arabic punctuation ، ؛ ؟ and digits). */
const ARABIC_WORD = '\\u0621-\\u063A\\u0640-\\u065F\\u066E-\\u06D3\\u06D5-\\u06FF'

export function tokenizeArabic(text: string): string[] {
  const re = new RegExp(`[${ARABIC_WORD}]+|[0-9\\u0660-\\u0669]+|[^\\s${ARABIC_WORD}0-9\\u0660-\\u0669]+`, 'g')
  return (text.match(re) || []).filter((t) => t.trim())
}

export function localArBreakdown(text: string): BreakdownChar[] {
  const wordRe = new RegExp(`[${ARABIC_WORD}0-9\\u0660-\\u0669]`)
  return tokenizeArabic(text).map((tok) => {
    if (!wordRe.test(tok)) {
      return {
        char: tok,
        jyutping: null,
        meaning:
          tok === '?' || tok === '؟' || tok === '？'
            ? 'question mark'
            : tok === '!' || tok === '！'
              ? 'exclamation mark'
              : tok === '.' || tok === '۔' || tok === '。'
                ? 'full stop'
                : tok === ',' || tok === '،' || tok === '，'
                  ? 'comma'
                  : tok === '؛' || tok === ';'
                    ? 'semicolon'
                    : 'punctuation',
        glossSource: 'seed',
      }
    }
    return {
      char: tok,
      jyutping: null,
      meaning: '',
    }
  })
}

async function arBreakdown(text: string, lang: 'ar' | 'arsa') {
  const fallback = localArBreakdown(text)
  if (!env.openaiApiKey) {
    return { characters: fallback, engine: 'dictionary' as const, lang }
  }

  const client = openaiClientWithKey()
  const variantLines =
    lang === 'ar'
      ? [
          'You explain colloquial Egyptian Arabic (عامية مصرية, Cairo) word-by-word for English-speaking learners.',
          'Given an Egyptian Arabic phrase in Arabic script, return ONLY valid JSON:',
          '- Gloss Egyptian words with their Egyptian sense (e.g. ده = this, مش = not, عايز = want, فين = where, إزاي = how). Do not reinterpret them as فصحى.',
        ]
      : [
          'You explain Modern Standard Arabic (العربية الفصحى) word-by-word for English-speaking learners.',
          'Given an MSA phrase in Arabic script, return ONLY valid JSON:',
          '- Gloss with the standard MSA sense; do not reinterpret words as Egyptian or other colloquial dialects.',
        ]
  const system = [
    variantLines[0],
    variantLines[1],
    '{"words":[{"word":"<token>","accented":null,"meaning":"<short English gloss in this phrase>"}]}',
    'Rules:',
    '- Include every space-separated token in order (words and punctuation; skip spaces). Keep attached clitics (و / ف / ب / ل / ال / pronoun suffixes) inside the token and mention them in the gloss when useful.',
    variantLines[2],
    '- accented is always null — no transliteration in the JSON.',
    '- Do NOT use Chinese characters, Arabizi / Latin transliteration, Chao tone letters, IPA, or invented ASCII tone digits.',
    '- Meanings must be concise English that fit THIS phrase.',
    '- No markdown.',
  ].join('\n')

  try {
    const completion = await client.chat.completions.create({
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: scaledBreakdownMaxTokens(700, text),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const merged = parseTlBreakdownPayload(raw, fallback).map((row, i) => {
      const fb = fallback[i]
      if (!fb || fb.char !== row.char) {
        const byText = fallback.find((f) => f.char === row.char)
        return {
          ...row,
          jyutping: null,
          meaning: pickMeaning(row.meaning, byText?.meaning),
          glossSource:
            row.meaning && !isGenericCharGloss(row.meaning)
              ? row.glossSource || 'model'
              : byText?.glossSource,
        }
      }
      return {
        ...row,
        jyutping: null,
        meaning: pickMeaning(row.meaning, fb.meaning),
        glossSource:
          row.meaning && !isGenericCharGloss(row.meaning)
            ? row.glossSource || 'model'
            : fb.glossSource,
      }
    })
    return { characters: merged, engine: 'openai' as const, lang }
  } catch {
    return { characters: fallback, engine: 'dictionary' as const, lang }
  }
}

async function cmnBreakdown(text: string) {
  // Preserve Mandarin — never scrub into Cantonese. Client supplies pinyin locally;
  // API returns gloss rows with jyutping left null for client merge.
  const trimmed = text.trim()
  const fallback = localYueBreakdown(trimmed).map((row) => ({
    ...row,
    jyutping: null as string | null,
  }))
  return { characters: fallback, engine: 'dictionary' as const, lang: 'cmn' as const }
}

async function wuuBreakdown(text: string) {
  /**
   * Colloquial Shanghainese — DETAILED per-char pedagogy.
   * `jyutping` holds citation-form Wugniu (吴语学堂) for that character — not Yue Jyutping,
   * not Mandarin pinyin, and not sandhi-surface spellings (phrase-level Wugniu stays on translate).
   */
  const trimmed = text.trim()
  const fallback = localYueBreakdown(trimmed).map((row) => ({
    ...row,
    jyutping: null as string | null,
  }))

  if (!env.openaiApiKey) {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'wuu' as const }
  }

  const client = openaiClientWithKey()
  const system = [
    'You explain colloquial Shanghainese (上海话 / 沪语) character-by-character for language learners.',
    'Given a Shanghainese phrase, return ONLY valid JSON:',
    '{"characters":[{"char":"<one character>","jyutping":"<Wugniu citation reading or null>","meaning":"<short English gloss in this phrase>"}]}',
    'Rules:',
    '- Include every character in order (skip spaces).',
    '- For punctuation, jyutping null and a brief meaning like “question mark”.',
    '- Meanings must fit THIS phrase (particles, aspect markers, dialectal uses).',
    '- The jyutping field holds Wugniu (吴语学堂拼音) citation / isolation readings for each character (e.g. non, ho) — NOT Mandarin pinyin and NOT Cantonese Jyutping.',
    '- Do NOT invent Cantonese-style per-syllable tone digits for sandhi-surface forms. Phrase-level sandhi belongs elsewhere; here give citation Wugniu per character.',
    '- Prefer Shanghainese colloquial readings when they differ from Mandarin.',
    '- No markdown.',
  ].join('\n')

  try {
    const completion = await client.chat.completions.create({
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: scaledBreakdownMaxTokens(600, trimmed),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: trimmed },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const cleaned = raw
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim()
    let modelRows = fallback
    try {
      const parsed = JSON.parse(cleaned) as { characters?: unknown }
      if (Array.isArray(parsed.characters)) {
        const out: BreakdownChar[] = []
        for (const item of parsed.characters) {
          if (!item || typeof item !== 'object') continue
          const row = item as Record<string, unknown>
          const char = typeof row.char === 'string' ? row.char : ''
          if (!char) continue
          // Never fill from Yue lexicon — jyutping must be Wugniu from the model.
          const jyutping =
            typeof row.jyutping === 'string' && row.jyutping.trim()
              ? row.jyutping.trim()
              : null
          const meaning =
            typeof row.meaning === 'string' && row.meaning.trim() ? row.meaning.trim() : ''
          out.push({
            char,
            jyutping,
            meaning,
            glossSource: meaning ? 'model' : undefined,
          })
        }
        if (out.length) modelRows = out
      }
    } catch {
      /* keep fallback */
    }

    const merged = modelRows.map((row, i) => {
      const fb = fallback[i]
      if (!fb || fb.char !== row.char) return row
      return {
        ...row,
        jyutping: row.jyutping || null,
        meaning: pickMeaning(row.meaning, fb.meaning),
        glossSource:
          row.meaning && !isGenericCharGloss(row.meaning)
            ? row.glossSource || 'model'
            : fb.glossSource,
      }
    })
    return {
      characters: merged,
      engine: 'openai' as const,
      lang: 'wuu' as const,
    }
  } catch {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'wuu' as const }
  }
}

/**
 * Chengdu Sichuanese — DETAILED per-char pedagogy.
 * `jyutping` field holds 四川话拼音 (tone numbers) — same per-char pedagogy shape as Yue/Wuu.
 * Never scrub into Yue; never prefer CC-Canto Jyutping over model Sichuanese Pinyin.
 */
async function sichuanBreakdown(text: string) {
  return hanTopolectBreakdown(text, {
    lang: 'sichuan',
    englishName: 'Chengdu Sichuanese (四川话)',
    schemeName: '四川话拼音',
    schemeExample: 'ni3, yao4',
    neverHint: 'NOT Mandarin pinyin and NOT Cantonese Jyutping',
    preferHint: 'Prefer Chengdu colloquial readings when they differ from Mandarin.',
  })
}

type HanTopolectBreakdownLang = 'sichuan' | 'hak' | 'teo' | 'nan'

async function hanTopolectBreakdown(
  text: string,
  profile: {
    lang: HanTopolectBreakdownLang
    englishName: string
    schemeName: string
    schemeExample: string
    neverHint: string
    preferHint: string
  },
) {
  const trimmed = text.trim()
  const fallback = localYueBreakdown(trimmed).map((row) => ({
    ...row,
    jyutping: null as string | null,
  }))

  if (!env.openaiApiKey) {
    return { characters: fallback, engine: 'dictionary' as const, lang: profile.lang }
  }

  const client = openaiClientWithKey()
  const system = [
    `You explain ${profile.englishName} character-by-character for language learners.`,
    `Given a ${profile.englishName} phrase, return ONLY valid JSON:`,
    `{"characters":[{"char":"<one character>","jyutping":"<${profile.schemeName} syllable or null>","meaning":"<short English gloss in this phrase>"}]}`,
    'Rules:',
    '- Include every character in order (skip spaces).',
    '- For punctuation, jyutping null and a brief meaning like “question mark”.',
    '- Meanings must fit THIS phrase (particles, aspect markers, dialectal uses).',
    `- The jyutping field holds ${profile.schemeName} (e.g. ${profile.schemeExample}) — ${profile.neverHint}.`,
    `- ${profile.preferHint}`,
    '- No markdown.',
  ].join('\n')

  try {
    const completion = await client.chat.completions.create({
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: scaledBreakdownMaxTokens(600, trimmed),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: trimmed },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const cleaned = raw
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim()
    let modelRows: BreakdownChar[] = fallback
    try {
      const parsed = JSON.parse(cleaned) as { characters?: unknown }
      if (Array.isArray(parsed.characters)) {
        const out: BreakdownChar[] = []
        for (const item of parsed.characters) {
          if (!item || typeof item !== 'object') continue
          const row = item as Record<string, unknown>
          const char = typeof row.char === 'string' ? row.char : ''
          if (!char) continue
          // Never fill from Yue lexicon — jyutping must be the topolect romanization from the model.
          const jyutping =
            typeof row.jyutping === 'string' && row.jyutping.trim()
              ? row.jyutping.trim()
              : null
          const meaning =
            typeof row.meaning === 'string' && row.meaning.trim()
              ? row.meaning.trim()
              : ''
          out.push({
            char,
            jyutping,
            meaning,
            glossSource: meaning ? 'model' : undefined,
          })
        }
        if (out.length) modelRows = out
      }
    } catch {
      /* keep fallback */
    }

    const merged = modelRows.map((row, i) => {
      const fb = fallback[i]
      if (!fb || fb.char !== row.char) return row
      return {
        ...row,
        // Prefer model romanization; do not fall back to Yue Jyutping from local gloss.
        jyutping: row.jyutping || null,
        meaning: pickMeaning(row.meaning, fb.meaning),
        glossSource:
          row.meaning && !isGenericCharGloss(row.meaning)
            ? row.glossSource || 'model'
            : fb.glossSource,
      }
    })
    return {
      characters: merged,
      engine: 'openai' as const,
      lang: profile.lang,
    }
  } catch {
    return { characters: fallback, engine: 'dictionary' as const, lang: profile.lang }
  }
}

async function hakBreakdown(text: string) {
  return hanTopolectBreakdown(text, {
    lang: 'hak',
    englishName: 'Hakka (客家話)',
    schemeName: 'Pha̍k-fa-sṳ',
    schemeExample: 'ngài, ngì',
    neverHint:
      'NOT Mandarin pinyin, NOT Cantonese Jyutping, NOT POJ/Tâi-lô, and never label as zh-TW',
    preferHint: 'Prefer everyday Hakka readings when they differ from Mandarin.',
  })
}

async function teoBreakdown(text: string) {
  return hanTopolectBreakdown(text, {
    lang: 'teo',
    englishName: 'Teochew / Chaoshan (潮州話)',
    schemeName: 'Peng’im',
    schemeExample: 'ua2, le2',
    neverHint:
      'NOT Mandarin pinyin, NOT Cantonese Jyutping, NOT POJ/Tâi-lô, and never confuse with Hokkien',
    preferHint: 'Prefer everyday Teochew readings when they differ from Mandarin or Hokkien.',
  })
}

async function nanBreakdown(text: string) {
  return hanTopolectBreakdown(text, {
    lang: 'nan',
    englishName: 'Hokkien / Min Nan (閩南語)',
    schemeName: 'Tâi-lô / POJ',
    schemeExample: 'lí, góa',
    neverHint:
      'NOT Mandarin pinyin, NOT zh-TW Mandarin (國語), NOT Cantonese Jyutping, NOT Peng’im',
    preferHint:
      'Prefer everyday Hokkien readings. CRITICAL: zh-TW is Taiwanese Mandarin, NOT Hokkien.',
  })
}

type LatinVoiceBreakdownLang =
  | 'id' | 'ms' | 'pt' | 'fr' | 'jv' | 'it' | 'de' | 'nl' | 'ptpt' | 'tr'
  | 'pl' | 'ro' | 'cs' | 'hu' | 'sv'
  | 'da' | 'nb' | 'fi' | 'sk' | 'hr' | 'ca'
  | 'az' | 'uz' | 'sw' | 'af'
  | 'et' | 'lv' | 'lt' | 'ga' | 'cy' | 'eu' | 'gl' | 'mt' | 'is' | 'bs' | 'sq' | 'zu' | 'so'

const LATIN_VOICE_BREAKDOWN_LABEL: Record<LatinVoiceBreakdownLang, string> = {
  id: 'Indonesian',
  ms: 'Malay (Malaysia)',
  pt: 'Brazilian Portuguese',
  fr: 'Metropolitan French',
  jv: 'Javanese (Latin)',
  it: 'Italian',
  de: 'German',
  nl: 'Dutch',
  ptpt: 'European Portuguese (Portugal, not Brazilian)',
  tr: 'Turkish',
  pl: 'Polish',
  ro: 'Romanian (ș ț comma-below)',
  cs: 'Czech (not Slovak)',
  hu: 'Hungarian',
  sv: 'Swedish',
  da: 'Danish',
  nb: 'Norwegian Bokmål (not Nynorsk or Danish)',
  fi: 'Finnish',
  sk: 'Slovak (not Czech)',
  hr: 'Croatian (Latin script, not Serbian)',
  ca: 'Catalan (not Spanish)',
  az: 'Azerbaijani (Latin script, not Turkish)',
  uz: 'Uzbek (Latin script, not Cyrillic)',
  sw: 'Swahili',
  af: 'Afrikaans (not Dutch)',
  et: 'Estonian (not Finnish)',
  lv: 'Latvian (not Lithuanian)',
  lt: 'Lithuanian (not Latvian)',
  ga: 'Irish / Gaeilge (not Scottish Gaelic)',
  cy: 'Welsh (Cymraeg)',
  eu: 'Basque (Euskara)',
  gl: 'Galician (not Portuguese)',
  mt: 'Maltese (Malti)',
  is: 'Icelandic',
  bs: 'Bosnian (Latin script only, not Serbian or Croatian)',
  sq: 'Albanian (Shqip)',
  zu: 'Zulu (isiZulu, not Xhosa)',
  so: 'Somali (Soomaali)',
}

function tokenizeLatinVoice(text: string): string[] {
  const matches = text.match(
    /[A-Za-zÀ-ÖØ-öø-ÿĀ-ſƀ-ɏḀ-ỿ\u0259\u02BB\u02BC]+(?:['\u2019][A-Za-zÀ-ÖØ-öø-ÿĀ-ſƀ-ɏḀ-ỿ\u0259\u02BB\u02BC]+)?|[0-9]+|[^\sA-Za-zÀ-ÖØ-öø-ÿĀ-ſƀ-ɏḀ-ỿ\u0259\u02BB\u02BC0-9]+/g,
  )
  return (matches || []).filter((t) => t.trim())
}

function localLatinVoiceBreakdown(text: string): BreakdownChar[] {
  return tokenizeLatinVoice(text).map((tok) => {
    if (/^[^\p{L}\p{N}\u2019']+$/u.test(tok)) {
      return {
        char: tok,
        jyutping: null,
        meaning:
          tok === '?' || tok === '？'
            ? 'question mark'
            : tok === '!' || tok === '！'
              ? 'exclamation mark'
              : tok === '.' || tok === '。'
                ? 'full stop'
                : tok === ',' || tok === '，'
                  ? 'comma'
                  : 'punctuation',
        glossSource: 'seed',
      }
    }
    return { char: tok, jyutping: null, meaning: '' }
  })
}

async function latinVoiceBreakdown(text: string, lang: LatinVoiceBreakdownLang) {
  const fallback = localLatinVoiceBreakdown(text)
  const label = LATIN_VOICE_BREAKDOWN_LABEL[lang]
  if (!env.openaiApiKey) {
    return { characters: fallback, engine: 'dictionary' as const, lang }
  }
  const client = openaiClientWithKey()
  const system = [
    `You explain ${label} word-by-word for English-speaking learners.`,
    `Given a ${label} phrase, return ONLY valid JSON:`,
    '{"words":[{"word":"<token>","accented":null,"meaning":"<short English gloss in this phrase>"}]}',
    'Rules:',
    '- Include every token in order (words and punctuation; skip spaces).',
    '- accented is always null for this language path.',
    '- Do NOT use Chinese characters, Chao tone letters, IPA, or invented ASCII tone digits.',
    '- Meanings must be concise English that fit THIS phrase.',
    '- No markdown.',
  ].join('\n')
  try {
    const completion = await client.chat.completions.create({
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: scaledBreakdownMaxTokens(700, text),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const merged = parseTlBreakdownPayload(raw, fallback).map((row, i) => {
      const fb = fallback[i]
      if (!fb || fb.char.toLowerCase() !== row.char.toLowerCase()) {
        const byText = fallback.find((f) => f.char.toLowerCase() === row.char.toLowerCase())
        return {
          ...row,
          jyutping: null,
          meaning: pickMeaning(row.meaning, byText?.meaning),
          glossSource:
            row.meaning && !isGenericCharGloss(row.meaning)
              ? row.glossSource || 'model'
              : byText?.glossSource,
        }
      }
      return {
        ...row,
        jyutping: null,
        meaning: pickMeaning(row.meaning, fb.meaning),
        glossSource:
          row.meaning && !isGenericCharGloss(row.meaning)
            ? row.glossSource || 'model'
            : fb.glossSource,
      }
    })
    return { characters: merged, engine: 'openai' as const, lang }
  } catch {
    return { characters: fallback, engine: 'dictionary' as const, lang }
  }
}

function tokenizeJapanese(text: string): string[] {
  const matches = text.match(
    /[\u3040-\u309F\u30A0-\u30FF\uFF66-\uFF9D]+|[\u3400-\u9FFF\uF900-\uFAFF]+|[A-Za-z0-9]+|[^\s\u3040-\u30FF\uFF66-\uFF9D\u3400-\u9FFF\uF900-\uFAFFA-Za-z0-9]+/g,
  )
  return (matches || []).filter((t) => t.trim())
}

function localJaBreakdown(text: string): BreakdownChar[] {
  return tokenizeJapanese(text).map((tok) => {
    if (/^[^\p{L}\p{N}\u3040-\u30FF\uFF66-\uFF9D\u3400-\u9FFF\uF900-\uFAFF]+$/u.test(tok)) {
      return {
        char: tok,
        jyutping: null,
        meaning:
          tok === '?' || tok === '？'
            ? 'question mark'
            : tok === '!' || tok === '！'
              ? 'exclamation mark'
              : tok === '.' || tok === '。'
                ? 'full stop'
                : tok === ',' || tok === '，' || tok === '、'
                  ? 'comma'
                  : 'punctuation',
        glossSource: 'seed',
      }
    }
    return { char: tok, jyutping: null, meaning: '' }
  })
}

async function jaBreakdown(text: string) {
  const fallback = localJaBreakdown(text)
  if (!env.openaiApiKey) {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'ja' as const }
  }
  const client = openaiClientWithKey()
  const system = [
    'You explain modern standard Japanese word-by-word for English-speaking learners.',
    'Given a Japanese phrase (kanji + kana), return ONLY valid JSON:',
    '{"words":[{"word":"<token>","accented":null,"meaning":"<short English gloss in this phrase>"}]}',
    'Rules:',
    '- Include every token in order (words and punctuation; skip spaces).',
    '- accented is always null — the client may show optional readings in Details.',
    '- Do NOT use Chao tone letters, IPA, or invented ASCII tone digits.',
    '- Meanings must be concise English that fit THIS phrase.',
    '- No markdown.',
  ].join('\n')
  try {
    const completion = await client.chat.completions.create({
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: scaledBreakdownMaxTokens(700, text),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const merged = parseTlBreakdownPayload(raw, fallback).map((row, i) => {
      const fb = fallback[i]
      if (!fb || fb.char !== row.char) {
        const byText = fallback.find((f) => f.char === row.char)
        return {
          ...row,
          jyutping: null,
          meaning: pickMeaning(row.meaning, byText?.meaning),
          glossSource:
            row.meaning && !isGenericCharGloss(row.meaning)
              ? row.glossSource || 'model'
              : byText?.glossSource,
        }
      }
      return {
        ...row,
        jyutping: null,
        meaning: pickMeaning(row.meaning, fb.meaning),
        glossSource:
          row.meaning && !isGenericCharGloss(row.meaning)
            ? row.glossSource || 'model'
            : fb.glossSource,
      }
    })
    return { characters: merged, engine: 'openai' as const, lang: 'ja' as const }
  } catch {
    return { characters: fallback, engine: 'dictionary' as const, lang: 'ja' as const }
  }
}

function tokenizeScriptRange(text: string, re: RegExp): string[] {
  const matches = text.match(re)
  return (matches || []).filter((t) => t.trim())
}

function localScriptBreakdown(text: string, letterRe: RegExp): BreakdownChar[] {
  return tokenizeScriptRange(text, letterRe).map((tok) => {
    if (/^[^\p{L}\p{M}\p{N}]+$/u.test(tok)) {
      return {
        char: tok,
        jyutping: null,
        meaning:
          tok === '?' || tok === '？'
            ? 'question mark'
            : tok === '!' || tok === '！'
              ? 'exclamation mark'
              : tok === '.' || tok === '।' || tok === '。'
                ? 'full stop'
                : tok === ',' || tok === '，'
                  ? 'comma'
                  : 'punctuation',
        glossSource: 'seed',
      }
    }
    return { char: tok, jyutping: null, meaning: '' }
  })
}

async function scriptVoiceBreakdown(
  text: string,
  lang: 'km' | 'my' | 'ta' | 'bn' | 'te' | 'gu' | 'kn' | 'el' | 'ru' | 'uk' | 'he' | 'fa' | 'ur' | 'ml' | 'mr' | 'pa' | 'or' | 'si' | 'ne' | 'kk' | 'bg' | 'sr' | 'as' | 'mk' | 'mn' | 'hy' | 'ka' | 'am' | 'ps',
  label: string,
  tokenRe: RegExp,
) {
  const fallback = localScriptBreakdown(text, tokenRe)
  if (!env.openaiApiKey) {
    return { characters: fallback, engine: 'dictionary' as const, lang }
  }
  const client = openaiClientWithKey()
  const system = [
    `You explain ${label} word-by-word for English-speaking learners.`,
    `Given a ${label} phrase, return ONLY valid JSON:`,
    '{"words":[{"word":"<token>","accented":null,"meaning":"<short English gloss in this phrase>"}]}',
    'Rules:',
    '- Include every token in order (words and punctuation; skip spaces).',
    '- accented is always null — the client may show optional readings in Details.',
    '- Do NOT use Chinese characters, Chao tone letters, IPA, or invented ASCII tone digits.',
    '- Meanings must be concise English that fit THIS phrase.',
    '- No markdown.',
  ].join('\n')
  try {
    const completion = await client.chat.completions.create({
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: scaledBreakdownMaxTokens(700, text),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const merged = parseTlBreakdownPayload(raw, fallback).map((row, i) => {
      const fb = fallback[i]
      if (!fb || fb.char !== row.char) {
        const byText = fallback.find((f) => f.char === row.char)
        return {
          ...row,
          jyutping: null,
          meaning: pickMeaning(row.meaning, byText?.meaning),
          glossSource:
            row.meaning && !isGenericCharGloss(row.meaning)
              ? row.glossSource || 'model'
              : byText?.glossSource,
        }
      }
      return {
        ...row,
        jyutping: null,
        meaning: pickMeaning(row.meaning, fb.meaning),
        glossSource:
          row.meaning && !isGenericCharGloss(row.meaning)
            ? row.glossSource || 'model'
            : fb.glossSource,
      }
    })
    return { characters: merged, engine: 'openai' as const, lang }
  } catch {
    return { characters: fallback, engine: 'dictionary' as const, lang }
  }
}

export async function breakdown(input: unknown) {
  const parsed = Body.parse(input)
  const text = parsed.text.trim()
  const lang = detectBreakdownLang(text, parsed.lang)
  if (lang === 'en') return englishBreakdown(text)
  if (lang === 'tl') return tlBreakdown(text)
  if (lang === 'es') return esBreakdown(text)
  if (lang === 'eses') return esesBreakdown(text)
  if (lang === 'vi') return viBreakdown(text)
  if (lang === 'th') return thBreakdown(text)
  if (lang === 'lo') return loBreakdown(text)
  if (lang === 'ko') return koBreakdown(text)
  if (lang === 'hi') return hiBreakdown(text)
  if (lang === 'ar' || lang === 'arsa') return arBreakdown(text, lang)
  if (lang === 'ja') return jaBreakdown(text)
  if (lang === 'km') {
    return scriptVoiceBreakdown(
      text,
      'km',
      'Khmer',
      /[\u1780-\u17FF]+|[0-9]+|[^\s\u1780-\u17FF0-9]+/g,
    )
  }
  if (lang === 'my') {
    return scriptVoiceBreakdown(
      text,
      'my',
      'Burmese',
      /[\u1000-\u109F]+|[0-9]+|[^\s\u1000-\u109F0-9]+/g,
    )
  }
  if (lang === 'ta') {
    return scriptVoiceBreakdown(
      text,
      'ta',
      'colloquial Tamil (Tamil script)',
      /[\u0B80-\u0BFF]+|[0-9]+|[^\s\u0B80-\u0BFF0-9]+/g,
    )
  }
  if (lang === 'bn') {
    return scriptVoiceBreakdown(
      text,
      'bn',
      'colloquial Bengali (Bangla script)',
      /[\u0980-\u09FF]+|[0-9]+|[^\s\u0980-\u09FF0-9]+/g,
    )
  }
  if (lang === 'te') {
    return scriptVoiceBreakdown(
      text,
      'te',
      'colloquial Telugu (Telugu script)',
      /[\u0C00-\u0C7F]+|[0-9]+|[^\s\u0C00-\u0C7F0-9]+/g,
    )
  }
  if (lang === 'gu') {
    return scriptVoiceBreakdown(
      text,
      'gu',
      'colloquial Gujarati (Gujarati script, not Devanagari)',
      /[\u0A80-\u0AFF]+|[0-9]+|[^\s\u0A80-\u0AFF0-9]+/g,
    )
  }
  if (lang === 'kn') {
    return scriptVoiceBreakdown(
      text,
      'kn',
      'colloquial Kannada (Kannada script)',
      /[\u0C80-\u0CFF]+|[0-9]+|[^\s\u0C80-\u0CFF0-9]+/g,
    )
  }
  if (lang === 'el') {
    return scriptVoiceBreakdown(
      text,
      'el',
      'Modern Greek (Greek script)',
      /[\u0370-\u03FF\u1F00-\u1FFF]+|[0-9]+|[^\s\u0370-\u03FF\u1F00-\u1FFF0-9]+/g,
    )
  }
  if (lang === 'ru') {
    return scriptVoiceBreakdown(
      text,
      'ru',
      'Russian (Cyrillic, not Ukrainian)',
      /[\u0400-\u04FF]+|[0-9]+|[^\s\u0400-\u04FF0-9]+/g,
    )
  }
  if (lang === 'uk') {
    return scriptVoiceBreakdown(
      text,
      'uk',
      'Ukrainian (Cyrillic, not Russian)',
      /[\u0400-\u04FF\u02BC]+|[0-9]+|[^\s\u0400-\u04FF\u02BC0-9]+/g,
    )
  }
  if (lang === 'kk') {
    return scriptVoiceBreakdown(
      text,
      'kk',
      'Kazakh (Cyrillic, not Russian)',
      /[\u0400-\u04FF]+|[0-9]+|[^\s\u0400-\u04FF0-9]+/g,
    )
  }
  if (lang === 'bg') {
    return scriptVoiceBreakdown(
      text,
      'bg',
      'Bulgarian (Cyrillic, not Russian)',
      /[\u0400-\u04FF]+|[0-9]+|[^\s\u0400-\u04FF0-9]+/g,
    )
  }
  if (lang === 'sr') {
    return scriptVoiceBreakdown(
      text,
      'sr',
      'Serbian (Cyrillic only, never Latin)',
      /[\u0400-\u04FF]+|[0-9]+|[^\s\u0400-\u04FF0-9]+/g,
    )
  }
  if (lang === 'he') {
    return scriptVoiceBreakdown(
      text,
      'he',
      'Modern Hebrew (Hebrew script)',
      /[\u0590-\u05FF]+|[0-9]+|[^\s\u0590-\u05FF0-9]+/g,
    )
  }
  if (lang === 'fa') {
    return scriptVoiceBreakdown(
      text,
      'fa',
      'Persian / Farsi (Persian script, not Arabic)',
      /[\u0600-\u06FF\u200C]+|[0-9]+|[^\s\u0600-\u06FF\u200C0-9]+/g,
    )
  }
  if (lang === 'ur') {
    return scriptVoiceBreakdown(
      text,
      'ur',
      'Urdu (Perso-Arabic script, not Hindi)',
      /[\u0600-\u06FF\u0750-\u077F]+|[0-9]+|[^\s\u0600-\u06FF\u0750-\u077F0-9]+/g,
    )
  }
  if (lang === 'ml') {
    return scriptVoiceBreakdown(
      text,
      'ml',
      'colloquial Malayalam (Malayalam script)',
      /[\u0D00-\u0D7F\u200C\u200D]+|[0-9]+|[^\s\u0D00-\u0D7F\u200C\u200D0-9]+/g,
    )
  }
  if (lang === 'mr') {
    return scriptVoiceBreakdown(
      text,
      'mr',
      'colloquial Marathi (Devanagari, not Hindi)',
      /[\u0900-\u0963\u0966-\u097F\u200C\u200D]+|[0-9]+|[^\s\u0900-\u0963\u0966-\u097F\u200C\u200D0-9]+/g,
    )
  }
  if (lang === 'pa') {
    return scriptVoiceBreakdown(
      text,
      'pa',
      'colloquial Punjabi (Gurmukhi script)',
      /[\u0A00-\u0A7F]+|[0-9]+|[^\s\u0A00-\u0A7F0-9]+/g,
    )
  }
  if (lang === 'or') {
    return scriptVoiceBreakdown(
      text,
      'or',
      'colloquial Odia (Odia script)',
      /[\u0B00-\u0B7F]+|[0-9]+|[^\s\u0B00-\u0B7F0-9]+/g,
    )
  }
  if (lang === 'si') {
    return scriptVoiceBreakdown(
      text,
      'si',
      'colloquial spoken Sinhala (Sinhala script)',
      /[\u0D80-\u0DFF\u200C\u200D]+|[0-9]+|[^\s\u0D80-\u0DFF\u200C\u200D0-9]+/g,
    )
  }
  if (lang === 'ne') {
    return scriptVoiceBreakdown(
      text,
      'ne',
      'colloquial Nepali (Devanagari, not Hindi)',
      /[\u0900-\u0963\u0966-\u097F\u200C\u200D]+|[0-9]+|[^\s\u0900-\u0963\u0966-\u097F\u200C\u200D0-9]+/g,
    )
  }
  if (lang === 'as') {
    return scriptVoiceBreakdown(
      text,
      'as',
      'Assamese (Assamese script, not Bengali)',
      /[\u0980-\u09FF\u200C\u200D]+|[0-9]+|[^\s\u0980-\u09FF\u200C\u200D0-9]+/g,
    )
  }
  if (lang === 'mk') {
    return scriptVoiceBreakdown(
      text,
      'mk',
      'Macedonian (Cyrillic, not Bulgarian or Serbian)',
      /[\u0400-\u04FF]+|[0-9]+|[^\s\u0400-\u04FF0-9]+/g,
    )
  }
  if (lang === 'mn') {
    return scriptVoiceBreakdown(
      text,
      'mn',
      'Mongolian (Khalkha, Mongolian Cyrillic)',
      /[\u0400-\u04FF]+|[0-9]+|[^\s\u0400-\u04FF0-9]+/g,
    )
  }
  if (lang === 'hy') {
    return scriptVoiceBreakdown(
      text,
      'hy',
      'Armenian (Eastern Armenian, Armenian script)',
      /[\u0531-\u0556\u0559\u055B-\u055E\u0561-\u0587]+|[0-9]+|[^\s\u0531-\u0556\u0559\u055B-\u055E\u0561-\u05870-9]+/g,
    )
  }
  if (lang === 'ka') {
    return scriptVoiceBreakdown(
      text,
      'ka',
      'Georgian (Mkhedruli script)',
      /[\u10A0-\u10CF\u10D0-\u10FF\u1C90-\u1CBF]+|[0-9]+|[^\s\u10A0-\u10CF\u10D0-\u10FF\u1C90-\u1CBF0-9]+/g,
    )
  }
  if (lang === 'am') {
    return scriptVoiceBreakdown(
      text,
      'am',
      'Amharic (Ethiopic script)',
      /[\u1200-\u135F\u1369-\u137C]+|[0-9]+|[^\s\u1200-\u135F\u1369-\u137C0-9]+/g,
    )
  }
  if (lang === 'ps') {
    return scriptVoiceBreakdown(
      text,
      'ps',
      'Pashto (Perso-Arabic script, not Dari or Urdu)',
      /[\u0610-\u061A\u0620-\u065F\u0670-\u06D3\u06D5\u06FA-\u06FF\u0750-\u077F\u200C]+|[0-9]+|[^\s\u0610-\u061A\u0620-\u065F\u0670-\u06D3\u06D5\u06FA-\u06FF\u0750-\u077F\u200C0-9]+/g,
    )
  }
  if (
    lang === 'id' ||
    lang === 'ms' ||
    lang === 'pt' ||
    lang === 'fr' ||
    lang === 'jv' ||
    lang === 'it' ||
    lang === 'de' ||
    lang === 'nl' ||
    lang === 'ptpt' ||
    lang === 'tr' ||
    lang === 'pl' ||
    lang === 'ro' ||
    lang === 'cs' ||
    lang === 'hu' ||
    lang === 'sv' ||
    lang === 'da' ||
    lang === 'nb' ||
    lang === 'fi' ||
    lang === 'sk' ||
    lang === 'hr' ||
    lang === 'ca' ||
    lang === 'az' ||
    lang === 'uz' ||
    lang === 'sw' ||
    lang === 'af' ||
    lang === 'et' ||
    lang === 'lv' ||
    lang === 'lt' ||
    lang === 'ga' ||
    lang === 'cy' ||
    lang === 'eu' ||
    lang === 'gl' ||
    lang === 'mt' ||
    lang === 'is' ||
    lang === 'bs' ||
    lang === 'sq' ||
    lang === 'zu' ||
    lang === 'so'
  ) {
    return latinVoiceBreakdown(text, lang)
  }
  // Soft: Cebuano / Ilocano / Central Bikol — English glosses (not Cantonese englishBreakdown).
  if (lang === 'ceb' || lang === 'ilo' || lang === 'bcl') {
    return philippineRegionalBreakdown(text, lang)
  }
  if (lang === 'cmn') return cmnBreakdown(text)
  if (lang === 'wuu') return wuuBreakdown(text)
  if (lang === 'sichuan') return sichuanBreakdown(text)
  if (lang === 'hak') return hakBreakdown(text)
  if (lang === 'teo') return teoBreakdown(text)
  if (lang === 'nan') return nanBreakdown(text)
  return yueBreakdown(text)
}
