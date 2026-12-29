import { prefetchTts } from './tts'
import { supportsTts } from './langCapabilities'
import { translateText } from './api'
import { humanizeThrownError } from './apiError'
import { maybeOfferPushNudge } from './pushNudge'
import { expireHistoryTurns, MAX_TURNS } from './historyMerge'
import { newId } from './id'
import { sanitizeYueTranslation, sanitizeEnTranslation, sanitizeTlTranslation, sanitizeEsTranslation, sanitizeViTranslation, sanitizeThTranslation, sanitizeLoTranslation, sanitizeKoTranslation, sanitizeJaTranslation, sanitizeIdTranslation, sanitizeMsTranslation, sanitizePtTranslation, sanitizeFrTranslation, sanitizeHiTranslation, sanitizeKmTranslation, sanitizeMyTranslation, sanitizeJvTranslation, sanitizeItTranslation, sanitizeDeTranslation, sanitizeNlTranslation, sanitizeArTranslation, sanitizeTaTranslation, sanitizePtptTranslation, sanitizeTrTranslation, sanitizeBnTranslation, sanitizeTeTranslation, sanitizeGuTranslation, sanitizeKnTranslation, sanitizePlTranslation, sanitizeRoTranslation, sanitizeCsTranslation, sanitizeElTranslation, sanitizeHuTranslation, sanitizeSvTranslation, sanitizeRuTranslation, sanitizeUkTranslation, sanitizeHeTranslation, sanitizeFaTranslation, sanitizeUrTranslation, sanitizeMlTranslation, sanitizeMrTranslation, sanitizePaTranslation, sanitizeOrTranslation, sanitizeSiTranslation, sanitizeNeTranslation, sanitizeDaTranslation, sanitizeNbTranslation, sanitizeFiTranslation, sanitizeSkTranslation, sanitizeHrTranslation, sanitizeCaTranslation, sanitizeAzTranslation, sanitizeKkTranslation, sanitizeUzTranslation, sanitizeBgTranslation, sanitizeSrTranslation, sanitizeSwTranslation, sanitizeAfTranslation, sanitizeEtTranslation, sanitizeLvTranslation, sanitizeLtTranslation, sanitizeGaTranslation, sanitizeCyTranslation, sanitizeEuTranslation, sanitizeGlTranslation, sanitizeMtTranslation, sanitizeIsTranslation, sanitizeBsTranslation, sanitizeSqTranslation, sanitizeZuTranslation, sanitizeSoTranslation, sanitizeAsTranslation, sanitizeMkTranslation, sanitizeMnTranslation, sanitizePsTranslation, sanitizeHyTranslation, sanitizeKaTranslation, sanitizeAmTranslation, sanitizeCebTranslation, sanitizeIloTranslation, sanitizeBclTranslation } from './translationGuard'
import type { DetailLayer } from './detailTypes'
import type { ConversationLang, ConversationTurn, Entitlement, Lang, LiveSession, Mode } from './types'

/** Minimal store surface used by the translate pipeline. */
export type TranslateState = {
  mode: Mode
  chineseLang: ConversationLang
  conversationYouLang: ConversationLang
  /** Solo upper/lower pane languages (voice + text-only; must differ). */
  soloUpperLang: Lang
  soloLowerLang: Lang
  face: {
    enInterim: string
    yueInterim: string
    enTranslation: string
    yueTranslation: string
    yueDefinition: string
    yueDefinitions: string[]
    romanization?: string
    sandhiHint?: string
    ipa?: string
    alternativeRomanizations?: string[]
  }
  history: ConversationTurn[]
  detailStack: DetailLayer[]
  yueDefinition: string
  entitlement: Entitlement | null
  autoSpeak: boolean
  live: boolean
  session: LiveSession | null
  status: 'idle' | 'listening' | 'speaking'
  speakingText: string | null
  translating: boolean
  translatingTo: Lang | null
  altsLoading: boolean
  error: string | null
  enInterim: string
  yueInterim: string
  enTranslation: string
  yueTranslation: string
  yueDefinitions: string[]
  yueAlternatives: string[]
  enDefinition: string
  enDefinitions: string[]
  enAlternatives: string[]
}

type Get = () => TranslateState
type Set = (p: Partial<TranslateState>) => void

