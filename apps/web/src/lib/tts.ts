import { ttsEqualizePlaybackGain } from '@jyut/shared/ttsVolumeEqualize'
import { fetchTtsAudio } from './api'
import type { PartnerPerformance } from './practicePartnerPerformance'
import { ensureSharedAudioContext } from './audioReactive'
import { isAppleTouchDevice } from './mediaAccess'
import type { Lang } from './types'
import { readLocalCmnVoice, readLocalWuuVoice, readLocalSichuanVoice, readLocalEnVoice, readLocalTlVoice, readLocalEsVoice, readLocalEsesVoice, readLocalViVoice, readLocalThVoice, readLocalLoVoice, readLocalKoVoice, readLocalJaVoice, readLocalIdVoice, readLocalMsVoice, readLocalPtVoice, readLocalFrVoice, readLocalHiVoice, readLocalKmVoice, readLocalMyVoice, readLocalJvVoice, readLocalItVoice, readLocalDeVoice, readLocalNlVoice, readLocalArVoice, readLocalArsaVoice, readLocalTaVoice, readLocalPtptVoice, readLocalTrVoice, readLocalBnVoice, readLocalTeVoice, readLocalGuVoice, readLocalKnVoice, readLocalPlVoice, readLocalRoVoice, readLocalCsVoice, readLocalElVoice, readLocalHuVoice, readLocalSvVoice, readLocalRuVoice, readLocalUkVoice, readLocalHeVoice, readLocalFaVoice, readLocalUrVoice, readLocalMlVoice, readLocalMrVoice, readLocalPaVoice, readLocalOrVoice, readLocalSiVoice, readLocalNeVoice, readLocalDaVoice, readLocalNbVoice, readLocalFiVoice, readLocalSkVoice, readLocalHrVoice, readLocalCaVoice, readLocalAzVoice, readLocalKkVoice, readLocalUzVoice, readLocalBgVoice, readLocalSrVoice, readLocalSwVoice, readLocalAfVoice, readLocalEtVoice, readLocalLvVoice, readLocalLtVoice, readLocalGaVoice, readLocalCyVoice, readLocalEuVoice, readLocalGlVoice, readLocalMtVoice, readLocalIsVoice, readLocalBsVoice, readLocalSqVoice, readLocalZuVoice, readLocalSoVoice, readLocalAsVoice, readLocalMkVoice, readLocalMnVoice, readLocalPsVoice, readLocalHyVoice, readLocalKaVoice, readLocalAmVoice, readLocalYueVoice } from './ttsVoices'

/** Practice Partner / fill-the-room — HTML volume caps at 1; Web Audio can go higher. */
const LOUD_PLAYBACK_GAIN = 1.85
/**
 * After Web Speech, iOS may still be leaving the voice-chat route. We used to
 * play the first post-mic clip at unity so a route spike did not stack on the
 * boost — that made later Practice Partner replies feel softer than the open.
 * Keep every loud clip at the same gain; force-unlock + keep-alive handle route.
 */
/** Mic just started — next loud clip should re-arm speaker keep-alive hard. */
let micHandoffPending = false
let ttsMediaSource: MediaElementAudioSourceNode | null = null
let ttsGainNode: GainNode | null = null
/** First MediaElementSource play double-routes on desktop. Burn it on silence. */
let ttsMediaGraphSettled = false
/** iPhone loud TTS — BufferSource, not HTMLAudio (receiver / voice-chat route). */
let ttsBufferSource: AudioBufferSourceNode | null = null
let ttsBufferGain: GainNode | null = null
/** Keeps AudioContext running across the Practice Partner LLM gap. */
let ttsKeepAliveOsc: OscillatorNode | null = null
/** Optional near-silent tap to destination — speaker route after mic. */
let ttsKeepAliveGain: GainNode | null = null
/** Silent sink so the keep-alive osc stays in the graph without speaker bleed. */
let ttsKeepAliveSink: GainNode | null = null

function stopTtsBufferSource() {
  try {
    ttsBufferSource?.stop()
  } catch {
    /* already stopped */
  }
  try {
    ttsBufferSource?.disconnect()
  } catch {
    /* ignore */
  }
  try {
    ttsBufferGain?.disconnect()
  } catch {
    /* ignore */
  }
  ttsBufferSource = null
  ttsBufferGain = null
}

function armTtsContextKeepAlive(opts?: { speaker?: boolean }) {
  try {
    const ctx = ensureSharedAudioContext()
    if (ctx.state === 'suspended') void ctx.resume()
    if (!ttsKeepAliveOsc) {
      ttsKeepAliveOsc = ctx.createOscillator()
      ttsKeepAliveOsc.frequency.value = 20
      ttsKeepAliveOsc.start()
    }
    // Always park the osc on a muted sink so Safari does not suspend the
    // context after hushTtsSpeakerForMic() drops the speaker tap.
    if (!ttsKeepAliveSink) {
      ttsKeepAliveSink = ctx.createGain()
      ttsKeepAliveSink.gain.value = 0
      ttsKeepAliveOsc.connect(ttsKeepAliveSink)
      ttsKeepAliveSink.connect(ctx.destination)
    }
    if (opts?.speaker && !ttsKeepAliveGain) {
      ttsKeepAliveGain = ctx.createGain()
      ttsKeepAliveGain.gain.value = 0.0001
      ttsKeepAliveOsc.connect(ttsKeepAliveGain)
      ttsKeepAliveGain.connect(ctx.destination)
    }
  } catch {
    /* Web Audio may be unavailable */
  }
}

