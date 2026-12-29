import { useCallback, useEffect, useMemo, useState } from 'react'
import { RoleBadge } from '../components/RoleBadge'
import '../components/RoleBadge.css'
import { AdminResetUsageModal } from '../components/AdminResetUsageModal'
import { AdminBugReportsDashboard } from '../components/AdminBugReportsDashboard'
import { AdminEmailHub } from '../components/AdminEmailHub'
import { AdminPushHub } from '../components/AdminPushHub'
import { AdminPracticePartnerLab } from '../components/AdminPracticePartnerLab'
import {
  adminPatchBugReportStatus,
  adminResetUsage,
  adminSetDisabled,
  adminSetPlan,
  adminSetRole,
  downloadAdminUsersCsv,
  fetchAdminAudit,
  fetchAdminBugReports,
  fetchAdminDeepSeekBalance,
  fetchAdminMe,
  fetchAdminUserUsage,
  fetchAdminUsers,
    syncResendAudience,
  backfillHouseholdUsage,
  fetchAdminIncidentBanner,
  patchAdminIncidentBanner,
  type AdminAuditEntry,
  type AdminBugReport,
  type AdminDeepSeekBalance,
  type AdminListQuery,
  type AdminUser,
  type AdminUsageMonth,
} from '../lib/adminApi'
import { formatExactDuration } from '../lib/formatDuration'
import { openAuthScreen } from '../lib/auth'
import { navigate } from '../lib/useHashRoute'
import { openLearn } from '../lib/siteLinks'
import { useYueStore } from '../lib/store'
import { USER_ROLE_OPTIONS, type UserRole } from '../lib/userRoles'
import './AdminPage.css'

type Tab = 'users' | 'audit' | 'reports' | 'email' | 'push' | 'partner'

const ADMIN_NAV: { id: Tab; label: string }[] = [
  { id: 'users', label: 'Users' },
  { id: 'audit', label: 'Audit log' },
  { id: 'reports', label: 'Reports' },
  { id: 'email', label: 'Email' },
  { id: 'push', label: 'Push' },
  { id: 'partner', label: 'Practice Partner' },
]

function AdminNavIcon({ tab }: { tab: Tab }) {
  const common = {
    viewBox: '0 0 24 24',
    width: 18,
    height: 18,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
  }
  if (tab === 'users') {
    return (
      <svg {...common}>
        <path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2" />
        <circle cx="9" cy="7" r="3.2" />
        <path d="M22 21v-2a3.5 3.5 0 00-2.5-3.3M16.5 3.7a3.2 3.2 0 010 6.2" />
      </svg>
    )
  }
  if (tab === 'audit') {
    return (
      <svg {...common}>
        <path d="M8 6h11M8 12h11M8 18h11M4 6h.01M4 12h.01M4 18h.01" />
      </svg>
    )
  }
  if (tab === 'reports') {
    return (
      <svg {...common}>
        <path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z" />
        <path d="M14 3v5h5M9 13h6M9 17h4" />
      </svg>
    )
  }
  if (tab === 'email') {
    return (
      <svg {...common}>
        <path d="M4 6h16v12H4z" />
        <path d="M4 7l8 6 8-6" />
      </svg>
    )
  }
  if (tab === 'push') {
    return (
      <svg {...common}>
        <path d="M12 3v4M12 17v4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M3 12h4M17 12h4M4.9 19.1l2.8-2.8M16.3 7.7l2.8-2.8" />
        <circle cx="12" cy="12" r="3.2" />
      </svg>
    )
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="7.2" />
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2" />
    </svg>
  )
}

function HarborQuestNavIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width={18}
      height={18}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M3 17h18" />
      <path d="M5 17V11l7-5 7 5v6" />
      <path d="M9 17v-3h6v3" />
      <path d="M12 6V3" />
      <path d="M12 3l3 1.2" />
    </svg>
  )
}

function AdminHarborQuestLink({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <button
      type="button"
      className="admin-sidebar-link admin-sidebar-link--tool"
      onClick={() => {
        onNavigate?.()
        openLearn()
      }}
    >
      <HarborQuestNavIcon />
      <span>Harbor Quest</span>
    </button>
  )
}

function formatBalance(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount)
}

