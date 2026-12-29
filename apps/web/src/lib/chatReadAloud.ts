/** Text preparation for reading a whole chat reply with a chosen DeepSeek voice. */
import type { Lang } from './types'

/** ~40s of 24 kHz WAV, well inside serverless response limits and the playback watchdog. */
const CHUNK_UNITS = 600
const FIRST_CHUNK_UNITS = 240
const MAX_UNITS = 10_000

/**
 * DeepSeek speaks Chinese, English, Japanese, Korean, Malay, Arabic, Indonesian, Thai
 * and Vietnamese. Replies in other recognizable languages keep the standard voice.
 */
export function deepseekVoiceSupports(text: string, lang: Lang): boolean {
  if (lang === 'es' || lang === 'tl') return false
  const letters = text.match(/\p{L}/gu) || []
  if (!letters.length) return false
  const other = letters.filter(
    (ch) =>
      !/[\p{Script=Latin}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}\p{Script=Thai}]/u.test(ch),
  ).length
  if (other > letters.length / 3) return false
  const lower = text.toLowerCase()
  const foreign = lower.match(
    /(?<!\p{L})(?:les|est|une|des|pour|avec|vous|der|und|ist|nicht|das|que|não|uma|para|che|sono|gli|het|een|niet)(?!\p{L})/gu,
  )
  const english = lower.match(/\b(?:the|is|and|you|of|to|it|that|with)\b/g)
  return !((foreign?.length || 0) >= 4 && (foreign?.length || 0) > (english?.length || 0))
}

const units = (s: string) => s.length + (s.match(/[\u3400-\u9fff]/g)?.length || 0)

function hardSplit(part: string, max: number): string[] {
  const out: string[] = []
  let rest = part
  while (units(rest) > max) {
    const size = Math.max(1, Math.floor((max * rest.length) / units(rest)))
    const head = rest.slice(0, size)
    const space = Math.max(head.lastIndexOf(' '), head.lastIndexOf('，') + 1, head.lastIndexOf('、') + 1)
    const cut = space > size / 2 ? space : size
    out.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) out.push(rest)
  return out
}

/** Split a reply on sentence boundaries into clips that each fit one TTS request. */
export function splitReadAloudChunks(text: string): string[] {
  let clean = text
    .replace(/```[\s\S]*?(?:```|$)/g, '\n')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .trim()
  // A reply that is only code still needs something to read.
  if (!/[\p{L}\p{N}]/u.test(clean)) clean = text.replace(/```\w*/g, '').trim()

  const sentences = clean.match(/[^\n]*?(?:[.!?…]+["')\]]*(?=\s|$)|[。！？]+["'」』）]*|(?=\n|$))/g) || []
  const chunks: string[] = []
  let current = ''
  let total = 0
  const limit = () => (chunks.length ? CHUNK_UNITS : FIRST_CHUNK_UNITS)
  for (const raw of sentences) {
    const sentence = raw.trim()
    if (!/[\p{L}\p{N}]/u.test(sentence)) continue
    for (const piece of hardSplit(sentence, limit())) {
      total += units(piece)
      if (total > MAX_UNITS) break
      if (current && units(current) + units(piece) > limit()) {
        chunks.push(current)
        current = piece
      } else {
        current = current ? `${current}\n${piece}` : piece
      }
    }
    if (total > MAX_UNITS) break
  }
  if (current) chunks.push(current)
  return chunks
}
