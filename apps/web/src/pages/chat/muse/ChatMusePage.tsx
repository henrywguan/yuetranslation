import { useEffect, useMemo, useState } from 'react'
import { ChatWorkspacePanel } from '../../../components/ChatWorkspacePanel'
import { ChatSignInGate, useChatGateUnlocked } from '../../../components/ChatSignInGate'
import { canUseDeepseekChat } from '../../../lib/chatAccess'
import { isChatAuiEnabled, setChatAuiEnabled } from '../../../lib/chatAuiFlag'
import { resolveActiveSandboxSessionId, type ChatInboxWorkspace } from '../../../lib/chatInbox'
import {
  pickChatMuseMainThreadId,
  readChatMuseShellState,
  splitChatMuseThreads,
  writeChatMuseMainThreadId,
  type ChatMuseFeedPost,
  type ChatMuseGoalCategory,
  type ChatMuseIdea,
  type ChatMuseLibraryItem,
} from '../../../lib/chatMuse'
import { stashChatPrefill } from '../../../lib/chatExport'
import { shouldShowReviewRail } from '../../../lib/chatReviewActivity'
import {
  loadPromotedWorkspaceSnapshot,
  parsePromotedWorkspaceRef,
  snapshotToChatWorkspace,
} from '../../../lib/chatPromotedWorkspace'
import { startChatCloudProjectSync, stopChatCloudProjectSync } from '../../../lib/chatCloudSync'
import { startChatDeepAvatarCloudSync } from '../../../lib/chatDeepAvatarCloudSync'
import {
  releaseChatDeepAvatarIntroShell,
  retainChatDeepAvatarIntroShell,
} from '../../../lib/chatDeepAvatarIntroAudio'
import { openApp } from '../../../lib/siteLinks'
import { useYueStore } from '../../../lib/store'
import { useAppViewportLock } from '../../../lib/useAppViewportLock'
import {
  setNeedsYouFavicon,
  shouldShowNeedsYouAttention,
  withNeedsYouTitle,
} from '../../../lib/chatNeedsYouAttention'
import { useDocumentMeta } from '../../../lib/useDocumentMeta'
import { safeShellViewportHeight } from '../../../lib/visualViewportHeight'
import '../../ChatPage.css'
import '../aui/ChatAui.css'
import '../inbox/Inbox.css'
import './Muse.css'
import { ChatInboxProvider, useChatInboxContext } from '../inbox/ChatInboxContext'
import { ChatAuiRuntimeProvider, useChatAuiSession } from '../aui/ChatAuiRuntime'
import { ChatAuiThread } from '../aui/ChatAuiThread'
import { ChatDeepAvatarIntroOverlay } from '../aui/ChatDeepAvatarIntro'
import { ChatReviewRail } from '../aui/ChatReviewRail'
import { ChatWorkspaceBuildConsentGate } from '../aui/ChatWorkspaceBuildConsentGate'
import { MuseChatHeader } from './MuseChatHeader'
import { MuseNav, MuseTabBar, type MuseSurface } from './MuseNav'
import { MuseProfileRail } from './MuseProfileRail'
import {
  MuseFeedSurface,
  MuseGoalsSurface,
  MuseIdeasSurface,
  MuseLibrarySurface,
  MuseSearchSurface,
  MuseSpacesSurface,
} from './MuseSurfaces'

const CHAT_DOC_TITLE = 'DeepSeek Chat — JyutTranslate'

function MuseNeedsYouAttention() {
  const inbox = useChatInboxContext()
  const hasNeedsAttention = useMemo(
    () => inbox.state.agents.some((a) => a.status === 'needs_attention'),
    [inbox.state.agents],
  )
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.hidden)

  useEffect(() => {
    const sync = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('focus', sync)
    return () => {
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('focus', sync)
    }
  }, [])

  useEffect(() => {
    const active = shouldShowNeedsYouAttention({ documentHidden: hidden, hasNeedsAttention })
    document.title = withNeedsYouTitle(CHAT_DOC_TITLE, active)
    setNeedsYouFavicon(active)
    return () => {
      document.title = CHAT_DOC_TITLE
      setNeedsYouFavicon(false)
    }
  }, [hasNeedsAttention, hidden])

  return null
}

