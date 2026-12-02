# Agent notes

## Product & design goals

Henry’s bar for JyutTranslate UX: **fluid, dynamic, modern, interactive, responsive, luxury**.

Before shipping a change that **reduces** live feedback, motion, immediacy, or polish (e.g. hiding interim STT, removing animations, deferring UI until a slow path completes, static placeholders where real-time state exists), **stop and flag the tradeoff** for Henry. Wait for his confirmation before implementing.

**Do flag** when a proposal favors austerity, latency hacks, or “lean pipeline” over feel — especially voice, translation, and mic flows.

**Do not flag** obvious engineering necessities (security, billing, crash fixes, env limits) unless they also materially hurt the goals above.

**Example:** Interim **machine translation** during speech wastes tokens — fine to avoid. Interim **transcription** preview is local STT feedback and supports the goals — removing it needs explicit approval.

**Browser support (Baseline):** Baseline Widely available with an iOS Safari 17+ floor; Newly available CSS/HTML only with progressive enhancement or a small fallback; no heavy polyfills.

### Live mic (critical — do not regress)

Whenever hunting bugs, reviewing a PR, or touching STT / `LiveHoldButton` / `startHold`, treat this as **release-blocking**:

- **Tap** keeps listening until a **second tap** or **~2s silence after speech**. **Hold** listens until release. **Every language** (not only Yue).
- If Safari’s orange mic pill is on, the in-app button must stay in a listening state — never **Hold or tap** while the OS mic is on.
- iOS Web Speech stays `continuous = true` for all langs. Do not restore one-shot sessions (`continuous = !apple`) or an Apple empty-`onend` kill after two restarts (`MAX_EMPTY_RESTARTS` on iOS).
- **Auto-speak barge-in:** a mic tap during TTS must start listening, then pause playback. Pausing HTMLAudio / `speechSynthesis.cancel()` / silent-WAV unlock / `getUserMedia` *before* `recognition.start()` cancels iPhone capture. Skip auto-speak if the next tap is already live.
- **Background privacy:** leaving the app (Home / switcher / Control Center) must drop mic tracks immediately. An orange “Safari Websites” pill while backgrounded is a leak. **Desktop:** do not abort `startHold` on permission-prompt `visibilitychange` (no live session yet).
- Do not `GET /health` + history-hydrate on every mic stop (Vercel checkpoint after 2–3 turns). Do not dump checkpoint HTML into the error banner. iPhone live STT stays on Web Speech for Yue/En/Cmn/Es/Vi (no Azure LID / `/api/speech-token` on later taps). **Exception:** Tagalog (`tl`), Shanghainese (`wuu`), and Sichuanese (`sichuan`) use Azure **fixed-locale** on iPhone — Safari returns `service-not-allowed` for `fil-PH` / lacks Wu and Sichuan; never use LID for those panes.

Skill + file rule: [`.cursor/skills/live-mic-invariants/SKILL.md`](.cursor/skills/live-mic-invariants/SKILL.md) · [`.cursor/rules/live-mic.mdc`](.cursor/rules/live-mic.mdc). Smoke: `npx tsx apps/web/src/lib/webSpeech.smoke.ts`.

### Adding a language

When extending `Lang` (Solo / Conversation / Cam):

