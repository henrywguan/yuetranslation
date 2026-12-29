/**
 * Proxy DeepSeek Files API for #/chat attachments (PDF / Office / images).
 * Keeps the API key server-side; client only receives file-api-* ids.
 */
import type { Response } from 'express'
import { z } from 'zod'
import type { AuthedRequest } from './auth.js'
import { allowChatCallerRate, resolveChatCaller } from './chatGateUnlock.js'
import { env, openaiConfigured } from './env.js'
import type { GuestRequest } from './guest.js'

const MAX_BYTES = 6_000_000

type ChatFilePurpose = 'text_recognition' | 'rich_layout_recognition' | 'user_data'

// Keep in sync with apps/web/src/lib/chatFileTypes.ts.
/** Files DeepSeek takes as-is through `user_data` (no billable parsing). */
const CHAT_USER_DATA_EXTS = [
  'txt', 'text', 'md', 'markdown', 'mdx', 'rst', 'adoc', 'org', 'log', 'csv',
  'tsv', 'json', 'jsonl', 'ndjson', 'json5', 'jsonld', 'geojson', 'ipynb', 'xml', 'yaml',
  'yml', 'toml', 'ini', 'cfg', 'conf', 'properties', 'env', 'srt', 'vtt', 'html',
  'htm', 'css', 'scss', 'sass', 'less', 'js', 'mjs', 'cjs', 'jsx', 'ts',
  'mts', 'cts', 'tsx', 'vue', 'svelte', 'astro', 'py', 'pyi', 'rb', 'php',
  'java', 'kt', 'kts', 'scala', 'groovy', 'go', 'rs', 'c', 'h', 'cc',
  'cpp', 'cxx', 'hpp', 'hh', 'cs', 'fs', 'swift', 'm', 'mm', 'dart',
  'lua', 'pl', 'pm', 'r', 'jl', 'ex', 'exs', 'erl', 'hs', 'clj',
  'elm', 'ml', 'zig', 'nim', 'sh', 'bash', 'zsh', 'fish', 'bat', 'cmd',
  'ps1', 'sql', 'graphql', 'gql', 'proto', 'tf', 'hcl', 'cmake', 'gradle', 'mk',
  'tex', 'bib', 'diff', 'patch', 'svg', 'xlsx', 'xls', 'epub', 'mobi',
]
const USER_DATA_EXTS = new Set(CHAT_USER_DATA_EXTS)
const PARSED_EXTS = new Set(['pdf', 'doc', 'docx', 'ppt', 'pptx'])
const PARSED_MIME =
  /^application\/(pdf|msword|rtf|vnd\.ms-powerpoint|vnd\.openxmlformats-officedocument\.(wordprocessingml|presentationml))/i

function fileExt(filename: string): string {
  const dot = filename.lastIndexOf('.')
  return dot >= 0 ? filename.slice(dot + 1).toLowerCase() : ''
}

/** Text, code, spreadsheets and ebooks fail layout parsing, so route them server-side. */
export function resolveServerChatFilePurpose(
  filename: string,
  mime: string | undefined,
  requested: ChatFilePurpose,
): ChatFilePurpose {
  const ext = fileExt(filename)
  const type = (mime || '').toLowerCase()
  if (PARSED_EXTS.has(ext)) return requested === 'user_data' ? 'text_recognition' : requested
  if (USER_DATA_EXTS.has(ext)) return 'user_data'
  if (/^image\/(png|jpe?g|gif|webp)$/.test(type)) return 'user_data'
  if (PARSED_MIME.test(type)) return requested === 'user_data' ? 'text_recognition' : requested
  if (
    type.startsWith('text/') ||
    /^application\/(json|ld\+json|xml|x-yaml|yaml|x-sh|javascript|x-javascript|sql|toml|epub\+zip|x-mobipocket-ebook|vnd\.ms-excel)/.test(
      type,
    ) ||
    type.includes('spreadsheetml')
  ) {
    return 'user_data'
  }
  return requested
}