function MuseShell({ unlocked }: { unlocked: boolean }) {
  useEffect(() => {
    retainChatDeepAvatarIntroShell()
    return () => releaseChatDeepAvatarIntroShell()
  }, [])

  const session = useChatAuiSession()
  const inbox = useChatInboxContext()
  const [surface, setSurface] = useState<MuseSurface>('chat')
  const [menuOpen, setMenuOpen] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(min-width: 900px)').matches,
  )
  const [profileOpen, setProfileOpen] = useState(false)
  const [mainId, setMainId] = useState(() => readChatMuseShellState().mainThreadId)

  const openThreads = session.threads.filter((t) => !t.archived)
  const split = splitChatMuseThreads(openThreads, mainId)
  const active = session.threads.find((t) => t.id === session.activeId)
  const headerTitle =
    surface === 'chat'
      ? active?.id === mainId
        ? 'Main chat'
        : active?.title || 'Side chat'
      : surface[0]!.toUpperCase() + surface.slice(1)

  useEffect(() => {
    if (!session.historyReady) return
    const stored = readChatMuseShellState().mainThreadId
    const picked = pickChatMuseMainThreadId(session.threads, session.activeId, stored)
    if (picked) {
      if (picked !== stored) writeChatMuseMainThreadId(picked)
      setMainId(picked)
      return
    }
    const id = session.startNewChat({ force: true })
    session.renameThread(id, 'Main chat')
    writeChatMuseMainThreadId(id)
    setMainId(id)
  }, [session.historyReady, session.threads, session.activeId, session.startNewChat, session.renameThread])

  const openThread = (id: string) => {
    session.selectThread(id)
    setSurface('chat')
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 899px)').matches) {
      setMenuOpen(false)
    }
  }

  const startSideChat = (title = 'New side chat') => {
    const id = session.startNewChat({ force: true })
    session.renameThread(id, title)
    setSurface('chat')
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 899px)').matches) {
      setMenuOpen(false)
    }
    return id
  }

  const createSpace = () => {
    if (mainId) session.selectThread(mainId)
    stashChatPrefill('Create a space for ')
    window.dispatchEvent(new Event('yue-chat-prefill'))
    setSurface('chat')
  }

  const openSpace = async (workspace: ChatInboxWorkspace) => {
    if (workspace.kind === 'files') {
      const id = parsePromotedWorkspaceRef(workspace.ref) || workspace.id
      const snap = await loadPromotedWorkspaceSnapshot(id)
      if (snap?.files.length) {
        session.setHarnessOn(true)
        session.setActiveWorkspace(snapshotToChatWorkspace(snap))
        session.setWorkspaceOpen(true)
      }
    }
    setSurface('spaces')
  }

  const discussPost = (post: ChatMuseFeedPost) => {
    const id = startSideChat(post.title)
    void session.enqueuePrompt(`Discuss this feed post.\n\n${post.title}\n${post.body}`, id)
  }

  const doPost = (post: ChatMuseFeedPost) => {
    const id = startSideChat(post.title)
    void session.enqueuePrompt(post.action || `Let's do this: ${post.title}`, id)
  }

  const pickIdea = (idea: ChatMuseIdea) => {
    const id = startSideChat(idea.title)
    void session.enqueuePrompt(idea.prompt, id)
  }

  const askGoal = (category: ChatMuseGoalCategory, title: string) => {
    const id = startSideChat(title || `${category} goal`)
    void session.enqueuePrompt(
      `Help me plan a ${category} goal${title ? `: ${title}` : ''}. Ask a few questions, then outline the steps.`,
      id,
    )
  }

  const openLibraryItem = (item: ChatMuseLibraryItem) => {
    if (item.threadId) openThread(item.threadId)
    else if (item.workspaceId) {
      const workspace = inbox.state.workspaces.find((w) => w.id === item.workspaceId)
      if (workspace) void openSpace(workspace)
    }
  }

  const sandboxSessionId = useMemo(() => resolveActiveSandboxSessionId(inbox.state), [inbox.state])
  const hasBoundWorkspace = inbox.state.workspaces.some((w) => Boolean(w.ref?.trim()))
  const inReviewAgent = inbox.state.agents.find((a) => a.status === 'in_review' || Boolean(a.reviewUrl?.trim()))
  const showReview = shouldShowReviewRail({
    activity: session.reviewActivity,
    hasBoundWorkspace,
    hasInReview: Boolean(inReviewAgent),
  })
  const reviewVisible = showReview && session.reviewOpen
  const showWorkspace = session.harnessOn && session.workspaceOpen

  return (
    <div className={`ds-chat aui-chat muse-chat${profileOpen ? ' has-profile' : ''}${menuOpen ? ' is-menu-open' : ''}`}>
      <h1 className="aui-sr-only">DeepSeek Chat</h1>
      <div className="muse-shell">
        {menuOpen ? (
          <button
            type="button"
            className="muse-drawer-backdrop"
            aria-label="Close chat list"
            onClick={() => setMenuOpen(false)}
          />
        ) : null}
        <div className={`muse-nav-wrap${menuOpen ? ' is-open' : ''}`}>
          <MuseNav
            surface={surface}
            onSurface={(next) => {
              setSurface(next)
              if (next !== 'chat' && window.matchMedia('(max-width: 899px)').matches) setMenuOpen(false)
            }}
            main={split.main}
            sideChats={split.side}
            activeId={session.activeId}
            spaces={inbox.state.workspaces}
            projects={inbox.state.projects}
            onOpenThread={openThread}
            onNewSideChat={() => startSideChat()}
            onOpenSpace={(workspace) => void openSpace(workspace)}
            onCreateSpace={createSpace}
            newChatBusy={session.newChatBusy}
          />
        </div>
        <div className="muse-main">
          <MuseChatHeader
            title={headerTitle}
            menuOpen={menuOpen}
            onToggleMenu={() => setMenuOpen((v) => !v)}
            onOpenProfile={() => setProfileOpen(true)}
            onNewSideChat={() => startSideChat()}
            newChatBusy={session.newChatBusy || !unlocked}
          />
          <div className={`muse-chat-pane${surface === 'chat' ? '' : ' is-hidden'}`}>
            <ChatAuiThread />
          </div>
          {surface !== 'chat' ? (
            <div className="muse-surface-pane">
              {surface === 'search' ? (
                <MuseSearchSurface threads={session.threads} onOpenThread={openThread} />
              ) : null}
              {surface === 'feed' ? <MuseFeedSurface onDiscuss={discussPost} onDoIt={doPost} /> : null}
              {surface === 'ideas' ? <MuseIdeasSurface onPick={pickIdea} /> : null}
              {surface === 'goals' ? <MuseGoalsSurface onAsk={askGoal} /> : null}
              {surface === 'library' ? (
                <MuseLibrarySurface
                  threads={session.threads}
                  workspaces={inbox.state.workspaces}
                  onOpen={openLibraryItem}
                />
              ) : null}
              {surface === 'spaces' ? (
                <MuseSpacesSurface
                  projects={inbox.state.projects}
                  workspaces={inbox.state.workspaces}
                  onOpenProject={(project) => {
                    const threadId = project.threadIds[0]
                    if (threadId) openThread(threadId)
                  }}
                  onOpenSpace={(workspace) => void openSpace(workspace)}
                  onCreateSpace={createSpace}
                />
              ) : null}
            </div>
          ) : null}
        </div>
        <MuseProfileRail
          open={profileOpen}
          onClose={() => setProfileOpen(false)}
          jobs={session.scheduleJobs}
          onToggleSchedule={session.toggleSchedule}
          onRemoveSchedule={session.removeSchedule}
          review={session.reviewActivity}
          agents={inbox.state.agents}
          consentOpen={session.workspaceBuildConsentOpen}
          workspaces={inbox.state.workspaces}
        />
      </div>
      <MuseTabBar surface={surface} onSurface={setSurface} />
      {reviewVisible ? (
        <ChatReviewRail
          activity={session.reviewActivity}
          reviewUrl={session.reviewActivity.reviewUrl || inReviewAgent?.reviewUrl}
          sandboxSessionId={sandboxSessionId}
          refreshing={session.gitDiffBusy}
          busy={session.busy}
          reviewBusy={session.diffReviewBusy}
          sheet={typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches}
          onRefreshGit={() => void session.refreshGitDiff()}
          onKeep={(path) => void session.keepDiff(path)}
          onReject={(path) => void session.rejectDiff(path)}
          onKeepAll={() => void session.keepAllDiffs()}
          onRejectAll={() => void session.rejectAllDiffs()}
          onRejectHunks={(path, indexes) => void session.rejectDiffHunks(path, indexes)}
          onCommit={(message) => void session.commitKeptDiffs(message)}
          onClose={() => session.setReviewOpen(false)}
        />
      ) : null}
      {showWorkspace ? (
        <ChatWorkspacePanel
          workspace={session.activeWorkspace}
          onChange={session.setActiveWorkspace}
          onClose={() => session.setWorkspaceOpen(false)}
          sheet={typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches}
          scheduleJobs={session.scheduleJobs}
          onAddSchedule={session.addSchedule}
          onRemoveSchedule={session.removeSchedule}
          onToggleSchedule={session.toggleSchedule}
          enablePlanTasks
          planDraft={session.planDraft}
          onPlanDraftChange={session.setPlanDraft}
          onSavePlan={session.savePlanToWorkspace}
          onBuildPlan={() => void session.buildFromPlan()}
          planBusy={session.busy}
          agentBusy={session.busy}
          projectAgents={session.projectAgents}
          projectTitle={session.projectTitle}
          onOpenAgent={session.openProjectAgent}
        />
      ) : null}
      <ChatWorkspaceBuildConsentGate
        open={session.workspaceBuildConsentOpen}
        onAcceptLs={session.acceptWorkspaceLsConsent}
        onFolderBound={session.notifyWorkspaceFolderBound}
        onDismiss={session.dismissWorkspaceBuildConsent}
      />
      <ChatDeepAvatarIntroOverlay />
    </div>
  )
}

