import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const envPath = path.join(apiDir, '.env')
const envLocalPath = path.join(apiDir, '.env.local')

/** Load one env file, overriding empty shell vars and stripping a UTF-8 BOM if present. */
function loadEnvFile(filePath: string) {
  if (!fs.existsSync(filePath)) {
    dotenv.config({ path: filePath })
    return
  }
  const raw = fs.readFileSync(filePath)
  // Windows editors sometimes save with a BOM; dotenv then misses OPENAI_API_KEY.
  const text = raw.toString('utf8').replace(/^\uFEFF/, '')
  dotenv.config({ path: filePath, override: true })
  // Re-parse BOM-stripped contents so keys always win over empty system env.
  const parsed = dotenv.parse(text)
  for (const [key, value] of Object.entries(parsed)) {
    process.env[key] = value
  }
}

/** Load apps/api/.env then apps/api/.env.local (local overrides; both gitignored). */
function loadApiEnv() {
  loadEnvFile(envPath)
  loadEnvFile(envLocalPath)
}

loadApiEnv()

function trimUrl(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

export const env = {
  port: Number(process.env.PORT || 8787),
  // Strip internal whitespace — Windows editors often wrap long keys with a space.
  azureSpeechKey: (process.env.AZURE_SPEECH_KEY || '').replace(/\s+/g, ''),
  azureSpeechRegion: (process.env.AZURE_SPEECH_REGION || 'eastasia').trim(),
  /**
   * Azure AI Vision Read (OCR). Requires a dedicated Vision / multi-service key —
   * the Speech key alone does not grant OCR access.
   */
  azureVisionKey: (process.env.AZURE_VISION_KEY || '').replace(/\s+/g, ''),
  azureVisionEndpoint: trimUrl(
    process.env.AZURE_VISION_ENDPOINT ||
      (process.env.AZURE_VISION_KEY
        ? `https://${(process.env.AZURE_VISION_REGION || process.env.AZURE_SPEECH_REGION || 'eastasia').trim()}.api.cognitive.microsoft.com`
        : ''),
  ),
  openaiApiKey: (process.env.OPENAI_API_KEY || '').trim(),
  /** OpenAI-compatible base URL (e.g. https://api.deepseek.com/v1). Empty = official OpenAI. */
  openaiBaseUrl: trimUrl(process.env.OPENAI_BASE_URL || ''),
  openaiModel: (process.env.OPENAI_MODEL || 'gpt-4o-mini').trim(),
  /** Admin warns below this DeepSeek balance in USD (CNY balances use ~7x). */
  deepseekLowBalanceUsd: (() => {
    const n = Number(process.env.YUE_DEEPSEEK_LOW_BALANCE_USD)
    return Number.isFinite(n) && n > 0 ? n : 5
  })(),
  /**
   * DeepSeek Chat (#/chat) model. Defaults to `deepseek-flash` on DeepSeek hosts
   * so Solo/Cam can keep a different OPENAI_MODEL.
   */
  chatModel: (() => {
    const explicit = (process.env.YUE_CHAT_MODEL || '').trim()
    if (explicit) return explicit
    const host = `${trimUrl(process.env.OPENAI_BASE_URL || '')} ${(process.env.OPENAI_MODEL || '').trim()}`
    if (/deepseek/i.test(host)) return 'deepseek-flash'
    return (process.env.OPENAI_MODEL || 'gpt-4o-mini').trim()
  })(),
  /**
   * Vision LLM for Cam OCR fallback (calligraphy / foil).
   * Same key/host as translate by default — set OPENAI_VISION_MODEL to a vision-capable
   * model (e.g. deepseek-flash or gpt-4o-mini). Empty MODEL = fallback off.
   */
  openaiVisionApiKey: (
    process.env.OPENAI_VISION_API_KEY ||
    process.env.OPENAI_API_KEY ||
    ''
  ).trim(),
  openaiVisionBaseUrl: trimUrl(
    process.env.OPENAI_VISION_BASE_URL || process.env.OPENAI_BASE_URL || '',
  ),
  /** Empty = vision LLM fallback disabled (Azure Read only). */
  openaiVisionModel: (process.env.OPENAI_VISION_MODEL || '').trim(),
  /**
   * OpenAI Images for DeepSeek Chat `generate_image` tool.
   * Defaults to OPENAI_API_KEY but **clears base URL** unless OPENAI_IMAGE_BASE_URL is set —
   * DeepSeek Completions hosts do not serve /v1/images.
   */
  openaiImageApiKey: (
    process.env.OPENAI_IMAGE_API_KEY ||
    process.env.OPENAI_API_KEY ||
    ''
  ).trim(),
  openaiImageBaseUrl: trimUrl(process.env.OPENAI_IMAGE_BASE_URL || ''),
  /** DALL·E 3 returns URLs; gpt-image-* may return b64. */
  chatImageModel: (process.env.YUE_CHAT_IMAGE_MODEL || 'dall-e-3').trim(),
  /**
   * Google Gemini image generation for #/chat (preferred shared backend).
   * When set, Family users can generate without pasting an OpenAI key.
   * Note: Google’s Developer API bills image output (free tier no longer includes images).
   */
  geminiApiKey: (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    process.env.GOOGLE_AI_API_KEY ||
    ''
  ).trim(),
  /** Nano Banana / Flash image model id. */
  chatGeminiImageModel: (
    process.env.YUE_CHAT_GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image'
  ).trim(),
  /**
   * JSON array of extra remote MCP servers for #/chat plugins:
   * [{"id":"docs","name":"Docs","url":"https://…/mcp","headers":{"Authorization":"Bearer …"}}]
   * Same `id` as a generation preset (higgsfield/adobe/cursor) overrides that preset.
   */
  chatMcpServersJson: (process.env.YUE_CHAT_MCP_SERVERS || '').trim(),
  /** Higgsfield MCP — default URL; Bearer required to enable the plugin. */
  chatMcpHiggsfieldUrl: trimUrl(
    process.env.YUE_CHAT_MCP_HIGGSFIELD_URL || 'https://mcp.higgsfield.ai/mcp',
  ),
  chatMcpHiggsfieldToken: (process.env.YUE_CHAT_MCP_HIGGSFIELD_TOKEN || '').trim(),
  /** Adobe for creativity MCP — default URL; Bearer required to enable. */
  chatMcpAdobeUrl: trimUrl(
    process.env.YUE_CHAT_MCP_ADOBE_URL || 'https://adobe-creativity.adobe.io/mcp',
  ),
  chatMcpAdobeToken: (process.env.YUE_CHAT_MCP_ADOBE_TOKEN || '').trim(),
  /**
   * Cursor remote generation MCP — empty until Cursor publishes a hosted endpoint.
   * Set URL + token to light up the Cursor card in #/chat Plugins.
   */
  chatMcpCursorUrl: trimUrl(process.env.YUE_CHAT_MCP_CURSOR_URL || ''),
  chatMcpCursorToken: (process.env.YUE_CHAT_MCP_CURSOR_TOKEN || '').trim(),
  /**
   * AES key material for encrypting per-user #/chat plugin secrets (BYOK).
   * Defaults to hashing SUPABASE_SERVICE_ROLE when unset.
   */
  chatSecretsKey: (process.env.YUE_CHAT_SECRETS_KEY || '').trim(),
  /**
   * HMAC material for #/chat owner-fallback gate tokens (Family-equivalent chat only).
   * Falls back to YUE_CHAT_SECRETS_KEY / SUPABASE_SERVICE_ROLE hash when empty.
   */
  chatGateSecret: (process.env.YUE_CHAT_GATE_SECRET || '').trim(),
  /** IP rate limit for GET /api/chat/gate/challenge. 0 = disable. */
  chatGateChallengeRlPerMin: Number(process.env.YUE_CHAT_GATE_CHALLENGE_RL_PER_MIN || 20),
  /** IP rate limit for POST /api/chat/gate/unlock. 0 = disable. */
  chatGateUnlockRlPerMin: Number(process.env.YUE_CHAT_GATE_UNLOCK_RL_PER_MIN || 8),
  /**
   * Allow loading dictionaries under non-commercial licenses (words.hk).
   * Keep off for paid/ad-supported commercial deployments unless you have a separate license.
   */
  allowNoncommercialDicts: (process.env.YUE_ALLOW_NONCOMMERCIAL_DICTS || '0') === '1',
  /** Load words.hk gloss pack when present AND non-commercial gate is open. */
  enableWordshk: (process.env.YUE_ENABLE_WORDSHK || '0') === '1',
  freeLiveMinutes: Number(process.env.YUE_FREE_LIVE_MINUTES || 60),
  /** Soft analytics default for Free; Family/Business TTS is unlimited (see entitlements). */
  freeTtsChars: Number(process.env.YUE_FREE_TTS_CHARS || 30000),
  /**
   * Monthly Cam scan credits (hard gate on `/api/camera/scan`).
   * `cameraSeconds` from heartbeats are admin session logging only.
   * Legacy `YUE_*_CAMERA_MINUTES` accepted as fallback for guest (prod still sets it).
   */
  freeCameraScans: Number(process.env.YUE_FREE_CAMERA_SCANS || 120),
  familyCameraScans: Number(
    process.env.YUE_FAMILY_CAMERA_SCANS ||
      process.env.YUE_FAMILY_CAMERA_MINUTES ||
      process.env.YUE_PRO_CAMERA_MINUTES ||
      800,
  ),
  /** Free document pages / month (Cam → Documents). */
  freeDocsPages: Number(process.env.YUE_FREE_DOCS_PAGES || 40),
  /** Family document pages / month. Business is unlimited but counted. */
  familyDocsPages: Number(
    process.env.YUE_FAMILY_DOCS_PAGES || process.env.YUE_PRO_DOCS_PAGES || 400,
  ),
  /**
   * Hard monthly caps for multimodal LLM OCR fallback (Cam + Documents).
   * Generous for real calligraphy/foil use; stops signed-in burn attacks.
   * Business camera/docs minutes may be unlimited — AI vision is still capped.
   */
  freeAiVisionCount: Number(process.env.YUE_FREE_AI_VISION_COUNT || 200),
  familyAiVisionCount: Number(process.env.YUE_FAMILY_AI_VISION_COUNT || 2000),
  businessAiVisionCount: Number(process.env.YUE_BUSINESS_AI_VISION_COUNT || 10000),
  /**
   * Extra browser Origins for CORS (comma-separated). Rarely needed — production
   * already allows YUE_APP_URL ± www, plus localhost.
   */
  corsExtraOrigins: (process.env.YUE_CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean),
  freeAllowLive: (process.env.YUE_FREE_ALLOW_LIVE || '1') === '1',
  /** When 0, Free plan has no tap-to-play quota. Auto-speak stays a paid-plan flag. */
  freeAllowTts: (process.env.YUE_FREE_ALLOW_TTS || '1') === '1',
  freeAllowCamera: (process.env.YUE_FREE_ALLOW_CAMERA || '1') === '1',
  /** Fail-closed: metering + login gates on unless local `.env` sets YUE_OPEN_MODE=1. */
  openMode: (process.env.YUE_OPEN_MODE || '0') === '1',
  requireLogin: (process.env.YUE_REQUIRE_LOGIN || '1') === '1',
  /** Guest trial live minutes / month (0 = guests cannot use live). */
  guestLiveMinutes: Number(process.env.YUE_GUEST_LIVE_MINUTES || 30),
  /** Guest trial Cam scan credits / month (0 = guests cannot use Cam AR/Upload). */
  guestCameraScans: Number(
    process.env.YUE_GUEST_CAMERA_SCANS || process.env.YUE_GUEST_CAMERA_MINUTES || 30,
  ),
  /**
   * Guest-only per-IP rate limits (requests / rolling minute).
   * Signed-in users are not limited by these. Set 0 to disable a bucket.
   * TTS stays uncapped by IP (product — Azure TTS effectively free; still metered in usage).
   * In-memory Map — soft on multi-isolate Vercel.
   */
  guestRlTranslatePerMin: Number(process.env.YUE_GUEST_RL_TRANSLATE_PER_MIN || 30),
  guestRlBreakdownPerMin: Number(process.env.YUE_GUEST_RL_BREAKDOWN_PER_MIN || 20),
  guestRlSpeechTokenPerMin: Number(process.env.YUE_GUEST_RL_SPEECH_TOKEN_PER_MIN || 12),
  guestRlCameraScanPerMin: Number(process.env.YUE_GUEST_RL_CAMERA_SCAN_PER_MIN || 20),
  /** Public Web Push subscribe — all callers by IP. Set 0 to disable. */
  pushSubscribeRlPerMin: Number(process.env.YUE_PUSH_SUBSCRIBE_RL_PER_MIN || 20),
  /** Harbor Quest cloud sync / gift — per signed-in user. Set 0 to disable. */
  harborPutRlPerMin: Number(process.env.YUE_HARBOR_PUT_RL_PER_MIN || 120),
  harborGiftRlPerMin: Number(process.env.YUE_HARBOR_GIFT_RL_PER_MIN || 30),
  /** DeepSeek general chat (#/chat) — per signed-in user. Set 0 to disable. */
  chatRlPerMin: Number(process.env.YUE_CHAT_RL_PER_MIN || 40),
  /**
   * Chat Inbox sandbox driver: `stub` (default, in-process temp dir) or `fly`.
   * Fly requires FLY_API_TOKEN + FLY_APP — NEEDS_HUMAN secrets/billing.
   */
  sandboxDriver: (process.env.YUE_SANDBOX_DRIVER || 'stub').trim().toLowerCase(),
  flyApiToken: (process.env.FLY_API_TOKEN || '').trim(),
  flyApp: (process.env.FLY_APP || '').trim(),
  flyRegion: (process.env.FLY_REGION || '').trim(),
  flyImage: (process.env.FLY_IMAGE || 'node:22-bookworm-slim').trim(),
  /**
   * GitHub App for Chat Inbox clone/PR (Phase E). All three required.
   * NEEDS_HUMAN: Henry creates the App + installation.
   */
  githubAppId: (process.env.GITHUB_APP_ID || '').trim(),
  githubAppPrivateKey: (process.env.GITHUB_APP_PRIVATE_KEY || '').trim(),
  githubAppInstallationId: (process.env.GITHUB_APP_INSTALLATION_ID || '').trim(),
  /** Monthly DeepSeek Chat turns. 0 = unlimited. Family/Business only. */
  familyChatTurns: Number(process.env.YUE_FAMILY_CHAT_TURNS || 3000),
  businessChatTurns: Number(process.env.YUE_BUSINESS_CHAT_TURNS || 0),
  familyLiveMinutes: Number(
    process.env.YUE_FAMILY_LIVE_MINUTES || process.env.YUE_PRO_LIVE_MINUTES || 480,
  ),
  familyTtsChars: Number(
    process.env.YUE_FAMILY_TTS_CHARS || process.env.YUE_PRO_TTS_CHARS || 200000,
  ),
  businessLiveMinutes: Number(
    process.env.YUE_BUSINESS_LIVE_MINUTES || process.env.YUE_MAX_LIVE_MINUTES || 2400,
  ),
  businessTtsChars: Number(
    process.env.YUE_BUSINESS_TTS_CHARS || process.env.YUE_MAX_TTS_CHARS || 500000,
  ),
  appUrl: trimUrl(
    process.env.YUE_APP_URL ||
      (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:5173'),
  ),
  supabaseUrl: trimUrl(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || ''),
  supabaseServiceRole: (process.env.SUPABASE_SERVICE_ROLE || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  /** Public anon key — safe to expose to the browser (RLS still applies). */
  supabaseAnonKey: (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim(),
  stripeSecretKey: (process.env.STRIPE_SECRET_KEY || '').trim(),
  stripeWebhookSecret: (process.env.STRIPE_WEBHOOK_SECRET || '').trim(),
  stripePriceFamilyMonth: (
    process.env.STRIPE_PRICE_FAMILY_MONTH ||
    process.env.STRIPE_PRICE_PRO_MONTH ||
    ''
  ).trim(),
  stripePriceFamilyYear: (
    process.env.STRIPE_PRICE_FAMILY_YEAR ||
    process.env.STRIPE_PRICE_PRO_YEAR ||
    ''
  ).trim(),
  stripePriceBusinessMonth: (
    process.env.STRIPE_PRICE_BUSINESS_MONTH ||
    process.env.STRIPE_PRICE_MAX_MONTH ||
    ''
  ).trim(),
  stripePriceBusinessYear: (
    process.env.STRIPE_PRICE_BUSINESS_YEAR ||
    process.env.STRIPE_PRICE_MAX_YEAR ||
    ''
  ).trim(),
  /**
   * Comma-separated admin emails (case-insensitive).
   * Only these accounts can call /api/admin/* and see #/admin.
   */
  adminEmails: (process.env.YUE_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
  /** Resend API key for admin notification emails. */
  resendApiKey: (process.env.RESEND_API_KEY || '').trim(),
  /**
   * Resend Audience ID — new sign-ins are synced as contacts automatically.
   * Resend Dashboard → Audiences → copy the audience id (seg_… or uuid).
   */
  resendAudienceId: (process.env.RESEND_AUDIENCE_ID || '').trim(),
  /**
   * From address — must be a verified domain in Resend (or onboarding@resend.dev for tests).
   * Accepts `email@domain.com` or `Name <email@domain.com>`.
   * Common mistake `Name <noreply.domain.com>` (missing @) is normalized when possible.
   */
  notifyFromEmail: normalizeNotifyFrom(process.env.YUE_NOTIFY_FROM || ''),
  /**
   * Support / Reply-To address (does not need to be the Resend From domain).
   * Default: help@jyuttranslate.com (Microsoft 365 mailbox).
   * Override with YUE_SUPPORT_FROM. Used as Resend `replyTo` on user-facing and admin mail.
   */
  supportFromEmail: normalizeNotifyFrom(
    process.env.YUE_SUPPORT_FROM || 'JyutTranslate Help <help@jyuttranslate.com>',
  ),
  /**
   * Admin inboxes for sign-up / upgrade alerts. Falls back to YUE_ADMIN_EMAILS when unset.
   */
  adminNotifyEmails: (() => {
    const raw = (process.env.YUE_ADMIN_NOTIFY_EMAILS || process.env.YUE_ADMIN_EMAILS || '')
      .split(',')
      .map((e) => e.trim())
      .filter(Boolean)
    return raw
  })(),
  /** Shared secret for POST /api/internal/signup-notify (Database Webhook fallback). */
  notifyWebhookSecret: (process.env.YUE_NOTIFY_WEBHOOK_SECRET || '').trim(),
  /**
   * Supabase Auth Hook secret from Authentication → Hooks (Standard Webhooks `whsec_…`).
   * Preferred for sign-up alerts when Database Webhooks are unavailable.
   */
  supabaseAuthHookSecret: (process.env.SUPABASE_AUTH_HOOK_SECRET || '').trim(),
  /**
   * Supabase **Send Email** hook secret (Authentication → Hooks → Send Email).
   * When the hook is configured, user auth emails use React Email via Resend.
   */
  supabaseSendEmailHookSecret: (
    process.env.SUPABASE_SEND_EMAIL_HOOK_SECRET ||
    process.env.SEND_EMAIL_HOOK_SECRET ||
    ''
  ).trim(),
  /**
   * When 1, fold legacy per-user usage into household pools once per serverless instance
   * on cold start (idempotent). Set on deploy after migration 015, then remove when done.
   */
  runHouseholdUsageBackfill: (process.env.YUE_RUN_HOUSEHOLD_USAGE_BACKFILL || '0') === '1',
  /**
   * Web Push (PWA) VAPID keys — generate with `npx web-push generate-vapid-keys`.
   * Public key is safe to expose to the browser; private key stays on the API.
   */
  vapidPublicKey: (process.env.VAPID_PUBLIC_KEY || '').trim(),
  vapidPrivateKey: (process.env.VAPID_PRIVATE_KEY || '').trim(),
  /** Contact URI for VAPID (`mailto:` or `https:`). */
  vapidSubject: (process.env.VAPID_SUBJECT || 'mailto:help@jyuttranslate.com').trim(),
}

/**
 * Normalize Resend `from` to `email@domain` or `Name <email@domain>`.
 * Fixes the common Vercel typo `JyutTranslate <noreply.jyuttranslate.com>` (domain without @).
 */
export function normalizeNotifyFrom(raw: string): string {
  const s = raw.trim().replace(/^["']|["']$/g, '')
  if (!s) return ''

  const named = s.match(/^(.+?)\s*<([^<>]+)>\s*$/)
  if (named) {
    const display = named[1]!.trim()
    const addr = coerceEmailAddress(named[2]!.trim())
    if (!addr) return ''
    return `${display} <${addr}>`
  }

  return coerceEmailAddress(s) || ''
}

/** Turn `noreply.example.com` into `noreply@example.com` when @ is missing. */
function coerceEmailAddress(value: string): string | null {
  const v = value.trim()
  if (!v) return null
  if (v.includes('@')) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null
  }
  // noreply.jyuttranslate.com → noreply@jyuttranslate.com
  const parts = v.split('.')
  if (parts.length >= 3 && parts.every((p) => /^[a-zA-Z0-9-]+$/.test(p))) {
    const local = parts[0]!
    const domain = parts.slice(1).join('.')
    const email = `${local}@${domain}`
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null
  }
  return null
}

/** True when this email is on the YUE_ADMIN_EMAILS allowlist. */
export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email || !env.adminEmails.length) return false
  return env.adminEmails.includes(email.trim().toLowerCase())
}

/**
 * Resend `replyTo` for outbound mail. Prefer YUE_SUPPORT_FROM so replies land in Help
 * (O365 help@jyuttranslate.com), not the noreply From address.
 */
export function supportReplyTo(): string | undefined {
  return env.supportFromEmail || undefined
}

/** True when we can create a model client. */
export function openaiConfigured() {
  if (env.openaiApiKey) return true
  // Local Ollama / LM Studio often need no real key — base URL alone is enough.
  if (env.openaiBaseUrl && /localhost|127\.0\.0\.1/i.test(env.openaiBaseUrl)) return true
  return false
}

/** DeepSeek V4 enables thinking by default; reasoning tokens can exhaust max_tokens. */
function usesDeepSeekThinking() {
  return /deepseek/i.test(`${env.openaiBaseUrl} ${env.openaiModel}`)
}

/**
 * Extra Chat Completions fields for our translation models.
 * DeepSeek V4 thinking is on by default; put `thinking` on the JSON body
 * (Node SDK has no Python-style extra_body merge).
 */
export function llmChatExtras(): Record<string, unknown> {
  if (!usesDeepSeekThinking()) return {}
  return { thinking: { type: 'disabled' } }
}

/** True for the official DeepSeek API host (where `thinking` and `/user/balance` apply). */
export function isDeepSeekApiHost(baseUrl: string): boolean {
  try {
    const { protocol, hostname } = new URL(baseUrl.trim())
    return protocol === 'https:' && hostname === 'api.deepseek.com'
  } catch {
    return false
  }
}

export function cloudReady() {
  return Boolean(env.azureSpeechKey && openaiConfigured())
}

export function visionConfigured() {
  return Boolean(env.azureVisionKey && env.azureVisionEndpoint)
}

/** Multimodal LLM OCR fallback (calligraphy / foil). Requires OPENAI_VISION_MODEL. */
export function visionLlmConfigured() {
  return Boolean(env.openaiVisionApiKey && env.openaiVisionModel)
}

/** Absolute path to `apps/api/.env` — for server logs only; never put in public JSON. */
export function loadedEnvFilePath() {
  return envPath
}

/** Public / admin-safe model status — no filesystem paths or secret material. */
export function openaiStatus() {
  return {
    configured: openaiConfigured(),
    hasApiKey: Boolean(env.openaiApiKey),
    hasBaseUrl: Boolean(env.openaiBaseUrl),
    model: env.openaiModel,
    visionModel: env.openaiVisionModel || null,
    visionLlm: visionLlmConfigured(),
  }
}