function stopTtsContextKeepAlive() {
  try {
    ttsKeepAliveOsc?.stop()
  } catch {
    /* ignore */
  }
  try {
    ttsKeepAliveOsc?.disconnect()
  } catch {
    /* ignore */
  }
  try {
    ttsKeepAliveGain?.disconnect()
  } catch {
    /* ignore */
  }
  try {
    ttsKeepAliveSink?.disconnect()
  } catch {
    /* ignore */
  }
  ttsKeepAliveOsc = null
  ttsKeepAliveGain = null
  ttsKeepAliveSink = null
}

/**
 * Drop the near-silent speaker tap before Web Speech starts.
 * Keeps the muted sink + oscillator so later loud TTS still has a running
 * AudioContext (including the 2s-silence auto-stop path).
 */
export function hushTtsSpeakerForMic() {
  try {
    ttsKeepAliveGain?.disconnect()
  } catch {
    /* ignore */
  }
  ttsKeepAliveGain = null
  // Every mic session can leave iOS on the voice-chat route — mark so the
  // next loud play re-arms the speaker keep-alive before BufferSource start.
  micHandoffPending = true
}

/** Same boost for every loud clip (opening, post-mic, 3rd/4th Practice Partner turns). */
function loudPlaybackGain(): number {
  if (micHandoffPending) micHandoffPending = false
  return LOUD_PLAYBACK_GAIN
}

/** Test/dev: last loud gain that would be applied (always LOUD_PLAYBACK_GAIN). */
export function loudPlaybackGainForTests() {
  return LOUD_PLAYBACK_GAIN
}

/**
 * After mic stop (Stop & judge / silence), re-arm speaker keep-alive and
 * resume the shared AudioContext so the next loud BufferSource is not soft.
 * Safe outside a gesture once unlock already ran in the Talk tap.
 */
export function prepareLoudTtsPlayback() {
  if (typeof window === 'undefined') return
  try {
    const ctx = ensureSharedAudioContext()
    if (ctx.state === 'suspended') void ctx.resume()
  } catch {
    /* ignore */
  }
  // Desktop + iPhone: keep the shared context warm across the LLM gap so
  // Practice Partner turns 3–4 stay on the loud Web Audio path.
  armTtsContextKeepAlive({ speaker: true })
  micHandoffPending = false
}

/** Test/dev: keep-alive oscillator is running. */
export function ttsKeepAliveArmedForTests() {
  return Boolean(ttsKeepAliveOsc)
}

function setTtsPlaybackGain(loud: boolean, equalizeGain = 1) {
  try {
    const el = ensureSharedAudio()
    el.volume = 1
    // iPhone: createMediaElementSource permanently reroutes element output through
    // AudioContext. After Practice Partner's LLM await that context is often still
    // suspended outside the gesture → play() succeeds but TTS is silent, and busy
    // stays true so the next mic tap no-ops. Boosted / loud clips use BufferSource.
    if (isAppleTouchDevice()) return
    const ctx = ensureSharedAudioContext()
    if (ctx.state === 'suspended') void ctx.resume()
    // Only wire MediaElementSource while the context is running. Wiring while
    // suspended mutes the element with no audible Web Audio output.
    if (!ttsMediaSource) {
      if (ctx.state !== 'running') return
      ttsMediaSource = ctx.createMediaElementSource(el)
      ttsGainNode = ctx.createGain()
      ttsMediaSource.connect(ttsGainNode)
      ttsGainNode.connect(ctx.destination)
    }
    if (ttsGainNode) {
      const g = loud ? LOUD_PLAYBACK_GAIN : equalizeGain > 0 ? equalizeGain : 1
      ttsGainNode.gain.value = g
    }
  } catch {
    /* Web Audio may be unavailable — HTMLAudioElement.volume=1 still applies. */
  }
}
/** Tiny silent WAV — played during a user gesture to unlock later HTMLAudio playback (iOS). */
const SILENT_WAV =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAAABkYXRhAAAAAA=='

let audio: HTMLAudioElement | null = null
let url: string | null = null
let gen = 0
let playing = false
/** Brief post-TTS mute so speaker echo cannot start a new STT turn. */
let echoTailUntil = 0
/** True after a successful gesture-time unlock play on the shared element. */
let unlocked = false
/** Prevent overlapping silent unlock plays from LiveHoldButton + startHold. */
let unlockInFlight = false
let playbackRate = 1
let sequenceId = 0
/** Resolves an in-flight `speakText` waiter when barge-in pauses TTS. */
let playbackWaiter: (() => void) | null = null

function ensureSharedAudio(): HTMLAudioElement {
  if (!audio) {
    audio = new Audio()
    audio.setAttribute('playsinline', 'true')
    audio.preload = 'auto'
  }
  return audio
}