type SpeakFinalFn = (get: Get, set: Set, text: string, lang: Lang) => Promise<void>

let translateSeq = 0
const pending = new Map<Lang, number>()
let translateInFlight = 0
/** Aborts the previous /api/translate when a newer Text request starts. */
let translateAbort: AbortController | null = null

/** Auto-speak after translate — wired from store.ts (shares speakToken there). */
let speakFinalImpl: SpeakFinalFn | null = null

/** Wire auto-speak used by runTranslation (call once from store.ts). */
export function setTranslateSpeakFinal(fn: SpeakFinalFn) {
  speakFinalImpl = fn
}

/** Drop in-flight translate results so a new hold cannot be overwritten. */
export function invalidatePendingTranslations() {
  translateSeq += 1
  pending.clear()
  translateAbort?.abort()
  translateAbort = null
}

function beginTranslate(set: Set, to: Lang) {
  translateInFlight += 1
  set({ translating: true, translatingTo: to })
}

/**
 * Keep the speaking-side source visible for the whole in-flight window.
 * Solo stores by pane (en*=upper, yue*=lower) for any Lang; Conversation uses
 * face.en* = you, face.yue* = partner — also regardless of which languages.
 */
export function seedSpeakingSource(
  get: Get,
  set: Set,
  lang: Lang,
  text: string,
  isFace: boolean,
) {
  if (isFace) {
    const face = get().face
    const youLang = get().conversationYouLang
    if (lang === youLang) {
      set({ face: { ...face, enInterim: text } })
    } else {
      set({ face: { ...face, yueInterim: text } })
    }
    return
  }
  const upper = get().soloUpperLang
  const lower = get().soloLowerLang
  if (lang === upper) set({ enInterim: text })
  else if (lang === lower) set({ yueInterim: text })
}

function endTranslate(set: Set) {
  translateInFlight = Math.max(0, translateInFlight - 1)
  if (translateInFlight === 0) {
    set({ translating: false, translatingTo: null })
  }
}

function nextHistory(
  get: Get,
  turn: Omit<ConversationTurn, 'id' | 'at'>,
): ConversationTurn[] {
  // New turns stamp `at` now; older than 14 days drop on every write.
  return expireHistoryTurns([{ id: newId(), at: Date.now(), ...turn }, ...get().history]).slice(
    0,
    MAX_TURNS,
  )
}

function isChineseLang(lang: Lang): lang is 'yue' | 'cmn' | 'wuu' | 'sichuan' | 'hak' | 'teo' | 'nan' {
  return (
    lang === 'yue' ||
    lang === 'cmn' ||
    lang === 'wuu' ||
    lang === 'sichuan' ||
    lang === 'hak' ||
    lang === 'teo' ||
    lang === 'nan'
  )
}

/** Solo stores upper pane in en* fields and lower pane in yue* fields. */
function resolveSoloTarget(get: Get, from: Lang): Lang {
  const upper = get().soloUpperLang
  const lower = get().soloLowerLang
  if (from === upper) return lower
  if (from === lower) return upper
  // Fallback if STT detected a lang that isn't on either pane.
  return from === 'en' ? (upper === 'en' ? lower : upper) : 'en'
}