1. Fill **`CONVERSATION_PANE_UI`** in [`apps/web/src/lib/conversationUi.ts`](apps/web/src/lib/conversationUi.ts) — native mic labels + pane hints — **only for voice languages** (`ConversationLang`). Text-only langs (`ceb` / `ilo` / `bcl` / `hak` / `teo` / `nan`) stay off this map. `Record<ConversationLang, …>` makes `tsc` fail until Conversation copy exists; do not hard-code new langs in `ConversationView` / `LiveHoldButton`.
2. Fill **`DETAIL_PEDAGOGY`** in [`apps/web/src/lib/detailPedagogy.ts`](apps/web/src/lib/detailPedagogy.ts) and the matching `ENRICH_META` row in [`apps/api/src/detailsEnrich.ts`](apps/api/src/detailsEnrich.ts) so Details dictionary enrich stays lang-complete.
3. **Text-only langs** (`ceb` Cebuano, `ilo` Ilocano, `bcl` Bikol Central, `hak` Hakka, `teo` Teochew, `nan` Hokkien/Fujianese): Solo + Cam type-to-translate only — no Azure STT/TTS. Use `isTextOnlyLang` in [`apps/web/src/lib/langCapabilities.ts`](apps/web/src/lib/langCapabilities.ts); keyboard-led Solo (hide mic when that side is active); dismissible text-only tip; exclude from Conversation pickers. Do not add Account Hub TTS prefs or `PRIMARY_LANGS`. Chinese topolect text-only langs use Han + romanization pedagogy (Pha̍k-fa-sṳ / Peng’im / POJ·Tâi-lô) — never treat `zh-TW` as Hokkien.
4. Wire the rest of the pipeline (translate, STT/TTS when voice-capable, pickers, pedagogy, `/api/breakdown`) as for `tl` / `es` / `vi` / `sichuan`.
5. If the language can be an Account Hub **primary** (`PRIMARY_LANGS`), add UI glosses in [`apps/web/src/lib/primaryUiGloss.data.ts`](apps/web/src/lib/primaryUiGloss.data.ts) for every `Bi` string that has Jyutping — for `tl` / `es` / `vi` / `wuu` / `sichuan`, `BiText` **replaces the Chinese line** with that gloss; Mandarin (`cmn`) keeps Chinese and can show auto-pinyin under it.

### Security Guardian (PR + abuse + API health)

Standing security / leak / token-abuse review for every PR and scheduled full-repo scans:

- Brief + Automations paste prompts: [`docs/agents/security-guardian.md`](docs/agents/security-guardian.md)
- Baseline findings: [`docs/agents/security-baseline.md`](docs/agents/security-baseline.md)
- Bugbot rules: [`.cursor/BUGBOT.md`](.cursor/BUGBOT.md)
- Safe health probe (no paid APIs): `npm run security:api-health` → `./scripts/security-api-health.sh`

