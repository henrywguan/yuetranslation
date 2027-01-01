import { lazy, Suspense, useEffect, useState } from 'react'
import { AuthPanel } from './components/AuthPanel'
import { BugReportModal } from './components/BugReportModal'
import { IncidentBanner } from './components/IncidentBanner'
import { JyutpingSelectCopyTrap } from './components/JyutpingSelectCopyTrap'
import {
  bootstrapAuthSession,
  consumeAuthScreenDeepLink,
  isAuthCallback,
} from './lib/auth'
import { isDisplayStandalone } from './lib/pwaInstall'
import { bootstrapPwaLaunch } from './lib/pwaLaunch'
import {
  pwaManifestVariantForRoute,
  standaloneDefaultRoute,
  syncPwaManifestLink,
} from './lib/pwaManifestLink'
import { hydrateOfflinePack } from './lib/offlinePackClient'
import { listenPushNavigate, syncPushSubscriptionIfEnabled } from './lib/pushNotifications'
import { requestPersistentStorage } from './lib/storagePersist'
import './lib/pwaInstallPrompt'
import { sanitizePushNavigateUrl } from './lib/safeUrl'
import { loadSiteConfig } from './lib/siteLinks'
import { bindMicBackgroundRelease, shouldForceReleaseMicOnBackground } from './lib/micPrivacy'
import { isAppleTouchDevice } from './lib/mediaAccess'
import { isChatAuiEnabled } from './lib/chatAuiFlag'
import { isChatMuseEnabled } from './lib/chatMuseFlag'
import { useYueStore } from './lib/store'
import { hashPath, navigate, useRoute } from './lib/useHashRoute'

const Landing = lazy(() => import('./landing/Landing').then((m) => ({ default: m.Landing })))
const PricingPage = lazy(() =>
  import('./landing/PricingPage').then((m) => ({ default: m.PricingPage })),
)
const TonesPage = lazy(() => import('./landing/TonesPage').then((m) => ({ default: m.TonesPage })))
const LearnPage = lazy(() =>
  import('./landing/learn/LearnPage').then((m) => ({ default: m.LearnPage })),
)
const CreatorsPage = lazy(() =>
  import('./landing/CreatorsPage').then((m) => ({ default: m.CreatorsPage })),
)
const TranslatorApp = lazy(() =>
  import('./TranslatorApp').then((m) => ({ default: m.TranslatorApp })),
)
const AdminPage = lazy(() => import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })))
const PracticePage = lazy(() =>
  import('./pages/PracticePage').then((m) => ({ default: m.PracticePage })),
)
const ChatPage = lazy(() => import('./pages/ChatPage').then((m) => ({ default: m.ChatPage })))
const ChatAuiPage = lazy(() =>
  import('./pages/chat/aui/ChatAuiPage').then((m) => ({ default: m.ChatAuiPage })),
)
const ChatMusePage = lazy(() =>
  import('./pages/chat/muse/ChatMusePage').then((m) => ({ default: m.ChatMusePage })),
)
const LegalPage = lazy(() => import('./landing/LegalPage').then((m) => ({ default: m.LegalPage })))
const NotFoundPage = lazy(() =>
  import('./landing/NotFoundPage').then((m) => ({ default: m.NotFoundPage })),
)

export default function App() {
  const route = useRoute()
  const [ready, setReady] = useState(false)
  const loadBootstrap = useYueStore((s) => s.loadBootstrap)

  useEffect(() => {
    bootstrapPwaLaunch()
    void hydrateOfflinePack()
    if (isDisplayStandalone()) void requestPersistentStorage()
    void Promise.all([loadSiteConfig(), bootstrapAuthSession()]).finally(() => {
      // After OAuth is consumed — never rewrite `#access_token=...` to `#/app` first
      // (that race signed users back into the app without a session).
      // Empty-hash standalone: `/chat` → chat (iOS A2HS often strips `#/…`); else translator.
      if (isDisplayStandalone() && !hashPath() && !isAuthCallback()) {
        navigate(standaloneDefaultRoute(window.location.pathname))
      }
      consumeAuthScreenDeepLink()
      setReady(true)
    })
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.getRegistration().then((reg) => reg?.update())
    }
  }, [])

  // Swap installable manifest so #/chat can be a second Home Screen / desktop icon.
  // Also normalizes the address bar to /#/chat (not /chat#/chat) while on chat.
  useEffect(() => {
    syncPwaManifestLink(pwaManifestVariantForRoute(route))
  }, [route])

  useEffect(() => {
    if (!ready) return
    void syncPushSubscriptionIfEnabled()
    return listenPushNavigate((url) => {
      const safe = sanitizePushNavigateUrl(url, window.location.origin)
      if (safe.startsWith('#')) {
        window.location.hash = safe.replace(/^#/, '')
      } else if (safe.startsWith('/')) {
        window.location.assign(`${window.location.origin}${safe}`)
      }
    })
  }, [ready])

  useEffect(() => {
    return bindMicBackgroundRelease(() => {
      const s = useYueStore.getState()
      // Desktop mic-permission UI can briefly mark the document hidden; don't
      // abort startHold before a session exists (iPhone still always releases).
      if (
        !shouldForceReleaseMicOnBackground({
          apple: isAppleTouchDevice(),
          live: s.live,
          hasSession: Boolean(s.session),
        })
      ) {
        return
      }
      s.releaseCaptureOnBackground()
    })
  }, [])

  useEffect(() => {
    if (!ready) return
    void loadBootstrap()
    let lastVisibleAt = 0
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      // iPhone control-center / app-switcher used to re-GET /health + /history
      // on every blip, stacking with live translate/TTS until Vercel challenged.
      if (Date.now() - lastVisibleAt < 20_000) return
      lastVisibleAt = Date.now()
      void loadBootstrap()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [ready, loadBootstrap])

  // Avoid flashing in-app hash routes before site-config.json resolves.
  if (!ready) return null

  let page = <Landing />
  if (route === 'app') page = <TranslatorApp />
  else if (route === 'pricing') page = <PricingPage />
  else if (route === 'tones') page = <TonesPage />
  else if (route === 'learn') page = <LearnPage />
  else if (route === 'practice') page = <PracticePage />
  else if (route === 'chat')
    page = isChatAuiEnabled() ? isChatMuseEnabled() ? <ChatMusePage /> : <ChatAuiPage /> : <ChatPage />
  else if (route === 'creators') page = <CreatorsPage />
  else if (route === 'admin') page = <AdminPage />
  else if (route === 'privacy') page = <LegalPage doc="privacy" />
  else if (route === 'terms') page = <LegalPage doc="terms" />
  else if (route === 'delete-account') page = <LegalPage doc="delete-account" />
  else if (route === 'not-found') page = <NotFoundPage />

  return (
    <>
      <IncidentBanner />
      <JyutpingSelectCopyTrap />
      {/* key={route} drops the previous page (Account Hub portal) instead of
          keeping #/app painted under a null fallback while ChatPage lazy-loads. */}
      <Suspense
        key={route}
        fallback={
          route === 'chat' ? (
            <div
              className="ds-chat-boot"
              aria-busy="true"
              aria-label="Loading chat"
            />
          ) : null
        }
      >
        {page}
      </Suspense>
      <AuthPanel onAuthChange={() => void loadBootstrap()} />
      <BugReportModal />
    </>
  )
}
