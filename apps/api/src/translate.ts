import { z } from 'zod'
import { env, llmChatExtras } from './env.js'
import { openaiClient } from './openaiClient.js'
import {
  createTranslateCompletion,
  looksLikeJsonPayload,
  recoverTranslatePayload,
} from './translateBudget.js'
import {
  dictionaryTranslate,
  hardenYueOutput,
  lexiconTranslate,
  looksLikeGlossDump,
  englishDefinitionsForYue,
  cantoneseSensesForEnglish,
  scrubYueToCmn,
  uniqStrings,
  type TranslateStage,
} from './canto/index.js'
import { hasHan } from './canto/han.js'
import { inferTagalogRegister } from './tagalogRegister.js'
import { inferMexicanSpanishRegister } from './mexicanSpanishRegister.js'
import { inferPeninsularSpanishRegister } from './peninsularSpanishRegister.js'
import { inferVietnameseRegister } from './vietnameseRegister.js'
import { inferThaiRegister } from './thaiRegister.js'
import { inferLaoRegister } from './laoRegister.js'
import { inferKoreanRegister } from './koreanRegister.js'
import { inferJapaneseRegister, looksLikeJapaneseOutput } from './japaneseRegister.js'
import { translateIndonesian } from './translateIndonesian.js'
import { translateMalay } from './translateMalay.js'
import { translateBrazilianPortuguese } from './translateBrazilianPortuguese.js'
import { translateFrench } from './translateFrench.js'
import { translateHindi } from './translateHindi.js'
import { translateKhmer } from './translateKhmer.js'
import { translateBurmese } from './translateBurmese.js'
import { translateJavanese } from './translateJavanese.js'
import { translateItalian } from './translateItalian.js'
import { translateGerman } from './translateGerman.js'
import { translateDutch } from './translateDutch.js'
import { translateEgyptianArabic } from './translateEgyptianArabic.js'
import { translateModernStandardArabic } from './translateModernStandardArabic.js'
import { translateTamil } from './translateTamil.js'
import { translateEuropeanPortuguese } from './translateEuropeanPortuguese.js'
import { translateTurkish } from './translateTurkish.js'
import { translateBengali } from './translateBengali.js'
import { translateTelugu } from './translateTelugu.js'
import { translateGujarati } from './translateGujarati.js'
import { translateKannada } from './translateKannada.js'
import { translatePolish } from './translatePolish.js'
import { translateRomanian } from './translateRomanian.js'
import { translateCzech } from './translateCzech.js'
import { translateGreek } from './translateGreek.js'
import { translateHungarian } from './translateHungarian.js'
import { translateSwedish } from './translateSwedish.js'
import { translateRussian } from './translateRussian.js'
import { translateUkrainian } from './translateUkrainian.js'
import { translateHebrew } from './translateHebrew.js'
import { translatePersian } from './translatePersian.js'
import { translateUrdu } from './translateUrdu.js'
import { translateMalayalam } from './translateMalayalam.js'
import { translateMarathi } from './translateMarathi.js'
import { translatePunjabi } from './translatePunjabi.js'
import { translateOdia } from './translateOdia.js'
import { translateSinhala } from './translateSinhala.js'
import { translateNepali } from './translateNepali.js'
import { translateDanish } from './translateDanish.js'
import { translateNorwegian } from './translateNorwegian.js'
import { translateFinnish } from './translateFinnish.js'
import { translateSlovak } from './translateSlovak.js'
import { translateCroatian } from './translateCroatian.js'
import { translateCatalan } from './translateCatalan.js'
import { translateAzerbaijani } from './translateAzerbaijani.js'
import { translateKazakh } from './translateKazakh.js'
import { translateUzbek } from './translateUzbek.js'
import { translateBulgarian } from './translateBulgarian.js'
import { translateSerbian } from './translateSerbian.js'
import { translateSwahili } from './translateSwahili.js'
import { translateAfrikaans } from './translateAfrikaans.js'
import { translateEstonian } from './translateEstonian.js'
import { translateLatvian } from './translateLatvian.js'
import { translateLithuanian } from './translateLithuanian.js'
import { translateIrish } from './translateIrish.js'
import { translateWelsh } from './translateWelsh.js'
import { translateBasque } from './translateBasque.js'
import { translateGalician } from './translateGalician.js'
import { translateMaltese } from './translateMaltese.js'
import { translateIcelandic } from './translateIcelandic.js'
import { translateBosnian } from './translateBosnian.js'
import { translateAlbanian } from './translateAlbanian.js'
import { translateZulu } from './translateZulu.js'
import { translateSomali } from './translateSomali.js'
import { translateAssamese } from './translateAssamese.js'
import { translateMacedonian } from './translateMacedonian.js'
import { translateMongolian } from './translateMongolian.js'
import { translateArmenian } from './translateArmenian.js'
import { translateGeorgian } from './translateGeorgian.js'
import { translateAmharic } from './translateAmharic.js'
import { translatePashto } from './translatePashto.js'
import { translateCebuano, translateIlocano, translateBikol } from './translatePhilippineRegional.js'
import {
  translateHakka,
  translateTeochew,
  translateHokkien,
} from './translateTopolectTextOnly.js'

/** Scrub residual Cantonese colloquialisms from Mandarin output (to === cmn only). */
function applyCmnScrub(
  primary: string,
  alternatives: string[],
): { text: string; alternatives: string[]; scrubbed: boolean; notes: string[] } {
  const scrubbedPrimary = scrubYueToCmn(primary)
  let scrubbed = scrubbedPrimary.changed
  const nextAlts = alternatives.map((a) => {
    const s = scrubYueToCmn(a)
    if (s.changed) scrubbed = true
    return s.text
  })
  return {
    text: scrubbedPrimary.text,
    alternatives: nextAlts,
    scrubbed,
    notes: scrubbed ? ['cmn-scrub', 'cmn-no-yue-scrub'] : ['cmn-no-yue-scrub'],
  }
}

const LangZ = z.enum(['en', 'yue', 'cmn', 'wuu', 'sichuan', 'tl', 'es', 'eses', 'vi', 'th', 'lo', 'ko', 'ja', 'id', 'ms', 'pt', 'fr', 'hi', 'km', 'my', 'jv', 'it', 'de', 'nl', 'ar', 'arsa', 'ta', 'ptpt', 'tr', 'bn', 'te', 'gu', 'kn', 'pl', 'ro', 'cs', 'el', 'hu', 'sv', 'ru', 'uk', 'he', 'fa', 'ur', 'ml', 'mr', 'pa', 'or', 'si', 'ne', 'da', 'nb', 'fi', 'sk', 'hr', 'ca', 'az', 'kk', 'uz', 'bg', 'sr', 'sw', 'af', 'et', 'lv', 'lt', 'ga', 'cy', 'eu', 'gl', 'mt', 'is', 'bs', 'sq', 'zu', 'so', 'as', 'mk', 'mn', 'hy', 'ka', 'am', 'ps', 'ceb', 'ilo', 'bcl', 'hak', 'teo', 'nan'])

const Body = z.object({
  text: z.string().min(1).max(2000),
  from: LangZ.default('en'),
  to: LangZ,
  /** When true, also return colloquial alternatives for EN↔粵/Mandarin when they exist. */
  includeAlternatives: z.boolean().optional().default(false),
  /**
   * Force Mexican Spanish (and future) register. When omitted, inferred from source
   * (`mexicanSpanishRegister.ts`). Details “Make formal” sends `formal`.
   */
  register: z.enum(['colloquial', 'formal']).optional(),
})

function emptyMeta(notes: string[] = []) {
  return {
    dictionaryHit: false,
    scrubbed: false,
    colloquialScore: 0,
    rewritten: false,
    notes,
  }
}

function mergeDefinitions(...parts: Array<string | string[] | undefined | null>): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const part of parts.flat()) {
    const s = (part || '').trim()
    if (!s || looksLikeGlossDump(s)) continue
    const key = s.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(s)
    if (out.length >= 8) break
  }
  return out
}

type TranslateLang = 'en' | 'yue' | 'cmn' | 'wuu' | 'sichuan' | 'tl' | 'es' | 'eses' | 'vi' | 'th' | 'lo' | 'ko' | 'ja' | 'id' | 'ms' | 'pt' | 'fr' | 'hi' | 'km' | 'my' | 'jv' | 'it' | 'de' | 'nl' | 'ar' | 'arsa' | 'ta' | 'ptpt' | 'tr' | 'bn' | 'te' | 'gu' | 'kn' | 'pl' | 'ro' | 'cs' | 'el' | 'hu' | 'sv' | 'ru' | 'uk' | 'he' | 'fa' | 'ur' | 'ml' | 'mr' | 'pa' | 'or' | 'si' | 'ne' | 'da' | 'nb' | 'fi' | 'sk' | 'hr' | 'ca' | 'az' | 'kk' | 'uz' | 'bg' | 'sr' | 'sw' | 'af' | 'et' | 'lv' | 'lt' | 'ga' | 'cy' | 'eu' | 'gl' | 'mt' | 'is' | 'bs' | 'sq' | 'zu' | 'so' | 'as' | 'mk' | 'mn' | 'hy' | 'ka' | 'am' | 'ps' | 'ceb' | 'ilo' | 'bcl' | 'hak' | 'teo' | 'nan'

type TranslateResult = {
  text: string
  definition: string
  alternatives: string[]
  engine: string
  from: TranslateLang
  to: TranslateLang
  stage: TranslateStage
  meta: ReturnType<typeof emptyMeta> & Record<string, unknown>
  definitions?: string[]
  /** Wugniu romanization when targeting Shanghainese. */
  romanization?: string
  /** Compact sandhi-domain hint (e.g. "left-dominant · word"). */
  sandhiHint?: string
  /** Optional IPA for details (not the compact line). */
  ipa?: string
  /** Wugniu for each `alternatives` entry (same order), when targeting Shanghainese. */
  alternativeRomanizations?: string[]
}

/** Attach lexicon English senses for the Cantonese phrase in this turn. */
function withYueDefinitions(result: TranslateResult, sourceText: string): TranslateResult {
  const yuePhrase =
    result.to === 'yue' ? result.text : result.from === 'yue' ? sourceText : ''
  const senses = yuePhrase ? englishDefinitionsForYue(yuePhrase) : []
  return {
    ...result,
    definitions: mergeDefinitions(result.definition, senses),
  }
}

/** Attach Cantonese learner senses for an English phrase (粵 speakers learning EN). */
function withEnDefinitions(result: TranslateResult): TranslateResult {
  if (result.to !== 'en') return result
  const senses = result.text ? cantoneseSensesForEnglish(result.text) : []
  return {
    ...result,
    definitions: mergeDefinitions(result.definition, senses),
  }
}

function withLearnerDefinitions(result: TranslateResult, sourceText: string): TranslateResult {
  return result.to === 'en' ? withEnDefinitions(result) : withYueDefinitions(result, sourceText)
}

/**
 * EN↔Mandarin path — never run Yue scrub/harden (preserve 普通话).
 * Dictionary/lexicon may miss; offline demo fallback is OK.
 */