function sanitizeTranslation(to: Lang, text: string, source?: string): string | null {
  if (to === 'tl') return sanitizeTlTranslation(text)
  if (to === 'es') return sanitizeEsTranslation(text)
  if (to === 'vi') return sanitizeViTranslation(text)
  if (to === 'th') return sanitizeThTranslation(text)
  if (to === 'lo') return sanitizeLoTranslation(text)
  if (to === 'ko') return sanitizeKoTranslation(text)
  if (to === 'ja') return sanitizeJaTranslation(text)
  if (to === 'id') return sanitizeIdTranslation(text)
  if (to === 'ms') return sanitizeMsTranslation(text)
  if (to === 'pt') return sanitizePtTranslation(text)
  if (to === 'fr') return sanitizeFrTranslation(text)
  if (to === 'hi') return sanitizeHiTranslation(text)
  if (to === 'km') return sanitizeKmTranslation(text)
  if (to === 'my') return sanitizeMyTranslation(text)
  if (to === 'jv') return sanitizeJvTranslation(text)
  if (to === 'it') return sanitizeItTranslation(text)
  if (to === 'de') return sanitizeDeTranslation(text)
  if (to === 'nl') return sanitizeNlTranslation(text)
  if (to === 'ar' || to === 'arsa') return sanitizeArTranslation(text)
  if (to === 'ta') return sanitizeTaTranslation(text)
  if (to === 'ptpt') return sanitizePtptTranslation(text)
  if (to === 'tr') return sanitizeTrTranslation(text)
  if (to === 'bn') return sanitizeBnTranslation(text)
  if (to === 'te') return sanitizeTeTranslation(text)
  if (to === 'gu') return sanitizeGuTranslation(text)
  if (to === 'kn') return sanitizeKnTranslation(text)
  if (to === 'pl') return sanitizePlTranslation(text)
  if (to === 'ro') return sanitizeRoTranslation(text)
  if (to === 'cs') return sanitizeCsTranslation(text)
  if (to === 'el') return sanitizeElTranslation(text)
  if (to === 'hu') return sanitizeHuTranslation(text)
  if (to === 'sv') return sanitizeSvTranslation(text)
  if (to === 'ru') return sanitizeRuTranslation(text)
  if (to === 'uk') return sanitizeUkTranslation(text)
  if (to === 'he') return sanitizeHeTranslation(text)
  if (to === 'fa') return sanitizeFaTranslation(text)
  if (to === 'ur') return sanitizeUrTranslation(text)
  if (to === 'ml') return sanitizeMlTranslation(text)
  if (to === 'mr') return sanitizeMrTranslation(text)
  if (to === 'pa') return sanitizePaTranslation(text)
  if (to === 'or') return sanitizeOrTranslation(text)
  if (to === 'si') return sanitizeSiTranslation(text)
  if (to === 'ne') return sanitizeNeTranslation(text)
  if (to === 'da') return sanitizeDaTranslation(text)
  if (to === 'nb') return sanitizeNbTranslation(text)
  if (to === 'fi') return sanitizeFiTranslation(text)
  if (to === 'sk') return sanitizeSkTranslation(text)
  if (to === 'hr') return sanitizeHrTranslation(text)
  if (to === 'ca') return sanitizeCaTranslation(text)
  if (to === 'az') return sanitizeAzTranslation(text)
  if (to === 'kk') return sanitizeKkTranslation(text)
  if (to === 'uz') return sanitizeUzTranslation(text)
  if (to === 'bg') return sanitizeBgTranslation(text)
  if (to === 'sr') return sanitizeSrTranslation(text)
  if (to === 'sw') return sanitizeSwTranslation(text)
  if (to === 'af') return sanitizeAfTranslation(text)
  if (to === 'et') return sanitizeEtTranslation(text)
  if (to === 'lv') return sanitizeLvTranslation(text)
  if (to === 'lt') return sanitizeLtTranslation(text)
  if (to === 'ga') return sanitizeGaTranslation(text)
  if (to === 'cy') return sanitizeCyTranslation(text)
  if (to === 'eu') return sanitizeEuTranslation(text)
  if (to === 'gl') return sanitizeGlTranslation(text)
  if (to === 'mt') return sanitizeMtTranslation(text)
  if (to === 'is') return sanitizeIsTranslation(text)
  if (to === 'bs') return sanitizeBsTranslation(text)
  if (to === 'sq') return sanitizeSqTranslation(text)
  if (to === 'zu') return sanitizeZuTranslation(text)
  if (to === 'so') return sanitizeSoTranslation(text)
  if (to === 'as') return sanitizeAsTranslation(text)
  if (to === 'mk') return sanitizeMkTranslation(text)
  if (to === 'mn') return sanitizeMnTranslation(text)
  if (to === 'ps') return sanitizePsTranslation(text)
  if (to === 'hy') return sanitizeHyTranslation(text)
  if (to === 'ka') return sanitizeKaTranslation(text)
  if (to === 'am') return sanitizeAmTranslation(text)
  if (to === 'ceb') return sanitizeCebTranslation(text)
  if (to === 'ilo') return sanitizeIloTranslation(text)
  if (to === 'bcl') return sanitizeBclTranslation(text)
  if (
    to === 'yue' ||
    to === 'cmn' ||
    to === 'wuu' ||
    to === 'sichuan' ||
    to === 'hak' ||
    to === 'teo' ||
    to === 'nan'
  ) {
    return sanitizeYueTranslation(text)
  }
  return sanitizeEnTranslation(text, source)
}