/** True while TTS plays or during the short echo tail after playback. */
export function isMicEchoMuted() {
  return playing || Date.now() < echoTailUntil
}

/** True while Azure / browser TTS audio is actually playing (not the echo tail). */
export function isTtsPlaying() {
  return playing
}

function resolvePlaybackWaiter() {
  const done = playbackWaiter
  playbackWaiter = null
  done?.()
}

/**
 * Mute in-flight TTS without pausing or cancelling speechSynthesis.
 * Call immediately before `recognition.start()` on iPhone barge-in so the
 * audio session stays up and Web Speech can attach, then `stopSpeaking({ preserveSession: true })`.
 */
export function duckTtsForMicBargeIn() {
  playing = false
  echoTailUntil = 0
  stopTtsBufferSource()
  hushTtsSpeakerForMic()
  if (audio) {
    try {
      audio.volume = 0
    } catch {
      /* ignore */
    }
  }
}

export function armTtsEchoTail(ms = 600) {
  echoTailUntil = Date.now() + ms
}

/** Whether gesture unlock succeeded (for probes / diagnostics). */
export function isTtsPlaybackUnlocked() {
  return unlocked
}

/**
 * Call synchronously inside a user gesture (mic pointerdown / startHold)
 * so later async auto-speak `audio.play()` is allowed on iOS Safari/PWA.
 * Reuses one shared HTMLAudioElement for all TTS playback.
 *
 * `force` — play the silent tick even after the first unlock. Needed after
 * Web Speech / mic stop: iOS stays in a record / voice-chat session, so the
 * next Azure clip is late and quiet (earpiece-ish) unless we flip back to
 * playback in this gesture. Do not force immediately before `recognition.start()`.
 */
export function unlockTtsPlayback(opts?: { force?: boolean }): void {
  if (typeof window === 'undefined') return
  // Auto-speak barge-in: do not steal the shared element or resume/cancel
  // speechSynthesis — that aborts the Web Speech capture we are about to start.
  if (playing) return
  const el = ensureSharedAudio()
  // Warm speechSynthesis resume in the same gesture (browserSpeak fallback).
  try {
    if ('speechSynthesis' in window) window.speechSynthesis.resume()
  } catch {
    /* ignore */
  }
  // Resume shared AudioContext in-gesture so later TTS is not stuck suspended
  // after an async LLM gap (Practice Partner on iPhone).
  try {
    const ctx = ensureSharedAudioContext()
    if (ctx.state === 'suspended') void ctx.resume()
  } catch {
    /* ignore */
  }
  const force = Boolean(opts?.force)
  // iPhone: arm a running AudioContext in this gesture so later loud TTS
  // can play through the speaker after the async LLM wait.
  if (isAppleTouchDevice()) {
    armTtsContextKeepAlive({ speaker: force })
  }
  // Already unlocked / unlock in progress — keep the shared element warm
  // unless we must flip iOS out of the mic session.
  if (!force && (unlocked || unlockInFlight)) return
  if (force && unlockInFlight) return
  unlockInFlight = true
  try {
    el.pause()
  } catch {
    /* ignore */
  }
  el.src = SILENT_WAV
  // First unlock stays near-silent. After mic, play at full volume so iOS
  // routes the shared element back to the speaker, not the receiver.
  el.volume = force ? 1 : 0.01
  el.muted = false
  const playResult = el.play()
  if (playResult && typeof playResult.then === 'function') {
    void playResult
      .then(() => {
        unlocked = true
        unlockInFlight = false
        try {
          el.pause()
          el.currentTime = 0
        } catch {
          /* ignore */
        }
        // Drop silent src so the next speakText can set a blob URL cleanly.
        // Do not el.load() — on iOS that resets the audio session and the next
        // Web Speech start can show the orange pill with no capture.
        if (!playing) {
          try {
            el.removeAttribute('src')
          } catch {
            /* ignore */
          }
        }
      })
      .catch(() => {
        unlockInFlight = false
      })
  } else {
    // Older engines may return undefined from play().
    unlocked = true
    unlockInFlight = false
  }
}

export function setTtsPlaybackRate(rate: number) {
  playbackRate = Math.max(0.5, Math.min(rate, 3))
  if (audio) audio.playbackRate = playbackRate
}

export function stopSpeaking(opts?: { preserveSession?: boolean }) {
  sequenceId += 1
  gen += 1
  playing = false
  echoTailUntil = 0
  stopTtsBufferSource()
  if (!opts?.preserveSession) {
    stopTtsContextKeepAlive()
  }
  if (audio) {
    audio.onended = null
    audio.onerror = null
    try {
      audio.pause()
    } catch {
      /* ignore */
    }
    // iOS: audio.load() resets the shared audio session and the next Web Speech
    // start looks live but captures nothing. Mic barge-in only pauses.
    if (!opts?.preserveSession) {
      try {
        audio.removeAttribute('src')
        audio.load()
      } catch {
        audio.src = ''
      }
    }
  }
  resolvePlaybackWaiter()
  if (url) {
    URL.revokeObjectURL(url)
    url = null
  }
  // speechSynthesis.cancel() aborts an in-flight SpeechRecognition on iOS.
  // Barge-in only pauses; a full stop may cancel.
  if ('speechSynthesis' in window) {
    if (opts?.preserveSession) {
      try {
        window.speechSynthesis.pause()
      } catch {
        /* ignore */
      }
    } else {
      window.speechSynthesis.cancel()
    }
  }
}

