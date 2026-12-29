// Keep in sync with apps/api/src/deepseekChatFiles.ts.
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

/** File picker filter for chat attachments. */
export const CHAT_ATTACH_ACCEPT = [
  '.pdf,.doc,.docx,.ppt,.pptx,.png,.jpg,.jpeg,.webp,.gif',
  ...CHAT_USER_DATA_EXTS.map((ext) => `.${ext}`),
].join(',')

/** True for text, code, spreadsheets and ebooks, which skip layout parsing. */
export function isChatUserDataFile(filename: string, mime = ''): boolean {
  const dot = filename.lastIndexOf('.')
  const ext = dot >= 0 ? filename.slice(dot + 1).toLowerCase() : ''
  const type = mime.toLowerCase()
  if (PARSED_EXTS.has(ext)) return false
  if (USER_DATA_EXTS.has(ext)) return true
  return (
    type.startsWith('text/') ||
    /^application\/(json|ld\+json|xml|x-yaml|yaml|x-sh|javascript|x-javascript|sql|toml|epub\+zip|x-mobipocket-ebook|vnd\.ms-excel)/.test(
      type,
    ) ||
    type.includes('spreadsheetml')
  )
}