Henry activates **Security Reviewer**, **Vulnerability Scanner**, the API-health custom automation, and **Vercel Deploy Guardian** in [cursor.com/automations](https://cursor.com/automations) (cloud agents cannot create standing Automations via API). Vercel PR gate: [`.github/workflows/vercel-preview.yml`](.github/workflows/vercel-preview.yml) · brief: [`docs/agents/vercel-deploy-guardian.md`](docs/agents/vercel-deploy-guardian.md).

### Cantonese Creator Scout (audience / partner research)

Find and rank Cantonese educators & creators for soft outreach around **Noto Sans HK** + **Jyutping + Chao tone letters** copy:

- Brief + fork prompt: [`docs/agents/cantonese-creator-scout.md`](docs/agents/cantonese-creator-scout.md)
- Tracker: [`docs/social/creator-scout/TRACKER.md`](docs/social/creator-scout/TRACKER.md)
- Cursor rule: [`.cursor/rules/cantonese-creator-scout.mdc`](.cursor/rules/cantonese-creator-scout.mdc)

Researches and prepares outreach packs — does not auto-DM. Optional weekly Automation is documented in the brief (Henry activates in Automations UI).

### Creator kit page (`#/creators`)

Public guide for Cantonese educators / creators:

- Route: `#/creators` · page: [`apps/web/src/landing/CreatorsPage.tsx`](apps/web/src/landing/CreatorsPage.tsx)
- Covers: **Noto Sans HK** (漢字) + **Noto Sans** (Jyutping + Chao tone letters) downloads, Copy Jyutping + Chao tone letters steps (Family+), CapCut / Instagram / Canva / NLE font import
- Nav + footer link: **Creators** — share this URL in creator outreach

### Learn · Harbor Quest (`#/learn`) — Free+ beta

CodeCombat-style Jyutping voyage paced to the Open Cantonese Pronunciation Guide. **Not in public marketing nav** yet — signed-in **Free+** users open it from **Account Hub** (Harbor Quest launcher + Beta pill) or `#/learn` directly. Admins still have **Admin → Harbor Quest**.

- Route: `#/learn` (splash / continue) · `#/learn/<levelId>` (play) · page: [`apps/web/src/landing/learn/LearnPage.tsx`](apps/web/src/landing/learn/LearnPage.tsx)
- Curriculum: [`apps/web/src/landing/learn/curriculum.ts`](apps/web/src/landing/learn/curriculum.ts) — Intro + Lessons 1–7 + Jyutping chart
- Hub splash → fullscreen voyage (Sail / Cast / Arena / Chart); in-game pier chart overlay for leaderboard
- Progress: `localStorage` (`yue-harbor-quest-v1`) + cloud sync for signed-in users (`harbor_quest_progress` / `GET|PUT /api/harbor-quest`). Blob fields: `cleared`, `stepCursor`, `correctCount`, `coins`, `owned`, `look`, `lastSavedAt`. Merge is monotonic (union clears/owned, max step/correct/coins/lastSavedAt; look from fresher Save Shack stamp). Save Shack / shop writes flush to Supabase immediately.
- Migrations: [`028_harbor_quest_progress.sql`](supabase/migrations/028_harbor_quest_progress.sql) (table) + [`029_harbor_quest_progress_gear_fields.sql`](supabase/migrations/029_harbor_quest_progress_gear_fields.sql) (backfill gear fields) + [`030_harbor_quest_leaderboard.sql`](supabase/migrations/030_harbor_quest_leaderboard.sql) (global ranks) + [`031_harbor_quest_xp.sql`](supabase/migrations/031_harbor_quest_xp.sql) (XP ranks) + [`034_harbor_practice_usage.sql`](supabase/migrations/034_harbor_practice_usage.sql) (admin Harbor / Practice Partner meters) — apply in Supabase SQL editor if not yet pushed
- Global leaderboard: `GET /api/harbor-quest/leaderboard` (public); scores upsert on signed-in `PUT /api/harbor-quest`. Shown on the pier chart overlay. Ranked by XP → gold → hits → piers (`031_harbor_quest_xp.sql`).
- Blob also tracks arena `gold` (Match the Definition 擂台) and `xp` / `missionClears` (full XP first clear, half XP on repeats).
- Admin metering (view-only): `harbor_quest_count` (correct-answer deltas) · Practice Partner `practice_partner_count` (LLM turns) — see [docs/entitlements.md](docs/entitlements.md)
- Speaker buttons use existing Azure TTS (`SpeakButton` / `yue`) on hearable Han examples
- Attribution + links back to [Open Cantonese](https://opencantonese.org/books/cantonese-life-1/pronunciation-guide); game copy is original
- Smoke: `npx tsx apps/web/src/landing/learn/harborQuest.smoke.ts` · `npx tsx apps/web/src/landing/learn/progress.smoke.ts` · `npx tsx apps/web/src/landing/learn/matchDefinition.smoke.ts` · `npx tsx apps/api/src/harborQuest.smoke.ts` · anime revamp: `npx tsx apps/web/src/landing/learn/harborCelShader.smoke.ts` · `npx tsx apps/web/src/landing/learn/harborTextureRevamp.smoke.ts` · `npx tsx apps/web/src/landing/learn/harborMeshAudit.smoke.ts` · `npx tsx apps/web/src/landing/learn/harborAnimeFace.smoke.ts` · `npx tsx apps/web/src/landing/learn/harborCharacterLooks.smoke.ts` · `python3 scripts/harbor-revamp-textures.py --self-test` · `python3 scripts/harbor-revamp-meshes.py --self-test`
- Related: cinematic tones refresher remains `#/tones`
- Scout GLB motion / frozen cast-reel (A-pose vs T-pose) + how to hand clips: [`docs/harbor-quest/GLB-ANIMATION.md`](docs/harbor-quest/GLB-ANIMATION.md)

### Instagram / static social posts (approved look)

When Henry asks for **IG posts, static feed graphics, Reels covers, or similar brand stills**, use the **instructional night/dark mode** Harbor look — **not** a new AI poster style.

- **Named template:** [`docs/social/ig-posts/INSTRUCTIONAL-NIGHT-MODE.md`](docs/social/ig-posts/INSTRUCTIONAL-NIGHT-MODE.md) (recall: *instructional night/dark mode post*)
- **Canon:** [`docs/social/ig-posts/DESIGN.md`](docs/social/ig-posts/DESIGN.md) + `references/*.jpg`
- **Locked:** Harbor / Jade / Ink · Syne + Noto Sans HK · **`docs/brand/favicon.png` only** (never regenerate the chop)
- **Pipeline:** HTML → `node docs/social/ig-posts/render.mjs` → commit `out/*.png`
- Content/topic can change; **colors, type, logo, atmosphere, and composition language stay**
- Emotional story Reels: storybook + **real UI** overlay; cast/scene **variety by default** (see social-media-manager brief)

### Social / Higgsfield / Recordly demos — auto-speak

For **all** future social, Higgsfield, Recordly, or instructional demo work that shows a translation result:

1. **Enable auto-speak** in the seeded / recorded UI (`autoSpeak: true` + Family/open entitlement).
2. Ensure **TTS is audible** in the final audio (product Azure TTS when available; do not ship silent translation reveals when the beat is “hear it”).
3. Soft background music may duck under TTS; do not replace TTS with music alone.
4. Cloud agents still need Henry’s **explicit yes** before calling paid `/api/tts` (or other metered Azure/DeepSeek paths) for that shoot — see below.

## Cursor Cloud specific instructions

### Paid / external API usage (cloud testing only)

This rule applies **only** to Cursor Cloud agent testing. It does **not** restrict Henry’s local use of DeepSeek or Azure.

**Allowed without re-asking** (testing / Bugbot — no per-call confirmation):

- `#/chat` / DeepSeek chat debugging & repro (Ask/Agent streams, tool loops, hang fixes)
- Bugbot / quality-bot cases that need a live model
- Smoke of Ask/Agent streams and other **testing/Bugbot** uses of DeepSeek + Azure when needed to verify a fix
- Live translate/STT/TTS/Vision paths (including `npm run test:translate`, `npm run test:translate:live`, `/api/translate` model misses, `/api/tts`, `/api/speech-token`, camera/docs that bill Vision/model, live mic STT) **when** the call is part of testing or Bugbot verification

**Still ask first** (content production / cost burn / out of scope):

- Social / Higgsfield / Recordly demo shoots that bill `/api/tts` or other metered paths for content production (see **Social / Higgsfield / Recordly demos — auto-speak** above)
- Large-scale cost burn (bulk sweeps, long unattended loops, mass generation)
- Anything outside testing / Bugbot

Always-free without asking (cloud):

- `/api/health` (readiness only)
- `npm run security:api-health` (health + auth-config shape only)
- Offline `npm run smoke:canto`
- Dictionary/lexicon-only checks that cannot reach the model
- Local Vite / Express process management
- Lint / `tsc`

If unsure whether a cloud command is testing/Bugbot vs content production or large-scale burn — **ask first**. Cursor rule: [`.cursor/rules/paid-api-testing.mdc`](.cursor/rules/paid-api-testing.mdc).

### Dev servers (fixed ports)

Use the environment terminals (or these exact commands). **Do not** start extra Vite/API copies — that creates ports 5174/5175/… and wastes hours debugging the wrong server.

| Service | URL | Command |
| --- | --- | --- |
| Web (Vite) | http://localhost:5173 | `npm run dev --prefix apps/web -- --host 0.0.0.0 --port 5173` |
| API | http://localhost:8787 | `npm run dev:api` (defaults to port 8787) |

Smoke without a browser (offline / no paid APIs):

```bash
curl -s http://localhost:8787/api/health
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:5173/
npm run security:api-health
npm run smoke:canto
```

For live translate/STT/TTS/Vision that can hit DeepSeek/Azure (`npm run test:translate`, `npm run test:translate:live`, etc.): OK without re-asking when doing **testing/Bugbot**; still ask for content-production shoots or large-scale burn (see paid-API section above).

In DEV, `window.__yueStore` is exposed for seeding UI state from the console.

### Walkthrough artifacts (screenshots / demo videos)

Henry runs a local copy of this repo and refreshes the browser himself.

**Do not** take screenshots, record demo videos, or upload walkthrough UI artifacts for routine UI/UX or code changes unless he explicitly asks for them.

Prefer:

- Push the branch / update the PR efficiently
- Rely on lint/typecheck and offline `smoke:canto`
- Brief confirmation of what changed so he can refresh locally

Exception: only capture screenshots/videos when he specifically requests visual proof, or when a bug cannot be verified any other way and he has asked for help debugging it. For docs screenshots: `npm run docs:screenshots`.

Computer-use / GUI screenshots are especially slow in this Cloud VM (software WebGL). Prefer terminal checks unless visuals were requested.

### Environment bootstrap

- Install: `./scripts/cloud-agent-install.sh` (`npm ci` for web + api, icons, Recordly)
- Start: `./scripts/cloud-agent-start.sh` (frees stale 5173/8787 only)
- Config: `.cursor/environment.json`
- **Recordly** (screen recorder for demo source): `recordly` on `DISPLAY=:1` after install (`scripts/cloud-agent-install-recordly.sh`, AppImage v1.3.3 → `/opt/recordly`). Recordings land in `~/.config/Recordly/recordings`. Linux uses Electron capture (no cursor hide).

### Production auth & metering (Vercel)

Default deploy flags in `vercel.json`: `YUE_OPEN_MODE=0`, `YUE_REQUIRE_LOGIN=1`. Guests get a metered trial without signing in: **30 min live**, **30 cam scans** (AR/Upload), unlimited text + TTS (both counted). **Documents** still require login (greyed with sign-in). Free TTS is metered with a hard char cap; Family/Business TTS is unlimited (usage still counted). Auto-speak remains Family/Business. Signed-in **Cam** uses **scan credits** (Free 120 / Family 800 / Business ∞); session `cameraSeconds` are admin logging only. Document pages are a **separate** meter — see [docs/entitlements.md](docs/entitlements.md) and [docs/camera.md](docs/camera.md). Production Free live minutes are **60** (`YUE_FREE_LIVE_MINUTES=60`) and Family live minutes are **480** (`YUE_FAMILY_LIVE_MINUTES=480` in `vercel.json`), matching the pricing page.

OAuth / confirm-email returns to the site origin (Supabase Site URL). The web app then routes to `#/app`. Login links must be `/?auth=1#/app` (query before hash). In Supabase → Authentication → URL configuration, Site URL should be the production origin; extra Redirect URLs can include `http://localhost:5173/**` and the production origin.

Required Vercel env (in addition to Azure/OpenAI): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (or `SUPABASE_ANON_KEY` — the web app also loads public keys from `GET /api/auth-config` at runtime), and **`YUE_APP_URL=https://www.jyuttranslate.com`** (canonical **www**; `vercel.json` 301s apex `jyuttranslate.com` → www). Point both apex + www DNS at Vercel. Optional: **`YUE_ADMIN_EMAILS`** for `#/admin` — see [docs/admin.md](docs/admin.md). Sign-in opens an in-app modal via `openAuthScreen()` — do not link to API `loginUrl` from the SPA. Enable Google (and Apple) in Supabase → Authentication → Providers. Supabase Site URL should be the www origin; Redirect URLs can include both www and apex.

Stripe Checkout enables promotion codes — create a Stripe **Promotion code** (not only a coupon).

### Phone mic testing (Henry’s machine)

For microphone on a real phone, use the free Cloudflare quick tunnel — see [docs/local-phone-testing.md](docs/local-phone-testing.md) and `npm run dev:tunnel`. Do not expect mic to work on `http://192.168.x.x`.

Live STT on phone is most reliable with the Azure Speech key (+ region) in `apps/api/.env` (see `apps/api/.env.example`). Without it, iOS falls back to Web Speech, which must start inside the tap gesture and is flaky. Restart `dev:api` after changing speech env vars; open the app over the HTTPS tunnel and allow mic when prompted. Cloud agents must still get Henry’s OK before triggering Azure STT/TTS **from this cloud testing environment** (local use is unrestricted).