function browserLangTag(lang: Lang): string {
  if (lang === 'yue') return 'zh-HK'
  if (lang === 'cmn') return 'zh-CN'
  if (lang === 'wuu') return 'wuu-CN'
  if (lang === 'sichuan') return 'zh-CN-sichuan'
  if (lang === 'tl') return 'fil-PH'
  if (lang === 'es') return 'es-MX'
  if (lang === 'eses') return 'es-ES'
  if (lang === 'vi') return 'vi-VN'
  if (lang === 'th') return 'th-TH'
  if (lang === 'lo') return 'lo-LA'
  if (lang === 'ko') return 'ko-KR'
  if (lang === 'ja') return 'ja-JP'
  if (lang === 'id') return 'id-ID'
  if (lang === 'ms') return 'ms-MY'
  if (lang === 'pt') return 'pt-BR'
  if (lang === 'fr') return 'fr-FR'
  if (lang === 'hi') return 'hi-IN'
  if (lang === 'km') return 'km-KH'
  if (lang === 'my') return 'my-MM'
  if (lang === 'jv') return 'jv-ID'
  if (lang === 'it') return 'it-IT'
  if (lang === 'de') return 'de-DE'
  if (lang === 'nl') return 'nl-NL'
  if (lang === 'ar') return 'ar-EG'
  if (lang === 'arsa') return 'ar-SA'
  if (lang === 'ta') return 'ta-IN'
  if (lang === 'ptpt') return 'pt-PT'
  if (lang === 'tr') return 'tr-TR'
  if (lang === 'bn') return 'bn-IN'
  if (lang === 'te') return 'te-IN'
  if (lang === 'gu') return 'gu-IN'
  if (lang === 'kn') return 'kn-IN'
  if (lang === 'pl') return 'pl-PL'
  if (lang === 'ro') return 'ro-RO'
  if (lang === 'cs') return 'cs-CZ'
  if (lang === 'el') return 'el-GR'
  if (lang === 'hu') return 'hu-HU'
  if (lang === 'sv') return 'sv-SE'
  if (lang === 'ru') return 'ru-RU'
  if (lang === 'uk') return 'uk-UA'
  if (lang === 'he') return 'he-IL'
  if (lang === 'fa') return 'fa-IR'
  if (lang === 'ur') return 'ur-IN'
  if (lang === 'ml') return 'ml-IN'
  if (lang === 'mr') return 'mr-IN'
  if (lang === 'pa') return 'pa-IN'
  if (lang === 'or') return 'or-IN'
  if (lang === 'si') return 'si-LK'
  if (lang === 'ne') return 'ne-NP'
  if (lang === 'da') return 'da-DK'
  if (lang === 'nb') return 'nb-NO'
  if (lang === 'fi') return 'fi-FI'
  if (lang === 'sk') return 'sk-SK'
  if (lang === 'hr') return 'hr-HR'
  if (lang === 'ca') return 'ca-ES'
  if (lang === 'az') return 'az-AZ'
  if (lang === 'kk') return 'kk-KZ'
  if (lang === 'uz') return 'uz-UZ'
  if (lang === 'bg') return 'bg-BG'
  if (lang === 'sr') return 'sr-RS'
  if (lang === 'sw') return 'sw-KE'
  if (lang === 'af') return 'af-ZA'
  if (lang === 'et') return 'et-EE'
  if (lang === 'lv') return 'lv-LV'
  if (lang === 'lt') return 'lt-LT'
  if (lang === 'ga') return 'ga-IE'
  if (lang === 'cy') return 'cy-GB'
  if (lang === 'eu') return 'eu-ES'
  if (lang === 'gl') return 'gl-ES'
  if (lang === 'mt') return 'mt-MT'
  if (lang === 'is') return 'is-IS'
  if (lang === 'bs') return 'bs-BA'
  if (lang === 'sq') return 'sq-AL'
  if (lang === 'zu') return 'zu-ZA'
  if (lang === 'so') return 'so-SO'
  if (lang === 'as') return 'as-IN'
  if (lang === 'mk') return 'mk-MK'
  if (lang === 'mn') return 'mn-MN'
  if (lang === 'ps') return 'ps-AF'
  if (lang === 'hy') return 'hy-AM'
  if (lang === 'ka') return 'ka-GE'
  if (lang === 'am') return 'am-ET'
  return 'en-US'
}

/** Prefer an installed system voice so Tagalog/fil-PH does not speak as English. */
function pickBrowserVoice(langTag: string): SpeechSynthesisVoice | undefined {
  if (!('speechSynthesis' in window)) return undefined
  let voices: SpeechSynthesisVoice[] = []
  try {
    voices = window.speechSynthesis.getVoices()
  } catch {
    return undefined
  }
  if (!voices.length) return undefined
  const want = langTag.toLowerCase()
  const prefix = want.split('-')[0] || want
  // Tagalog: browsers may label voices fil-PH, fil, tl-PH, or tl.
  const aliases =
    prefix === 'fil' || prefix === 'tl'
      ? ['fil-ph', 'fil', 'tl-ph', 'tl']
      : [want, prefix]
  return (
    voices.find((v) => aliases.includes(v.lang.toLowerCase())) ||
    voices.find((v) => {
      const vl = v.lang.toLowerCase()
      return aliases.some((a) => vl === a || vl.startsWith(`${a}-`) || vl.startsWith(`${a}_`))
    })
  )
}

