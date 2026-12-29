/**
 * DeepSeek account balance for Admin.
 * https://api-docs.deepseek.com/api/get-user-balance/
 */
import { env, isDeepSeekApiHost } from './env.js'

const BALANCE_URL = 'https://api.deepseek.com/user/balance'
const TIMEOUT_MS = 8_000
const CNY_PER_USD = 7

export type DeepSeekBalanceRow = {
  currency: string
  total: number
  granted: number
  toppedUp: number
  lowThreshold: number
}

export type DeepSeekBalance =
  | {
      status: 'ok'
      available: boolean
      low: boolean
      balances: DeepSeekBalanceRow[]
      checkedAt: string
    }
  | { status: 'unsupported' | 'unconfigured' | 'error'; message: string }

function lowThresholdFor(currency: string, usd: number): number {
  return currency === 'CNY' ? Math.round(usd * CNY_PER_USD * 100) / 100 : usd
}

function amount(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  if (typeof value === 'string' && !value.trim()) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

export function parseDeepSeekBalance(
  raw: unknown,
  thresholdUsd: number = env.deepseekLowBalanceUsd,
): DeepSeekBalance {
  const body = (raw && typeof raw === 'object' ? raw : {}) as {
    is_available?: unknown
    balance_infos?: unknown
  }
  if (typeof body.is_available !== 'boolean' || !Array.isArray(body.balance_infos)) {
    return { status: 'error', message: 'DeepSeek returned an unexpected balance response.' }
  }
  const balances: DeepSeekBalanceRow[] = []
  for (const item of body.balance_infos as unknown[]) {
    const row = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    const currency = typeof row.currency === 'string' ? row.currency.trim().toUpperCase() : ''
    const total = amount(row.total_balance)
    if (!/^[A-Z]{3}$/.test(currency) || total === null) continue
    balances.push({
      currency,
      total,
      granted: amount(row.granted_balance) ?? 0,
      toppedUp: amount(row.topped_up_balance) ?? 0,
      lowThreshold: lowThresholdFor(currency, thresholdUsd),
    })
  }
  // Accounts can list more than one currency; any funded one keeps the API working.
  const low = !body.is_available || balances.every((b) => b.total < b.lowThreshold)
  return { status: 'ok', available: body.is_available, low, balances, checkedAt: new Date().toISOString() }
}

/** Never throws and never forwards upstream error text, which can echo part of the key. */
export async function fetchDeepSeekBalance(
  opts: { apiKey?: string; baseUrl?: string; fetchImpl?: typeof fetch } = {},
): Promise<DeepSeekBalance> {
  const apiKey = opts.apiKey ?? env.openaiApiKey
  const baseUrl = opts.baseUrl ?? env.openaiBaseUrl
  if (!apiKey) return { status: 'unconfigured', message: 'No model API key is configured.' }
  if (!isDeepSeekApiHost(baseUrl)) {
    return { status: 'unsupported', message: 'Balance is only available when the model provider is DeepSeek.' }
  }
  try {
    const res = await (opts.fetchImpl ?? fetch)(BALANCE_URL, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (res.status === 401 || res.status === 403) {
      return { status: 'error', message: `DeepSeek rejected the API key (HTTP ${res.status}).` }
    }
    if (!res.ok) return { status: 'error', message: `DeepSeek balance lookup failed (HTTP ${res.status}).` }
    return parseDeepSeekBalance(await res.json())
  } catch {
    return { status: 'error', message: 'Could not reach DeepSeek for the balance.' }
  }
}