/**
 * Above this length the API requests no alternatives (`MEDIUM_SOURCE_UNITS` in
 * apps/api/src/translateBudget.ts), so a second call would only repeat the translation.
 */
const MAX_ALTERNATIVES_SOURCE_CHARS = 500

/**
 * After a lean typed EN→ZH primary lands, fetch alternatives/definitions in the
 * background so the first paint stays fast.
 */
async function enrichTextAlternatives(
  get: Get,
  set: Set,
  sourceEn: string,
  primaryZh: string,
  toZh: 'yue' | 'cmn' | 'wuu' | 'sichuan' | 'hak' | 'teo' | 'nan',
  seq: number,
  signal: AbortSignal,
) {
  set({ altsLoading: true })
  try {
    const result = await translateText(sourceEn, 'en', toZh, {
      includeAlternatives: true,
      signal,
    })
    if (pending.get('en') !== seq || signal.aborted) return

    const latest = get().history[0]
    if (!latest || latest.from !== 'en' || latest.to !== toZh || latest.source !== sourceEn) {
      return
    }

    const currentPrimary = latest.translation.trim()
    const enrichPrimary = sanitizeYueTranslation(result.text)
    const fromResult = (result.alternatives || [])
      .map((a) => sanitizeYueTranslation(a))
      .filter(Boolean) as string[]
    const extras: string[] = []
    if (enrichPrimary && enrichPrimary !== currentPrimary) extras.push(enrichPrimary)
    // Keep the lean primary as an alt if enrich returned a different preferred line.
    if (primaryZh && primaryZh !== currentPrimary && primaryZh !== enrichPrimary) {
      extras.push(primaryZh)
    }
    const alternatives = [...extras, ...fromResult]
      .map((s) => s.trim())
      .filter((s) => s && s !== currentPrimary)
      .filter((s, i, arr) => arr.indexOf(s) === i)
      .slice(0, 4)

    const definitions = (result.definitions || [])
      .map((d) => d.trim())
      .filter(Boolean)
    const mergedDefs = [
      ...(latest.definitions || []),
      ...definitions,
      ...(result.definition ? [result.definition] : []),
    ]
      .map((d) => d.trim())
      .filter(Boolean)
      .filter((d, i, arr) => arr.findIndex((x) => x.toLowerCase() === d.toLowerCase()) === i)
      .slice(0, 8)

    const nextLatest = {
      ...latest,
      alternatives: alternatives.length ? alternatives : latest.alternatives,
      definitions: mergedDefs.length ? mergedDefs : latest.definitions,
      definition: latest.definition || result.definition || sourceEn,
      romanization:
        (result as { romanization?: string }).romanization || latest.romanization || undefined,
      sandhiHint:
        (result as { sandhiHint?: string }).sandhiHint || latest.sandhiHint || undefined,
      ipa: (result as { ipa?: string }).ipa || latest.ipa || undefined,
      alternativeRomanizations:
        (result as { alternativeRomanizations?: string[] }).alternativeRomanizations ||
        latest.alternativeRomanizations ||
        undefined,
    }

    const stack = get().detailStack
    const top = stack[0]
    const nextStack =
      top?.kind === 'phrase' &&
      (top.phrase === currentPrimary || top.phrase === primaryZh || top.phrase === enrichPrimary)
        ? [
            {
              ...top,
              phrase: currentPrimary,
              lang: toZh,
              translation: sourceEn,
              definition: nextLatest.definition,
              definitions: nextLatest.definitions,
              alternatives: nextLatest.alternatives,
              romanization: nextLatest.romanization,
              sandhiHint: nextLatest.sandhiHint,
              ipa: nextLatest.ipa,
              alternativeRomanizations: nextLatest.alternativeRomanizations,
            },
            ...stack.slice(1),
          ]
        : stack

    set({
      yueAlternatives: nextLatest.alternatives || [],
      yueDefinitions: nextLatest.definitions || [],
      yueDefinition: nextLatest.definition || get().yueDefinition,
      history: [nextLatest, ...get().history.slice(1)],
      detailStack: nextStack,
    })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return
    if (e instanceof Error && e.name === 'AbortError') return
    // Soft-fail: primary already shown.
  } finally {
    if (pending.get('en') === seq) set({ altsLoading: false })
  }
}