function browserSpeak(text: string, lang: Lang, g: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) {
      if (g === gen) playing = false
      resolve(false)
      return
    }
    const langTag = browserLangTag(lang)
    const u = new SpeechSynthesisUtterance(text)
    u.lang = langTag
    const match = pickBrowserVoice(langTag)
    if (match) u.voice = match
    // Languages without a system voice (common for fil-PH) would otherwise
    // silently speak as the default English voice or fail — treat as no-op.
    if (!match && (lang === 'tl' || lang === 'wuu' || lang === 'sichuan')) {
      if (g === gen) playing = false
      resolve(false)
      return
    }
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      window.clearTimeout(watchdog)
      if (g === gen) playing = false
      resolve(ok)
    }
    // iOS often accepts speak() outside a gesture then never fires end/error.
    const watchdog = window.setTimeout(() => {
      try {
        window.speechSynthesis.cancel()
      } catch {
        /* ignore */
      }
      finish(false)
    }, Math.min(60_000, Math.max(8_000, text.length * 180)))
    u.onend = () => finish(true)
    u.onerror = () => finish(false)
    playing = true
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(u)
  })
}

function preferredVoiceFor(lang: Lang, override?: string | null): string | null {
  if (override) return override
  if (lang === 'en') return readLocalEnVoice()
  if (lang === 'cmn') return readLocalCmnVoice()
  if (lang === 'wuu') return readLocalWuuVoice()
  if (lang === 'sichuan') return readLocalSichuanVoice()
  if (lang === 'tl') return readLocalTlVoice()
  if (lang === 'es') return readLocalEsVoice()
  if (lang === 'eses') return readLocalEsesVoice()
  if (lang === 'vi') return readLocalViVoice()
  if (lang === 'th') return readLocalThVoice()
  if (lang === 'lo') return readLocalLoVoice()
  if (lang === 'ko') return readLocalKoVoice()
  if (lang === 'ja') return readLocalJaVoice()
  if (lang === 'id') return readLocalIdVoice()
  if (lang === 'ms') return readLocalMsVoice()
  if (lang === 'pt') return readLocalPtVoice()
  if (lang === 'fr') return readLocalFrVoice()
  if (lang === 'hi') return readLocalHiVoice()
  if (lang === 'km') return readLocalKmVoice()
  if (lang === 'my') return readLocalMyVoice()
  if (lang === 'jv') return readLocalJvVoice()
  if (lang === 'it') return readLocalItVoice()
  if (lang === 'de') return readLocalDeVoice()
  if (lang === 'nl') return readLocalNlVoice()
  if (lang === 'ar') return readLocalArVoice()
  if (lang === 'arsa') return readLocalArsaVoice()
  if (lang === 'ta') return readLocalTaVoice()
  if (lang === 'ptpt') return readLocalPtptVoice()
  if (lang === 'tr') return readLocalTrVoice()
  if (lang === 'bn') return readLocalBnVoice()
  if (lang === 'te') return readLocalTeVoice()
  if (lang === 'gu') return readLocalGuVoice()
  if (lang === 'kn') return readLocalKnVoice()
  if (lang === 'pl') return readLocalPlVoice()
  if (lang === 'ro') return readLocalRoVoice()
  if (lang === 'cs') return readLocalCsVoice()
  if (lang === 'el') return readLocalElVoice()
  if (lang === 'hu') return readLocalHuVoice()
  if (lang === 'sv') return readLocalSvVoice()
  if (lang === 'ru') return readLocalRuVoice()
  if (lang === 'uk') return readLocalUkVoice()
  if (lang === 'he') return readLocalHeVoice()
  if (lang === 'fa') return readLocalFaVoice()
  if (lang === 'ur') return readLocalUrVoice()
  if (lang === 'ml') return readLocalMlVoice()
  if (lang === 'mr') return readLocalMrVoice()
  if (lang === 'pa') return readLocalPaVoice()
  if (lang === 'or') return readLocalOrVoice()
  if (lang === 'si') return readLocalSiVoice()
  if (lang === 'ne') return readLocalNeVoice()
  if (lang === 'da') return readLocalDaVoice()
  if (lang === 'nb') return readLocalNbVoice()
  if (lang === 'fi') return readLocalFiVoice()
  if (lang === 'sk') return readLocalSkVoice()
  if (lang === 'hr') return readLocalHrVoice()
  if (lang === 'ca') return readLocalCaVoice()
  if (lang === 'az') return readLocalAzVoice()
  if (lang === 'kk') return readLocalKkVoice()
  if (lang === 'uz') return readLocalUzVoice()
  if (lang === 'bg') return readLocalBgVoice()
  if (lang === 'sr') return readLocalSrVoice()
  if (lang === 'sw') return readLocalSwVoice()
  if (lang === 'af') return readLocalAfVoice()
  if (lang === 'et') return readLocalEtVoice()
  if (lang === 'lv') return readLocalLvVoice()
  if (lang === 'lt') return readLocalLtVoice()
  if (lang === 'ga') return readLocalGaVoice()
  if (lang === 'cy') return readLocalCyVoice()
  if (lang === 'eu') return readLocalEuVoice()
  if (lang === 'gl') return readLocalGlVoice()
  if (lang === 'mt') return readLocalMtVoice()
  if (lang === 'is') return readLocalIsVoice()
  if (lang === 'bs') return readLocalBsVoice()
  if (lang === 'sq') return readLocalSqVoice()
  if (lang === 'zu') return readLocalZuVoice()
  if (lang === 'so') return readLocalSoVoice()
  if (lang === 'as') return readLocalAsVoice()
  if (lang === 'mk') return readLocalMkVoice()
  if (lang === 'mn') return readLocalMnVoice()
  if (lang === 'ps') return readLocalPsVoice()
  if (lang === 'hy') return readLocalHyVoice()
  if (lang === 'ka') return readLocalKaVoice()
  if (lang === 'am') return readLocalAmVoice()
  return readLocalYueVoice()
}

