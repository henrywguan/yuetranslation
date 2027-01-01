/**
 * Optional Muse shell for `#/chat`.
 *
 * Off unless localStorage `yue-chat-muse-v1=1`, or `?muse=1`.
 * Classic (`yue-chat-aui-v1=0`) still wins — Muse only applies on the assistant-ui shell.
 * `?muse=0` clears a prior Muse opt-in.
 */
import { isChatAuiEnabled } from './chatAuiFlag'

export const CHAT_MUSE_FLAG_KEY = 'yue-chat-muse-v1'

function readQueryOverride(): boolean | null {
  if (typeof window === 'undefined') return null
  try {
    const q = new URLSearchParams(window.location.search)
    const v = q.get('muse')
    if (v === '1' || v === 'true') return true
    if (v === '0' || v === 'false') return false
  } catch {
    /* ignore */
  }
  return null
}

/** True only when Muse is opted in and the assistant-ui shell is active. */
export function isChatMuseEnabled(): boolean {
  if (!isChatAuiEnabled()) return false
  const fromQuery = readQueryOverride()
  if (fromQuery != null) {
    try {
      localStorage.setItem(CHAT_MUSE_FLAG_KEY, fromQuery ? '1' : '0')
    } catch {
      /* ignore */
    }
    return fromQuery
  }
  try {
    return localStorage.getItem(CHAT_MUSE_FLAG_KEY) === '1'
  } catch {
    return false
  }
}

export function setChatMuseEnabled(on: boolean): void {
  try {
    localStorage.setItem(CHAT_MUSE_FLAG_KEY, on ? '1' : '0')
  } catch {
    /* ignore */
  }
}

/** Drop `muse` / `aui` query overrides so a settings choice survives reload. */
export function clearChatShellQueryOverrides(): void {
  if (typeof window === 'undefined') return
  try {
    const url = new URL(window.location.href)
    if (!url.searchParams.has('muse') && !url.searchParams.has('aui')) return
    url.searchParams.delete('muse')
    url.searchParams.delete('aui')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  } catch {
    /* ignore */
  }
}