const BodySchema = z.object({
  filename: z.string().trim().min(1).max(200),
  mime: z.string().trim().max(120).optional(),
  dataBase64: z.string().min(1).max(10_000_000),
  purpose: z
    .enum(['text_recognition', 'rich_layout_recognition', 'user_data'])
    .optional()
    .default('text_recognition'),
})

function filesApiBase(openaiBaseUrl = env.openaiBaseUrl): string {
  const trimmed = openaiBaseUrl.trim().replace(/\/+$/, '')
  const withoutV1 = trimmed.replace(/\/v1$/i, '')
  return withoutV1 || 'https://api.deepseek.com'
}

/** POST /api/chat/files — upload+parse a document for chat context. */
export async function postDeepseekChatFile(req: AuthedRequest, res: Response) {
  const caller = await resolveChatCaller(req as GuestRequest, res)
  if (!caller) return

  if (!allowChatCallerRate(res, caller, 'deepseekChatFile', Math.min(10, env.chatRlPerMin || 10))) {
    return
  }

  if (!openaiConfigured() || !env.openaiApiKey) {
    res.status(503).json({ message: 'Chat model is not configured.' })
    return
  }

  const parsed = BodySchema.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ message: 'Invalid chat file payload.', code: 'chat_file_invalid' })
    return
  }

  let bytes: Buffer
  try {
    const raw = parsed.data.dataBase64.replace(/^data:[^;]+;base64,/, '')
    bytes = Buffer.from(raw, 'base64')
  } catch {
    res.status(400).json({ message: 'Invalid file encoding.', code: 'chat_file_invalid' })
    return
  }
  if (!bytes.length || bytes.length > MAX_BYTES) {
    res.status(400).json({
      message: `File too large (max ${Math.floor(MAX_BYTES / 1_000_000)} MB).`,
      code: 'chat_file_too_large',
    })
    return
  }

  const blob = new Blob([new Uint8Array(bytes)], {
    type: parsed.data.mime || 'application/octet-stream',
  })
  const url = `${filesApiBase()}/files`
  const upload = (purpose: ChatFilePurpose) => {
    const form = new FormData()
    // DeepSeek requires purpose before the file part.
    form.append('purpose', purpose)
    form.append('file', blob, parsed.data.filename)
    return fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.openaiApiKey}`,
      },
      body: form,
    })
  }
  let purpose = resolveServerChatFilePurpose(parsed.data.filename, parsed.data.mime, parsed.data.purpose)
  try {
    let resUp = await upload(purpose)
    // Uncommon source or config formats the parser rejects may still be plain text.
    if (
      resUp.status === 400 &&
      purpose !== 'user_data' &&
      !PARSED_EXTS.has(fileExt(parsed.data.filename)) &&
      !PARSED_MIME.test(parsed.data.mime || '') &&
      !bytes.subarray(0, 8_192).includes(0)
    ) {
      purpose = 'user_data'
      resUp = await upload(purpose)
    }
    const text = await resUp.text()
    if (!resUp.ok) {
      console.warn('[deepseek-chat] files upload failed', resUp.status, text.slice(0, 300))
      res.status(502).json({ message: 'File upload failed.', detail: text.slice(0, 200) })
      return
    }
    let data: { id?: string; filename?: string }
    try {
      data = JSON.parse(text) as { id?: string; filename?: string }
    } catch {
      res.status(502).json({ message: 'File upload returned invalid JSON.' })
      return
    }
    const fileId = String(data.id || '')
    if (!/^file-api-/.test(fileId)) {
      res.status(502).json({ message: 'File upload missing file id.' })
      return
    }
    res.json({
      ok: true,
      fileId,
      filename: data.filename || parsed.data.filename,
      purpose,
    })
  } catch (err) {
    console.warn('[deepseek-chat] files upload error', err instanceof Error ? err.message : err)
    res.status(502).json({ message: 'File upload failed.' })
  }
}