const TTS_CACHE_MAX = 24
const ttsBlobs = new Map<string, Blob>()
const ttsInflight = new Map<string, Promise<Blob | null>>()

function performanceCacheToken(performance?: PartnerPerformance | null): string {
  if (!performance?.phrase) return ''
  return `${performance.delivery}\u0001${performance.reaction}\u0001${performance.phrase}\u0001${performance.cue}`
}

function ttsCacheKey(
  text: string,
  lang: Lang,
  voice: string | null,
  loud = false,
  performance?: PartnerPerformance | null,
) {
  const token = performanceCacheToken(performance)
  return token
    ? `${lang}|${voice || ''}|${loud ? 'loud' : 'norm'}|${token}|${text}`
    : `${lang}|${voice || ''}|${loud ? 'loud' : 'norm'}|${text}`
}

function rememberTtsBlob(key: string, blob: Blob) {
  if (ttsBlobs.has(key)) ttsBlobs.delete(key)
  ttsBlobs.set(key, blob)
  while (ttsBlobs.size > TTS_CACHE_MAX) {
    const oldest = ttsBlobs.keys().next().value
    if (oldest === undefined) break
    ttsBlobs.delete(oldest)
  }
}

/** Test/dev: drop in-memory clips so smokes start clean. */
export function resetTtsAudioCacheForTests() {
  ttsBlobs.clear()
  ttsInflight.clear()
}

export function ttsAudioCacheSizeForTests() {
  return ttsBlobs.size
}

/**
 * Load Azure TTS audio, coalescing in-flight requests and reusing recent clips.
 * Auto-speak and the speaker button share this so a tap after playback is instant.
 */
export async function loadTtsAudio(
  text: string,
  lang: Lang,
  voice?: string | null,
  opts?: { loud?: boolean; performance?: PartnerPerformance | null },
): Promise<Blob | null> {
  const trimmed = text.trim()
  if (!trimmed) return null
  const resolved = preferredVoiceFor(lang, voice)
  const loud = Boolean(opts?.loud)
  const performance = opts?.performance?.phrase ? opts.performance : null
  const key = ttsCacheKey(trimmed, lang, resolved, loud, performance)
  const cached = ttsBlobs.get(key)
  if (cached) {
    ttsBlobs.delete(key)
    ttsBlobs.set(key, cached)
    return cached
  }
  const pending = ttsInflight.get(key)
  if (pending) return pending
  const next = fetchTtsAudio(trimmed, lang, resolved, { loud, performance })
    .then((blob) => {
      if (blob && blob.size > 0) rememberTtsBlob(key, blob)
      return blob
    })
    .finally(() => {
      ttsInflight.delete(key)
    })
  ttsInflight.set(key, next)
  return next
}

/** Warm the clip while the user reads the translation — no playback. */
export function prefetchTts(text: string, lang: Lang, voice?: string | null) {
  const trimmed = text.trim()
  if (!trimmed) return
  void loadTtsAudio(trimmed, lang, voice).catch(() => undefined)
}