function AdminDeepSeekBalanceRow({
  balance,
  loading,
  onRefresh,
}: {
  balance: AdminDeepSeekBalance | null
  loading: boolean
  onRefresh: () => void
}) {
  const ok = balance?.status === 'ok' ? balance : null
  const first = ok?.balances[0]
  return (
    <div className="admin-balance" aria-live="polite">
      <div className="admin-balance-row">
        <span className="admin-balance-label">DeepSeek balance</span>
        {!balance ? <span className="admin-muted">Checking…</span> : null}
        {ok
          ? ok.balances.map((b) => (
              <span key={b.currency} className="admin-muted">
                <strong className="admin-balance-amount">{formatBalance(b.total, b.currency)}</strong>
                {' · '}
                {formatBalance(b.toppedUp, b.currency)} topped up,{' '}
                {formatBalance(b.granted, b.currency)} granted
              </span>
            ))
          : null}
        {ok && !first ? <span className="admin-muted">No balance reported</span> : null}
        {balance && balance.status !== 'ok' ? (
          <span className="admin-muted">{balance.message}</span>
        ) : null}
        {balance && (ok || balance.status === 'error') ? (
          <button
            type="button"
            className="admin-link-btn"
            disabled={loading}
            onClick={onRefresh}
          >
            {loading ? 'Checking…' : ok ? 'Refresh' : 'Retry'}
          </button>
        ) : null}
      </div>
      {ok?.low ? (
        <p className="admin-error admin-balance-warning" role="alert">
          {!ok.available
            ? 'DeepSeek reports this balance is too low for API calls. Translation and chat may be failing. Top up now.'
            : first
              ? `Low balance (below ${formatBalance(first.lowThreshold, first.currency)}). Top up DeepSeek before translation and chat stop working.`
              : 'DeepSeek reported no funds. Top up before translation and chat stop working.'}{' '}
          <a href="https://platform.deepseek.com/top_up" target="_blank" rel="noreferrer">
            Open DeepSeek billing
          </a>
        </p>
      ) : null}
    </div>
  )
}

function todayYmdUtc(): string {
  const d = new Date()
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}

