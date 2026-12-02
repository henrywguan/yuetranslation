import { useMemo, useRef } from 'react'

/**
 * Minimal keyboard event shape accepted by the IME guards (works for both
 * React SyntheticEvent<KeyboardEvent> and native DOM KeyboardEvent).
 */
export interface ImeKeyEventLike {
  key?: string
  keyCode?: number
  which?: number
  isComposing?: boolean
  nativeEvent?: {
    isComposing?: boolean
    keyCode?: number
    which?: number
  }
}

export interface ImeEnterEventLike extends ImeKeyEventLike {
  shiftKey?: boolean
}

export const IME_PROCESS_KEY_CODE = 229

/**
 * True when a keyboard event belongs to an active IME composition — including
 * Safari's confirming Enter (WebKit bug 165004), where `compositionend` fires
 * before `keydown` and resets `isComposing` to `false` while `keyCode` stays
 * `229`.
 */
export function isImeComposingKeyEvent(
  event: ImeKeyEventLike,
  composing = false,
): boolean {
  if (composing) return true
  const native = event.nativeEvent
  if (native?.isComposing || event.isComposing) return true
  if (event.key === 'Process') return true
  if (
    native?.keyCode === IME_PROCESS_KEY_CODE ||
    event.keyCode === IME_PROCESS_KEY_CODE ||
    native?.which === IME_PROCESS_KEY_CODE ||
    event.which === IME_PROCESS_KEY_CODE
  ) {
    return true
  }
  return false
}

/**
 * True when `event` is a real (non-IME) Enter press that should submit.
 * - `allowShift` defaults to `false` (multiline composers keep Shift+Enter for newline).
 * - Pass `allowShift: true` for single-line inputs that submit on any non-IME Enter.
 */
export function isImeSafeEnter(
  event: ImeEnterEventLike,
  opts?: { composing?: boolean; allowShift?: boolean },
): boolean {
  if (event.key !== 'Enter') return false
  if (!opts?.allowShift && event.shiftKey) return false
  if (isImeComposingKeyEvent(event, opts?.composing)) return false
  return true
}

export interface ImeCompositionTracker {
  isComposing: () => boolean
  onCompositionStart: () => void
  onCompositionEnd: () => void
  reset: () => void
}

/**
 * Tracks `compositionstart`/`compositionend` in a ref as a fallback for
 * browsers or WebViews that omit `KeyboardEvent.isComposing`.
 */
export function useImeComposition(): ImeCompositionTracker {
  const composingRef = useRef(false)
  return useMemo(
    () => ({
      isComposing: () => composingRef.current,
      onCompositionStart: () => {
        composingRef.current = true
      },
      onCompositionEnd: () => {
        composingRef.current = false
      },
      reset: () => {
        composingRef.current = false
      },
    }),
    [],
  )
}