async function translateMandarin(opts: {
  from: TranslateLang
  to: TranslateLang
  text: string
  stage: TranslateStage
  wantAlts: boolean
  fallbackDefinition: string
}): Promise<TranslateResult> {
  const { from, to, text, stage, wantAlts, fallbackDefinition } = opts

  const dictHit = dictionaryTranslate({
    sourceLang: from,
    targetLang: to,
    source: text,
    wantAlternatives: wantAlts,
  })
  if (dictHit) {
    const alts = wantAlts ? dictHit.alternatives : []
    if (to === 'cmn') {
      const scrubbed = applyCmnScrub(dictHit.text, alts)
      return withLearnerDefinitions(
        {
          text: scrubbed.text,
          definition: fallbackDefinition,
          alternatives: scrubbed.alternatives,
          engine: 'dictionary',
          from,
          to,
          stage,
          meta: {
            dictionaryHit: true,
            scrubbed: scrubbed.scrubbed,
            colloquialScore: 0,
            rewritten: false,
            notes: [`dict:${dictHit.entry.id}`, ...scrubbed.notes],
          },
        },
        text,
      )
    }
    return withLearnerDefinitions(
      {
        text: dictHit.text,
        definition: '',
        alternatives: alts,
        engine: 'dictionary',
        from,
        to,
        stage,
        meta: {
          dictionaryHit: true,
          scrubbed: false,
          colloquialScore: 0,
          rewritten: false,
          notes: [`dict:${dictHit.entry.id}`, 'cmn-no-yue-scrub'],
        },
      },
      text,
    )
  }

  const client = openaiClient()
  if (!client) {
    // Offline demo — do not scrub Mandarin into Cantonese; reverse-scrub cmn if needed.
    const demoPrimary = to === 'cmn' ? `（示范）${text}` : `(demo) ${text}`
    if (to === 'cmn') {
      const scrubbed = applyCmnScrub(demoPrimary, [])
      return withLearnerDefinitions(
        {
          text: scrubbed.text,
          definition: fallbackDefinition,
          alternatives: [],
          engine: 'demo',
          from,
          to,
          stage,
          meta: {
            ...emptyMeta(['demo', ...scrubbed.notes]),
            scrubbed: scrubbed.scrubbed,
          },
        },
        text,
      )
    }
    return withLearnerDefinitions(
      {
        text: demoPrimary,
        definition: '',
        alternatives: [],
        engine: 'demo',
        from,
        to,
        stage,
        meta: emptyMeta(['demo', 'cmn-no-yue-scrub']),
      },
      text,
    )
  }

  const engine = env.openaiBaseUrl ? 'openai-compatible' : 'openai'
  const toCmn = to === 'cmn'
  const fromYue = from === 'yue'
  let primary = text
  let alternatives: string[] = []
  let definition = fallbackDefinition

  if (wantAlts && toCmn) {
    const system = fromYue
      ? [
          'You convert Cantonese (粵語) into natural Mandarin (普通话).',
          'Simplified characters are OK. Do NOT keep Cantonese-only particles (係/唔/喺/咗/㗎) unless shared.',
          'Return ONLY valid JSON:',
          '{"primary":"<best Mandarin>","alternatives":["<other natural variant>", "..."],"definition":"<short English gloss>"}',
          'Prefer 2–3 natural spoken variants. No markdown.',
        ].join('\n')
      : [
          'You are a Mandarin Chinese interpreter (普通话).',
          'Translate English into natural spoken Mandarin. Simplified characters are OK (Mainland style).',
          'Do NOT use Cantonese-only particles or spellings (no 係/唔/喺/咗/㗎 unless shared).',
          'Return ONLY valid JSON:',
          '{"primary":"<best translation>","alternatives":["<other natural variant>", "..."],"definition":"<short English gloss>"}',
          'Rules for alternatives:',
          '- Prefer 2–3 natural spoken variants that differ in tone or wording.',
          '- Do not repeat the primary or near-duplicates.',
          '- If there is truly no useful variation, return "alternatives": [].',
          '- No markdown, no explanation.',
        ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.35,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedCmn = parseYuePayload(raw, text, true)
    primary = parsedCmn.text
    alternatives = parsedCmn.alternatives
    if (parsedCmn.definition) definition = parsedCmn.definition
  } else if (wantAlts && !toCmn) {
    const system = [
      'You are a Mandarin Chinese interpreter helping Mandarin speakers learn English.',
      'Translate Mandarin (普通话) into natural conversational English.',
      'Return ONLY valid JSON:',
      '{"primary":"<best English>","alternatives":["<other natural English phrasing>", "..."],"definition":"<short Mandarin gloss of what the English means>"}',
      'Rules for alternatives:',
      '- Prefer 2–3 natural English variants that differ in tone, formality, or wording.',
      '- Do not repeat the primary or near-duplicates.',
      '- definition should help a Mandarin learner: brief 普通话, not a dictionary dump.',
      '- No markdown, no explanation.',
    ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.35,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedEn = parseYuePayload(raw, '', false)
    primary = parsedEn.text
    alternatives = parsedEn.alternatives.filter((a) => a && !hasHan(a))
    if (parsedEn.definition) definition = parsedEn.definition
  } else {
    const system = toCmn
      ? fromYue
        ? [
            'Convert Cantonese (粵語) into natural Mandarin (普通话).',
            'Simplified characters are OK. Do NOT keep Cantonese-only particles.',
            'Return ONLY valid JSON:',
            '{"translation":"<Mandarin>","definition":"<short English gloss>"}',
          ].join('\n')
        : [
            'You are a Mandarin Chinese interpreter (普通话).',
            'Translate into natural spoken Mandarin. Simplified characters are OK.',
            'Do NOT convert into Cantonese.',
            'Return ONLY valid JSON:',
            '{"translation":"<Mandarin>","definition":"<short English gloss of what the Mandarin means>"}',
          ].join('\n')
      : [
          'You are a Mandarin Chinese interpreter.',
          'Translate Mandarin (普通话) into natural English for face-to-face conversation.',
          'Return ONLY valid JSON:',
          '{"translation":"<English>","definition":"<optional short sense note, or empty string>"}',
        ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const payload = parsePayload(raw, toCmn ? text : '', fallbackDefinition, toCmn)
    primary = payload.text
    definition = toCmn ? payload.definition || fallbackDefinition : payload.definition
  }

  // Never call hardenYueOutput / scrubMandarinToYue for Mandarin.
  // When targeting cmn, reverse-scrub residual Yue colloquialisms.
  if (toCmn) {
    const hanAlts = wantAlts ? alternatives.filter((a) => hasHan(a)) : []
    const outRaw = hasHan(primary) ? primary : ''
    if (!outRaw) {
      return withLearnerDefinitions(
        {
          text: '',
          definition,
          alternatives: [],
          engine,
          from,
          to,
          stage,
          meta: emptyMeta(['cmn-no-yue-scrub', 'no-cmn-output']),
        },
        text,
      )
    }
    const scrubbed = applyCmnScrub(outRaw, hanAlts)
    return withLearnerDefinitions(
      {
        text: scrubbed.text,
        definition,
        alternatives: scrubbed.alternatives,
        engine,
        from,
        to,
        stage,
        meta: {
          ...emptyMeta(scrubbed.notes),
          scrubbed: scrubbed.scrubbed,
        },
      },
      text,
    )
  }

  if (looksLikeGlossDump(primary) || (from === 'cmn' && hasHan(primary))) {
    return withLearnerDefinitions(
      {
        text: '',
        definition: '',
        alternatives: [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(['cmn-echo-blocked']),
      },
      text,
    )
  }

  return withLearnerDefinitions(
    {
      text: primary,
      definition,
      alternatives: wantAlts ? alternatives.filter((a) => a && !hasHan(a) && a !== primary) : [],
      engine,
      from,
      to,
      stage,
      meta: emptyMeta(['cmn-no-yue-scrub']),
    },
    text,
  )
}


/**
 * EN↔Shanghainese (沪语) — colloquial spoken Wu Han, not Mandarin-with-accent.
 * Never run Yue scrub/harden. Prefer Wugniu romanization when available.
 * Sandhi-aware: do not invent per-syllable tone digits like Jyutping.
 */
async function translateShanghainese(opts: {
  from: TranslateLang
  to: TranslateLang
  text: string
  stage: TranslateStage
  wantAlts: boolean
  fallbackDefinition: string
}): Promise<TranslateResult> {
  const { from, to, text, stage, wantAlts, fallbackDefinition } = opts
  const toWuu = to === 'wuu'

  const dictHit = dictionaryTranslate({
    sourceLang: from,
    targetLang: to,
    source: text,
    wantAlternatives: wantAlts,
  })
  if (dictHit) {
    const alts = wantAlts ? dictHit.alternatives : []
    const romanization =
      toWuu && typeof dictHit.romanization === 'string'
        ? dictHit.romanization
        : toWuu && typeof dictHit.entry?.romanization === 'string'
          ? dictHit.entry.romanization
          : undefined
    const sandhiHint =
      toWuu && typeof dictHit.sandhiHint === 'string'
        ? dictHit.sandhiHint
        : toWuu && typeof dictHit.entry?.sandhiHint === 'string'
          ? dictHit.entry.sandhiHint
          : undefined
    const ipa =
      toWuu && typeof dictHit.ipa === 'string'
        ? dictHit.ipa
        : toWuu && typeof dictHit.entry?.ipa === 'string'
          ? dictHit.entry.ipa
          : undefined
    const alternativeRomanizations =
      toWuu && Array.isArray(dictHit.alternativeRomanizations)
        ? dictHit.alternativeRomanizations
        : undefined
    return withLearnerDefinitions(
      {
        text: dictHit.text,
        definition: toWuu ? fallbackDefinition : '',
        alternatives: alts,
        engine: 'dictionary',
        from,
        to,
        stage,
        meta: {
          dictionaryHit: true,
          scrubbed: false,
          colloquialScore: toWuu ? 8 : 0,
          rewritten: false,
          notes: [
            `dict:${dictHit.entry.id}`,
            'wuu-no-yue-scrub',
            'wuu-colloquial',
            ...(romanization ? ['wuu-wugniu'] : []),
            ...(sandhiHint ? ['wuu-sandhi'] : []),
            ...(alternativeRomanizations?.some(Boolean) ? ['wuu-wugniu-alts'] : []),
          ],
        },
        ...(romanization ? { romanization } : {}),
        ...(sandhiHint ? { sandhiHint } : {}),
        ...(ipa ? { ipa } : {}),
        ...(alternativeRomanizations?.some(Boolean)
          ? { alternativeRomanizations }
          : {}),
      },
      text,
    )
  }

  const client = openaiClient()
  if (!client) {
    const demoPrimary = toWuu ? `（示范·沪语）${text}` : `(demo) ${text}`
    return withLearnerDefinitions(
      {
        text: demoPrimary,
        definition: toWuu ? fallbackDefinition : '',
        alternatives: [],
        engine: 'demo',
        from,
        to,
        stage,
        meta: emptyMeta(['demo', 'wuu-no-yue-scrub', 'wuu-colloquial']),
        ...(toWuu ? { romanization: '（demo）' } : {}),
      },
      text,
    )
  }

  const engine = env.openaiBaseUrl ? 'openai-compatible' : 'openai'
  let primary = text
  let alternatives: string[] = []
  let definition = fallbackDefinition
  let romanization = ''
  let sandhiHint = ''
  let ipa = ''
  let alternativeRomanizations: string[] = []

  if (wantAlts && toWuu) {
    const system = [
      'You are a Shanghainese (上海话 / 沪语) interpreter for everyday spoken Wu Chinese.',
      'Translate into COLLOQUIAL spoken Shanghainese using Chinese characters (dialectal spellings OK).',
      'Do NOT output Mandarin 普通话. Do NOT use Cantonese particles (係/唔/喺/咗/㗎).',
      'Prefer natural Shanghai street speech over textbook Wu.',
      'Also provide Wugniu romanization (吴语学堂) for the primary line — sandhi-aware word-level spelling, NOT Cantonese-style per-syllable tone digits.',
      'Include a short sandhi domain hint (e.g. "left-dominant · word" or "left-dominant · phrase") — never invent tone digits.',
      'Optionally include IPA for the primary phrase without slashes; leave empty if unsure.',
      'For each alternative, also provide matching Wugniu in alternativeRomanizations (same order as alternatives).',
      'Return ONLY valid JSON:',
      '{"primary":"<best Shanghainese Han>","alternatives":["<other natural Shanghainese>", "..."],"alternativeRomanizations":["<Wugniu for alt0>", "..."],"definition":"<short English gloss>","romanization":"<Wugniu for primary>","sandhiHint":"<compact sandhi domain hint>","ipa":"<optional IPA or empty>"}',
      'Rules:',
      '- Prefer 2–3 spoken variants that differ in wording or politeness.',
      '- Do not repeat the primary or near-duplicates.',
      '- romanization must match the primary phrase; leave empty string if unsure.',
      '- alternativeRomanizations[i] must match alternatives[i]; use empty string if unsure for that alt.',
      '- sandhiHint should stay short (under ~40 chars); empty if unsure.',
      '- No markdown, no explanation.',
    ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.35,
      max_tokens: 450,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsed = parseYuePayload(raw, text, true)
    primary = parsed.text
    alternatives = parsed.alternatives
    if (parsed.definition) definition = parsed.definition
    try {
      const j = JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')) as {
        romanization?: unknown
        sandhiHint?: unknown
        ipa?: unknown
        alternativeRomanizations?: unknown
      }
      if (typeof j.romanization === 'string') romanization = j.romanization.trim()
      if (typeof j.sandhiHint === 'string') sandhiHint = j.sandhiHint.trim()
      if (typeof j.ipa === 'string') ipa = j.ipa.trim()
      if (Array.isArray(j.alternativeRomanizations)) {
        alternativeRomanizations = j.alternativeRomanizations.map((x) =>
          typeof x === 'string' ? x.trim() : '',
        )
      }
    } catch {
      /* ignore */
    }
  } else if (wantAlts && !toWuu) {
    const system = [
      'You are a Shanghainese interpreter helping Shanghainese speakers learn English.',
      'Translate colloquial Shanghainese (上海话) into natural conversational English.',
      'Return ONLY valid JSON:',
      '{"primary":"<best English>","alternatives":["<other natural English>", "..."],"definition":"<short Chinese gloss of the English>"}',
      'Prefer 2–3 natural English variants. No markdown.',
    ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.35,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedEn = parseYuePayload(raw, '', false)
    primary = parsedEn.text
    alternatives = parsedEn.alternatives.filter((a: string) => a && !hasHan(a))
    if (parsedEn.definition) definition = parsedEn.definition
  } else {
    const system = toWuu
      ? [
          'You are a Shanghainese (上海话 / 沪语) interpreter.',
          'Translate into colloquial spoken Shanghainese Chinese characters (not Mandarin, not Cantonese).',
          'Provide Wugniu romanization for the translation (sandhi-aware; no fake per-syllable tone digits).',
          'Include a short sandhi domain hint (e.g. "left-dominant · word"); optional IPA without slashes.',
          'Return ONLY valid JSON:',
          '{"translation":"<Shanghainese Han>","definition":"<short English gloss>","romanization":"<Wugniu>","sandhiHint":"<compact hint>","ipa":"<optional IPA or empty>"}',
        ].join('\n')
      : [
          'You are a Shanghainese interpreter.',
          'Translate Shanghainese (上海话) into natural English for face-to-face conversation.',
          'Return ONLY valid JSON:',
          '{"translation":"<English>","definition":"<optional short sense note, or empty string>"}',
        ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const payload = parsePayload(raw, toWuu ? text : '', fallbackDefinition, toWuu)
    primary = payload.text
    definition = toWuu ? payload.definition || fallbackDefinition : payload.definition
    if (toWuu) {
      try {
        const j = JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')) as {
          romanization?: unknown
          sandhiHint?: unknown
          ipa?: unknown
        }
        if (typeof j.romanization === 'string') romanization = j.romanization.trim()
        if (typeof j.sandhiHint === 'string') sandhiHint = j.sandhiHint.trim()
        if (typeof j.ipa === 'string') ipa = j.ipa.trim()
      } catch {
        /* ignore */
      }
    }
  }

  if (toWuu) {
    const hanPairs = wantAlts
      ? alternatives
          .map((a: string, i: number) => ({
            text: a,
            rom: alternativeRomanizations[i] || '',
          }))
          .filter((p) => hasHan(p.text) && p.text !== (hasHan(primary) ? primary : ''))
      : []
    const outRaw = hasHan(primary) ? primary : ''
    const outAlts = hanPairs.map((p) => p.text)
    const outAltRoms = hanPairs.map((p) => p.rom)
    if (!outRaw) {
      return withLearnerDefinitions(
        {
          text: '',
          definition,
          alternatives: [],
          engine,
          from,
          to,
          stage,
          meta: emptyMeta(['wuu-no-yue-scrub', 'no-wuu-output']),
        },
        text,
      )
    }
    return withLearnerDefinitions(
      {
        text: outRaw,
        definition,
        alternatives: outAlts,
        engine,
        from,
        to,
        stage,
        meta: emptyMeta([
          'wuu-no-yue-scrub',
          'wuu-colloquial',
          ...(romanization ? (['wuu-wugniu'] as const) : []),
          ...(sandhiHint ? (['wuu-sandhi'] as const) : []),
          ...(outAltRoms.some(Boolean) ? (['wuu-wugniu-alts'] as const) : []),
        ]),
        ...(romanization ? { romanization } : {}),
        ...(sandhiHint ? { sandhiHint } : {}),
        ...(ipa ? { ipa } : {}),
        ...(outAltRoms.some(Boolean) ? { alternativeRomanizations: outAltRoms } : {}),
      },
      text,
    )
  }

  if (looksLikeGlossDump(primary) || (from === 'wuu' && hasHan(primary))) {
    return withLearnerDefinitions(
      {
        text: '',
        definition: '',
        alternatives: [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(['wuu-echo-blocked']),
      },
      text,
    )
  }

  return withLearnerDefinitions(
    {
      text: primary,
      definition,
      alternatives: wantAlts ? alternatives.filter((a: string) => a && !hasHan(a) && a !== primary) : [],
      engine,
      from,
      to,
      stage,
      meta: emptyMeta(['wuu-no-yue-scrub']),
    },
    text,
  )
}

/**
 * EN↔Sichuanese (四川话) — colloquial Chengdu Sichuanese Han, not Mandarin-with-accent.
 * Never run Yue scrub/harden. Phrase-level 四川话拼音 romanization when available.
 */
async function translateSichuanese(opts: {
  from: TranslateLang
  to: TranslateLang
  text: string
  stage: TranslateStage
  wantAlts: boolean
  fallbackDefinition: string
}): Promise<TranslateResult> {
  const { from, to, text, stage, wantAlts, fallbackDefinition } = opts
  const toSichuan = to === 'sichuan'

  const dictHit = dictionaryTranslate({
    sourceLang: from,
    targetLang: to,
    source: text,
    wantAlternatives: wantAlts,
  })
  if (dictHit) {
    const alts = wantAlts ? dictHit.alternatives : []
    const romanization =
      toSichuan && typeof dictHit.romanization === 'string'
        ? dictHit.romanization
        : toSichuan && typeof dictHit.entry?.romanization === 'string'
          ? dictHit.entry.romanization
          : undefined
    const alternativeRomanizations =
      toSichuan && Array.isArray(dictHit.alternativeRomanizations)
        ? dictHit.alternativeRomanizations
        : undefined
    return withLearnerDefinitions(
      {
        text: dictHit.text,
        definition: toSichuan ? fallbackDefinition : '',
        alternatives: alts,
        engine: 'dictionary',
        from,
        to,
        stage,
        meta: {
          dictionaryHit: true,
          scrubbed: false,
          colloquialScore: toSichuan ? 8 : 0,
          rewritten: false,
          notes: [
            `dict:${dictHit.entry.id}`,
            'sichuan-no-yue-scrub',
            'sichuan-colloquial',
            ...(romanization ? ['sichuan-pinyin'] : []),
            ...(alternativeRomanizations?.some(Boolean) ? ['sichuan-pinyin-alts'] : []),
          ],
        },
        ...(romanization ? { romanization } : {}),
        ...(alternativeRomanizations?.some(Boolean)
          ? { alternativeRomanizations }
          : {}),
      },
      text,
    )
  }

  const client = openaiClient()
  if (!client) {
    const demoPrimary = toSichuan ? `（示范·四川话）${text}` : `(demo) ${text}`
    return withLearnerDefinitions(
      {
        text: demoPrimary,
        definition: toSichuan ? fallbackDefinition : '',
        alternatives: [],
        engine: 'demo',
        from,
        to,
        stage,
        meta: emptyMeta(['demo', 'sichuan-no-yue-scrub', 'sichuan-colloquial']),
        ...(toSichuan ? { romanization: '（demo）' } : {}),
      },
      text,
    )
  }

  const engine = env.openaiBaseUrl ? 'openai-compatible' : 'openai'
  let primary = text
  let alternatives: string[] = []
  let definition = fallbackDefinition
  let romanization = ''
  let alternativeRomanizations: string[] = []

  if (wantAlts && toSichuan) {
    const system = [
      'You are a Sichuanese (四川话 / Chengdu) interpreter for everyday spoken Southwestern Mandarin.',
      'Translate into COLLOQUIAL Chengdu Sichuanese using Chinese characters (dialectal spellings OK: 要得、巴适、啥子、莫得…).',
      'Do NOT output Mandarin 普通话 textbook style. Do NOT use Cantonese particles (係/唔/喺/咗/㗎).',
      'Prefer natural Chengdu street speech over formal Mandarin.',
      'Also provide 四川话拼音 (Sichuanese Pinyin) for the primary line — phrase-level romanization with tone numbers (e.g. ni3 hao3).',
      'For each alternative, also provide matching 四川话拼音 in alternativeRomanizations (same order as alternatives).',
      'Return ONLY valid JSON:',
      '{"primary":"<best Sichuanese Han>","alternatives":["<other natural Sichuanese>", "..."],"alternativeRomanizations":["<Sichuanese Pinyin for alt0>", "..."],"definition":"<short English gloss>","romanization":"<Sichuanese Pinyin for primary>"}',
      'Rules:',
      '- Prefer 2–3 spoken variants that differ in wording or politeness.',
      '- Do not repeat the primary or near-duplicates.',
      '- romanization must match the primary phrase; leave empty string if unsure.',
      '- alternativeRomanizations[i] must match alternatives[i]; use empty string if unsure for that alt.',
      '- No markdown, no explanation.',
    ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.35,
      max_tokens: 450,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsed = parseYuePayload(raw, text, true)
    primary = parsed.text
    alternatives = parsed.alternatives
    if (parsed.definition) definition = parsed.definition
    try {
      const j = JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')) as {
        romanization?: unknown
        alternativeRomanizations?: unknown
      }
      if (typeof j.romanization === 'string') romanization = j.romanization.trim()
      if (Array.isArray(j.alternativeRomanizations)) {
        alternativeRomanizations = j.alternativeRomanizations.map((x) =>
          typeof x === 'string' ? x.trim() : '',
        )
      }
    } catch {
      /* ignore */
    }
  } else if (wantAlts && !toSichuan) {
    const system = [
      'You are a Sichuanese interpreter helping Sichuanese speakers learn English.',
      'Translate colloquial Chengdu Sichuanese (四川话) into natural conversational English.',
      'Return ONLY valid JSON:',
      '{"primary":"<best English>","alternatives":["<other natural English>", "..."],"definition":"<short Chinese gloss of the English>"}',
      'Prefer 2–3 natural English variants. No markdown.',
    ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.35,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedEn = parseYuePayload(raw, '', false)
    primary = parsedEn.text
    alternatives = parsedEn.alternatives.filter((a: string) => a && !hasHan(a))
    if (parsedEn.definition) definition = parsedEn.definition
  } else {
    const system = toSichuan
      ? [
          'You are a Sichuanese (四川话 / Chengdu) interpreter.',
          'Translate into colloquial Chengdu Sichuanese Chinese characters (not Mandarin textbook, not Cantonese).',
          'Dialectal Han OK (要得、巴适、啥子、莫得…).',
          'Provide 四川话拼音 (Sichuanese Pinyin) for the translation with tone numbers (e.g. yao4 de2).',
          'Return ONLY valid JSON:',
          '{"translation":"<Sichuanese Han>","definition":"<short English gloss>","romanization":"<Sichuanese Pinyin>"}',
        ].join('\n')
      : [
          'You are a Sichuanese interpreter.',
          'Translate Chengdu Sichuanese (四川话) into natural English for face-to-face conversation.',
          'Return ONLY valid JSON:',
          '{"translation":"<English>","definition":"<optional short sense note, or empty string>"}',
        ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const payload = parsePayload(raw, toSichuan ? text : '', fallbackDefinition, toSichuan)
    primary = payload.text
    definition = toSichuan ? payload.definition || fallbackDefinition : payload.definition
    if (toSichuan) {
      try {
        const j = JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')) as {
          romanization?: unknown
        }
        if (typeof j.romanization === 'string') romanization = j.romanization.trim()
      } catch {
        /* ignore */
      }
    }
  }

  if (toSichuan) {
    const hanPairs = wantAlts
      ? alternatives
          .map((a: string, i: number) => ({
            text: a,
            rom: alternativeRomanizations[i] || '',
          }))
          .filter((p) => hasHan(p.text) && p.text !== (hasHan(primary) ? primary : ''))
      : []
    const outRaw = hasHan(primary) ? primary : ''
    const outAlts = hanPairs.map((p) => p.text)
    const outAltRoms = hanPairs.map((p) => p.rom)
    if (!outRaw) {
      return withLearnerDefinitions(
        {
          text: '',
          definition,
          alternatives: [],
          engine,
          from,
          to,
          stage,
          meta: emptyMeta(['sichuan-no-yue-scrub', 'no-sichuan-output']),
        },
        text,
      )
    }
    return withLearnerDefinitions(
      {
        text: outRaw,
        definition,
        alternatives: outAlts,
        engine,
        from,
        to,
        stage,
        meta: emptyMeta([
          'sichuan-no-yue-scrub',
          'sichuan-colloquial',
          ...(romanization ? (['sichuan-pinyin'] as const) : []),
          ...(outAltRoms.some(Boolean) ? (['sichuan-pinyin-alts'] as const) : []),
        ]),
        ...(romanization ? { romanization } : {}),
        ...(outAltRoms.some(Boolean) ? { alternativeRomanizations: outAltRoms } : {}),
      },
      text,
    )
  }

  if (looksLikeGlossDump(primary) || (from === 'sichuan' && hasHan(primary))) {
    return withLearnerDefinitions(
      {
        text: '',
        definition: '',
        alternatives: [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(['sichuan-echo-blocked']),
      },
      text,
    )
  }

  return withLearnerDefinitions(
    {
      text: primary,
      definition,
      alternatives: wantAlts ? alternatives.filter((a: string) => a && !hasHan(a) && a !== primary) : [],
      engine,
      from,
      to,
      stage,
      meta: emptyMeta(['sichuan-no-yue-scrub']),
    },
    text,
  )
}

/**
 * EN↔Tagalog — colloquial spoken Filipino/Tagalog (not textbook).
 * Never run Yue scrub/harden. Latin script only.
 */
async function translateTagalog(opts: {
  from: TranslateLang
  to: TranslateLang
  text: string
  stage: TranslateStage
  wantAlts: boolean
  fallbackDefinition: string
}): Promise<TranslateResult> {
  const { from, to, text, stage, wantAlts, fallbackDefinition } = opts

  const dictHit = dictionaryTranslate({
    sourceLang: from,
    targetLang: to,
    source: text,
    wantAlternatives: wantAlts,
  })
  if (dictHit) {
    return withLearnerDefinitions(
      {
        text: dictHit.text,
        definition: to === 'tl' ? fallbackDefinition : '',
        alternatives: wantAlts ? dictHit.alternatives : [],
        engine: 'dictionary',
        from,
        to,
        stage,
        meta: {
          dictionaryHit: true,
          scrubbed: false,
          colloquialScore: 8,
          rewritten: false,
          notes: [`dict:${dictHit.entry.id}`, 'tl-colloquial'],
        },
      },
      text,
    )
  }

  const client = openaiClient()
  if (!client) {
    const demoPrimary = to === 'tl' ? `(demo TL) ${text}` : `(demo) ${text}`
    return withLearnerDefinitions(
      {
        text: demoPrimary,
        definition: to === 'tl' ? fallbackDefinition : '',
        alternatives: [],
        engine: 'demo',
        from,
        to,
        stage,
        meta: emptyMeta(['demo', 'tl-colloquial']),
      },
      text,
    )
  }

  const engine = env.openaiBaseUrl ? 'openai-compatible' : 'openai'
  const toTl = to === 'tl'
  const register = toTl ? inferTagalogRegister(text) : 'colloquial'
  const registerNote = register === 'formal' ? 'tl-formal' : 'tl-colloquial'
  let primary = text
  let alternatives: string[] = []
  let definition = fallbackDefinition

  if (wantAlts && toTl) {
    const system =
      register === 'formal'
        ? [
            'You are a Filipino/Tagalog interpreter for formal written and spoken situations.',
            'Translate English into POLITE formal Filipino/Tagalog (complete sentences, po/opo when natural).',
            'Avoid slang and heavy Taglish; keep wording clear and respectful.',
            'On the PRIMARY line, ALWAYS mark stress/glottal with dictionary diacritics on every content word (acute/grave/circumflex on the stressed vowel). Alternatives may be unmarked.',
            'Do NOT use Chinese characters.',
            'Return ONLY valid JSON:',
            '{"primary":"<best formal Tagalog>","alternatives":["<other polite variant>", "..."],"definition":"<short English gloss>"}',
            'Prefer 2–3 natural formal variants. No markdown.',
          ].join('\n')
        : [
            'You are a Filipino/Tagalog interpreter for face-to-face conversation.',
            'Translate English into COLLOQUIAL spoken Tagalog/Filipino (not textbook).',
            'Use Metro Manila everyday conversation; light Taglish is OK when natural.',
            'Do NOT use stiff textbook / formal school Filipino.',
            'Prefer everyday wording: kumusta, wala na, sige, tara, ano ba, grabe.',
            'On the PRIMARY line, ALWAYS mark stress/glottal with dictionary diacritics on every content word (acute/grave/circumflex on the stressed vowel). Alternatives may be unmarked.',
            'Do NOT use Chinese characters.',
            'Return ONLY valid JSON:',
            '{"primary":"<best colloquial Tagalog>","alternatives":["<other natural variant>", "..."],"definition":"<short English gloss>"}',
            'Prefer 2–3 natural spoken variants (including a more Taglish option when natural). No markdown.',
          ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: register === 'formal' ? 0.3 : 0.4,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedTl = parseYuePayload(raw, text, false)
    primary = parsedTl.text
    alternatives = parsedTl.alternatives
    if (parsedTl.definition) definition = parsedTl.definition
  } else if (wantAlts && !toTl) {
    const system = [
      'You are a Filipino/Tagalog interpreter helping Tagalog speakers learn English.',
      'Translate colloquial Tagalog/Filipino (including Taglish) into natural conversational English.',
      'Return ONLY valid JSON:',
      '{"primary":"<best English>","alternatives":["<other natural English phrasing>", "..."],"definition":"<short Tagalog gloss of what the English means>"}',
      'Prefer 2–3 natural English variants. definition: brief colloquial Tagalog for a learner. No markdown.',
    ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.35,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedEn = parseYuePayload(raw, '', false)
    primary = parsedEn.text
    alternatives = parsedEn.alternatives.filter((a) => a && !hasHan(a))
    if (parsedEn.definition) definition = parsedEn.definition
  } else {
    const system = toTl
      ? register === 'formal'
        ? [
            'You are a Filipino/Tagalog interpreter for formal situations.',
            'Translate into POLITE formal Filipino/Tagalog (complete sentences; po/opo when natural).',
            'Avoid slang and heavy Taglish.',
            'ALWAYS mark stress/glottal with dictionary diacritics on every content word of the translation (for learner pronunciation).',
            'Do NOT use Chinese characters.',
            'Return ONLY valid JSON:',
            '{"translation":"<formal Tagalog>","definition":"<short English gloss>"}',
          ].join('\n')
        : [
            'You are a Filipino/Tagalog interpreter for face-to-face conversation.',
            'Translate into COLLOQUIAL spoken Tagalog/Filipino (not textbook).',
            'Metro Manila everyday style; light Taglish OK when natural.',
            'ALWAYS mark stress/glottal with dictionary diacritics on every content word of the translation (for learner pronunciation).',
            'Do NOT use Chinese characters.',
            'Return ONLY valid JSON:',
            '{"translation":"<colloquial Tagalog>","definition":"<short English gloss>"}',
          ].join('\n')
      : [
          'You are a Filipino/Tagalog interpreter.',
          'Translate colloquial Tagalog/Filipino (including Taglish) into natural English for conversation.',
          'Return ONLY valid JSON:',
          '{"translation":"<English>","definition":"<optional short sense note, or empty string>"}',
        ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: toTl && register === 'formal' ? 0.2 : 0.25,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const payload = parsePayload(raw, toTl ? text : '', fallbackDefinition, false)
    primary = payload.text
    definition = toTl ? payload.definition || fallbackDefinition : payload.definition
  }

  if (toTl) {
    const outText = primary && !hasHan(primary) ? primary.trim() : ''
    return withLearnerDefinitions(
      {
        text: outText,
        definition,
        alternatives: wantAlts
          ? alternatives.filter((a) => a && !hasHan(a) && a !== outText)
          : [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(outText ? [registerNote] : [registerNote, 'no-tl-output']),
      },
      text,
    )
  }

  if (looksLikeGlossDump(primary) || hasHan(primary)) {
    return withLearnerDefinitions(
      {
        text: '',
        definition: '',
        alternatives: [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(['tl-echo-blocked']),
      },
      text,
    )
  }

  return withLearnerDefinitions(
    {
      text: primary,
      definition,
      alternatives: wantAlts ? alternatives.filter((a) => a && !hasHan(a) && a !== primary) : [],
      engine,
      from,
      to,
      stage,
      meta: emptyMeta([registerNote]),
    },
    text,
  )
}



/**
 * EN↔Mexican Spanish — colloquial central Mexican (CDMX / altiplano).
 * Not Peninsular default. Latin script only; orthographic stress (tilde), not tones.
 */
/** Deterministic colloquial→formal polish when the model is unavailable. */
export function localFormalizeMexicanSpanish(text: string): string {
  const src = text.trim()
  if (!src) return src
  let t = src
    .replace(/qué\s+onda/gi, 'cómo está')
    .replace(/que\s+onda/gi, 'cómo está')
    .replace(/cómo\s+andas/gi, 'cómo está')
    .replace(/como\s+andas/gi, 'cómo está')
    .replace(/no manches/gi, 'no puede ser')
    .replace(/órale/gi, 'de acuerdo')
    .replace(/orale/gi, 'de acuerdo')
    .replace(/güey/gi, '')
    .replace(/(^|[^\p{L}])wey(?=[^\p{L}]|$)/giu, '$1')
    .replace(/,?\s*hermano(?=[^\p{L}]|$)/giu, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([?!¡¿.,;])/g, '$1')
    .trim()
  if (!/usted/i.test(t) && /cómo está/i.test(t)) {
    t = t.replace(/cómo está(?!\s+usted)/gi, 'cómo está usted')
  }
  if (!t || t.toLowerCase() === src.toLowerCase()) {
    // Last resort: a polite greeting that preserves intent of casual “qué onda”.
    if (/onda|hermano|güey|wey/i.test(src)) return '¿Cómo está usted?'
    return src
  }
  // Preserve leading ¿ / trailing ? when the source had them.
  if (/^¿/.test(src) && !/^¿/.test(t)) t = `¿${t.replace(/^¿\s*/, '')}`
  if (/\?\s*$/.test(src) && !/\?\s*$/.test(t)) t = `${t.replace(/\?\s*$/, '')}?`
  // Capitalize first letter after ¿
  t = t.replace(/^¿([a-záéíóúüñ])/u, (_, c: string) => `¿${c.toUpperCase()}`)
  return t.trim()
}

const SPOKEN_YUE_TO_WRITTEN: Array<[RegExp, string]> = [
  [/係唔係/g, '是否'],
  [/好唔好/g, '好不好'],
  [/得唔得/g, '行不行'],
  [/點解/g, '為什麼'],
  [/邊度/g, '哪裏'],
  [/做咩/g, '做什麼'],
  [/冇/g, '沒有'],
  [/唔/g, '不'],
  [/係/g, '是'],
  [/喺/g, '在'],
  [/佢哋/g, '他們'],
  [/我哋/g, '我們'],
  [/你哋/g, '你們'],
  [/佢/g, '他'],
  [/哋/g, '們'],
  [/嘅/g, '的'],
  [/咗/g, '了'],
  [/嚟/g, '來'],
  [/睇/g, '看'],
  [/嘢/g, '東西'],
  [/嗰/g, '那'],
  [/呢度/g, '這裏'],
  [/嗰度/g, '那裏'],
  [/啲/g, '些'],
  [/咁/g, '這麼'],
]

/** Offline 口語→書面 polish (mirrors apps/web `localWrittenCantonese`). */
export function localWrittenCantonese(text: string): string {
  let out = text.trim()
  if (!out) return out
  for (const [re, to] of SPOKEN_YUE_TO_WRITTEN) {
    out = out.replace(re, to)
  }
  out = out.replace(/[喇嘞喎噃呀啊]$/u, '')
  return out.trim() || text.trim()
}

/** Details “Make written”: rewrite spoken 口語 Cantonese → 書面語 in place (yue→yue). */
async function rewriteWrittenCantonese(opts: {
  text: string
  stage: TranslateStage
  wantAlts: boolean
}): Promise<TranslateResult> {
  const { text, stage, wantAlts } = opts
  const client = openaiClient()
  const engine = env.openaiBaseUrl ? 'openai-compatible' : 'openai'

  if (!client) {
    const written = localWrittenCantonese(text)
    return {
      text: written,
      definition: '',
      alternatives: written !== text ? [text] : [],
      engine: 'demo',
      from: 'yue',
      to: 'yue',
      stage,
      meta: emptyMeta(['demo', 'yue-written-rewrite']),
    }
  }

  const system = [
    'You rewrite colloquial spoken Hong Kong Cantonese (口語) into standard written Chinese as used in Hong Kong print (書面語).',
    'Keep the same meaning and register-appropriate politeness. Use Traditional characters.',
    'Replace spoken-only words (係, 唔, 冇, 嘅, 咗, 喺, 佢, 哋, 嘢, 嚟, 睇, 嗰, 啲, 咁, sentence-final particles) with their written equivalents.',
    'Do NOT add Jyutping, romanization, or explanations.',
    'Return ONLY valid JSON:',
    wantAlts
      ? '{"primary":"<best written Chinese>","alternatives":["<other written variant>", "..."],"definition":"<short English gloss>"}'
      : '{"translation":"<written Chinese>","definition":"<short English gloss>"}',
  ].join('\n')

  const completion = await createTranslateCompletion(client, text, {
    model: env.openaiModel,
    temperature: 0.2,
    max_tokens: 400,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: text },
    ],
    ...(wantAlts ? { response_format: { type: 'json_object' as const } } : {}),
    ...llmChatExtras(),
  })
  const raw = completion.choices[0]?.message?.content?.trim() || ''
  let primary = ''
  let alternatives: string[] = []
  let definition = ''
  if (wantAlts) {
    const parsed = parseYuePayload(raw, text, true)
    primary = parsed.text
    alternatives = parsed.alternatives
    definition = parsed.definition || ''
  } else {
    const payload = parsePayload(raw, text, '', true)
    primary = payload.text
    definition = payload.definition || ''
  }
  const outText = primary && hasHan(primary) ? primary.trim() : ''
  return {
    text: outText || localWrittenCantonese(text),
    definition,
    alternatives: wantAlts
      ? alternatives.filter((a) => a && hasHan(a) && a !== outText).slice(0, 3)
      : [],
    engine,
    from: 'yue',
    to: 'yue',
    stage,
    meta: emptyMeta(outText ? ['yue-written-rewrite'] : ['yue-written-rewrite', 'no-yue-output']),
  }
}

async function rewriteMexicanSpanishFormal(opts: {
  text: string
  stage: TranslateStage
  wantAlts: boolean
}): Promise<TranslateResult> {
  const { text, stage, wantAlts } = opts
  const client = openaiClient()
  const engine = env.openaiBaseUrl ? 'openai-compatible' : 'openai'

  if (!client) {
    // Offline / no key: deterministic polish so Details formalize still works.
    const formal = localFormalizeMexicanSpanish(text)
    return {
      text: formal,
      definition: '',
      alternatives: formal !== text ? [text] : [],
      engine: 'demo',
      from: 'es',
      to: 'es',
      stage,
      meta: emptyMeta(['demo', 'es-mx-formal-rewrite']),
    }
  }

  const system = [
    'You rewrite colloquial Mexican Spanish into POLITE formal Mexican Spanish.',
    'Keep the same meaning. Prefer usted / ustedes. Avoid slang (órale, güey, qué onda, no manches, ahorita as “maybe never”).',
    'Mexican vocabulary (not Peninsular vosotros). Keep required orthographic accents (tildes).',
    'Do NOT use Chinese characters. Do NOT invent tone numbers.',
    'Return ONLY valid JSON:',
    wantAlts
      ? '{"primary":"<best formal Mexican Spanish>","alternatives":["<other polite variant>", "..."],"definition":"<short English gloss>"}'
      : '{"translation":"<formal Mexican Spanish>","definition":"<short English gloss>"}',
  ].join('\n')

  const completion = await createTranslateCompletion(client, text, {
    model: env.openaiModel,
    temperature: 0.25,
    max_tokens: 400,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: text },
    ],
    ...(wantAlts ? { response_format: { type: 'json_object' as const } } : {}),
    ...llmChatExtras(),
  })
  const raw = completion.choices[0]?.message?.content?.trim() || ''
  let primary = ''
  let alternatives: string[] = []
  let definition = ''
  if (wantAlts) {
    const parsed = parseYuePayload(raw, text, false)
    primary = parsed.text
    alternatives = parsed.alternatives
    definition = parsed.definition || ''
  } else {
    const payload = parsePayload(raw, text, '', false)
    primary = payload.text
    definition = payload.definition || ''
  }
  const outText = primary && !hasHan(primary) ? primary.trim() : ''
  return {
    text: outText || text,
    definition,
    alternatives: wantAlts
      ? alternatives.filter((a) => a && !hasHan(a) && a !== outText).slice(0, 3)
      : [],
    engine,
    from: 'es',
    to: 'es',
    stage,
    meta: emptyMeta(outText ? ['es-mx-formal-rewrite'] : ['es-mx-formal-rewrite', 'no-es-output']),
  }
}

/**
 * EN↔Mexican Spanish — colloquial central Mexican (CDMX / altiplano).
 * Not Peninsular default. Latin script only; orthographic stress (tilde), not tones.
 */
async function translateMexicanSpanish(opts: {
  from: TranslateLang
  to: TranslateLang
  text: string
  stage: TranslateStage
  wantAlts: boolean
  fallbackDefinition: string
  /** When set, skips source inference (details formalize control). */
  registerOverride?: 'colloquial' | 'formal'
}): Promise<TranslateResult> {
  const { from, to, text, stage, wantAlts, fallbackDefinition, registerOverride } = opts

  const dictHit =
    registerOverride === 'formal'
      ? null
      : dictionaryTranslate({
          sourceLang: from,
          targetLang: to,
          source: text,
          wantAlternatives: wantAlts,
        })
  if (dictHit) {
    return withLearnerDefinitions(
      {
        text: dictHit.text,
        definition: to === 'es' ? fallbackDefinition : '',
        alternatives: wantAlts ? dictHit.alternatives : [],
        engine: 'dictionary',
        from,
        to,
        stage,
        meta: {
          dictionaryHit: true,
          scrubbed: false,
          colloquialScore: 8,
          rewritten: false,
          notes: [`dict:${dictHit.entry.id}`, 'es-mx-colloquial'],
        },
      },
      text,
    )
  }

  const client = openaiClient()
  if (!client) {
    const demoPrimary = to === 'es' ? `(demo MX) ${text}` : `(demo) ${text}`
    return withLearnerDefinitions(
      {
        text: demoPrimary,
        definition: to === 'es' ? fallbackDefinition : '',
        alternatives: [],
        engine: 'demo',
        from,
        to,
        stage,
        meta: emptyMeta(['demo', 'es-mx-colloquial']),
      },
      text,
    )
  }

  const engine = env.openaiBaseUrl ? 'openai-compatible' : 'openai'
  const toEs = to === 'es'
  const register = toEs
    ? registerOverride || inferMexicanSpanishRegister(text)
    : 'colloquial'
  const registerNote = register === 'formal' ? 'es-mx-formal' : 'es-mx-colloquial'
  let primary = text
  let alternatives: string[] = []
  let definition = fallbackDefinition

  if (wantAlts && toEs) {
    const system =
      register === 'formal'
        ? [
            'You are a Mexican Spanish interpreter for formal written and spoken situations.',
            'Translate English into POLITE formal Mexican Spanish (clear, respectful; ustedes not vosotros).',
            'Avoid slang; keep Mexican (not Peninsular) vocabulary and spelling.',
            'On the PRIMARY line, ALWAYS use correct orthographic accent marks (tildes) per RAE rules. Alternatives may omit optional styling but must keep required accents.',
            'Do NOT use Chinese characters. Do NOT invent tone numbers.',
            'Return ONLY valid JSON:',
            '{"primary":"<best formal Mexican Spanish>","alternatives":["<other polite variant>", "..."],"definition":"<short English gloss>"}',
            'Prefer 2–3 natural formal variants. No markdown.',
          ].join('\n')
        : [
            'You are a Mexican Spanish interpreter for face-to-face conversation.',
            'Translate English into COLLOQUIAL spoken Mexican Spanish (central Mexico / CDMX style — not Peninsular, not Rioplatense).',
            'Use everyday Mexican wording when natural (órale, pues, qué onda, ahorita, camión, platicar). Prefer ustedes over vosotros.',
            'Do NOT use Castilian vosotros/peninsularisms or Argentine vos.',
            'On the PRIMARY line, ALWAYS use correct orthographic accent marks (tildes) per RAE rules on every word that needs them. Alternatives may be lighter but must keep required accents.',
            'Do NOT use Chinese characters. Do NOT invent tone digits or IPA on the primary line.',
            'Return ONLY valid JSON:',
            '{"primary":"<best colloquial Mexican Spanish>","alternatives":["<other natural Mexican variant>", "..."],"definition":"<short English gloss>"}',
            'Prefer 2–3 natural spoken variants. No markdown.',
          ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: register === 'formal' ? 0.3 : 0.4,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedEs = parseYuePayload(raw, text, false)
    primary = parsedEs.text
    alternatives = parsedEs.alternatives
    if (parsedEs.definition) definition = parsedEs.definition
  } else if (wantAlts && !toEs) {
    const system = [
      'You are a Mexican Spanish interpreter helping Spanish speakers learn English.',
      'Translate colloquial Mexican Spanish into natural conversational English.',
      'Return ONLY valid JSON:',
      '{"primary":"<best English>","alternatives":["<other natural English phrasing>", "..."],"definition":"<short Mexican Spanish gloss of what the English means>"}',
      'Prefer 2–3 natural English variants. No markdown.',
    ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.35,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedEn = parseYuePayload(raw, '', false)
    primary = parsedEn.text
    alternatives = parsedEn.alternatives.filter((a) => a && !hasHan(a))
    if (parsedEn.definition) definition = parsedEn.definition
  } else {
    const system = toEs
      ? register === 'formal'
        ? [
            'You are a Mexican Spanish interpreter for formal situations.',
            'Translate into POLITE formal Mexican Spanish (ustedes; Mexican vocabulary; not Peninsular).',
            'ALWAYS use correct orthographic accent marks (tildes) per RAE rules.',
            'Do NOT use Chinese characters or tone numbers.',
            'Return ONLY valid JSON:',
            '{"translation":"<formal Mexican Spanish>","definition":"<short English gloss>"}',
          ].join('\n')
        : [
            'You are a Mexican Spanish interpreter for face-to-face conversation.',
            'Translate into COLLOQUIAL spoken Mexican Spanish (CDMX / central Mexico — not Peninsular).',
            'ALWAYS use correct orthographic accent marks (tildes) per RAE rules.',
            'Do NOT use Chinese characters or tone numbers.',
            'Return ONLY valid JSON:',
            '{"translation":"<colloquial Mexican Spanish>","definition":"<short English gloss>"}',
          ].join('\n')
      : [
          'You are a Mexican Spanish interpreter.',
          'Translate colloquial Mexican Spanish into natural English for conversation.',
          'Return ONLY valid JSON:',
          '{"translation":"<English>","definition":"<optional short sense note, or empty string>"}',
        ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: toEs && register === 'formal' ? 0.2 : 0.25,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const payload = parsePayload(raw, toEs ? text : '', fallbackDefinition, false)
    primary = payload.text
    definition = toEs ? payload.definition || fallbackDefinition : payload.definition
  }

  if (toEs) {
    const outText = primary && !hasHan(primary) ? primary.trim() : ''
    return withLearnerDefinitions(
      {
        text: outText,
        definition,
        alternatives: wantAlts
          ? alternatives.filter((a) => a && !hasHan(a) && a !== outText)
          : [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(outText ? [registerNote] : [registerNote, 'no-es-output']),
      },
      text,
    )
  }

  // es→en: reject Han / glossary dumps / Spanish echo; fall back to phrase memory when empty.
  const cleanedEn = (primary || '').trim()
  const sourceNorm = cleanedEn
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[¡¿?!.,;:'"“”‘’]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const inputNorm = text
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[¡¿?!.,;:'"“”‘’]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const echoedSource = Boolean(sourceNorm) && sourceNorm === inputNorm
  if (!cleanedEn || looksLikeGlossDump(cleanedEn) || hasHan(cleanedEn) || echoedSource) {
    const rescue = dictionaryTranslate({
      sourceLang: 'es',
      targetLang: 'en',
      source: text,
      wantAlternatives: wantAlts,
    })
    if (rescue?.text) {
      return withLearnerDefinitions(
        {
          text: rescue.text,
          definition: '',
          alternatives: wantAlts ? rescue.alternatives : [],
          engine: 'dictionary',
          from,
          to,
          stage,
          meta: {
            dictionaryHit: true,
            scrubbed: false,
            colloquialScore: 8,
            rewritten: false,
            notes: [`dict:${rescue.entry.id}`, registerNote, 'es-en-rescue'],
          },
        },
        text,
      )
    }
    return withLearnerDefinitions(
      {
        text: '',
        definition: '',
        alternatives: [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(['es-echo-blocked']),
      },
      text,
    )
  }

  return withLearnerDefinitions(
    {
      text: cleanedEn,
      definition,
      alternatives: wantAlts ? alternatives.filter((a) => a && !hasHan(a) && a !== cleanedEn) : [],
      engine,
      from,
      to,
      stage,
      meta: emptyMeta([registerNote]),
    },
    text,
  )
}

/**
 * EN↔Peninsular (Castilian) Spanish — colloquial Madrid street speech.
 * Peer to `es` (Mexican) — never mixes vosotros/vale/tío into `es`, and never
 * mixes órale/qué onda/ustedes-only wording into `eses`. Latin script only;
 * orthographic stress (tilde), not tones.
 */
/** Deterministic colloquial→formal polish when the model is unavailable. */
export function localFormalizePeninsularSpanish(text: string): string {
  const src = text.trim()
  if (!src) return src
  let t = src
    .replace(/\bvale\b/gi, 'de acuerdo')
    .replace(/\btío\b/gi, '')
    .replace(/\btía\b/gi, '')
    .replace(/\bqué\s+guay\b/gi, 'muy bien')
    .replace(/\bguay\b/gi, 'bien')
    .replace(/\bmola\b/gi, 'está bien')
    .replace(/\bflipante\b/gi, 'sorprendente')
    .replace(/\bhostia\b/gi, '')
    .replace(/,?\s*colega(?=[^\p{L}]|$)/giu, '')
    .replace(/,?\s*tronco(?=[^\p{L}]|$)/giu, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([?!¡¿.,;])/g, '$1')
    .trim()
  if (!/usted/i.test(t) && /\b(qué tal|cómo estás)\b/i.test(t)) {
    t = t.replace(/\bqué tal\b/gi, 'cómo está usted').replace(/\bcómo estás\b/gi, 'cómo está usted')
  }
  if (!t || t.toLowerCase() === src.toLowerCase()) {
    // Last resort: a polite greeting that preserves intent of casual “vale, tío”.
    if (/vale|tío|tía|guay|mola|colega|tronco/i.test(src)) return '¿Cómo está usted?'
    return src
  }
  // Preserve leading ¿ / trailing ? when the source had them.
  if (/^¿/.test(src) && !/^¿/.test(t)) t = `¿${t.replace(/^¿\s*/, '')}`
  if (/\?\s*$/.test(src) && !/\?\s*$/.test(t)) t = `${t.replace(/\?\s*$/, '')}?`
  // Capitalize first letter after ¿
  t = t.replace(/^¿([a-záéíóúüñ])/u, (_, c: string) => `¿${c.toUpperCase()}`)
  return t.trim()
}

async function rewritePeninsularSpanishFormal(opts: {
  text: string
  stage: TranslateStage
  wantAlts: boolean
}): Promise<TranslateResult> {
  const { text, stage, wantAlts } = opts
  const client = openaiClient()
  const engine = env.openaiBaseUrl ? 'openai-compatible' : 'openai'

  if (!client) {
    // Offline / no key: deterministic polish so Details formalize still works.
    const formal = localFormalizePeninsularSpanish(text)
    return {
      text: formal,
      definition: '',
      alternatives: formal !== text ? [text] : [],
      engine: 'demo',
      from: 'eses',
      to: 'eses',
      stage,
      meta: emptyMeta(['demo', 'es-es-formal-rewrite']),
    }
  }

  const system = [
    'You rewrite colloquial Peninsular (Spain) Spanish into POLITE formal Peninsular Spanish.',
    'Keep the same meaning. Prefer usted / ustedes for formality. Avoid slang (vale, tío, tía, guay, mola, colega, tronco, hostia).',
    'Peninsular vocabulary and grammar (vosotros is fine in genuinely plural informal contexts, but formal register should prefer ustedes). Keep required orthographic accents (tildes).',
    'Do NOT use Mexicanisms (órale, qué onda, ahorita, no manches, güey). Do NOT use Chinese characters. Do NOT invent tone numbers.',
    'Return ONLY valid JSON:',
    wantAlts
      ? '{"primary":"<best formal Peninsular Spanish>","alternatives":["<other polite variant>", "..."],"definition":"<short English gloss>"}'
      : '{"translation":"<formal Peninsular Spanish>","definition":"<short English gloss>"}',
  ].join('\n')

  const completion = await createTranslateCompletion(client, text, {
    model: env.openaiModel,
    temperature: 0.25,
    max_tokens: 400,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: text },
    ],
    ...(wantAlts ? { response_format: { type: 'json_object' as const } } : {}),
    ...llmChatExtras(),
  })
  const raw = completion.choices[0]?.message?.content?.trim() || ''
  let primary = ''
  let alternatives: string[] = []
  let definition = ''
  if (wantAlts) {
    const parsed = parseYuePayload(raw, text, false)
    primary = parsed.text
    alternatives = parsed.alternatives
    definition = parsed.definition || ''
  } else {
    const payload = parsePayload(raw, text, '', false)
    primary = payload.text
    definition = payload.definition || ''
  }
  const outText = primary && !hasHan(primary) ? primary.trim() : ''
  return {
    text: outText || text,
    definition,
    alternatives: wantAlts
      ? alternatives.filter((a) => a && !hasHan(a) && a !== outText).slice(0, 3)
      : [],
    engine,
    from: 'eses',
    to: 'eses',
    stage,
    meta: emptyMeta(outText ? ['es-es-formal-rewrite'] : ['es-es-formal-rewrite', 'no-eses-output']),
  }
}

/**
 * EN↔Peninsular (Castilian) Spanish — colloquial Madrid street speech.
 * Not Mexican default. Latin script only; orthographic stress (tilde), not tones.
 */
async function translatePeninsularSpanish(opts: {
  from: TranslateLang
  to: TranslateLang
  text: string
  stage: TranslateStage
  wantAlts: boolean
  fallbackDefinition: string
  /** When set, skips source inference (details formalize control). */
  registerOverride?: 'colloquial' | 'formal'
}): Promise<TranslateResult> {
  const { from, to, text, stage, wantAlts, fallbackDefinition, registerOverride } = opts

  const dictHit =
    registerOverride === 'formal'
      ? null
      : dictionaryTranslate({
          sourceLang: from,
          targetLang: to,
          source: text,
          wantAlternatives: wantAlts,
        })
  if (dictHit) {
    return withLearnerDefinitions(
      {
        text: dictHit.text,
        definition: to === 'eses' ? fallbackDefinition : '',
        alternatives: wantAlts ? dictHit.alternatives : [],
        engine: 'dictionary',
        from,
        to,
        stage,
        meta: {
          dictionaryHit: true,
          scrubbed: false,
          colloquialScore: 8,
          rewritten: false,
          notes: [`dict:${dictHit.entry.id}`, 'es-es-colloquial'],
        },
      },
      text,
    )
  }

  const client = openaiClient()
  if (!client) {
    const demoPrimary = to === 'eses' ? `(demo ES) ${text}` : `(demo) ${text}`
    return withLearnerDefinitions(
      {
        text: demoPrimary,
        definition: to === 'eses' ? fallbackDefinition : '',
        alternatives: [],
        engine: 'demo',
        from,
        to,
        stage,
        meta: emptyMeta(['demo', 'es-es-colloquial']),
      },
      text,
    )
  }

  const engine = env.openaiBaseUrl ? 'openai-compatible' : 'openai'
  const toEses = to === 'eses'
  const register = toEses
    ? registerOverride || inferPeninsularSpanishRegister(text)
    : 'colloquial'
  const registerNote = register === 'formal' ? 'es-es-formal' : 'es-es-colloquial'
  let primary = text
  let alternatives: string[] = []
  let definition = fallbackDefinition

  if (wantAlts && toEses) {
    const system =
      register === 'formal'
        ? [
            'You are a Peninsular (Spain) Spanish interpreter for formal written and spoken situations.',
            'Translate English into POLITE formal Peninsular Spanish (clear, respectful; ustedes for formality).',
            'Avoid slang; keep Peninsular (not Mexican) vocabulary and spelling.',
            'On the PRIMARY line, ALWAYS use correct orthographic accent marks (tildes) per RAE rules. Alternatives may omit optional styling but must keep required accents.',
            'Do NOT use Mexicanisms (órale, qué onda, ahorita, güey). Do NOT use Chinese characters. Do NOT invent tone numbers.',
            'Return ONLY valid JSON:',
            '{"primary":"<best formal Peninsular Spanish>","alternatives":["<other polite variant>", "..."],"definition":"<short English gloss>"}',
            'Prefer 2–3 natural formal variants. No markdown.',
          ].join('\n')
        : [
            'You are a Peninsular (Spain) Spanish interpreter for face-to-face conversation.',
            'Translate English into COLLOQUIAL spoken Peninsular Spanish (Madrid style — not Mexican, not Rioplatense).',
            'Use everyday Peninsular wording when natural (vale, tío/tía, guay, mola, currar, flipar, colega, tronco). Use vosotros for plural “you” among peers when natural.',
            'Use present perfect (pretérito perfecto compuesto: “he hecho”, “ha llegado”) for recent past, as is natural in Spain.',
            'Do NOT use Mexicanisms (órale, qué onda, ahorita, no manches, güey, computadora, celular, camión for bus). Do NOT use Argentine vos.',
            'On the PRIMARY line, ALWAYS use correct orthographic accent marks (tildes) per RAE rules on every word that needs them. Alternatives may be lighter but must keep required accents.',
            'Do NOT use Chinese characters. Do NOT invent tone digits or IPA on the primary line.',
            'Return ONLY valid JSON:',
            '{"primary":"<best colloquial Peninsular Spanish>","alternatives":["<other natural Peninsular variant>", "..."],"definition":"<short English gloss>"}',
            'Prefer 2–3 natural spoken variants. No markdown.',
          ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: register === 'formal' ? 0.3 : 0.4,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedEses = parseYuePayload(raw, text, false)
    primary = parsedEses.text
    alternatives = parsedEses.alternatives
    if (parsedEses.definition) definition = parsedEses.definition
  } else if (wantAlts && !toEses) {
    const system = [
      'You are a Peninsular (Spain) Spanish interpreter helping Spanish speakers learn English.',
      'Translate colloquial Peninsular Spanish into natural conversational English.',
      'Return ONLY valid JSON:',
      '{"primary":"<best English>","alternatives":["<other natural English phrasing>", "..."],"definition":"<short Peninsular Spanish gloss of what the English means>"}',
      'Prefer 2–3 natural English variants. No markdown.',
    ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.35,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedEn = parseYuePayload(raw, '', false)
    primary = parsedEn.text
    alternatives = parsedEn.alternatives.filter((a) => a && !hasHan(a))
    if (parsedEn.definition) definition = parsedEn.definition
  } else {
    const system = toEses
      ? register === 'formal'
        ? [
            'You are a Peninsular (Spain) Spanish interpreter for formal situations.',
            'Translate into POLITE formal Peninsular Spanish (ustedes; Peninsular vocabulary; not Mexican).',
            'ALWAYS use correct orthographic accent marks (tildes) per RAE rules.',
            'Do NOT use Chinese characters or tone numbers.',
            'Return ONLY valid JSON:',
            '{"translation":"<formal Peninsular Spanish>","definition":"<short English gloss>"}',
          ].join('\n')
        : [
            'You are a Peninsular (Spain) Spanish interpreter for face-to-face conversation.',
            'Translate into COLLOQUIAL spoken Peninsular Spanish (Madrid — not Mexican).',
            'ALWAYS use correct orthographic accent marks (tildes) per RAE rules.',
            'Do NOT use Chinese characters or tone numbers.',
            'Return ONLY valid JSON:',
            '{"translation":"<colloquial Peninsular Spanish>","definition":"<short English gloss>"}',
          ].join('\n')
      : [
          'You are a Peninsular (Spain) Spanish interpreter.',
          'Translate colloquial Peninsular Spanish into natural English for conversation.',
          'Return ONLY valid JSON:',
          '{"translation":"<English>","definition":"<optional short sense note, or empty string>"}',
        ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: toEses && register === 'formal' ? 0.2 : 0.25,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const payload = parsePayload(raw, toEses ? text : '', fallbackDefinition, false)
    primary = payload.text
    definition = toEses ? payload.definition || fallbackDefinition : payload.definition
  }

  if (toEses) {
    const outText = primary && !hasHan(primary) ? primary.trim() : ''
    return withLearnerDefinitions(
      {
        text: outText,
        definition,
        alternatives: wantAlts
          ? alternatives.filter((a) => a && !hasHan(a) && a !== outText)
          : [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(outText ? [registerNote] : [registerNote, 'no-eses-output']),
      },
      text,
    )
  }

  // eses→en: reject Han / glossary dumps / Spanish echo; fall back to phrase memory when empty.
  const cleanedEn = (primary || '').trim()
  const sourceNorm = cleanedEn
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[¡¿?!.,;:'"“”‘’]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const inputNorm = text
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[¡¿?!.,;:'"“”‘’]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const echoedSource = Boolean(sourceNorm) && sourceNorm === inputNorm
  if (!cleanedEn || looksLikeGlossDump(cleanedEn) || hasHan(cleanedEn) || echoedSource) {
    const rescue = dictionaryTranslate({
      sourceLang: 'eses',
      targetLang: 'en',
      source: text,
      wantAlternatives: wantAlts,
    })
    if (rescue?.text) {
      return withLearnerDefinitions(
        {
          text: rescue.text,
          definition: '',
          alternatives: wantAlts ? rescue.alternatives : [],
          engine: 'dictionary',
          from,
          to,
          stage,
          meta: {
            dictionaryHit: true,
            scrubbed: false,
            colloquialScore: 8,
            rewritten: false,
            notes: [`dict:${rescue.entry.id}`, registerNote, 'es-es-en-rescue'],
          },
        },
        text,
      )
    }
    return withLearnerDefinitions(
      {
        text: '',
        definition: '',
        alternatives: [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(['eses-echo-blocked']),
      },
      text,
    )
  }

  return withLearnerDefinitions(
    {
      text: cleanedEn,
      definition,
      alternatives: wantAlts ? alternatives.filter((a) => a && !hasHan(a) && a !== cleanedEn) : [],
      engine,
      from,
      to,
      stage,
      meta: emptyMeta([registerNote]),
    },
    text,
  )
}

/**
 * EN↔Vietnamese — colloquial everyday Vietnamese (Southern-friendly), full Quốc ngữ diacritics.
 * Latin script only; tone marks are orthographic (never invent ASCII tone digits).
 */
async function translateVietnamese(opts: {
  from: TranslateLang
  to: TranslateLang
  text: string
  stage: TranslateStage
  wantAlts: boolean
  fallbackDefinition: string
}): Promise<TranslateResult> {
  const { from, to, text, stage, wantAlts, fallbackDefinition } = opts

  const dictHit = dictionaryTranslate({
    sourceLang: from,
    targetLang: to,
    source: text,
    wantAlternatives: wantAlts,
  })
  if (dictHit) {
    return withLearnerDefinitions(
      {
        text: dictHit.text,
        definition: to === 'vi' ? fallbackDefinition : '',
        alternatives: wantAlts ? dictHit.alternatives : [],
        engine: 'dictionary',
        from,
        to,
        stage,
        meta: {
          dictionaryHit: true,
          scrubbed: false,
          colloquialScore: 8,
          rewritten: false,
          notes: [`dict:${dictHit.entry.id}`, 'vi-colloquial'],
        },
      },
      text,
    )
  }

  const client = openaiClient()
  if (!client) {
    const demoPrimary = to === 'vi' ? `(demo VI) ${text}` : `(demo) ${text}`
    return withLearnerDefinitions(
      {
        text: demoPrimary,
        definition: to === 'vi' ? fallbackDefinition : '',
        alternatives: [],
        engine: 'demo',
        from,
        to,
        stage,
        meta: emptyMeta(['demo', 'vi-colloquial']),
      },
      text,
    )
  }

  const engine = env.openaiBaseUrl ? 'openai-compatible' : 'openai'
  const toVi = to === 'vi'
  const register = toVi ? inferVietnameseRegister(text) : 'colloquial'
  const registerNote = register === 'formal' ? 'vi-formal' : 'vi-colloquial'
  let primary = text
  let alternatives: string[] = []
  let definition = fallbackDefinition

  if (wantAlts && toVi) {
    const system =
      register === 'formal'
        ? [
            'You are a Vietnamese interpreter for formal written and spoken situations.',
            'Translate English into POLITE formal Vietnamese (complete sentences, respectful pronouns).',
            'Avoid slang; keep wording clear and respectful.',
            'On the PRIMARY line, ALWAYS write full Quốc ngữ with complete diacritics (tone marks + vowel-quality marks) on every word that needs them. Alternatives must also keep required diacritics.',
            'Do NOT use Chinese characters, Chao tone letters, IPA, or invented ASCII tone digits (no "ma2"-style spellings).',
            'Return ONLY valid JSON:',
            '{"primary":"<best formal Vietnamese>","alternatives":["<other polite variant>", "..."],"definition":"<short English gloss>"}',
            'Prefer 2–3 natural formal variants. No markdown.',
          ].join('\n')
        : [
            'You are a Vietnamese interpreter for face-to-face conversation.',
            'Translate English into COLLOQUIAL spoken Vietnamese (everyday conversational — Southern-friendly wording is fine, e.g. dạ, ha, nè, hén — but keep it broadly natural for any Vietnamese speaker).',
            'Do NOT use stiff textbook / formal written Vietnamese.',
            'On the PRIMARY line, ALWAYS write full Quốc ngữ with complete diacritics (tone marks + vowel-quality marks) on every word that needs them. Alternatives must also keep required diacritics.',
            'Do NOT use Chinese characters, Chao tone letters, IPA, or invented ASCII tone digits (no "ma2"-style spellings).',
            'Return ONLY valid JSON:',
            '{"primary":"<best colloquial Vietnamese>","alternatives":["<other natural variant>", "..."],"definition":"<short English gloss>"}',
            'Prefer 2–3 natural spoken variants. No markdown.',
          ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: register === 'formal' ? 0.3 : 0.4,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedVi = parseYuePayload(raw, text, false)
    primary = parsedVi.text
    alternatives = parsedVi.alternatives
    if (parsedVi.definition) definition = parsedVi.definition
  } else if (wantAlts && !toVi) {
    const system = [
      'You are a Vietnamese interpreter helping Vietnamese speakers learn English.',
      'Translate colloquial Vietnamese into natural conversational English.',
      'Return ONLY valid JSON:',
      '{"primary":"<best English>","alternatives":["<other natural English phrasing>", "..."],"definition":"<short Vietnamese gloss of what the English means>"}',
      'Prefer 2–3 natural English variants. No markdown.',
    ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.35,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedEn = parseYuePayload(raw, '', false)
    primary = parsedEn.text
    alternatives = parsedEn.alternatives.filter((a) => a && !hasHan(a))
    if (parsedEn.definition) definition = parsedEn.definition
  } else {
    const system = toVi
      ? register === 'formal'
        ? [
            'You are a Vietnamese interpreter for formal situations.',
            'Translate into POLITE formal Vietnamese (complete sentences, respectful pronouns).',
            'ALWAYS write full Quốc ngữ with complete diacritics (tone + vowel-quality marks).',
            'Do NOT use Chinese characters, Chao tone letters, IPA, or invented ASCII tone digits.',
            'Return ONLY valid JSON:',
            '{"translation":"<formal Vietnamese>","definition":"<short English gloss>"}',
          ].join('\n')
        : [
            'You are a Vietnamese interpreter for face-to-face conversation.',
            'Translate into COLLOQUIAL spoken Vietnamese (everyday conversational, Southern-friendly wording OK).',
            'ALWAYS write full Quốc ngữ with complete diacritics (tone + vowel-quality marks).',
            'Do NOT use Chinese characters, Chao tone letters, IPA, or invented ASCII tone digits.',
            'Return ONLY valid JSON:',
            '{"translation":"<colloquial Vietnamese>","definition":"<short English gloss>"}',
          ].join('\n')
      : [
          'You are a Vietnamese interpreter.',
          'Translate colloquial Vietnamese into natural English for conversation.',
          'Return ONLY valid JSON:',
          '{"translation":"<English>","definition":"<optional short sense note, or empty string>"}',
        ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: toVi && register === 'formal' ? 0.2 : 0.25,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const payload = parsePayload(raw, toVi ? text : '', fallbackDefinition, false)
    primary = payload.text
    definition = toVi ? payload.definition || fallbackDefinition : payload.definition
  }

  if (toVi) {
    const outText = primary && !hasHan(primary) ? primary.trim() : ''
    return withLearnerDefinitions(
      {
        text: outText,
        definition,
        alternatives: wantAlts
          ? alternatives.filter((a) => a && !hasHan(a) && a !== outText)
          : [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(outText ? [registerNote] : [registerNote, 'no-vi-output']),
      },
      text,
    )
  }

  if (looksLikeGlossDump(primary) || hasHan(primary)) {
    return withLearnerDefinitions(
      {
        text: '',
        definition: '',
        alternatives: [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(['vi-echo-blocked']),
      },
      text,
    )
  }

  return withLearnerDefinitions(
    {
      text: primary,
      definition,
      alternatives: wantAlts ? alternatives.filter((a) => a && !hasHan(a) && a !== primary) : [],
      engine,
      from,
      to,
      stage,
      meta: emptyMeta([registerNote]),
    },
    text,
  )
}

/**
 * EN↔Thai — colloquial Central Thai (Bangkok), native Thai script only.
 * Never Chinese characters, never RTGS, never invented tone digits — the
 * client derives tone readings from the script (`thaiTones.ts`).
 */
async function translateThai(opts: {
  from: TranslateLang
  to: TranslateLang
  text: string
  stage: TranslateStage
  wantAlts: boolean
  fallbackDefinition: string
}): Promise<TranslateResult> {
  const { from, to, text, stage, wantAlts, fallbackDefinition } = opts

  const dictHit = dictionaryTranslate({
    sourceLang: from,
    targetLang: to,
    source: text,
    wantAlternatives: wantAlts,
  })
  if (dictHit) {
    return withLearnerDefinitions(
      {
        text: dictHit.text,
        definition: to === 'th' ? fallbackDefinition : '',
        alternatives: wantAlts ? dictHit.alternatives : [],
        engine: 'dictionary',
        from,
        to,
        stage,
        meta: {
          dictionaryHit: true,
          scrubbed: false,
          colloquialScore: 8,
          rewritten: false,
          notes: [`dict:${dictHit.entry.id}`, 'th-colloquial'],
        },
      },
      text,
    )
  }

  const client = openaiClient()
  if (!client) {
    const demoPrimary = to === 'th' ? `(demo TH) ${text}` : `(demo) ${text}`
    return withLearnerDefinitions(
      {
        text: demoPrimary,
        definition: to === 'th' ? fallbackDefinition : '',
        alternatives: [],
        engine: 'demo',
        from,
        to,
        stage,
        meta: emptyMeta(['demo', 'th-colloquial']),
      },
      text,
    )
  }

  const engine = env.openaiBaseUrl ? 'openai-compatible' : 'openai'
  const toTh = to === 'th'
  const register = toTh ? inferThaiRegister(text) : 'colloquial'
  const registerNote = register === 'formal' ? 'th-formal' : 'th-colloquial'
  let primary = text
  let alternatives: string[] = []
  let definition = fallbackDefinition

  if (wantAlts && toTh) {
    const system =
      register === 'formal'
        ? [
            'You are a Central Thai interpreter for formal written and spoken situations.',
            'Translate English into POLITE formal Central Thai (complete sentences, respectful particles).',
            'Avoid slang; keep wording clear and respectful.',
            'Write ONLY in native Thai script (Unicode Thai block). Never Chinese characters, never RTGS romanization, never invented ASCII tone digits.',
            'Return ONLY valid JSON:',
            '{"primary":"<best formal Thai>","alternatives":["<other polite variant>", "..."],"definition":"<short English gloss>"}',
            'Prefer 2–3 natural formal variants. No markdown.',
          ].join('\n')
        : [
            'You are a Central Thai interpreter for face-to-face conversation.',
            'Translate English into COLLOQUIAL spoken Central Thai (everyday Bangkok-natural conversational particles like ครับ/ค่ะ/นะ are fine).',
            'Do NOT use stiff textbook / formal written Thai.',
            'Write ONLY in native Thai script (Unicode Thai block). Never Chinese characters, never RTGS romanization, never invented ASCII tone digits.',
            'Return ONLY valid JSON:',
            '{"primary":"<best colloquial Thai>","alternatives":["<other natural variant>", "..."],"definition":"<short English gloss>"}',
            'Prefer 2–3 natural spoken variants. No markdown.',
          ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: register === 'formal' ? 0.3 : 0.4,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedTh = parseYuePayload(raw, text, false)
    primary = parsedTh.text
    alternatives = parsedTh.alternatives
    if (parsedTh.definition) definition = parsedTh.definition
  } else if (wantAlts && !toTh) {
    const system = [
      'You are a Central Thai interpreter helping Thai speakers learn English.',
      'Translate colloquial Thai into natural conversational English.',
      'Return ONLY valid JSON:',
      '{"primary":"<best English>","alternatives":["<other natural English phrasing>", "..."],"definition":"<short Thai gloss of what the English means>"}',
      'Prefer 2–3 natural English variants. No markdown.',
    ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.35,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedEn = parseYuePayload(raw, '', false)
    primary = parsedEn.text
    alternatives = parsedEn.alternatives.filter((a) => a && !hasHan(a))
    if (parsedEn.definition) definition = parsedEn.definition
  } else {
    const system = toTh
      ? register === 'formal'
        ? [
            'You are a Central Thai interpreter for formal situations.',
            'Translate into POLITE formal Central Thai (complete sentences, respectful particles).',
            'Write ONLY in native Thai script. Never Chinese characters, never RTGS romanization, never invented ASCII tone digits.',
            'Return ONLY valid JSON:',
            '{"translation":"<formal Thai>","definition":"<short English gloss>"}',
          ].join('\n')
        : [
            'You are a Central Thai interpreter for face-to-face conversation.',
            'Translate into COLLOQUIAL spoken Central Thai (everyday Bangkok-natural, particles OK).',
            'Write ONLY in native Thai script. Never Chinese characters, never RTGS romanization, never invented ASCII tone digits.',
            'Return ONLY valid JSON:',
            '{"translation":"<colloquial Thai>","definition":"<short English gloss>"}',
          ].join('\n')
      : [
          'You are a Central Thai interpreter.',
          'Translate colloquial Thai into natural English for conversation.',
          'Return ONLY valid JSON:',
          '{"translation":"<English>","definition":"<optional short sense note, or empty string>"}',
        ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: toTh && register === 'formal' ? 0.2 : 0.25,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const payload = parsePayload(raw, toTh ? text : '', fallbackDefinition, false)
    primary = payload.text
    definition = toTh ? payload.definition || fallbackDefinition : payload.definition
  }

  if (toTh) {
    const hasThaiScript = /[\u0E00-\u0E7F]/.test(primary)
    const outText = primary && !hasHan(primary) && hasThaiScript ? primary.trim() : ''
    return withLearnerDefinitions(
      {
        text: outText,
        definition,
        alternatives: wantAlts
          ? alternatives.filter((a) => a && !hasHan(a) && a !== outText)
          : [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(outText ? [registerNote] : [registerNote, 'no-th-output']),
      },
      text,
    )
  }

  if (looksLikeGlossDump(primary) || hasHan(primary)) {
    return withLearnerDefinitions(
      {
        text: '',
        definition: '',
        alternatives: [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(['th-echo-blocked']),
      },
      text,
    )
  }

  return withLearnerDefinitions(
    {
      text: primary,
      definition,
      alternatives: wantAlts ? alternatives.filter((a) => a && !hasHan(a) && a !== primary) : [],
      engine,
      from,
      to,
      stage,
      meta: emptyMeta([registerNote]),
    },
    text,
  )
}

/**
 * EN↔Lao — colloquial Vientiane Lao, native Lao script only.
 * Never Chinese characters, never a toneless romanization, never invented
 * tone digits — the client derives tone readings from the script (`laoTones.ts`).
 */
async function translateLao(opts: {
  from: TranslateLang
  to: TranslateLang
  text: string
  stage: TranslateStage
  wantAlts: boolean
  fallbackDefinition: string
}): Promise<TranslateResult> {
  const { from, to, text, stage, wantAlts, fallbackDefinition } = opts

  const dictHit = dictionaryTranslate({
    sourceLang: from,
    targetLang: to,
    source: text,
    wantAlternatives: wantAlts,
  })
  if (dictHit) {
    return withLearnerDefinitions(
      {
        text: dictHit.text,
        definition: to === 'lo' ? fallbackDefinition : '',
        alternatives: wantAlts ? dictHit.alternatives : [],
        engine: 'dictionary',
        from,
        to,
        stage,
        meta: {
          dictionaryHit: true,
          scrubbed: false,
          colloquialScore: 8,
          rewritten: false,
          notes: [`dict:${dictHit.entry.id}`, 'lo-colloquial'],
        },
      },
      text,
    )
  }

  const client = openaiClient()
  if (!client) {
    const demoPrimary = to === 'lo' ? `(demo LO) ${text}` : `(demo) ${text}`
    return withLearnerDefinitions(
      {
        text: demoPrimary,
        definition: to === 'lo' ? fallbackDefinition : '',
        alternatives: [],
        engine: 'demo',
        from,
        to,
        stage,
        meta: emptyMeta(['demo', 'lo-colloquial']),
      },
      text,
    )
  }

  const engine = env.openaiBaseUrl ? 'openai-compatible' : 'openai'
  const toLo = to === 'lo'
  const register = toLo ? inferLaoRegister(text) : 'colloquial'
  const registerNote = register === 'formal' ? 'lo-formal' : 'lo-colloquial'
  let primary = text
  let alternatives: string[] = []
  let definition = fallbackDefinition

  if (wantAlts && toLo) {
    const system =
      register === 'formal'
        ? [
            'You are a Vientiane Lao interpreter for formal written and spoken situations.',
            'Translate English into POLITE formal Vientiane Lao (complete sentences, respectful particles).',
            'Avoid slang; keep wording clear and respectful.',
            'Write ONLY in native Lao script (Unicode Lao block). Never Chinese characters, never a toneless romanization, never invented ASCII tone digits.',
            'Return ONLY valid JSON:',
            '{"primary":"<best formal Lao>","alternatives":["<other polite variant>", "..."],"definition":"<short English gloss>"}',
            'Prefer 2–3 natural formal variants. No markdown.',
          ].join('\n')
        : [
            'You are a Vientiane Lao interpreter for face-to-face conversation.',
            'Translate English into COLLOQUIAL spoken Vientiane Lao (everyday conversational particles are fine).',
            'Do NOT use stiff textbook / formal written Lao.',
            'Write ONLY in native Lao script (Unicode Lao block). Never Chinese characters, never a toneless romanization, never invented ASCII tone digits.',
            'Return ONLY valid JSON:',
            '{"primary":"<best colloquial Lao>","alternatives":["<other natural variant>", "..."],"definition":"<short English gloss>"}',
            'Prefer 2–3 natural spoken variants. No markdown.',
          ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: register === 'formal' ? 0.3 : 0.4,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedLo = parseYuePayload(raw, text, false)
    primary = parsedLo.text
    alternatives = parsedLo.alternatives
    if (parsedLo.definition) definition = parsedLo.definition
  } else if (wantAlts && !toLo) {
    const system = [
      'You are a Vientiane Lao interpreter helping Lao speakers learn English.',
      'Translate colloquial Lao into natural conversational English.',
      'Return ONLY valid JSON:',
      '{"primary":"<best English>","alternatives":["<other natural English phrasing>", "..."],"definition":"<short Lao gloss of what the English means>"}',
      'Prefer 2–3 natural English variants. No markdown.',
    ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.35,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedEn = parseYuePayload(raw, '', false)
    primary = parsedEn.text
    alternatives = parsedEn.alternatives.filter((a) => a && !hasHan(a))
    if (parsedEn.definition) definition = parsedEn.definition
  } else {
    const system = toLo
      ? register === 'formal'
        ? [
            'You are a Vientiane Lao interpreter for formal situations.',
            'Translate into POLITE formal Vientiane Lao (complete sentences, respectful particles).',
            'Write ONLY in native Lao script. Never Chinese characters, never a toneless romanization, never invented ASCII tone digits.',
            'Return ONLY valid JSON:',
            '{"translation":"<formal Lao>","definition":"<short English gloss>"}',
          ].join('\n')
        : [
            'You are a Vientiane Lao interpreter for face-to-face conversation.',
            'Translate into COLLOQUIAL spoken Vientiane Lao (everyday conversational, particles OK).',
            'Write ONLY in native Lao script. Never Chinese characters, never a toneless romanization, never invented ASCII tone digits.',
            'Return ONLY valid JSON:',
            '{"translation":"<colloquial Lao>","definition":"<short English gloss>"}',
          ].join('\n')
      : [
          'You are a Vientiane Lao interpreter.',
          'Translate colloquial Lao into natural English for conversation.',
          'Return ONLY valid JSON:',
          '{"translation":"<English>","definition":"<optional short sense note, or empty string>"}',
        ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: toLo && register === 'formal' ? 0.2 : 0.25,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const payload = parsePayload(raw, toLo ? text : '', fallbackDefinition, false)
    primary = payload.text
    definition = toLo ? payload.definition || fallbackDefinition : payload.definition
  }

  if (toLo) {
    const hasLaoScript = /[\u0E80-\u0EFF]/.test(primary)
    const outText = primary && !hasHan(primary) && hasLaoScript ? primary.trim() : ''
    return withLearnerDefinitions(
      {
        text: outText,
        definition,
        alternatives: wantAlts
          ? alternatives.filter((a) => a && !hasHan(a) && a !== outText)
          : [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(outText ? [registerNote] : [registerNote, 'no-lo-output']),
      },
      text,
    )
  }

  if (looksLikeGlossDump(primary) || hasHan(primary)) {
    return withLearnerDefinitions(
      {
        text: '',
        definition: '',
        alternatives: [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(['lo-echo-blocked']),
      },
      text,
    )
  }

  return withLearnerDefinitions(
    {
      text: primary,
      definition,
      alternatives: wantAlts ? alternatives.filter((a) => a && !hasHan(a) && a !== primary) : [],
      engine,
      from,
      to,
      stage,
      meta: emptyMeta([registerNote]),
    },
    text,
  )
}

async function translateKorean(opts: {
  from: TranslateLang
  to: TranslateLang
  text: string
  stage: TranslateStage
  wantAlts: boolean
  fallbackDefinition: string
}): Promise<TranslateResult> {
  const { from, to, text, stage, wantAlts, fallbackDefinition } = opts

  const dictHit = dictionaryTranslate({
    sourceLang: from,
    targetLang: to,
    source: text,
    wantAlternatives: wantAlts,
  })
  if (dictHit) {
    return withLearnerDefinitions(
      {
        text: dictHit.text,
        definition: to === 'ko' ? fallbackDefinition : '',
        alternatives: wantAlts ? dictHit.alternatives : [],
        engine: 'dictionary',
        from,
        to,
        stage,
        meta: {
          dictionaryHit: true,
          scrubbed: false,
          colloquialScore: 8,
          rewritten: false,
          notes: [`dict:${dictHit.entry.id}`, 'ko-colloquial'],
        },
      },
      text,
    )
  }

  const client = openaiClient()
  if (!client) {
    const demoPrimary = to === 'ko' ? `(demo KO) ${text}` : `(demo) ${text}`
    return withLearnerDefinitions(
      {
        text: demoPrimary,
        definition: to === 'ko' ? fallbackDefinition : '',
        alternatives: [],
        engine: 'demo',
        from,
        to,
        stage,
        meta: emptyMeta(['demo', 'ko-colloquial']),
      },
      text,
    )
  }

  const engine = env.openaiBaseUrl ? 'openai-compatible' : 'openai'
  const toKo = to === 'ko'
  const register = toKo ? inferKoreanRegister(text) : 'colloquial'
  const registerNote = register === 'formal' ? 'ko-formal' : 'ko-colloquial'
  let primary = text
  let alternatives: string[] = []
  let definition = fallbackDefinition

  if (wantAlts && toKo) {
    const system =
      register === 'formal'
        ? [
            'You are a Seoul Korean interpreter for formal written and spoken situations.',
            'Translate English into POLITE formal Seoul Korean (complete sentences, respectful particles).',
            'Avoid slang; keep wording clear and respectful.',
            'Write ONLY in native Hangul (Hangul syllables). Never Chinese characters, never a Revised Romanization (RR), never invented ASCII tone digits.',
            'Return ONLY valid JSON:',
            '{"primary":"<best formal Korean>","alternatives":["<other polite variant>", "..."],"definition":"<short English gloss>"}',
            'Prefer 2–3 natural formal variants. No markdown.',
          ].join('\n')
        : [
            'You are a Seoul Korean interpreter for face-to-face conversation.',
            'Translate English into COLLOQUIAL spoken Seoul Korean (everyday 해요체 is fine).',
            'Do NOT use stiff textbook / formal written Korean (합니다체) unless the source is formal.',
            'Write ONLY in native Hangul (Hangul syllables). Never Chinese characters, never a Revised Romanization (RR), never invented ASCII tone digits.',
            'Return ONLY valid JSON:',
            '{"primary":"<best colloquial Korean>","alternatives":["<other natural variant>", "..."],"definition":"<short English gloss>"}',
            'Prefer 2–3 natural spoken variants. No markdown.',
          ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: register === 'formal' ? 0.3 : 0.4,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedKo = parseYuePayload(raw, text, false)
    primary = parsedKo.text
    alternatives = parsedKo.alternatives
    if (parsedKo.definition) definition = parsedKo.definition
  } else if (wantAlts && !toKo) {
    const system = [
      'You are a Seoul Korean interpreter helping Korean speakers learn English.',
      'Translate colloquial Korean into natural conversational English.',
      'Return ONLY valid JSON:',
      '{"primary":"<best English>","alternatives":["<other natural English phrasing>", "..."],"definition":"<short Korean gloss of what the English means>"}',
      'Prefer 2–3 natural English variants. No markdown.',
    ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.35,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedEn = parseYuePayload(raw, '', false)
    primary = parsedEn.text
    alternatives = parsedEn.alternatives.filter((a) => a && !hasHan(a))
    if (parsedEn.definition) definition = parsedEn.definition
  } else {
    const system = toKo
      ? register === 'formal'
        ? [
            'You are a Seoul Korean interpreter for formal situations.',
            'Translate into POLITE formal Seoul Korean (complete sentences, respectful particles).',
            'Write ONLY in native Hangul. Never Chinese characters, never a Revised Romanization (RR), never invented ASCII tone digits.',
            'Return ONLY valid JSON:',
            '{"translation":"<formal Korean>","definition":"<short English gloss>"}',
          ].join('\n')
        : [
            'You are a Seoul Korean interpreter for face-to-face conversation.',
            'Translate into COLLOQUIAL spoken Seoul Korean (everyday conversational, particles OK).',
            'Write ONLY in native Hangul. Never Chinese characters, never a Revised Romanization (RR), never invented ASCII tone digits.',
            'Return ONLY valid JSON:',
            '{"translation":"<colloquial Korean>","definition":"<short English gloss>"}',
          ].join('\n')
      : [
          'You are a Seoul Korean interpreter.',
          'Translate colloquial Korean into natural English for conversation.',
          'Return ONLY valid JSON:',
          '{"translation":"<English>","definition":"<optional short sense note, or empty string>"}',
        ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: toKo && register === 'formal' ? 0.2 : 0.25,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const payload = parsePayload(raw, toKo ? text : '', fallbackDefinition, false)
    primary = payload.text
    definition = toKo ? payload.definition || fallbackDefinition : payload.definition
  }

  if (toKo) {
    const hasHangul = /[\uAC00-\uD7A3]/.test(primary)
    const outText = primary && !hasHan(primary) && hasHangul ? primary.trim() : ''
    return withLearnerDefinitions(
      {
        text: outText,
        definition,
        alternatives: wantAlts
          ? alternatives.filter((a) => a && !hasHan(a) && a !== outText)
          : [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(outText ? [registerNote] : [registerNote, 'no-ko-output']),
      },
      text,
    )
  }

  if (looksLikeGlossDump(primary) || hasHan(primary)) {
    return withLearnerDefinitions(
      {
        text: '',
        definition: '',
        alternatives: [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(['ko-echo-blocked']),
      },
      text,
    )
  }

  return withLearnerDefinitions(
    {
      text: primary,
      definition,
      alternatives: wantAlts ? alternatives.filter((a) => a && !hasHan(a) && a !== primary) : [],
      engine,
      from,
      to,
      stage,
      meta: emptyMeta([registerNote]),
    },
    text,
  )
}

async function translateJapanese(opts: {
  from: TranslateLang
  to: TranslateLang
  text: string
  stage: TranslateStage
  wantAlts: boolean
  fallbackDefinition: string
}): Promise<TranslateResult> {
  const { from, to, text, stage, wantAlts, fallbackDefinition } = opts

  const dictHit = dictionaryTranslate({
    sourceLang: from,
    targetLang: to,
    source: text,
    wantAlternatives: wantAlts,
  })
  if (dictHit) {
    return withLearnerDefinitions(
      {
        text: dictHit.text,
        definition: to === 'ja' ? fallbackDefinition : '',
        alternatives: wantAlts ? dictHit.alternatives : [],
        engine: 'dictionary',
        from,
        to,
        stage,
        meta: {
          dictionaryHit: true,
          scrubbed: false,
          colloquialScore: 8,
          rewritten: false,
          notes: [`dict:${dictHit.entry.id}`, 'ja-colloquial'],
        },
      },
      text,
    )
  }

  const client = openaiClient()
  if (!client) {
    const demoPrimary = to === 'ja' ? `(demo JA) ${text}` : `(demo) ${text}`
    return withLearnerDefinitions(
      {
        text: demoPrimary,
        definition: to === 'ja' ? fallbackDefinition : '',
        alternatives: [],
        engine: 'demo',
        from,
        to,
        stage,
        meta: emptyMeta(['demo', 'ja-colloquial']),
      },
      text,
    )
  }

  const engine = env.openaiBaseUrl ? 'openai-compatible' : 'openai'
  const toJa = to === 'ja'
  const register = toJa ? inferJapaneseRegister(text) : 'colloquial'
  const registerNote = register === 'formal' ? 'ja-formal' : 'ja-colloquial'
  let primary = text
  let alternatives: string[] = []
  let definition = fallbackDefinition

  if (wantAlts && toJa) {
    const system =
      register === 'formal'
        ? [
            'You are a Tokyo / standard Japanese (共通語) interpreter for formal written and spoken situations.',
            'Translate English into POLITE formal modern Japanese (です・ます / appropriate keigo when natural).',
            'Avoid slang; keep wording clear and respectful.',
            'Write natural Japanese orthography (kanji + kana). Never dump romaji as the primary line.',
            'Never output Mandarin or Cantonese Chinese sentences. Never invent Chao tone letters or Cantonese ASCII tone digits. Never IPA.',
            'Return ONLY valid JSON:',
            '{"primary":"<best formal Japanese>","alternatives":["<other polite variant>", "..."],"definition":"<short English gloss>"}',
            'Prefer 2–3 natural formal variants. No markdown.',
          ].join('\n')
        : [
            'You are a Tokyo / standard Japanese (共通語) interpreter for face-to-face conversation.',
            'Translate English into COLLOQUIAL spoken modern Japanese (natural everyday register; polite です・ます is fine for strangers).',
            'Do NOT use stiff legal/textbook Japanese unless the source is formal.',
            'Write natural Japanese orthography (kanji + kana). Never dump romaji as the primary line.',
            'Never output Mandarin or Cantonese Chinese sentences. Never invent Chao tone letters or Cantonese ASCII tone digits. Never IPA.',
            'Return ONLY valid JSON:',
            '{"primary":"<best colloquial Japanese>","alternatives":["<other natural variant>", "..."],"definition":"<short English gloss>"}',
            'Prefer 2–3 natural spoken variants. No markdown.',
          ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: register === 'formal' ? 0.3 : 0.4,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedJa = parseYuePayload(raw, text, false)
    primary = parsedJa.text
    alternatives = parsedJa.alternatives
    if (parsedJa.definition) definition = parsedJa.definition
  } else if (wantAlts && !toJa) {
    const system = [
      'You are a Japanese interpreter helping Japanese speakers learn English.',
      'Translate colloquial modern Japanese into natural conversational English.',
      'Return ONLY valid JSON:',
      '{"primary":"<best English>","alternatives":["<other natural English phrasing>", "..."],"definition":"<short Japanese gloss of what the English means>"}',
      'Prefer 2–3 natural English variants. No markdown.',
    ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.35,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedEn = parseYuePayload(raw, '', false)
    primary = parsedEn.text
    alternatives = parsedEn.alternatives.filter((a) => a && !hasHan(a))
    if (parsedEn.definition) definition = parsedEn.definition
  } else {
    const system = toJa
      ? register === 'formal'
        ? [
            'You are a Tokyo / standard Japanese (共通語) interpreter for formal situations.',
            'Translate into POLITE formal modern Japanese (です・ます / appropriate keigo when natural).',
            'Write natural Japanese orthography (kanji + kana). Never dump romaji as the primary line.',
            'Never output Mandarin or Cantonese Chinese sentences. Never Chao tone letters, Cantonese ASCII tone digits, or IPA.',
            'Return ONLY valid JSON:',
            '{"translation":"<formal Japanese>","definition":"<short English gloss>"}',
          ].join('\n')
        : [
            'You are a Tokyo / standard Japanese (共通語) interpreter for face-to-face conversation.',
            'Translate into COLLOQUIAL spoken modern Japanese (everyday conversational; polite です・ます OK).',
            'Write natural Japanese orthography (kanji + kana). Never dump romaji as the primary line.',
            'Never output Mandarin or Cantonese Chinese sentences. Never Chao tone letters, Cantonese ASCII tone digits, or IPA.',
            'Return ONLY valid JSON:',
            '{"translation":"<colloquial Japanese>","definition":"<short English gloss>"}',
          ].join('\n')
      : [
          'You are a Japanese interpreter.',
          'Translate colloquial modern Japanese into natural English for conversation.',
          'Return ONLY valid JSON:',
          '{"translation":"<English>","definition":"<optional short sense note, or empty string>"}',
        ].join('\n')
    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: toJa && register === 'formal' ? 0.2 : 0.25,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const payload = parsePayload(raw, toJa ? text : '', fallbackDefinition, false)
    primary = payload.text
    definition = toJa ? payload.definition || fallbackDefinition : payload.definition
  }

  if (toJa) {
    const outText = primary && looksLikeJapaneseOutput(primary) ? primary.trim() : ''
    return withLearnerDefinitions(
      {
        text: outText,
        definition,
        alternatives: wantAlts
          ? alternatives.filter((a) => a && looksLikeJapaneseOutput(a) && a !== outText)
          : [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(outText ? [registerNote] : [registerNote, 'no-ja-output']),
      },
      text,
    )
  }

  if (looksLikeGlossDump(primary) || hasHan(primary)) {
    return withLearnerDefinitions(
      {
        text: '',
        definition: '',
        alternatives: [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(['ja-echo-blocked']),
      },
      text,
    )
  }

  return withLearnerDefinitions(
    {
      text: primary,
      definition,
      alternatives: wantAlts ? alternatives.filter((a) => a && !hasHan(a) && a !== primary) : [],
      engine,
      from,
      to,
      stage,
      meta: emptyMeta([registerNote]),
    },
    text,
  )
}

export async function translate(input: unknown) {
  const parsed = Body.parse(input)
  const from = parsed.from
  const to = parsed.to
  const text = parsed.text.trim()
  // No interim translations anywhere — always run the full final pipeline.
  const stage: TranslateStage = 'final'
  const wantAlts = Boolean(parsed.includeAlternatives && from !== to)
  const fallbackDefinition = from === 'en' ? text : ''

  // Details “Make formal”: rewrite colloquial MX Spanish → polite MX Spanish in place.
  if (from === 'es' && to === 'es' && parsed.register === 'formal') {
    return rewriteMexicanSpanishFormal({
      text,
      stage,
      wantAlts: Boolean(parsed.includeAlternatives),
    })
  }

  // Details “Make formal”: rewrite colloquial Peninsular Spanish → polite Peninsular Spanish in place.
  if (from === 'eses' && to === 'eses' && parsed.register === 'formal') {
    return rewritePeninsularSpanishFormal({
      text,
      stage,
      wantAlts: Boolean(parsed.includeAlternatives),
    })
  }

  // Details “Make written”: rewrite spoken 口語 Cantonese → 書面語 in place.
  if (from === 'yue' && to === 'yue' && parsed.register === 'formal') {
    return rewriteWrittenCantonese({
      text,
      stage,
      wantAlts: Boolean(parsed.includeAlternatives),
    })
  }

  if (from === to) {
    return withLearnerDefinitions(
      {
        text,
        definition: '',
        alternatives: [],
        engine: 'identity',
        from,
        to,
        stage,
        meta: emptyMeta(['identity']),
      },
      text,
    )
  }

  // Mandarin path — skip Yue scrub/harden entirely when target is Mandarin
  // or when translating Mandarin → English. cmn→yue still uses Yue harden below.
  if (to === 'wuu' || (from === 'wuu' && to === 'en')) {
    return translateShanghainese({ from, to, text, stage, wantAlts, fallbackDefinition })
  }

  if (to === 'sichuan' || (from === 'sichuan' && to === 'en')) {
    return translateSichuanese({ from, to, text, stage, wantAlts, fallbackDefinition })
  }

  if (to === 'tl' || (from === 'tl' && to === 'en')) {
    return translateTagalog({ from, to, text, stage, wantAlts, fallbackDefinition })
  }

  if (to === 'es' || (from === 'es' && to === 'en')) {
    return translateMexicanSpanish({
      from,
      to,
      text,
      stage,
      wantAlts,
      fallbackDefinition,
      registerOverride: parsed.register,
    })
  }

  if (to === 'eses' || (from === 'eses' && to === 'en')) {
    return translatePeninsularSpanish({
      from,
      to,
      text,
      stage,
      wantAlts,
      fallbackDefinition,
      registerOverride: parsed.register,
    })
  }

  if (to === 'vi' || (from === 'vi' && to === 'en')) {
    return translateVietnamese({ from, to, text, stage, wantAlts, fallbackDefinition })
  }

  if (to === 'th' || (from === 'th' && to === 'en')) {
    return translateThai({ from, to, text, stage, wantAlts, fallbackDefinition })
  }

  if (to === 'lo' || (from === 'lo' && to === 'en')) {
    return translateLao({ from, to, text, stage, wantAlts, fallbackDefinition })
  }

  if (to === 'ko' || (from === 'ko' && to === 'en')) {
    return translateKorean({ from, to, text, stage, wantAlts, fallbackDefinition })
  }

  if (to === 'ja' || (from === 'ja' && to === 'en')) {
    return translateJapanese({ from, to, text, stage, wantAlts, fallbackDefinition })
  }


  if (to === 'id' || (from === 'id' && to === 'en')) {
    return withLearnerDefinitions(
      await translateIndonesian({
        from: from as 'en' | 'id',
        to: to as 'en' | 'id',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'ms' || (from === 'ms' && to === 'en')) {
    return withLearnerDefinitions(
      await translateMalay({
        from: from as 'en' | 'ms',
        to: to as 'en' | 'ms',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'pt' || (from === 'pt' && to === 'en')) {
    return withLearnerDefinitions(
      await translateBrazilianPortuguese({
        from: from as 'en' | 'pt',
        to: to as 'en' | 'pt',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'fr' || (from === 'fr' && to === 'en')) {
    return withLearnerDefinitions(
      await translateFrench({
        from: from as 'en' | 'fr',
        to: to as 'en' | 'fr',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'hi' || (from === 'hi' && to === 'en')) {
    return withLearnerDefinitions(
      await translateHindi({
        from: from as 'en' | 'hi',
        to: to as 'en' | 'hi',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'km' || (from === 'km' && to === 'en')) {
    return withLearnerDefinitions(
      await translateKhmer({
        from: from as 'en' | 'km',
        to: to as 'en' | 'km',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'my' || (from === 'my' && to === 'en')) {
    return withLearnerDefinitions(
      await translateBurmese({
        from: from as 'en' | 'my',
        to: to as 'en' | 'my',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'jv' || (from === 'jv' && to === 'en')) {
    return withLearnerDefinitions(
      await translateJavanese({
        from: from as 'en' | 'jv',
        to: to as 'en' | 'jv',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'it' || (from === 'it' && to === 'en')) {
    return withLearnerDefinitions(
      await translateItalian({
        from: from as 'en' | 'it',
        to: to as 'en' | 'it',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'de' || (from === 'de' && to === 'en')) {
    return withLearnerDefinitions(
      await translateGerman({
        from: from as 'en' | 'de',
        to: to as 'en' | 'de',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'nl' || (from === 'nl' && to === 'en')) {
    return withLearnerDefinitions(
      await translateDutch({
        from: from as 'en' | 'nl',
        to: to as 'en' | 'nl',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'ar' || (from === 'ar' && to === 'en')) {
    return withLearnerDefinitions(
      await translateEgyptianArabic({
        from: from as 'en' | 'ar',
        to: to as 'en' | 'ar',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'arsa' || (from === 'arsa' && to === 'en')) {
    return withLearnerDefinitions(
      await translateModernStandardArabic({
        from: from as 'en' | 'arsa',
        to: to as 'en' | 'arsa',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'ta' || (from === 'ta' && to === 'en')) {
    return withLearnerDefinitions(
      await translateTamil({
        from: from as 'en' | 'ta',
        to: to as 'en' | 'ta',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'ptpt' || (from === 'ptpt' && to === 'en')) {
    return withLearnerDefinitions(
      await translateEuropeanPortuguese({
        from: from as 'en' | 'ptpt',
        to: to as 'en' | 'ptpt',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'tr' || (from === 'tr' && to === 'en')) {
    return withLearnerDefinitions(
      await translateTurkish({
        from: from as 'en' | 'tr',
        to: to as 'en' | 'tr',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'bn' || (from === 'bn' && to === 'en')) {
    return withLearnerDefinitions(
      await translateBengali({
        from: from as 'en' | 'bn',
        to: to as 'en' | 'bn',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'te' || (from === 'te' && to === 'en')) {
    return withLearnerDefinitions(
      await translateTelugu({
        from: from as 'en' | 'te',
        to: to as 'en' | 'te',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'gu' || (from === 'gu' && to === 'en')) {
    return withLearnerDefinitions(
      await translateGujarati({
        from: from as 'en' | 'gu',
        to: to as 'en' | 'gu',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'kn' || (from === 'kn' && to === 'en')) {
    return withLearnerDefinitions(
      await translateKannada({
        from: from as 'en' | 'kn',
        to: to as 'en' | 'kn',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'pl' || (from === 'pl' && to === 'en')) {
    return withLearnerDefinitions(
      await translatePolish({
        from: from as 'en' | 'pl',
        to: to as 'en' | 'pl',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'ro' || (from === 'ro' && to === 'en')) {
    return withLearnerDefinitions(
      await translateRomanian({
        from: from as 'en' | 'ro',
        to: to as 'en' | 'ro',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'cs' || (from === 'cs' && to === 'en')) {
    return withLearnerDefinitions(
      await translateCzech({
        from: from as 'en' | 'cs',
        to: to as 'en' | 'cs',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'el' || (from === 'el' && to === 'en')) {
    return withLearnerDefinitions(
      await translateGreek({
        from: from as 'en' | 'el',
        to: to as 'en' | 'el',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'hu' || (from === 'hu' && to === 'en')) {
    return withLearnerDefinitions(
      await translateHungarian({
        from: from as 'en' | 'hu',
        to: to as 'en' | 'hu',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'sv' || (from === 'sv' && to === 'en')) {
    return withLearnerDefinitions(
      await translateSwedish({
        from: from as 'en' | 'sv',
        to: to as 'en' | 'sv',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'ru' || (from === 'ru' && to === 'en')) {
    return withLearnerDefinitions(
      await translateRussian({
        from: from as 'en' | 'ru',
        to: to as 'en' | 'ru',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'uk' || (from === 'uk' && to === 'en')) {
    return withLearnerDefinitions(
      await translateUkrainian({
        from: from as 'en' | 'uk',
        to: to as 'en' | 'uk',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'he' || (from === 'he' && to === 'en')) {
    return withLearnerDefinitions(
      await translateHebrew({
        from: from as 'en' | 'he',
        to: to as 'en' | 'he',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'fa' || (from === 'fa' && to === 'en')) {
    return withLearnerDefinitions(
      await translatePersian({
        from: from as 'en' | 'fa',
        to: to as 'en' | 'fa',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'ur' || (from === 'ur' && to === 'en')) {
    return withLearnerDefinitions(
      await translateUrdu({
        from: from as 'en' | 'ur',
        to: to as 'en' | 'ur',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'ml' || (from === 'ml' && to === 'en')) {
    return withLearnerDefinitions(
      await translateMalayalam({
        from: from as 'en' | 'ml',
        to: to as 'en' | 'ml',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'mr' || (from === 'mr' && to === 'en')) {
    return withLearnerDefinitions(
      await translateMarathi({
        from: from as 'en' | 'mr',
        to: to as 'en' | 'mr',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'pa' || (from === 'pa' && to === 'en')) {
    return withLearnerDefinitions(
      await translatePunjabi({
        from: from as 'en' | 'pa',
        to: to as 'en' | 'pa',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'or' || (from === 'or' && to === 'en')) {
    return withLearnerDefinitions(
      await translateOdia({
        from: from as 'en' | 'or',
        to: to as 'en' | 'or',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'si' || (from === 'si' && to === 'en')) {
    return withLearnerDefinitions(
      await translateSinhala({
        from: from as 'en' | 'si',
        to: to as 'en' | 'si',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'ne' || (from === 'ne' && to === 'en')) {
    return withLearnerDefinitions(
      await translateNepali({
        from: from as 'en' | 'ne',
        to: to as 'en' | 'ne',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'da' || (from === 'da' && to === 'en')) {
    return withLearnerDefinitions(
      await translateDanish({
        from: from as 'en' | 'da',
        to: to as 'en' | 'da',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'nb' || (from === 'nb' && to === 'en')) {
    return withLearnerDefinitions(
      await translateNorwegian({
        from: from as 'en' | 'nb',
        to: to as 'en' | 'nb',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'fi' || (from === 'fi' && to === 'en')) {
    return withLearnerDefinitions(
      await translateFinnish({
        from: from as 'en' | 'fi',
        to: to as 'en' | 'fi',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'sk' || (from === 'sk' && to === 'en')) {
    return withLearnerDefinitions(
      await translateSlovak({
        from: from as 'en' | 'sk',
        to: to as 'en' | 'sk',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'hr' || (from === 'hr' && to === 'en')) {
    return withLearnerDefinitions(
      await translateCroatian({
        from: from as 'en' | 'hr',
        to: to as 'en' | 'hr',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'ca' || (from === 'ca' && to === 'en')) {
    return withLearnerDefinitions(
      await translateCatalan({
        from: from as 'en' | 'ca',
        to: to as 'en' | 'ca',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'az' || (from === 'az' && to === 'en')) {
    return withLearnerDefinitions(
      await translateAzerbaijani({
        from: from as 'en' | 'az',
        to: to as 'en' | 'az',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'kk' || (from === 'kk' && to === 'en')) {
    return withLearnerDefinitions(
      await translateKazakh({
        from: from as 'en' | 'kk',
        to: to as 'en' | 'kk',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'uz' || (from === 'uz' && to === 'en')) {
    return withLearnerDefinitions(
      await translateUzbek({
        from: from as 'en' | 'uz',
        to: to as 'en' | 'uz',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'bg' || (from === 'bg' && to === 'en')) {
    return withLearnerDefinitions(
      await translateBulgarian({
        from: from as 'en' | 'bg',
        to: to as 'en' | 'bg',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'sr' || (from === 'sr' && to === 'en')) {
    return withLearnerDefinitions(
      await translateSerbian({
        from: from as 'en' | 'sr',
        to: to as 'en' | 'sr',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'sw' || (from === 'sw' && to === 'en')) {
    return withLearnerDefinitions(
      await translateSwahili({
        from: from as 'en' | 'sw',
        to: to as 'en' | 'sw',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'af' || (from === 'af' && to === 'en')) {
    return withLearnerDefinitions(
      await translateAfrikaans({
        from: from as 'en' | 'af',
        to: to as 'en' | 'af',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'et' || (from === 'et' && to === 'en')) {
    return withLearnerDefinitions(
      await translateEstonian({
        from: from as 'en' | 'et',
        to: to as 'en' | 'et',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'lv' || (from === 'lv' && to === 'en')) {
    return withLearnerDefinitions(
      await translateLatvian({
        from: from as 'en' | 'lv',
        to: to as 'en' | 'lv',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'lt' || (from === 'lt' && to === 'en')) {
    return withLearnerDefinitions(
      await translateLithuanian({
        from: from as 'en' | 'lt',
        to: to as 'en' | 'lt',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'ga' || (from === 'ga' && to === 'en')) {
    return withLearnerDefinitions(
      await translateIrish({
        from: from as 'en' | 'ga',
        to: to as 'en' | 'ga',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'cy' || (from === 'cy' && to === 'en')) {
    return withLearnerDefinitions(
      await translateWelsh({
        from: from as 'en' | 'cy',
        to: to as 'en' | 'cy',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'eu' || (from === 'eu' && to === 'en')) {
    return withLearnerDefinitions(
      await translateBasque({
        from: from as 'en' | 'eu',
        to: to as 'en' | 'eu',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'gl' || (from === 'gl' && to === 'en')) {
    return withLearnerDefinitions(
      await translateGalician({
        from: from as 'en' | 'gl',
        to: to as 'en' | 'gl',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'mt' || (from === 'mt' && to === 'en')) {
    return withLearnerDefinitions(
      await translateMaltese({
        from: from as 'en' | 'mt',
        to: to as 'en' | 'mt',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'is' || (from === 'is' && to === 'en')) {
    return withLearnerDefinitions(
      await translateIcelandic({
        from: from as 'en' | 'is',
        to: to as 'en' | 'is',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'bs' || (from === 'bs' && to === 'en')) {
    return withLearnerDefinitions(
      await translateBosnian({
        from: from as 'en' | 'bs',
        to: to as 'en' | 'bs',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'sq' || (from === 'sq' && to === 'en')) {
    return withLearnerDefinitions(
      await translateAlbanian({
        from: from as 'en' | 'sq',
        to: to as 'en' | 'sq',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'zu' || (from === 'zu' && to === 'en')) {
    return withLearnerDefinitions(
      await translateZulu({
        from: from as 'en' | 'zu',
        to: to as 'en' | 'zu',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'so' || (from === 'so' && to === 'en')) {
    return withLearnerDefinitions(
      await translateSomali({
        from: from as 'en' | 'so',
        to: to as 'en' | 'so',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'as' || (from === 'as' && to === 'en')) {
    return withLearnerDefinitions(
      await translateAssamese({
        from: from as 'en' | 'as',
        to: to as 'en' | 'as',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'mk' || (from === 'mk' && to === 'en')) {
    return withLearnerDefinitions(
      await translateMacedonian({
        from: from as 'en' | 'mk',
        to: to as 'en' | 'mk',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'mn' || (from === 'mn' && to === 'en')) {
    return withLearnerDefinitions(
      await translateMongolian({
        from: from as 'en' | 'mn',
        to: to as 'en' | 'mn',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'hy' || (from === 'hy' && to === 'en')) {
    return withLearnerDefinitions(
      await translateArmenian({
        from: from as 'en' | 'hy',
        to: to as 'en' | 'hy',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'ka' || (from === 'ka' && to === 'en')) {
    return withLearnerDefinitions(
      await translateGeorgian({
        from: from as 'en' | 'ka',
        to: to as 'en' | 'ka',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'am' || (from === 'am' && to === 'en')) {
    return withLearnerDefinitions(
      await translateAmharic({
        from: from as 'en' | 'am',
        to: to as 'en' | 'am',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }
  if (to === 'ps' || (from === 'ps' && to === 'en')) {
    return withLearnerDefinitions(
      await translatePashto({
        from: from as 'en' | 'ps',
        to: to as 'en' | 'ps',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'hak' || (from === 'hak' && to === 'en')) {
    return withLearnerDefinitions(
      await translateHakka({
        from: from as 'en' | 'hak',
        to: to as 'en' | 'hak',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'teo' || (from === 'teo' && to === 'en')) {
    return withLearnerDefinitions(
      await translateTeochew({
        from: from as 'en' | 'teo',
        to: to as 'en' | 'teo',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'nan' || (from === 'nan' && to === 'en')) {
    return withLearnerDefinitions(
      await translateHokkien({
        from: from as 'en' | 'nan',
        to: to as 'en' | 'nan',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }) as TranslateResult,
      text,
    )
  }

  if (to === 'ceb' || (from === 'ceb' && to === 'en')) {
    return withLearnerDefinitions(
      await translateCebuano({
        from: from as 'en' | 'ceb',
        to: to as 'en' | 'ceb',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }),
      text,
    )
  }

  if (to === 'ilo' || (from === 'ilo' && to === 'en')) {
    return withLearnerDefinitions(
      await translateIlocano({
        from: from as 'en' | 'ilo',
        to: to as 'en' | 'ilo',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }),
      text,
    )
  }

  if (to === 'bcl' || (from === 'bcl' && to === 'en')) {
    return withLearnerDefinitions(
      await translateBikol({
        from: from as 'en' | 'bcl',
        to: to as 'en' | 'bcl',
        text,
        stage,
        wantAlts,
        fallbackDefinition,
      }),
      text,
    )
  }

  if (to === 'cmn' || (from === 'cmn' && to === 'en')) {
    return translateMandarin({ from, to, text, stage, wantAlts, fallbackDefinition })
  }

  // 1) Phrase memory — O(1) curated EN↔粵 (always on: accurate + lowest latency).
  const dictHit = dictionaryTranslate({
    sourceLang: from,
    targetLang: to,
    source: text,
    wantAlternatives: wantAlts,
  })
  if (dictHit) {
    return withLearnerDefinitions(
      {
        text: dictHit.text,
        definition: to === 'yue' ? fallbackDefinition : '',
        alternatives: wantAlts ? dictHit.alternatives : [],
        engine: 'dictionary',
        from,
        to,
        stage,
        meta: {
          dictionaryHit: true,
          scrubbed: false,
          colloquialScore: to === 'yue' ? 8 : 0,
          rewritten: false,
          notes: [`dict:${dictHit.entry.id}`],
        },
      },
      text,
    )
  }

  const client = openaiClient()

  // 2) Lexicon / CC-Canto MT — offline only (no model key).
  // Online deploys skip this so dated slang / composed dictionary junk never
  // beats the LLM for accuracy.
  if (!client) {
    const lexHit = lexiconTranslate({
      sourceLang: from,
      targetLang: to,
      source: text,
      wantAlternatives: wantAlts,
    })
    const lexTextOk = Boolean(lexHit) && (to !== 'en' || !looksLikeGlossDump(lexHit!.text))
    if (lexHit && lexTextOk) {
      if (to === 'yue') {
        const hardened = await hardenYueOutput({
          text: lexHit.text,
          alternatives: wantAlts ? lexHit.alternatives : [],
          stage,
          sourceEn: from === 'en' ? text : undefined,
          client: null,
        })
        return withLearnerDefinitions(
          {
            text: hardened.text,
            definition: lexHit.definition || fallbackDefinition,
            alternatives: wantAlts ? hardened.alternatives : [],
            engine: 'lexicon',
            from,
            to,
            stage,
            meta: {
              ...hardened.meta,
              dictionaryHit: true,
              notes: [...lexHit.notes, ...hardened.meta.notes],
            },
          },
          text,
        )
      }
      return withLearnerDefinitions(
        {
          text: lexHit.text,
          definition: lexHit.definition,
          alternatives: [],
          engine: 'lexicon',
          from,
          to,
          stage,
          meta: {
            dictionaryHit: true,
            scrubbed: false,
            colloquialScore: 0,
            rewritten: false,
            notes: lexHit.notes,
          },
        },
        text,
      )
    }

    // 3) Demo fallback when no model key and lexicon miss.
    const demoPrimary = to === 'yue' ? `（示範）${text}` : `(demo) ${text}`
    if (to === 'yue') {
      const hardened = await hardenYueOutput({
        text: demoPrimary,
        alternatives: [],
        stage,
        sourceEn: from === 'en' ? text : undefined,
        client: null,
      })
      return withLearnerDefinitions(
        {
          text: hardened.text,
          definition: fallbackDefinition,
          alternatives: wantAlts ? hardened.alternatives : [],
          engine: 'demo',
          from,
          to,
          stage,
          meta: hardened.meta,
        },
        text,
      )
    }
    return withLearnerDefinitions(
      {
        text: demoPrimary,
        definition: '',
        alternatives: [],
        engine: 'demo',
        from,
        to,
        stage,
        meta: emptyMeta(['demo']),
      },
      text,
    )
  }

  // 4) Model translate (online path).
  const toYue = to === 'yue'
  let primary = text
  let alternatives: string[] = []
  let definition = fallbackDefinition
  const engine = env.openaiBaseUrl ? 'openai-compatible' : 'openai'

  if (wantAlts && toYue) {
    const system = [
      'You are a Hong Kong Cantonese interpreter.',
      'Translate English into colloquial spoken Cantonese (口語粵語), not Mandarin and not formal written Chinese.',
      'Prefer Hong Kong characters such as 係, 唔, 喺, 咗, 緊, 㗎, 喇, 喎.',
      'Translate conversational speech faithfully, including slang and informal wording.',
      'The user message is SOURCE TEXT to translate — including single words, labels, and UI verbs (e.g. “Translate” → 翻譯).',
      'Never invent clarification, refusal, or “please speak more clearly” replies. Always translate the words given.',
      'Return ONLY valid JSON with this shape:',
      '{"primary":"<best translation>","alternatives":["<other natural variant>", "..."],"definition":"<short English gloss>"}',
      'Rules for alternatives:',
      '- For everyday conversational questions (e.g. “what are you doing?”), prefer 2–3 natural spoken variants.',
      '- Variants should meaningfully differ (word order, particles, politeness).',
      '- Do not repeat the primary or near-duplicates.',
      '- If there is truly no useful variation, return "alternatives": [].',
      '- definition should help a learner: brief, clear, natural English.',
      '- No markdown, no explanation.',
    ].join('\n')

    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.35,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })

    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedYue = parseYuePayload(raw, text, true)
    primary = parsedYue.text
    alternatives = parsedYue.alternatives
    if (parsedYue.definition) definition = parsedYue.definition
  } else if (wantAlts && !toYue) {
    const system = [
      'You are a Hong Kong Cantonese interpreter helping Cantonese speakers learn English.',
      'Translate Cantonese into natural conversational English.',
      'Return ONLY valid JSON with this shape:',
      '{"primary":"<best English>","alternatives":["<other natural English phrasing>", "..."],"definition":"<short Cantonese (粵語) gloss of what the English means>"}',
      'Rules for alternatives:',
      '- Prefer 2–3 natural English variants that differ in tone, formality, or wording.',
      '- Do not repeat the primary or near-duplicates.',
      '- If there is truly no useful variation, return "alternatives": [].',
      '- definition should help a Cantonese learner: brief 粵語, not a dictionary dump.',
      '- No markdown, no explanation.',
    ].join('\n')

    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.35,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      ...llmChatExtras(),
    })

    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const parsedEn = parseYuePayload(raw, '', false)
    primary = parsedEn.text
    alternatives = parsedEn.alternatives.filter((a) => a && !hasHan(a))
    if (parsedEn.definition) definition = parsedEn.definition
  } else {
    const system = toYue
      ? [
          'You are a Hong Kong Cantonese interpreter.',
          'Translate into colloquial spoken Cantonese (口語粵語), not Mandarin and not formal written Chinese.',
          'Prefer Hong Kong characters such as 係, 唔, 喺, 咗, 緊, 㗎, 喇, 喎.',
          'Translate conversational speech faithfully, including slang and informal wording.',
          'The user message is SOURCE TEXT to translate — including single words, labels, and UI verbs (e.g. “Translate” → 翻譯).',
          'Never invent clarification, refusal, or “please speak more clearly” replies. Always translate the words given.',
          'Return ONLY valid JSON:',
          '{"translation":"<Cantonese>","definition":"<short English gloss of what the Cantonese means>"}',
          'The definition should help a learner: brief, clear, natural English (not a dictionary dump).',
        ].join('\n')
      : [
          'You are a Hong Kong Cantonese interpreter.',
          'Translate Cantonese into natural English for face-to-face conversation.',
          'Translate conversational speech faithfully, including slang and informal wording.',
          'Return ONLY valid JSON:',
          '{"translation":"<English>","definition":"<optional short sense note, or empty string>"}',
        ].join('\n')

    const completion = await createTranslateCompletion(client, text, {
      model: env.openaiModel,
      temperature: 0.2,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: text },
      ],
      ...llmChatExtras(),
    })
    const raw = completion.choices[0]?.message?.content?.trim() || ''
    const payload = parsePayload(raw, toYue ? text : '', fallbackDefinition, toYue)
    primary = payload.text
    definition = toYue ? payload.definition || fallbackDefinition : payload.definition
  }

  // If the model failed to produce usable text, recover with phrase memory only
  // (never CC-Canto lexicon while online).
  if (from === 'yue' && to === 'en' && (!primary.trim() || hasHan(primary))) {
    const rescue = dictionaryTranslate({
      sourceLang: 'yue',
      targetLang: 'en',
      source: text,
    })
    primary = rescue && !looksLikeGlossDump(rescue.text) ? rescue.text : ''
  }

  if (toYue && from === 'en' && !hasHan(primary)) {
    const rescue = dictionaryTranslate({
      sourceLang: 'en',
      targetLang: 'yue',
      source: text,
      wantAlternatives: wantAlts,
    })
    if (rescue && hasHan(rescue.text)) {
      primary = rescue.text
      if (!definition) definition = fallbackDefinition
      alternatives = wantAlts ? rescue.alternatives : alternatives
    }
  }

  // 5) Harden Cantonese outputs (scrub / score / optional rewrite).
  // CC-Canto is used here only for attestation of model output, not as MT.
  if (toYue) {
    const hardened = await hardenYueOutput({
      text: primary,
      alternatives,
      stage,
      sourceEn: from === 'en' ? text : undefined,
      client,
    })
    const outText = hasHan(hardened.text) ? hardened.text : ''
    return withLearnerDefinitions(
      {
        text: outText,
        definition,
        alternatives: wantAlts ? hardened.alternatives.filter((a) => hasHan(a)) : [],
        engine,
        from,
        to,
        stage,
        meta: {
          ...hardened.meta,
          notes: outText ? hardened.meta.notes : [...hardened.meta.notes, 'no-yue-output'],
        },
      },
      text,
    )
  }

  // 6) 粵→EN: never ship dictionary gloss dumps or source-language echo from the model path.
  if (looksLikeGlossDump(primary) || (from === 'yue' && hasHan(primary))) {
    // One retry for short phrases (menus / labels) where the model often echoes Han.
    if (client && text.trim().length <= 40) {
      try {
        const retry = await createTranslateCompletion(client, text, {
          model: env.openaiModel,
          temperature: 0.1,
          max_tokens: 200,
          messages: [
            {
              role: 'system',
              content: [
                'Translate Cantonese / written Chinese into natural English.',
                'Output English only — never repeat Chinese characters.',
                'For food names use common English or Jyutping-aware menu terms (e.g. 蝦餃 → shrimp dumplings / har gow).',
                'Return ONLY JSON: {"translation":"<English>","definition":""}',
              ].join('\n'),
            },
            { role: 'user', content: text },
          ],
          response_format: { type: 'json_object' },
          ...llmChatExtras(),
        })
        const rawRetry = retry.choices[0]?.message?.content?.trim() || ''
        const parsedRetry = parsePayload(rawRetry, '', '', false)
        if (parsedRetry.text && !hasHan(parsedRetry.text) && !looksLikeGlossDump(parsedRetry.text)) {
          return withLearnerDefinitions(
            {
              text: parsedRetry.text,
              definition: parsedRetry.definition || '',
              alternatives: [],
              engine,
              from,
              to,
              stage,
              meta: emptyMeta(['yue-echo-retried']),
            },
            text,
          )
        }
      } catch {
        // fall through to empty block
      }
    }
    return withLearnerDefinitions(
      {
        text: '',
        definition: '',
        alternatives: [],
        engine,
        from,
        to,
        stage,
        meta: emptyMeta(['yue-echo-blocked']),
      },
      text,
    )
  }

  return withLearnerDefinitions(
    {
      text: primary,
      definition,
      alternatives: wantAlts ? alternatives.filter((a) => a && !hasHan(a) && a !== primary) : [],
      engine,
      from,
      to,
      stage,
      meta: emptyMeta(),
    },
    text,
  )
}

function stripJsonFence(raw: string) {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
}

function asTrimmedString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

function parsePayload(
  raw: string,
  fallbackText: string,
  fallbackDefinition: string,
  requireHan = false,
): { text: string; definition: string } {
  const cleaned = stripJsonFence(raw)
  try {
    const parsed = JSON.parse(cleaned) as {
      translation?: unknown
      definition?: unknown
      text?: unknown
      primary?: unknown
    }
    const textCandidate =
      asTrimmedString(parsed.translation) || asTrimmedString(parsed.text) || asTrimmedString(parsed.primary)
    const text =
      textCandidate && (!requireHan || hasHan(textCandidate))
        ? textCandidate
        : requireHan
          ? ''
          : fallbackText
    return {
      text,
      definition: asTrimmedString(parsed.definition) || fallbackDefinition,
    }
  } catch {
    if (looksLikeJsonPayload(cleaned)) {
      const salvaged = recoverTranslatePayload(cleaned)
      return parsePayload(salvaged ? JSON.stringify(salvaged) : '', fallbackText, fallbackDefinition, requireHan)
    }
    const text =
      cleaned && (!requireHan || hasHan(cleaned)) ? cleaned : requireHan ? '' : fallbackText
    return { text, definition: fallbackDefinition }
  }
}

function parseYuePayload(
  raw: string,
  fallback: string,
  requireHan = false,
): { text: string; alternatives: string[]; definition: string } {
  const cleaned = stripJsonFence(raw)
  try {
    const parsed = JSON.parse(cleaned) as {
      primary?: unknown
      translation?: unknown
      alternatives?: unknown
      definition?: unknown
    }
    // Accept either `primary` (alts JSON) or `translation` (single JSON).
    const primary =
      asTrimmedString(parsed.primary) || asTrimmedString(parsed.translation)
    let text = ''
    if (primary) {
      text = !requireHan || hasHan(primary) ? primary : ''
    } else if (!requireHan) {
      // Latin-script targets (es/tl/vi): keep the fallback phrase when JSON is incomplete.
      text = fallback
    } else if (hasHan(fallback)) {
      text = fallback
    }
    const alts = Array.isArray(parsed.alternatives)
      ? parsed.alternatives.filter((x): x is string => typeof x === 'string')
      : []
    return {
      text,
      alternatives: uniqStrings(text, alts),
      definition: asTrimmedString(parsed.definition),
    }
  } catch {
    if (looksLikeJsonPayload(cleaned)) {
      const salvaged = recoverTranslatePayload(cleaned)
      return parseYuePayload(salvaged ? JSON.stringify(salvaged) : '', fallback, requireHan)
    }
    const text =
      cleaned && (!requireHan || hasHan(cleaned))
        ? cleaned
        : requireHan
          ? hasHan(fallback)
            ? fallback
            : ''
          : fallback || cleaned
    return { text, alternatives: [], definition: '' }
  }
}