function startOfCurrentMonthYmdUtc(): string {
  const d = new Date()
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`
}

function ymdFromIso(iso: string | null | undefined): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}

function daysAgoYmdUtc(days: number): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - days)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}

type RangePreset = 'this-month' | 'last-30' | 'all-time'

function presetRange(preset: RangePreset): { from: string; to: string } {
  const to = todayYmdUtc()
  if (preset === 'this-month') return { from: startOfCurrentMonthYmdUtc(), to }
  if (preset === 'last-30') return { from: daysAgoYmdUtc(29), to }
  return { from: '2025-01-01', to }
}

/** Prefer custom Account Hub username, then OAuth name, then email. */
function adminUserPrimary(u: Pick<AdminUser, 'username' | 'displayName' | 'email' | 'id'>): string {
  if (u.username) return `@${u.username}`
  return u.displayName || u.email || u.id.slice(0, 8)
}

function adminUserSubtitle(u: Pick<AdminUser, 'username' | 'displayName' | 'email'>): string | null {
  const parts: string[] = []
  if (u.username) {
    if (u.displayName) parts.push(u.displayName)
    if (u.email) parts.push(u.email)
  } else if (u.displayName && u.email) {
    parts.push(u.email)
  }
  return parts.length ? parts.join(' · ') : null
}

function monthInputFromKey(key: string): string {
  return key.replace('_', '-')
}

/** Current billing month key (`YYYY_MM`, UTC). */
function currentMonthKey(): string {
  return new Date().toISOString().slice(0, 7).replace('-', '_')
}

export function AdminPage() {
  const [tab, setTab] = useState<Tab>('users')
  const [navOpen, setNavOpen] = useState(false)
  const [gate, setGate] = useState<'loading' | 'ok' | 'denied'>('loading')
  const [adminEmail, setAdminEmail] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const [rangeFrom, setRangeFrom] = useState(startOfCurrentMonthYmdUtc)
  const [rangeTo, setRangeTo] = useState(todayYmdUtc)
  const [rangePreset, setRangePreset] = useState<RangePreset>('this-month')
  const [q, setQ] = useState('')
  const [qDebounced, setQDebounced] = useState('')
  const [plan, setPlan] = useState('all')
  const [overQuota, setOverQuota] = useState(false)
  const [disabledOnly, setDisabledOnly] = useState(false)
  const [sort, setSort] = useState<AdminListQuery['sort']>('createdAt')
  const [dir, setDir] = useState<'asc' | 'desc'>('desc')

  const [users, setUsers] = useState<AdminUser[]>([])
  const [count, setCount] = useState(0)
  const [selected, setSelected] = useState<AdminUser | null>(null)
  const [editingRoleUserId, setEditingRoleUserId] = useState<string | null>(null)
  const [usageMonths, setUsageMonths] = useState<AdminUsageMonth[]>([])
  const [usageTotal, setUsageTotal] = useState<AdminUsageMonth | null>(null)
  const [audit, setAudit] = useState<AdminAuditEntry[]>([])
  const [reports, setReports] = useState<AdminBugReport[]>([])
  const [selectedReport, setSelectedReport] = useState<AdminBugReport | null>(null)
  const [resendSyncMsg, setResendSyncMsg] = useState('')
  const [usageBackfillMsg, setUsageBackfillMsg] = useState('')
  const [incidentEnabled, setIncidentEnabled] = useState(false)
  const [incidentBusy, setIncidentBusy] = useState(false)
  const [incidentMsg, setIncidentMsg] = useState('')
  const [deepseekBalance, setDeepseekBalance] = useState<AdminDeepSeekBalance | null>(null)
  const [balanceLoading, setBalanceLoading] = useState(false)
  const loadBootstrap = useYueStore((s) => s.loadBootstrap)
  const [resetUser, setResetUser] = useState<AdminUser | null>(null)

  useEffect(() => {
    const t = window.setTimeout(() => setQDebounced(q.trim()), 250)
    return () => window.clearTimeout(t)
  }, [q])

  useEffect(() => {
    let cancelled = false
    void fetchAdminMe()
      .then((me) => {
        if (cancelled) return
        setAdminEmail(me.email || '')
        setGate('ok')
      })
      .catch((e: { status?: number }) => {
        if (cancelled) return
        setGate(e.status === 401 ? 'denied' : 'denied')
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (gate !== 'ok') return
    let cancelled = false
    void fetchAdminIncidentBanner()
      .then(({ incidentBanner }) => {
        if (!cancelled) setIncidentEnabled(incidentBanner.enabled)
      })
      .catch(() => {
        if (!cancelled) setIncidentMsg('Could not load incident banner status.')
      })
    return () => {
      cancelled = true
    }
  }, [gate])

  const reloadDeepseekBalance = useCallback(async () => {
    setBalanceLoading(true)
    try {
      setDeepseekBalance(await fetchAdminDeepSeekBalance())
    } catch {
      setDeepseekBalance({ status: 'error', message: 'Could not load the DeepSeek balance.' })
    } finally {
      setBalanceLoading(false)
    }
  }, [])

  useEffect(() => {
    if (gate === 'ok') void reloadDeepseekBalance()
  }, [gate, reloadDeepseekBalance])

  useEffect(() => {
    if (!navOpen) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [navOpen])

  const selectTab = (next: Tab) => {
    setTab(next)
    setNavOpen(false)
  }

  const listParams = useMemo<AdminListQuery>(
    () => ({
      from: rangeFrom,
      to: rangeTo,
      q: qDebounced || undefined,
      plan,
      overQuota,
      disabled: disabledOnly,
      sort,
      dir,
    }),
    [rangeFrom, rangeTo, qDebounced, plan, overQuota, disabledOnly, sort, dir],
  )

  const usageRange = useMemo(() => ({ from: rangeFrom, to: rangeTo }), [rangeFrom, rangeTo])

  const reloadUsers = useCallback(async () => {
    setBusy(true)
    setError('')
    try {
      const data = await fetchAdminUsers(listParams)
      setUsers(data.users)
      setCount(data.count)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load users')
    } finally {
      setBusy(false)
    }
  }, [listParams])

  const reloadAudit = useCallback(async () => {
    setBusy(true)
    setError('')
    try {
      const data = await fetchAdminAudit(150)
      setAudit(data.entries)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load audit log')
    } finally {
      setBusy(false)
    }
  }, [])

  const reloadReports = useCallback(async () => {
    setBusy(true)
    setError('')
    try {
      const data = await fetchAdminBugReports(150)
      setReports(data.reports)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load bug reports')
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    if (gate !== 'ok') return
    if (tab === 'users') void reloadUsers()
    else if (tab === 'audit') void reloadAudit()
    else if (tab === 'reports') void reloadReports()
  }, [gate, tab, reloadUsers, reloadAudit, reloadReports])

  const loadUserUsage = useCallback(
    async (user: AdminUser) => {
      setError('')
      try {
        const data = await fetchAdminUserUsage(user.id, usageRange)
        setUsageMonths(data.months)
        setUsageTotal(data.total)
      } catch (e) {
        setUsageMonths([])
        setUsageTotal(null)
        setError(e instanceof Error ? e.message : 'Failed to load usage history')
      }
    },
    [usageRange],
  )

  const openUser = async (user: AdminUser) => {
    setSelected(user)
    await loadUserUsage(user)
  }

  useEffect(() => {
    if (!selected || tab !== 'users') return
    void loadUserUsage(selected)
  }, [selected, tab, loadUserUsage])

  const onSetPlan = async (user: AdminUser, next: 'free' | 'family' | 'business') => {
    if (next === user.plan) return
    if (!window.confirm(`Set ${user.email || user.id} to ${next}?`)) return
    setBusy(true)
    setError('')
    try {
      await adminSetPlan(user.id, next)
      await reloadUsers()
      if (selected?.id === user.id) {
        setSelected({ ...user, plan: next })
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Plan update failed')
    } finally {
      setBusy(false)
    }
  }

  const onSetRole = async (user: AdminUser, next: UserRole | null) => {
    if (next === user.role) {
      setEditingRoleUserId(null)
      return
    }
    const label = next ? USER_ROLE_OPTIONS.find((o) => o.value === next)?.label ?? next : 'None'
    if (!window.confirm(`Set role for ${user.email || user.id} to ${label}?`)) return
    setBusy(true)
    setError('')
    try {
      await adminSetRole(user.id, next)
      setEditingRoleUserId(null)
      await reloadUsers()
      if (selected?.id === user.id) {
        setSelected({ ...user, role: next })
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Role update failed')
    } finally {
      setBusy(false)
    }
  }

  const onSubmitResetUsage = async (patch: {
    liveSeconds?: number
    ttsChars?: number
    cameraSeconds?: number
    docsPages?: number
  }) => {
    if (!resetUser) return
    const month = currentMonthKey()
    setBusy(true)
    setError('')
    try {
      await adminResetUsage(resetUser.id, { month, ...patch })
      setResetUser(null)
      await reloadUsers()
      if (selected?.id === resetUser.id) {
        await openUser({
          ...resetUser,
          liveSeconds: patch.liveSeconds ?? resetUser.liveSeconds,
          ttsChars: patch.ttsChars ?? resetUser.ttsChars,
          cameraSeconds: patch.cameraSeconds ?? resetUser.cameraSeconds,
          docsPages: patch.docsPages ?? resetUser.docsPages,
        })
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Reset failed')
    } finally {
      setBusy(false)
    }
  }

  const onToggleBan = async (user: AdminUser) => {
    const next = !user.disabled
    const verb = next ? 'Ban' : 'Unban'
    if (!window.confirm(`${verb} ${user.email || user.id}?`)) return
    setBusy(true)
    setError('')
    try {
      await adminSetDisabled(user.id, next)
      await reloadUsers()
      if (selected?.id === user.id) setSelected({ ...user, disabled: next, plan: next ? 'free' : user.plan })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ban update failed')
    } finally {
      setBusy(false)
    }
  }

  const onRangePreset = (preset: RangePreset) => {
    setRangePreset(preset)
    const { from, to } = presetRange(preset)
    setRangeFrom(from)
    setRangeTo(to)
  }

  const onSinceJoined = () => {
    if (!selected?.createdAt) return
    const joined = ymdFromIso(selected.createdAt)
    if (!joined) return
    setRangePreset('all-time')
    setRangeFrom(joined)
    setRangeTo(todayYmdUtc())
  }

  const onExport = async () => {
    setBusy(true)
    setError('')
    try {
      await downloadAdminUsersCsv(listParams)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed')
    } finally {
      setBusy(false)
    }
  }

  const onSyncResendAudience = async () => {
    if (
      !window.confirm(
        'Scan all Supabase users and add their emails to your Resend Audience? This may take a minute.',
      )
    ) {
      return
    }
    setBusy(true)
    setError('')
    setResendSyncMsg('')
    try {
      const result = await syncResendAudience()
      setResendSyncMsg(
        `Resend: ${result.synced} synced, ${result.skipped} skipped (no email), ${result.failed} failed (${result.scanned} scanned).`,
      )
      if (tab === 'audit') void reloadAudit()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Resend sync failed')
    } finally {
      setBusy(false)
    }
  }

  const onBackfillHouseholdUsage = async () => {
    if (
      !window.confirm(
        'Fold legacy per-user usage into household pools for all months? Safe to re-run. This may take a minute.',
      )
    ) {
      return
    }
    setBusy(true)
    setError('')
    setUsageBackfillMsg('')
    try {
      const result = await backfillHouseholdUsage()
      setUsageBackfillMsg(
        `Usage backfill: ${result.householdsEnsured} households created, ${result.householdsMerged} merged, ${result.monthsMerged} month-rows processed.`,
      )
      await reloadUsers()
      if (tab === 'audit') void reloadAudit()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Household usage backfill failed')
    } finally {
      setBusy(false)
    }
  }

  const onToggleIncidentBanner = async () => {
    const next = !incidentEnabled
    if (
      next &&
      !window.confirm(
        'Show the incident banner site-wide? Visitors will see a scrolling alert at the top.',
      )
    ) {
      return
    }
    setIncidentBusy(true)
    setIncidentMsg('')
    setError('')
    try {
      const { incidentBanner } = await patchAdminIncidentBanner(next)
      setIncidentEnabled(incidentBanner.enabled)
      setIncidentMsg(
        incidentBanner.enabled
          ? 'Incident banner is live on the site.'
          : 'Incident banner is hidden.',
      )
      await loadBootstrap()
      if (tab === 'audit') void reloadAudit()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update incident banner')
    } finally {
      setIncidentBusy(false)
    }
  }

  const onSetReportStatus = async (report: AdminBugReport, status: AdminBugReport['status']) => {
    if (status === report.status) return
    setBusy(true)
    setError('')
    try {
      await adminPatchBugReportStatus(report.id, status)
      await reloadReports()
      if (selectedReport?.id === report.id) {
        // Closing a report collapses the detail panel.
        if (status === 'closed') setSelectedReport(null)
        else setSelectedReport({ ...report, status })
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update report')
    } finally {
      setBusy(false)
    }
  }

  const onBulkSetReportStatus = async (
    batch: AdminBugReport[],
    status: AdminBugReport['status'],
  ) => {
    const targets = batch.filter((r) => r.status !== status)
    if (!targets.length) return
    setBusy(true)
    setError('')
    try {
      const results = await Promise.allSettled(
        targets.map((r) => adminPatchBugReportStatus(r.id, status)),
      )
      const failed = results.filter((r) => r.status === 'rejected').length
      await reloadReports()
      if (selectedReport && targets.some((r) => r.id === selectedReport.id)) {
        if (status === 'closed') setSelectedReport(null)
        else setSelectedReport({ ...selectedReport, status })
      }
      if (failed) {
        setError(`Updated ${targets.length - failed} of ${targets.length}; ${failed} failed.`)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update reports')
    } finally {
      setBusy(false)
    }
  }

  const onSort = (key: NonNullable<AdminListQuery['sort']>) => {
    if (sort === key) setDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else {
      setSort(key)
      setDir(key === 'email' || key === 'plan' ? 'asc' : 'desc')
    }
  }

  if (gate === 'loading') {
    return (
      <div className="admin-page">
        <p className="admin-muted">Checking admin access…</p>
      </div>
    )
  }

  if (gate === 'denied') {
    return (
      <div className="admin-page">
        <header className="admin-header">
          <button type="button" className="admin-link-btn" onClick={() => navigate('home')}>
            ← Home
          </button>
          <h1>Admin</h1>
        </header>
        <p className="admin-error">Admin access required. Sign in with an allowlisted email.</p>
        <button type="button" className="admin-btn" onClick={() => openAuthScreen()}>
          Sign in
        </button>
      </div>
    )
  }

  return (
    <div className="admin-shell">
      <aside className="admin-sidebar" aria-label="Admin navigation">
        <div className="admin-sidebar-brand">
          <p className="admin-sidebar-kicker">JyutTranslate</p>
          <h1 className="admin-sidebar-title">Admin</h1>
        </div>
        <nav className="admin-sidebar-nav" aria-label="Sections">
          {ADMIN_NAV.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`admin-sidebar-link${tab === item.id ? ' is-active' : ''}`}
              aria-current={tab === item.id ? 'page' : undefined}
              onClick={() => selectTab(item.id)}
            >
              <AdminNavIcon tab={item.id} />
              <span>{item.label}</span>
            </button>
          ))}
          <AdminHarborQuestLink />
        </nav>
        <div className="admin-sidebar-footer">
          <button type="button" className="admin-sidebar-back" onClick={() => navigate('app')}>
            ← Back to app
          </button>
          <p className="admin-sidebar-email" title={adminEmail || 'admin'}>
            {adminEmail || 'admin'}
          </p>
        </div>
      </aside>

      {navOpen ? (
        <div className="admin-nav-drawer" role="dialog" aria-modal="true" aria-label="Admin menu">
          <button
            type="button"
            className="admin-nav-backdrop"
            aria-label="Close menu"
            onClick={() => setNavOpen(false)}
          />
          <aside className="admin-sidebar admin-sidebar--drawer">
            <div className="admin-sidebar-brand">
              <div className="admin-sidebar-brand-row">
                <div>
                  <p className="admin-sidebar-kicker">JyutTranslate</p>
                  <h1 className="admin-sidebar-title">Admin</h1>
                </div>
                <button
                  type="button"
                  className="admin-nav-close"
                  aria-label="Close menu"
                  onClick={() => setNavOpen(false)}
                >
                  ×
                </button>
              </div>
            </div>
            <nav className="admin-sidebar-nav" aria-label="Sections">
              {ADMIN_NAV.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`admin-sidebar-link${tab === item.id ? ' is-active' : ''}`}
                  aria-current={tab === item.id ? 'page' : undefined}
                  onClick={() => selectTab(item.id)}
                >
                  <AdminNavIcon tab={item.id} />
                  <span>{item.label}</span>
                </button>
              ))}
              <AdminHarborQuestLink onNavigate={() => setNavOpen(false)} />
            </nav>
            <div className="admin-sidebar-footer">
              <button type="button" className="admin-sidebar-back" onClick={() => navigate('app')}>
                ← Back to app
              </button>
              <p className="admin-sidebar-email" title={adminEmail || 'admin'}>
                {adminEmail || 'admin'}
              </p>
            </div>
          </aside>
        </div>
      ) : null}

      <div className="admin-main">
        <header className="admin-header">
          <div className="admin-header-row">
            <button
              type="button"
              className="admin-nav-toggle"
              aria-label="Open admin menu"
              aria-expanded={navOpen}
              onClick={() => setNavOpen(true)}
            >
              <span className="admin-nav-toggle-bars" aria-hidden="true" />
              Menu
            </button>
            <p className="admin-muted admin-header-email">Signed in as {adminEmail || 'admin'}</p>
          </div>
          <h1 className="admin-main-title">
            {ADMIN_NAV.find((item) => item.id === tab)?.label || 'Admin'}
          </h1>
        </header>

      {tab !== 'partner' ? (
        <section className="admin-ops-card" aria-label="Site status">
          <div className="admin-ops-card-head">
            <h2>Site status</h2>
            <label className="admin-check admin-ops-toggle">
              <input
                type="checkbox"
                checked={incidentEnabled}
                disabled={incidentBusy || busy}
                onChange={() => void onToggleIncidentBanner()}
              />
              Show incident banner
            </label>
          </div>
          <p className="admin-muted">
            When on, a scrolling banner appears at the top of the whole site: “The app is currently
            experiencing issues and is being worked on.”
          </p>
          {incidentMsg ? <p className="admin-muted">{incidentMsg}</p> : null}
          <AdminDeepSeekBalanceRow
            balance={deepseekBalance}
            loading={balanceLoading}
            onRefresh={() => void reloadDeepseekBalance()}
          />
        </section>
      ) : null}

      {error ? <p className="admin-error">{error}</p> : null}

      {tab === 'users' ? (
        <>
          <section className="admin-filters" aria-label="Filters">
            <label>
              Range
              <select
                value={rangePreset}
                onChange={(e) => onRangePreset(e.target.value as RangePreset)}
              >
                <option value="this-month">This month</option>
                <option value="last-30">Last 30 days</option>
                <option value="all-time">All time</option>
              </select>
            </label>
            <label>
              From
              <input
                type="date"
                value={rangeFrom}
                onChange={(e) => {
                  setRangePreset('all-time')
                  setRangeFrom(e.target.value || startOfCurrentMonthYmdUtc())
                }}
              />
            </label>
            <label>
              To
              <input
                type="date"
                value={rangeTo}
                onChange={(e) => {
                  setRangePreset('all-time')
                  setRangeTo(e.target.value || todayYmdUtc())
                }}
              />
            </label>
            <label className="admin-grow">
              Search
              <input
                type="search"
                placeholder="Email, username, name, or id"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </label>
            <label>
              Plan
              <select value={plan} onChange={(e) => setPlan(e.target.value)}>
                <option value="all">All</option>
                <option value="free">Free</option>
                <option value="family">Family</option>
                <option value="business">Business</option>
              </select>
            </label>
            <label className="admin-check">
              <input
                type="checkbox"
                checked={overQuota}
                onChange={(e) => setOverQuota(e.target.checked)}
              />
              Over quota
            </label>
            <label className="admin-check">
              <input
                type="checkbox"
                checked={disabledOnly}
                onChange={(e) => setDisabledOnly(e.target.checked)}
              />
              Banned
            </label>
            <button type="button" className="admin-btn" disabled={busy} onClick={() => void onExport()}>
              Export CSV
            </button>
            <button
              type="button"
              className="admin-btn admin-btn--secondary"
              disabled={busy}
              onClick={() => void onSyncResendAudience()}
            >
              Sync Resend audience
            </button>
            <button
              type="button"
              className="admin-btn admin-btn--secondary"
              disabled={busy}
              onClick={() => void onBackfillHouseholdUsage()}
            >
              Backfill household usage
            </button>
          </section>

          {resendSyncMsg ? <p className="admin-muted">{resendSyncMsg}</p> : null}
          {usageBackfillMsg ? <p className="admin-muted">{usageBackfillMsg}</p> : null}

          <p className="admin-muted">
            {busy ? 'Loading…' : `${count} user${count === 1 ? '' : 's'}`} · {rangeFrom} →{' '}
            {rangeTo}
            <span className="admin-sub"> (usage summed by calendar month)</span>
          </p>

          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>
                    <button type="button" className="admin-sort" onClick={() => onSort('email')}>
                      User{sort === 'email' ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                  <th>
                    <button type="button" className="admin-sort" onClick={() => onSort('plan')}>
                      Plan{sort === 'plan' ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                  <th>
                    <button type="button" className="admin-sort" onClick={() => onSort('role')}>
                      Role{sort === 'role' ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                  <th>
                    <button type="button" className="admin-sort" onClick={() => onSort('liveSeconds')}>
                      Live{sort === 'liveSeconds' ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                  <th>
                    <button type="button" className="admin-sort" onClick={() => onSort('ttsChars')}>
                      TTS{sort === 'ttsChars' ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                  <th>
                    <button
                      type="button"
                      className="admin-sort"
                      onClick={() => onSort('translateCount')}
                    >
                      Translate{sort === 'translateCount' ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                  <th>
                    <button type="button" className="admin-sort" onClick={() => onSort('cameraSeconds')}>
                      Cam{sort === 'cameraSeconds' ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                  <th>
                    <button type="button" className="admin-sort" onClick={() => onSort('aiVisionCount')}>
                      AI vision{sort === 'aiVisionCount' ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                  <th>
                    <button
                      type="button"
                      className="admin-sort"
                      onClick={() => onSort('harborQuestCount')}
                    >
                      Harbor{sort === 'harborQuestCount' ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                  <th>
                    <button
                      type="button"
                      className="admin-sort"
                      onClick={() => onSort('practicePartnerCount')}
                    >
                      Partner{sort === 'practicePartnerCount' ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                  <th>
                    <button type="button" className="admin-sort" onClick={() => onSort('docsPages')}>
                      Docs{sort === 'docsPages' ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                  <th>
                    <button type="button" className="admin-sort" onClick={() => onSort('createdAt')}>
                      Joined{sort === 'createdAt' ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className={u.disabled ? 'is-disabled' : u.overQuota ? 'is-over' : ''}>
                    <td>
                      <button type="button" className="admin-user-btn" onClick={() => void openUser(u)}>
                        <strong className="admin-user-primary">{adminUserPrimary(u)}</strong>
                        {adminUserSubtitle(u) ? (
                          <span className="admin-sub">{adminUserSubtitle(u)}</span>
                        ) : null}
                        {u.disabled ? <span className="admin-badge">Banned</span> : null}
                        {u.overQuota && !u.disabled ? (
                          <span className="admin-badge admin-badge--warn">Over quota</span>
                        ) : null}
                      </button>
                    </td>
                    <td>
                      <select
                        value={u.plan}
                        disabled={busy || u.disabled}
                        onChange={(e) =>
                          void onSetPlan(u, e.target.value as 'free' | 'family' | 'business')
                        }
                        aria-label={`Plan for ${u.email || u.id}`}
                      >
                        <option value="free">free</option>
                        <option value="family">family</option>
                        <option value="business">business</option>
                      </select>
                    </td>
                    <td className="admin-role-cell">
                      {u.role && editingRoleUserId !== u.id ? (
                        <RoleBadge role={u.role} onClick={() => setEditingRoleUserId(u.id)} />
                      ) : (
                        <span className="admin-role-edit">
                          {editingRoleUserId === u.id ? (
                            <button
                              type="button"
                              className="admin-plan-edit-cancel"
                              onClick={() => setEditingRoleUserId(null)}
                              aria-label="Cancel role edit"
                            >
                              ←
                            </button>
                          ) : null}
                          <select
                            value={u.role ?? ''}
                            disabled={busy}
                            autoFocus={editingRoleUserId === u.id}
                            onChange={(e) => {
                              const value = e.target.value
                              void onSetRole(
                                u,
                                value === '' ? null : (value as UserRole),
                              )
                            }}
                            aria-label={`Role for ${u.email || u.id}`}
                          >
                            {USER_ROLE_OPTIONS.map((opt) => (
                              <option key={opt.label} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </span>
                      )}
                    </td>
                    <td title={`${u.liveSeconds} / ${u.liveLimitSeconds} s`}>
                      {formatExactDuration(u.liveSeconds)}
                    </td>
                    <td>
                      {u.ttsChars.toLocaleString()}
                      <span className="admin-sub"> / {u.ttsLimitChars.toLocaleString()}</span>
                    </td>
                    <td>{u.translateCount.toLocaleString()}</td>
                    <td
                      title={
                        u.cameraLimitScans > 0
                          ? `${u.cameraTranslateCount} / ${u.cameraLimitScans} scans · ${u.cameraSeconds}s session`
                          : `${u.cameraTranslateCount} scans · ${u.cameraSeconds}s session`
                      }
                    >
                      {u.cameraTranslateCount.toLocaleString()}
                      {u.cameraLimitScans > 0 ? (
                        <span className="admin-sub"> / {u.cameraLimitScans.toLocaleString()}</span>
                      ) : (
                        <span className="admin-sub"> / ∞</span>
                      )}
                      {u.cameraSeconds > 0 ? (
                        <span className="admin-sub"> · {formatExactDuration(u.cameraSeconds)} sess</span>
                      ) : null}
                    </td>
                    <td title="Multimodal LLM OCR fallbacks (view-only; no hard cap)">
                      {(u.aiVisionCount ?? 0).toLocaleString()}
                    </td>
                    <td title="Harbor Quest correct answers (view-only; no hard cap)">
                      {(u.harborQuestCount ?? 0).toLocaleString()}
                    </td>
                    <td title="Practice Partner LLM chat turns (view-only; no hard cap)">
                      {(u.practicePartnerCount ?? 0).toLocaleString()}
                    </td>
                    <td
                      title={
                        u.docsLimitPages > 0
                          ? `${u.docsPages} / ${u.docsLimitPages} pages`
                          : `${u.docsPages} pages (unlimited)`
                      }
                    >
                      {(u.docsPages ?? 0).toLocaleString()}
                      {u.docsLimitPages > 0 ? (
                        <span className="admin-sub"> / {u.docsLimitPages.toLocaleString()}</span>
                      ) : null}
                    </td>
                    <td>{u.createdAt ? new Date(u.createdAt).toLocaleDateString() : '—'}</td>
                    <td className="admin-actions">
                      {u.stripeDashboardUrl ? (
                        <a
                          href={u.stripeDashboardUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="admin-link-btn"
                        >
                          Stripe
                        </a>
                      ) : null}
                      <div className="admin-action-group">
                        <button
                          type="button"
                          className="admin-action-btn"
                          disabled={busy}
                          onClick={() => setResetUser(u)}
                        >
                          Reset
                        </button>
                        <button
                          type="button"
                          className={`admin-action-btn${u.disabled ? '' : ' admin-action-btn--danger'}`}
                          disabled={busy}
                          onClick={() => void onToggleBan(u)}
                        >
                          {u.disabled ? 'Unban' : 'Ban'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {!users.length && !busy ? (
                  <tr>
                    <td colSpan={10} className="admin-muted">
                      No users match these filters.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          {selected ? (
            <aside className="admin-detail" aria-label="User usage detail">
              <header className="admin-detail-header">
                <div>
                  <h2>{adminUserPrimary(selected)}</h2>
                  {adminUserSubtitle(selected) ? (
                    <p className="admin-muted">{adminUserSubtitle(selected)}</p>
                  ) : null}
                  <p className="admin-muted">
                    {rangeFrom} → {rangeTo}
                    {selected.createdAt ? (
                      <>
                        {' '}
                        · joined {new Date(selected.createdAt).toLocaleDateString()}
                      </>
                    ) : null}
                  </p>
                </div>
                <div className="admin-detail-actions">
                  {selected.createdAt ? (
                    <button type="button" className="admin-link-btn" onClick={onSinceJoined}>
                      Since joined
                    </button>
                  ) : null}
                  <button type="button" className="admin-link-btn" onClick={() => setSelected(null)}>
                    Close
                  </button>
                </div>
              </header>
              {usageTotal ? (
                <p className="admin-usage-total">
                  Total · Live {formatExactDuration(usageTotal.liveSeconds)} · TTS{' '}
                  {usageTotal.ttsChars.toLocaleString()} · Translate{' '}
                  {usageTotal.translateCount.toLocaleString()} · Cam{' '}
                  {formatExactDuration(usageTotal.cameraSeconds)} · AI vision{' '}
                  {(usageTotal.aiVisionCount ?? 0).toLocaleString()} · Harbor{' '}
                  {(usageTotal.harborQuestCount ?? 0).toLocaleString()} · Partner{' '}
                  {(usageTotal.practicePartnerCount ?? 0).toLocaleString()} · Docs{' '}
                  {(usageTotal.docsPages ?? 0).toLocaleString()} pages
                </p>
              ) : null}
              <ul className="admin-usage-list">
                {usageMonths.length ? (
                  usageMonths.map((m) => (
                    <li key={m.month}>
                      <strong>{monthInputFromKey(m.month)}</strong>
                      <span>Live {formatExactDuration(m.liveSeconds)}</span>
                      <span>TTS {m.ttsChars.toLocaleString()}</span>
                      <span>Translate {m.translateCount.toLocaleString()}</span>
                      <span>
                        Cam {formatExactDuration(m.cameraSeconds)}
                        {m.cameraTranslateCount
                          ? ` · ${m.cameraTranslateCount} scan${m.cameraTranslateCount === 1 ? '' : 's'}`
                          : ''}
                      </span>
                      <span>AI vision {(m.aiVisionCount ?? 0).toLocaleString()}</span>
                      <span>Harbor {(m.harborQuestCount ?? 0).toLocaleString()}</span>
                      <span>Partner {(m.practicePartnerCount ?? 0).toLocaleString()}</span>
                      <span>Docs {(m.docsPages ?? 0).toLocaleString()} pages</span>
                    </li>
                  ))
                ) : (
                  <li className="admin-muted">No usage months yet.</li>
                )}
              </ul>
            </aside>
          ) : null}

          <AdminResetUsageModal
            open={Boolean(resetUser)}
            user={resetUser}
            monthLabel={`${rangeFrom} → ${rangeTo}`}
            busy={busy}
            onClose={() => setResetUser(null)}
            onSubmit={(patch) => void onSubmitResetUsage(patch)}
          />
        </>
      ) : tab === 'reports' ? (
        <AdminBugReportsDashboard
          reports={reports}
          busy={busy}
          selectedId={selectedReport?.id ?? null}
          onSelect={setSelectedReport}
          onStatusChange={(report, status) => void onSetReportStatus(report, status)}
          onBulkStatusChange={(batch, status) => void onBulkSetReportStatus(batch, status)}
        />
      ) : tab === 'email' ? (
        <AdminEmailHub />
      ) : tab === 'push' ? (
        <AdminPushHub />
      ) : tab === 'partner' ? (
        <AdminPracticePartnerLab />
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Target</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {audit.map((e) => (
                <tr key={e.id}>
                  <td>{new Date(e.created_at).toLocaleString()}</td>
                  <td>{e.actor_email || e.actor_id}</td>
                  <td>{e.action}</td>
                  <td>{e.target_email || e.target_user_id || '—'}</td>
                  <td className="admin-detail-json">
                    {e.detail ? JSON.stringify(e.detail) : '—'}
                  </td>
                </tr>
              ))}
              {!audit.length && !busy ? (
                <tr>
                  <td colSpan={5} className="admin-muted">
                    No audit entries yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      )}
      </div>
    </div>
  )
}