async function playAzureBlobViaWebAudio(
  blob: Blob,
  g: number,
  loud: boolean,
  equalizeGain = 1,
): Promise<'played' | 'failed' | 'aborted'> {
  try {
    const ctx = ensureSharedAudioContext()
    if (ctx.state === 'suspended') {
      await ctx.resume()
    }
    // Re-arm keep-alive before decode — LLM awaits can leave the context idle.
    // After hushTtsSpeakerForMic the speaker tap is gone; always restore it for
    // loud Practice Partner clips so turns 3–4 are not stuck on a soft route.
    if (loud) armTtsContextKeepAlive({ speaker: true })
    if (ctx.state === 'suspended') {
      await ctx.resume()
    }
    if (ctx.state !== 'running' || g !== gen) return 'failed'
    const raw = await blob.arrayBuffer()
    if (g !== gen) return 'aborted'
    const audioBuf = await ctx.decodeAudioData(raw.slice(0))
    if (g !== gen) return 'aborted'
    stopTtsBufferSource()
    const src = ctx.createBufferSource()
    const gain = ctx.createGain()
    gain.gain.value = loud ? loudPlaybackGain() : equalizeGain > 0 ? equalizeGain : 1
    src.buffer = audioBuf
    src.playbackRate.value = playbackRate
    src.connect(gain)
    gain.connect(ctx.destination)
    ttsBufferSource = src
    ttsBufferGain = gain
    return await new Promise<'played' | 'failed' | 'aborted'>((resolve) => {
      let settled = false
      const finish = (result: 'played' | 'failed' | 'aborted') => {
        if (settled) return
        settled = true
        window.clearTimeout(watchdog)
        if (ttsBufferSource === src) stopTtsBufferSource()
        if (g === gen) playing = false
        resolve(result)
      }
      playbackWaiter = () => finish('aborted')
      src.onended = () => finish(g === gen ? 'played' : 'aborted')
      const watchdog = window.setTimeout(() => finish('failed'), Math.min(90_000, Math.max(12_000, blob.size / 6)))
      try {
        src.start()
      } catch {
        finish('failed')
      }
    })
  } catch {
    return 'failed'
  }
}

/**
 * Desktop: the first `play()` after `createMediaElementSource` also hits the
 * element output, so that one clip is much louder. Play silence through the
 * new graph first. Opening stays on the element when the context is not running.
 */
async function settleTtsMediaGraph(el: HTMLAudioElement) {
  if (isAppleTouchDevice() || ttsMediaGraphSettled) return
  try {
    const ctx = ensureSharedAudioContext()
    if (ctx.state === 'suspended') await ctx.resume()
    if (ctx.state !== 'running') return
    if (!ttsMediaSource) {
      ttsMediaSource = ctx.createMediaElementSource(el)
      ttsGainNode = ctx.createGain()
      ttsGainNode.gain.value = 1
      ttsMediaSource.connect(ttsGainNode)
      ttsGainNode.connect(ctx.destination)
    }
    el.pause()
    el.src = SILENT_WAV
    el.volume = 1
    el.muted = false
    await el.play().catch(() => undefined)
    el.pause()
    try {
      el.currentTime = 0
    } catch {
      /* ignore */
    }
    ttsMediaGraphSettled = true
  } catch {
    /* Stay on the element output. */
  }
}

async function playAzureBlob(
  blob: Blob,
  g: number,
  opts?: { loud?: boolean; lang?: Lang },
): Promise<'played' | 'failed' | 'aborted'> {
  const loud = Boolean(opts?.loud)
  const equalizeGain = loud ? 1 : ttsEqualizePlaybackGain(opts?.lang || '')
  // After Web Speech, HTMLAudio stays on iPhone's voice-chat / receiver route
  // even at volume=1 + Azure x-loud. Play loud / boosted clips through Web Audio
  // so they come out the speaker (and so gain can exceed HTMLAudio's cap of 1).
  if (isAppleTouchDevice() && (loud || equalizeGain > 1)) {
    const via = await playAzureBlobViaWebAudio(blob, g, loud, equalizeGain)
    if (via === 'played' || via === 'aborted' || g !== gen) return via
  }
  // Desktop: prefer BufferSource when we need gain > 1 (MediaElement path also
  // works, but BufferSource matches the iPhone boost path).
  if (!isAppleTouchDevice() && !loud && equalizeGain > 1) {
    const via = await playAzureBlobViaWebAudio(blob, g, false, equalizeGain)
    if (via === 'played' || via === 'aborted' || g !== gen) return via
  }
  if (g !== gen) return 'aborted'
  const elForSettle = ensureSharedAudio()
  await settleTtsMediaGraph(elForSettle)
  if (g !== gen) return 'aborted'
  const objectUrl = URL.createObjectURL(blob)
  url = objectUrl
  // Reuse the gesture-unlocked element — `new Audio()` would be blocked on iOS.
  const el = ensureSharedAudio()
  el.playbackRate = playbackRate
  el.src = objectUrl
  el.volume = 1
  el.muted = false
  setTtsPlaybackGain(loud, equalizeGain)
  // After Web Speech, iOS can leave volume ducked even when we set 1 above.
  try {
    el.volume = 1
  } catch {
    /* ignore */
  }
  return await new Promise<'played' | 'failed' | 'aborted'>((resolve) => {
    let settled = false
    const finish = (result: 'played' | 'failed' | 'aborted') => {
      if (settled) return
      settled = true
      window.clearTimeout(watchdog)
      if (playbackWaiter === onEnded) playbackWaiter = null
      if (g === gen) playing = false
      resolve(result)
    }
    const onEnded = () => finish(g === gen ? 'played' : 'aborted')
    playbackWaiter = onEnded
    el.onended = onEnded
    el.onerror = () => finish('failed')
    // Guard against play() resolving then never ending (broken/unlock races).
    const watchdog = window.setTimeout(() => {
      try {
        el.pause()
      } catch {
        /* ignore */
      }
      finish('failed')
    }, Math.min(90_000, Math.max(12_000, blob.size / 6)))
    void el.play().then(
      () => {
        // play() resolved — wait for onended; if gen changes, abort.
      },
      () => finish('failed'),
    )
  })
}

