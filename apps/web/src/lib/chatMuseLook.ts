/**
 * Custom Muse portraits. Generated images are copied into IndexedDB so the
 * avatar survives the short-lived `/api/chat/generated-images` cache.
 */
export const CHAT_MUSE_LOOK_KEY = 'yue-chat-muse-look-v1'
export const CHAT_MUSE_LOOK_EVENT = 'yue-chat-muse-look'
export const CHAT_MUSE_LOOK_MAX = 8
export const CHAT_MUSE_LOOK_NAME_MAX = 24
export const CHAT_MUSE_LOOK_PROMPT_MAX = 400

const DB_NAME = 'yue-chat-muse-look-v1'
const STORE = 'looks'

export type ChatMuseLook = {
  id: string
  prompt: string
  createdAt: number
}

export type ChatMuseLookState = {
  selectedId: string | null
  name: string
  looks: ChatMuseLook[]
}

const objectUrls = new Map<string, string>()

function emit() {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(CHAT_MUSE_LOOK_EVENT))
}

export function normalizeChatMuseLookState(raw: unknown): ChatMuseLookState {
  const row = raw && typeof raw === 'object' ? (raw as Partial<ChatMuseLookState>) : {}
  const looksIn = Array.isArray(row.looks) ? row.looks : []
  const looks: ChatMuseLook[] = []
  for (const item of looksIn) {
    if (!item || typeof item !== 'object') continue
    const look = item as Partial<ChatMuseLook>
    const id = String(look.id || '').trim()
    if (!/^[0-9a-f-]{36}$/i.test(id)) continue
    looks.push({
      id,
      prompt: String(look.prompt || '').trim().slice(0, CHAT_MUSE_LOOK_PROMPT_MAX),
      createdAt: Number(look.createdAt) || Date.now(),
    })
    if (looks.length >= CHAT_MUSE_LOOK_MAX) break
  }
  const selected = String(row.selectedId || '').trim()
  return {
    selectedId: looks.some((look) => look.id === selected) ? selected : null,
    name: String(row.name || '').trim().slice(0, CHAT_MUSE_LOOK_NAME_MAX) || 'My Muse',
    looks,
  }
}

export function readChatMuseLookState(): ChatMuseLookState {
  try {
    const raw = localStorage.getItem(CHAT_MUSE_LOOK_KEY)
    if (!raw) return normalizeChatMuseLookState(null)
    return normalizeChatMuseLookState(JSON.parse(raw) as unknown)
  } catch {
    return normalizeChatMuseLookState(null)
  }
}

export function writeChatMuseLookState(state: ChatMuseLookState) {
  const next = normalizeChatMuseLookState(state)
  try {
    localStorage.setItem(CHAT_MUSE_LOOK_KEY, JSON.stringify(next))
  } catch {
    /* ignore */
  }
  emit()
  return next
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Could not open portrait storage.'))
  })
}

export async function saveChatMuseLookBlob(id: string, blob: Blob) {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(blob, id)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('Could not save portrait.'))
  })
  db.close()
  const prev = objectUrls.get(id)
  if (prev) URL.revokeObjectURL(prev)
  objectUrls.delete(id)
}

export async function readChatMuseLookObjectUrl(id: string): Promise<string | null> {
  const cached = objectUrls.get(id)
  if (cached) return cached
  const db = await openDb()
  const blob = await new Promise<Blob | null>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly')
    const req = tx.objectStore(STORE).get(id)
    req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null)
    req.onerror = () => reject(req.error ?? new Error('Could not read portrait.'))
  })
  db.close()
  if (!blob) return null
  const url = URL.createObjectURL(blob)
  objectUrls.set(id, url)
  return url
}

export async function deleteChatMuseLookBlob(id: string) {
  const prev = objectUrls.get(id)
  if (prev) URL.revokeObjectURL(prev)
  objectUrls.delete(id)
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).delete(id)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('Could not delete portrait.'))
  })
  db.close()
}

export async function rememberChatMuseLook(input: { id: string; prompt: string; blob: Blob }) {
  await saveChatMuseLookBlob(input.id, input.blob)
  const current = readChatMuseLookState()
  const looks = [{ id: input.id, prompt: input.prompt, createdAt: Date.now() }, ...current.looks.filter((look) => look.id !== input.id)]
  const dropped = looks.slice(CHAT_MUSE_LOOK_MAX)
  for (const look of dropped) await deleteChatMuseLookBlob(look.id)
  return writeChatMuseLookState({
    ...current,
    selectedId: input.id,
    looks: looks.slice(0, CHAT_MUSE_LOOK_MAX),
  })
}