/**
 * One-shot translation after capture (or typed submit).
 * Never call mid-utterance — there is no interim translate path.
 */
export async function runTranslation(
  get: Get,
  set: Set,
  lang: Lang,
  text: string,
  opts?: { lean?: boolean; minThinkingMs?: number; enrichAlts?: boolean; skipSpeak?: boolean },
): Promise<{ text: string; lang: Lang } | null> {
  const chineseLang = get().chineseLang
  const youLang = get().conversationYouLang
  const isFace = get().mode === 'conversation'
  // Conversation: you ↔ partner. Solo: translate to the other pane's language.
  const to: Lang = isFace
    ? lang === youLang
      ? chineseLang
      : lang === chineseLang
        ? youLang
        : chineseLang
    : resolveSoloTarget(get, lang)
  const seq = ++translateSeq
  pending.set(lang, seq)
  beginTranslate(set, to)
  // Seed source immediately for every language. `translating` makes Solo
  // turnActive true (history fallback off) — without a seed, any blurred
  // source pane (EN, 粵, Tagalog, Spanish, … upper or lower) syncs to ''.
  // Conversation paints from face.*Interim the same way for you/partner langs.
  seedSpeakingSource(get, set, lang, text, isFace)
  const startedAt = Date.now()
  let speak: { text: string; lang: Lang } | null = null
  // Live mic + Conversation: skip EN→ZH variation fan-out for lower latency.
  // Typed Solo paints a primary first; alternatives enrich in the background when asked.
  const lean = Boolean(opts?.lean) || isFace
  const minThinkingMs = opts?.minThinkingMs ?? 900
  translateAbort?.abort()
  translateAbort = new AbortController()
  const signal = translateAbort.signal
  if (opts?.enrichAlts) set({ altsLoading: false })
  try {
    const result = await translateText(text, lang, to, {
      includeAlternatives: !lean,
      signal,
    })
    if (pending.get(lang) !== seq || signal.aborted) return null
    const hold = minThinkingMs - (Date.now() - startedAt)
    if (hold > 0) await new Promise((r) => setTimeout(r, hold))
    if (pending.get(lang) !== seq || signal.aborted) return null
    const clean = sanitizeTranslation(to, result.text, isChineseLang(lang) ? text : undefined)
    if (!clean) {
      set({
        error:
          to === 'es'
            ? 'Could not produce Spanish(MX) for this phrase. Try again or rephrase.'
            : to === 'vi'
              ? 'Could not produce Vietnamese for this phrase. Try again or rephrase.'
              : to === 'th'
                ? 'Could not produce Thai for this phrase. Try again or rephrase.'
                : to === 'lo'
                  ? 'Could not produce Lao for this phrase. Try again or rephrase.'
                  : to === 'ceb'
                ? 'Could not produce Cebuano for this phrase. Try again or rephrase.'
                : to === 'ilo'
                  ? 'Could not produce Ilocano for this phrase. Try again or rephrase.'
                  : to === 'bcl'
                    ? 'Could not produce Bikol (Central) for this phrase. Try again or rephrase.'
                    : to === 'hak'
                      ? 'Could not produce Hakka for this phrase. Try again or rephrase.'
                      : to === 'teo'
                        ? 'Could not produce Teochew for this phrase. Try again or rephrase.'
                        : to === 'nan'
                          ? 'Could not produce Hokkien for this phrase. Try again or rephrase.'
                          : to === 'sichuan'
                    ? 'Could not produce Sichuanese for this phrase. Try again or rephrase.'
                    : to === 'tl'
                      ? 'Could not produce Tagalog for this phrase. Try again or rephrase.'
                      : to === 'cmn'
                        ? 'Could not produce Mandarin for this phrase. Try again or rephrase.'
                        : to === 'wuu'
                          ? 'Could not produce Shanghainese for this phrase. Try again or rephrase.'
                          : to === 'yue'
                            ? 'Could not produce Cantonese for this phrase. Try again or rephrase.'
                            : 'Could not produce English for this phrase. Try again or rephrase.',
      })
      return null
    }
    const altSanitize = (value: string | null | undefined) =>
      sanitizeTranslation(to, value || '', isChineseLang(lang) ? text : undefined)
    const alternatives = (result.alternatives || []).filter((a) => Boolean(altSanitize(a)))
    const definition = result.definition || (lang === 'en' ? text : '')
    const definitions = (result.definitions || []).filter((d) => Boolean(d?.trim()))

    if (isFace) {
      const face = get().face
      const fromYou = lang === youLang
      if (fromYou) {
        set({
          face: {
            ...face,
            enInterim: text,
            yueInterim: '',
            enTranslation: '',
            yueTranslation: clean,
            yueDefinition: result.definition || text,
            yueDefinitions: definitions,
            romanization: (result as { romanization?: string }).romanization || undefined,
            sandhiHint: (result as { sandhiHint?: string }).sandhiHint || undefined,
            ipa: (result as { ipa?: string }).ipa || undefined,
          },
        })
      } else {
        set({
          face: {
            ...face,
            yueInterim: text,
            enInterim: '',
            yueTranslation: '',
            enTranslation: clean,
            yueDefinition: result.definition || '',
            yueDefinitions: definitions,
          },
          enDefinition: result.definition || '',
          enDefinitions: definitions,
          enAlternatives: alternatives,
        })
      }
    } else {
      const history = nextHistory(get, {
        from: lang,
        to,
        source: text,
        translation: clean,
        definition,
        definitions: definitions.length ? definitions : undefined,
        alternatives: alternatives.length ? alternatives : undefined,
        romanization: (result as { romanization?: string }).romanization || undefined,
        sandhiHint: (result as { sandhiHint?: string }).sandhiHint || undefined,
        ipa: (result as { ipa?: string }).ipa || undefined,
        alternativeRomanizations:
          (result as { alternativeRomanizations?: string[] }).alternativeRomanizations || undefined,
      })
      // Solo: en* = upper pane, yue* = lower pane (regardless of language).
      const fromUpper = lang === get().soloUpperLang
      if (fromUpper) {
        set({
          enInterim: text,
          yueInterim: '',
          enTranslation: '',
          yueTranslation: clean,
          yueDefinition: result.definition || '',
          yueDefinitions: definitions,
          yueAlternatives: alternatives,
          // When upper is English translating into another lang, clear stale EN learner defs
          // so English Details does not reuse prior 粵/paired senses.
          enDefinition: to === 'en' ? result.definition || '' : lang === 'en' ? '' : get().enDefinition,
          enDefinitions: to === 'en' ? definitions : lang === 'en' ? [] : get().enDefinitions,
          enAlternatives: to === 'en' ? alternatives : [],
          history,
        })
      } else {
        set({
          yueInterim: text,
          enInterim: '',
          yueTranslation: '',
          enTranslation: clean,
          yueDefinition: result.definition || '',
          yueDefinitions: definitions,
          yueAlternatives: isChineseLang(to) ? alternatives : [],
          enDefinition: result.definition || '',
          enDefinitions: definitions,
          enAlternatives: to === 'en' ? alternatives : [],
          history,
        })
      }
    }
    speak = { text: clean, lang: to }
    const ent = get().entitlement
    if ((!ent || ent.allowed.tts) && supportsTts(to)) prefetchTts(clean, to)
    // Soft retention: after a successful translate, once, offer push.
    maybeOfferPushNudge()

    // Typed Solo EN→Chinese: paint primary first, then enrich alternatives without blocking TTS/UI.
    if (
      opts?.enrichAlts &&
      lang === 'en' &&
      isChineseLang(to) &&
      lean &&
      text.trim().length <= MAX_ALTERNATIVES_SOURCE_CHARS &&
      !signal.aborted &&
      pending.get(lang) === seq
    ) {
      void enrichTextAlternatives(get, set, text, clean, to, seq, signal)
    }
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return null
    if (e instanceof Error && e.name === 'AbortError') return null
    set({ error: humanizeThrownError(e) })
    return null
  } finally {
    endTranslate(set)
  }
  if (speak && !opts?.skipSpeak) await speakFinalImpl?.(get, set, speak.text, speak.lang)
  return speak
}