/** Clips from another engine (chosen chat voice), played in order on the shared player. */
export type TtsClipLoaders = Array<() => Promise<Blob>>

export async function speakText(
  text: string,
  lang: Lang,
  voice?: string | null,
  opts?: { loud?: boolean; performance?: PartnerPerformance | null; clips?: TtsClipLoaders },
) {
  const trimmed = text.trim()
  if (!trimmed) return
  // Keep the shared element — audio.load() here added a visible gap before play.
  stopSpeaking({ preserveSession: true })
  const g = gen
  const loud = Boolean(opts?.loud)
  const performance = opts?.performance?.phrase ? opts.performance : null
  playing = true
  let fetchError: Error | null = null
  try {
    const clips = opts?.clips || []
    if (clips.length) {
      const load = (i: number) =>
        clips[i] ? clips[i]!().catch(() => null) : Promise.resolve<Blob | null>(null)
      let next = load(0)
      let fallback = false
      for (let i = 0; i < clips.length; i += 1) {
        const clip = await next
        if (g !== gen) return
        if (clip && clip.size > 0) {
          next = load(i + 1)
          playing = true
          const result = await playAzureBlob(clip, g)
          if (result === 'aborted' || g !== gen) return
          // The next clip (or the fallback) would otherwise overwrite this URL.
          if (url) {
            URL.revokeObjectURL(url)
            url = null
          }
          if (result === 'played') continue
        }
        // Nothing played yet: use the standard voice below.
        if (i === 0) {
          playing = true
          fallback = true
          break
        }
        throw new Error('Voice playback stopped early.')
      }
      if (!fallback) return
    }
    let blob: Blob | null = null
    try {
      blob = await loadTtsAudio(trimmed, lang, voice, { loud, performance })
    } catch (err) {
      fetchError = err instanceof Error ? err : new Error('Voice playback failed.')
    }
    if (g !== gen) return
    if (blob && blob.size > 0) {
      const result = await playAzureBlob(blob, g, { loud, lang })
      if (result === 'played' || result === 'aborted' || g !== gen) return
      // play() blocked (often missing gesture unlock) — try browser fallback.
    }
    setTtsPlaybackGain(false)
    const spoke = await browserSpeak(trimmed, lang, g)
    if (spoke || g !== gen) return
    if (fetchError) throw fetchError
    throw new Error('Voice playback failed.')
  } finally {
    if (g === gen) {
      playing = false
      armTtsEchoTail()
    }
    // Reset gain so normal translator speak is not left boosted.
    if (g === gen) setTtsPlaybackGain(false)
  }
}

function swapTtsBlob(blob: Blob | null, fallbackText: string, lang: Lang): HTMLAudioElement | null {
  if (audio) {
    audio.onended = null
    audio.onerror = null
    try {
      audio.pause()
    } catch {
      /* ignore */
    }
  }
  if (url) {
    URL.revokeObjectURL(url)
    url = null
  }
  if ('speechSynthesis' in window) window.speechSynthesis.cancel()

  playing = true

  if (blob && blob.size > 0) {
    const objectUrl = URL.createObjectURL(blob)
    url = objectUrl
    const el = ensureSharedAudio()
    el.playbackRate = playbackRate
    el.src = objectUrl
    el.volume = 1
    el.muted = false
    return el
  }

  void browserSpeak(fallbackText, lang, gen)
  return null
}

function playTtsBlobAndWait(
  blob: Blob | null,
  fallbackText: string,
  lang: Lang,
  maxMs: number,
): Promise<void> {
  return new Promise((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      resolve()
    }
    const timer = window.setTimeout(finish, maxMs)

    const el = swapTtsBlob(blob, fallbackText, lang)
    if (!el) {
      finish()
      return
    }

    el.onended = finish
    el.onerror = finish
    void el.play().catch(finish)
  })
}

/**
 * Prefetch TTS then play each clip in order — one full syllable at a time.
 * Uses maxMsPerItem as a ceiling so the demo stays snappy without chopping mid-tone.
 */
export async function speakTextSequence(
  texts: string[],
  options: {
    lang?: Lang
    rate?: number
    maxMsPerItem?: number
    onStep?: (index: number, text: string) => void
  },
): Promise<void> {
  const lang = options.lang ?? 'yue'
  const items = texts.map((t) => t.trim()).filter(Boolean)
  if (!items.length) return

  stopSpeaking()
  const id = sequenceId
  const maxMs = options.maxMsPerItem ?? 950
  setTtsPlaybackRate(options.rate ?? 1.15)

  const blobs = await Promise.all(
    items.map((text) => loadTtsAudio(text, lang, preferredVoiceFor(lang)).catch(() => null)),
  )
  if (id !== sequenceId) return

  for (let i = 0; i < items.length; i++) {
    if (id !== sequenceId) return
    const text = items[i]!
    options.onStep?.(i, text)
    await playTtsBlobAndWait(blobs[i] ?? null, text, lang, maxMs)
  }

  if (id === sequenceId) {
    stopSpeaking()
    setTtsPlaybackRate(1)
  }
}