function GateTopBar() {
  return (
    <header className="ds-chat-top">
      <button type="button" className="ds-chat-icon-btn" aria-label="Back to app" onClick={() => openApp()}>
        Back
      </button>
    </header>
  )
}

/** Muse shell for `#/chat` — opt-in from Inbox settings. */
export function ChatMusePage() {
  useAppViewportLock(true)
  useDocumentMeta({
    title: CHAT_DOC_TITLE,
    description: 'General AI chat powered by DeepSeek. Family and Business.',
    path: '/#/chat',
  })

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0 })
  }, [])

  useEffect(() => {
    const root = document.documentElement
    let lastPx = ''
    const apply = () => {
      const height = safeShellViewportHeight()
      if (height == null) return
      const next = `${height}px`
      if (next === lastPx) return
      lastPx = next
      root.style.setProperty('--ds-chat-vh', next)
    }
    apply()
    const raf = window.requestAnimationFrame(apply)
    window.visualViewport?.addEventListener('resize', apply)
    window.addEventListener('resize', apply)
    return () => {
      window.cancelAnimationFrame(raf)
      root.style.removeProperty('--ds-chat-vh')
      window.visualViewport?.removeEventListener('resize', apply)
      window.removeEventListener('resize', apply)
    }
  }, [])

  useEffect(() => {
    if (isChatAuiEnabled()) setChatAuiEnabled(true)
  }, [])

  const entitlement = useYueStore((s) => s.entitlement)
  const loggedIn = Boolean(entitlement?.loggedIn)
  const gateUnlocked = useChatGateUnlocked()
  const unlocked = canUseDeepseekChat(entitlement) || gateUnlocked

  useEffect(() => {
    if (!entitlement?.loggedIn) {
      stopChatCloudProjectSync()
      return
    }
    startChatDeepAvatarCloudSync(entitlement.prefs?.chatDeepAvatar ?? null)
    startChatCloudProjectSync()
  }, [entitlement?.loggedIn, entitlement?.prefs?.chatDeepAvatar])

  if (entitlement && !loggedIn && !unlocked) {
    return <ChatSignInGate mode="signin" className="ds-chat aui-chat" topBar={<GateTopBar />} />
  }
  if (entitlement && loggedIn && !unlocked) {
    return <ChatSignInGate mode="upgrade" className="ds-chat aui-chat" topBar={<GateTopBar />} />
  }

  return (
    <ChatInboxProvider>
      <ChatAuiRuntimeProvider unlocked={unlocked}>
        <MuseNeedsYouAttention />
        <MuseShell unlocked={unlocked} />
      </ChatAuiRuntimeProvider>
    </ChatInboxProvider>
  )
}
