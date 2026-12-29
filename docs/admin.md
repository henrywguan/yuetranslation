# Admin panel

Internal ops UI at `#/admin` for listing users, changing plans, viewing usage (live + cam down to seconds), and related support actions.

## Access (email allowlist)

Set a comma-separated allowlist on the **API** (Vercel env / `apps/api/.env`):

```bash
YUE_ADMIN_EMAILS=you@example.com,other@example.com
```

Matching is case-insensitive. Signed-in users on this list **or** with an assigned **admin** role (see below) can call `/api/admin/*`. The account hub shows an **Admin** link when `entitlement.isAdmin` is true.

Apply migration `supabase/migrations/016_app_settings.sql` on your Supabase project.

## Incident banner (site-wide)

In `#/admin`, use **Site status → Show incident banner** to toggle a scrolling alert at the top of every page (landing, app, pricing, admin). The message is bilingual by default:

- English: “The app is currently experiencing issues and is being worked on.”
- 中文: “應用程式目前出現問題，我們正在處理中。”

State is stored in `app_settings` (`incident_banner`) and exposed on `GET /api/health` as `incidentBanner`. Toggles are audit-logged (`incident_banner`).

## DeepSeek balance

**Site status** also shows the DeepSeek account balance. A warning appears below $5 (about ¥35 for CNY accounts) or whenever DeepSeek says the account can't make API calls. Change the threshold with `YUE_DEEPSEEK_LOW_BALANCE_USD`. The lookup runs only when `OPENAI_BASE_URL` is `https://api.deepseek.com`; other providers and lookup errors show a short note.

## User roles (assignable badges)

Optional roles are stored on `profiles.role` and can be assigned in `#/admin`:

| Role | Badge | Notes |
|------|-------|-------|
| `admin` | blue **admin** crown badge | Grants admin panel access (same as allowlist) |
| `family` | gold **家** crown badge | Display badge only (no extra entitlements yet) |

Apply migration `supabase/migrations/005_user_roles.sql` on your Supabase project. Assign via the **Role** column in the admin user table (`PATCH /api/admin/users/:userId/role` with `{ "role": "admin" \| "family" \| null }`).

## Admin email notifications (Resend)

The API can email admins when someone **signs up** or **upgrades** (Stripe checkout or manual plan change in `#/admin`). Sign-up, upgrade, and bug-report notifies are **React Email** templates that share a branded shell (harbor + jade colors, Syne / Noto Sans HK fonts, and the JyutTranslate logo mark as a CID attachment).

**User-facing auth emails** (confirm signup, magic link, password reset) also use React Email when the Supabase **Send Email** hook is configured — see [§4 User auth emails](#4-user-auth-emails-react-email--resend) below.

### 1. Vercel / API env

```bash
RESEND_API_KEY=re_...
YUE_NOTIFY_FROM=JyutTranslate <notify@yourdomain.com>
YUE_SUPPORT_FROM=JyutTranslate Help <help@jyuttranslate.com>
YUE_ADMIN_NOTIFY_EMAILS=you@example.com
YUE_NOTIFY_WEBHOOK_SECRET=<long-random-secret>
```

- `YUE_NOTIFY_FROM` must be a real email: `Name <local@domain.com>` or `local@domain.com`. A domain alone (`noreply.jyuttranslate.com` inside `<>`) fails Resend’s `from` validation — use `noreply@jyuttranslate.com`. If you verified the `noreply` subdomain in Resend, use e.g. `JyutTranslate <hello@noreply.jyuttranslate.com>`.
- `YUE_SUPPORT_FROM` is the **Reply-To** on auth, household invites, campaigns, and admin notifies (default `JyutTranslate Help <help@jyuttranslate.com>`). It does **not** need to match the Resend From domain — replies go to your Microsoft 365 Help mailbox. See [§ Support inbox](#support-inbox-helpjyuttranslatecom) below.
- `YUE_ADMIN_NOTIFY_EMAILS` is optional — defaults to `YUE_ADMIN_EMAILS`.
- For Resend testing before domain verification, use `YUE_NOTIFY_FROM=JyutTranslate <onboarding@resend.dev>` (Resend’s sandbox sender). **Important:** `*.resend.dev` can only deliver to the Resend account owner email — other recipients fail at send time. To email contacts/audience, verify a domain at [resend.com/domains](https://resend.com/domains) and set `YUE_NOTIFY_FROM` to an address on that domain.

### Support inbox (`help@jyuttranslate.com`)

Resend **sends** product mail; Microsoft 365 **receives** Help replies at `help@jyuttranslate.com` (MX on the apex). The older `help@mail.jyuttranslate.com` Cloudflare Email Routing path can remain as a fallback.

**1. Microsoft 365 (receive)**

1. Apex **MX** → `jyuttranslate-com.mail.protection.outlook.com` (or the host GoDaddy Email shows).
2. Apex **SPF** must authorize both Resend and Microsoft (one TXT only), e.g.  
   `v=spf1 include:_spf.resend.com include:spf.protection.outlook.com include:secureserver.net -all`
3. Send a test to `help@jyuttranslate.com` from an outside account and confirm it lands in O365.

**2. Resend (send + Reply-To)**

- Keep `YUE_NOTIFY_FROM` on your verified sending domain (e.g. `noreply@…` or `notify@…`).
- Set `YUE_SUPPORT_FROM=JyutTranslate Help <help@jyuttranslate.com>` on Vercel (optional — this is already the code default).
- Outbound auth / invites / campaigns / admin alerts use **From** = `YUE_NOTIFY_FROM` and **Reply-To** = `YUE_SUPPORT_FROM`, so “Reply” in Gmail goes to Help.
- You do **not** need to verify `help@…` in Resend for Reply-To.

**3. Site contact link**

Marketing footer Contact uses `mailto:Help@JyutTranslate.com`.

### Resend Audience (automatic contact sync)

When `RESEND_AUDIENCE_ID` is set, signed-in users with an email are added to that Resend Audience:

- **New sign-up** — Supabase Auth Hook (`/api/internal/signup-notify`)
- **Returning sign-in** — first `/api/health` or `/api/entitlement` call each session
- **Paid upgrade** — Stripe checkout completion (ensures payer is in the audience)

Find the id in **Resend Dashboard → Audiences** (may be labeled Segment in newer UI). Add to Vercel:

```bash
RESEND_AUDIENCE_ID=your-audience-id-here
```

Uses the same `RESEND_API_KEY`. Existing contacts are updated, not duplicated.

**Backfill existing users:** In `#/admin`, click **Sync Resend audience** (or `POST /api/admin/resend-audience/sync` as an admin). This scans every Supabase Auth user and upserts their email into the audience. Users without an email are skipped.

**Backfill household usage:** Before household pooling (migration `012`), meters lived in `usage_months` per user. After deploy, click **Backfill household usage** in `#/admin` (or `POST /api/admin/household-usage/backfill`) to fold that legacy data into `household_usage_months`. Safe to re-run. Optional cold-start auto-backfill: set `YUE_RUN_HOUSEHOLD_USAGE_BACKFILL=1` temporarily on Vercel, then remove it when usage looks correct.

### 2. Upgrade alerts (automatic)

Once `RESEND_API_KEY` and `YUE_NOTIFY_FROM` are set, **Stripe** `checkout.session.completed` sends an email when a user moves to `family` or `business`. Manual upgrades in `#/admin` also notify when the plan changes to a paid tier.

### 3. Sign-up alerts (Supabase Auth Hook — recommended)

Many Supabase projects **cannot** use Database Webhooks (`schema "supabase_functions" does not exist`). Use an **Auth Hook** instead:

1. **Supabase Dashboard → Authentication → Hooks**
2. Hook: **Before user created**
3. Type: **HTTP**
4. URL: `https://<your-api-host>/api/internal/signup-notify`
5. Copy the hook **secret** Supabase shows (format `v1,whsec_…`) into Vercel:

```bash
SUPABASE_AUTH_HOOK_SECRET=v1,whsec_...
```

Redeploy the API. New sign-ups will email admins. The hook must return HTTP 200 (the API responds with `{}`).

**Do not** add `X-Notify-Secret` for Auth Hooks — Supabase signs requests with Standard Webhooks headers instead.

### 4. User auth emails (React Email + Resend)

By default Supabase sends plain auth emails (confirm signup, password reset, etc.). To send **branded React Email** messages to users:

1. Ensure `RESEND_API_KEY` and `YUE_NOTIFY_FROM` are set (verified domain — not `onboarding@resend.dev` for real users).
2. **Supabase Dashboard → Authentication → Hooks → Send Email**
3. Type: **HTTPS**
4. URL: `https://<your-api-host>/api/internal/auth-send-email`
5. Copy the hook secret into Vercel:

```bash
SUPABASE_SEND_EMAIL_HOOK_SECRET=v1,whsec_...
```

6. Redeploy the API. Supabase will call this hook **instead of** its built-in mailer for signup confirmation, magic links, recovery, invites, and email-change messages.

Templates live at `apps/api/src/emails/AuthEmail.tsx` (compiled to `emails/compiled/` on deploy). Auth email readiness is configured via env (`RESEND_*` / hook secrets); public `/api/health` stays slim (no notify dump).

**Note:** This is separate from the **Before user created** hook (`SUPABASE_AUTH_HOOK_SECRET`) which only emails **admins** about new sign-ups.

#### Database Webhook fallback (optional)

Only if your project supports Database Webhooks (no `supabase_functions` error):

| Field | Value |
| --- | --- |
| Table | `auth.users` |
| Events | Insert |
| URL | `https://<your-api-host>/api/internal/signup-notify` |
| HTTP header | `X-Notify-Secret: <same as YUE_NOTIFY_WEBHOOK_SECRET>` |

## Database migration

Run these in the Supabase SQL editor (or `supabase db push`), in order:

1. `supabase/migrations/001_profiles_usage.sql` — profiles + monthly usage tables
2. `supabase/migrations/002_admin_disabled_audit.sql` — `profiles.disabled` + `admin_audit_log`
3. `supabase/migrations/003_usage_increment.sql` — ensures `translate_count`, adds atomic `increment_usage()` so live / TTS / translate cannot wipe each other under concurrency
4. `supabase/migrations/004_camera_usage.sql` — `camera_seconds` + `camera_translate_count`, extends `increment_usage()` for cam metering
5. `supabase/migrations/005_user_roles.sql` — optional `profiles.role` (`admin` | `family`)
6. `supabase/migrations/006_bug_reports.sql` — `bug_reports` table for signed-in user bug reports
7. `supabase/migrations/007_email_hub.sql` — saved campaign templates + email send log for Admin → Email
8. `supabase/migrations/008_docs_pages.sql` — `docs_pages` on usage months + `increment_usage` support for Documents metering
9. `supabase/migrations/009_tts_voices.sql` — profile TTS voice preferences
10. `supabase/migrations/010_ai_vision_usage.sql` — `ai_vision_count` meter (hard monthly cap)
11. `supabase/migrations/011_rename_pro_plan_to_family.sql` — `pro` → `family` plan id
12. `supabase/migrations/012_household_seats_pooled_usage.sql` — household seats + pooled `household_usage_months`
13. `supabase/migrations/013_profiles_username.sql` — custom Account Hub username
14. `supabase/migrations/014_rename_max_plan_to_business.sql` — `max` → `business` plan id
15. `supabase/migrations/015_backfill_household_usage_from_legacy.sql` — fold pre-pooling per-user usage into household pools (safe to re-run)
16. `supabase/migrations/016_app_settings.sql` — app settings (incident banner, etc.)
17. `supabase/migrations/017_guest_usage.sql` — guest trial usage months
18. `supabase/migrations/018_auto_speak.sql` — auto-speak preference
19. `supabase/migrations/019_tts_voice_cmn.sql` — Mandarin TTS voice pref
20. `supabase/migrations/020_tts_voice_tl.sql` — Tagalog TTS voice pref
21. `supabase/migrations/021_translation_history.sql` — Solo/Conversation cloud history
22. `supabase/migrations/022_tts_voice_es.sql` — Spanish (MX) TTS voice pref
23. `supabase/migrations/023_tts_voice_vi.sql` — Vietnamese TTS voice pref
24. `supabase/migrations/024_push_notifications.sql` — PWA Web Push subscriptions
25. `supabase/migrations/025_guest_identity_anchors.sql` — guest device/network trial anchors
26. `supabase/migrations/025_primary_lang.sql` — Account Hub primary language
27. `supabase/migrations/026_translation_history_ttl.sql` — prune Solo/Conversation history turns older than **14 days** (`prune_stale_translation_history()`); app GET/PUT also prune per user. Optional: enable the commented `pg_cron` daily job on Pro.
28. `supabase/migrations/027_primary_lang_sichuan.sql` — Sichuan primary lang
29. `supabase/migrations/028`–`031` — Harbor Quest progress, gear fields, leaderboard, XP
30. `supabase/migrations/032_tts_voice_eses.sql` — Peninsular Spanish TTS voice pref
31. `supabase/migrations/033_primary_lang_eses.sql` — Peninsular Spanish primary lang
32. `supabase/migrations/034_harbor_practice_usage.sql` — `harbor_quest_count` + `practice_partner_count` (admin view-only meters)
33. `supabase/migrations/037_practice_partner_leaderboard.sql` — global Practice Partner ranks (XP, best streak, passes). Apply in the Supabase SQL editor if it is not on the project yet.
34. `supabase/migrations/038_primary_lang_en.sql` — English (`en`) as Account Hub primary lang (UI already offered it; without this check the profile upsert failed and bootstrap snapped back to Cantonese). Apply in the Supabase SQL editor if it is not on the project yet.

**If you see** `Could not find the table 'public.households' in the schema cache` — migrations `011`–`015` are not applied. Paste and run the one-shot file `supabase/migrations/apply_011_through_015_household.sql` in **Supabase → SQL Editor** (creates `households` / members / invites / pooled usage, renames plans, backfills legacy meters, then reloads the PostgREST schema cache).

**Legacy usage:** Before household pooling, meters lived in `usage_months` per user. After `012`, Family/Business usage should be in `household_usage_months`. Run migration `015` (or `POST /api/admin/household-usage/backfill`) once on production so historical usage carries over.

Auth ban uses Supabase Auth Admin `ban_duration` so banned users cannot keep a session.

## Admin Email hub

`#/admin` → **Email** is the campaign center (React Email + Resend):

- **Templates** — built-in layouts (announcement, product update, feature spotlight, newsletter, welcome, plain) with thumbnail + list views; save custom drafts to Supabase
- **Compose** — subject, preview text, eyebrow, headline, body, CTA, sign-off; live HTML preview (desktop/mobile)
- **Recipients** — pick contacts from the Resend audience, enter **custom** addresses, or broadcast to the **full audience** (`RESEND_AUDIENCE_ID`)
- **Send results** — after Send, a closable popup shows sent/failed counts, per-recipient errors, and a domain hint when Resend rejects non-owner addresses on a test sender
- **APIs:** `GET/POST /api/admin/email/templates`, `DELETE /api/admin/email/templates/:id`, `GET /api/admin/email/contacts`, `POST /api/admin/email/preview`, `POST /api/admin/email/send`

Apply migration `007_email_hub.sql` on Supabase before saving custom templates (built-ins work without it).

**Domain required for multi-recipient sends:** With `onboarding@resend.dev` (or any unverified test domain), only your Resend account email succeeds — e.g. 4 checked contacts → “1 sent, 3 failed.” Verify the sending domain and update `YUE_NOTIFY_FROM` before broadcasting.

## Bug reports (signed-in users only)

Users must be logged in to submit reports. Guests see no footer link; the API returns `401` without a JWT.

- **User flow:** Account hub → **Report a bug**, error banner link (when signed in), or marketing footer link (when signed in). One-tap issue type + optional note; client attaches route, mode, entitlement snapshot, recent events, and env — **not** translation text, audio, or images.
- **API:** `POST /api/bug-report` (Bearer JWT, rate limit 10/hour per user)
- **Admin:** `#/admin` → **Reports** tab opens a self-diagnostic dashboard (interpreted findings, confidence, next steps, timeline). **Multi-select** (long-press / select mode) supports bulk status updates. Heuristics flag likely **test / smoke** reports. On-demand **AI answer** (`POST /api/admin/bug-reports/:id/ai-answer`) recommends close vs triage. Raw JSON remains behind **Show technical payload**.
- **Email:** React Email + Resend — rich admin notify with issue summary, plan/route/mode, last error, note, recent trail, and **inline screenshot** (CID attachment) when the user opts in. Templates are authored as `.tsx` under `apps/api/src/emails/` and **compiled to plain JS** (`emails/compiled/`) before deploy — Vercel’s Node runtime has no JSX transform, and eagerly importing `.tsx` into the API boot path crashes `/api/health` (clients stuck on Connecting…). Logo uses the public `apple-touch-icon.png` URL; screenshots use Resend’s `inlineContentId` (not `contentId`) so Gmail renders them in the body instead of as downloads only.

## Features

| Feature | Notes |
| --- | --- |
| User list | Email, name, plan, live `Hh Mm Ss`, TTS chars, translate count, cam time (+ scan count), **AI vision**, **Harbor** (correct answers), **Partner** (Practice Partner turns), **docs pages**. Allowlisted emails show an animated **admin** badge (with current plan). Click the badge to open the plan dropdown. |
| Search / filter | Email/name/id, plan, over-quota, banned |
| Sort | Email, plan, live, TTS, translate, cam, AI vision, Harbor, Partner, docs, joined |
| Change plan | `free` / `family` / `business` |
| Reset month usage | Zeros live / TTS / translate / cam / docs for the selected month |
| Stripe link | Opens Dashboard customer page when `stripe_customer_id` exists |
| Ban / unban | Profile flag + Auth ban; blocked entitlements (`account_disabled`) |
| Audit log | Tab with recent admin actions |
| Bug reports | Tab with triage + multi-select bulk status |
| Email | Campaign hub: templates (minimizable), compose, preview, contacts / custom / full audience send |
| Push | PWA Web Push hub: compose full notification payload, target audience, dry-run, history |
| Practice Partner | Live lab: Harbor orb + captions. Opens on **Choose difficulty & topic** (New Learner / ABC / Mainlander × Animals / Foods / Common / Expert), then the drill. Difficulty controls how much English 港灣 uses in `speak` (New Learner = English majority; ABC = Cantonese majority mix; Mainlander = all Cantonese, stern/mocking). Captions: New Learner reads English large, with 漢字 and Jyutping still visible; ABC reads 漢字 and Jyutping large, with English above; Mainlander stays on Chinese characters. **Change topic** returns to that list. Pass chime + jade check + gold crown **High scores** log (`localStorage` `yue-practice-partner-scores-v1`, including lifetime XP). Topic screen shows a Harbor Score (0–160, practice bands paced like A1–B2, not a formal exam) and the global podium: animated gold / silver / bronze medals with names. The path is the Ink Road, an original wuxia atlas on parchment that travels four regions — Lantern Gate, Night Market, Bamboo Wilds, and Cloud Terrace — with no Harbor Quest art. Distant ink ridges, mist, and auspicious clouds sit on separate layers and parallax when the scroll is dragged; lanterns, steam, water, bamboo, and a crane move on transform and opacity only. Lantern Gate is a dark red wedding-veil night, the Night Market stays dark under fog with lanterns and food stalls, the Bamboo Wilds open to gold sun, grass, and rain, and the Cloud Terrace is a heavenly gold sky — a temple, auspicious clouds, and Sun Wukong crossing on a loop. The bands overlap so the weather changes along the road, and that weather stays in color. Buildings and scrolls still wake from ink as lessons clear. Zoom resizes the vector scroll instead of scaling a bitmap, so the ink stays sharp. Hover a stop and the lesson card stays under the pointer: the place, the rung, the story beat, and that the drill has not started. Tap the stop or the card to pin it, then choose Practice this place. Each chapter has three units of four scrolls. A sealed chapter and its scrolls stay grey; clearing lessons brings that stretch of the painting, and those scrolls, into full color. The scroll fits fullscreen and supports drag, wheel zoom, and pinch zoom. A pass fills the scroll for that rung. The score follows the path in order; later scrolls are saved until earlier sections are clear. After 129, extra passes climb toward 160. Mic → Web Speech STT → DeepSeek → one Azure TTS clip: a styled reaction, then the exact 漢字 loud and steady, then a short cue. A miss shows what was heard and a retry piece on the card; the next judgment hears that miss once. Replaying the characters speaks only the phrase. Account Hub opens `#/practice`. Meters `practice_partner_count` (view-only). |
| CSV export | Current filters + month (includes camera, docs, Harbor, Partner fields) |
| Translate metering | `POST /api/translate` increments `usage_months.translate_count` when metered |
| Cam metering | Hard: `POST /api/camera/scan` → +1 `camera_translate_count` (scan credits). Logging: `POST /api/usage/camera-heartbeat` → `camera_seconds` (does not gate) |
| AI vision metering | `POST /api/camera/scan` when LLM OCR fallback runs → `ai_vision_count` (hard monthly cap; Cam + Documents). Migration `010_ai_vision_usage.sql` |
| Harbor Quest metering | `PUT /api/harbor-quest` correct-answer deltas → `harbor_quest_count` (view-only). Migration `034_harbor_practice_usage.sql` |
| Docs metering | `POST /api/docs/translate` / `POST /api/docs/commit` → `docs_pages` (success only) |

## API

All routes require Bearer JWT + allowlisted email:

- `POST /api/admin/practice-partner/chat` — admin Practice Partner say-this drill (DeepSeek); body `{ messages, activeDrill?, category?, difficulty?, streak?, missStreak?, move?, nextMove?, review?, lastMiss? }` (`animals` / `foods` / `common` / `expert`; `new_learner` / `abc` / `mainlander`; moves `repeat` / `listen` / `translate` / `finish`). Opening is a warm “today we are doing &lt;topic&gt;, repeat after me.” Later cards climb listen → say-from-English → finish-the-line, and every third pass can send `review` to bring an earlier phrase back. A miss drops that retry to repeat. Passes get nicer as `streak` grows; misses get harsher as `missStreak` grows and stay critical even after a pass streak. Optional `lastMiss` `{ said, zh, en }` is the previous fail and is injected once. Returns `{ reply, drill, beats }` where `beats` is `{ reaction, phrase, cue, delivery }` and `phrase` is the exact 漢字. One SSML clip styles the reaction, then speaks the phrase at x-loud. Meters `practice_partner_count` (view-only)
- Practice Partner also offers **Open chat** beside the path (`mode: "open"` — free talk, no ladder and no Harbor Score) and a **situation you pick** (22 places in Food, Getting around, Shopping, People, and The city, including `cafe` / `dimsum` / `mtr` / `taxi` / `market` / `interview` / `occasion`). Who you meet (`friendly` / `formal` / `busy` / `elder` / `counter`) and what you want (`task` / `casual` / `fluency` / `slang`) mix with the existing level. The level still sets how much English 港灣 uses. In those talks, a more natural line can sit on the turn with a one-line reason; Retry speaks it and the conversation continues. **A line** speaks one sentence they can say next (the current card in a drill or scene; a fresh line in open chat or a situation) and does not start the mic. Passed drill lines stay on the device (`localStorage` `yue-practice-partner-lines-v1`) and are sent as `kept` so later talk can prefer them. Leaving a sitting shows a recap of lines cleared and misses (heard versus target), with one written reason under a drill miss. Clearing a section, or **Use your lines**, starts a 4–6 turn scene (Lantern Gate, Night Market, Bamboo Wilds, Cloud Terrace) from lines already kept; the scene does not score the road. Tap a character for an offline dictionary gloss, or a Jyutping syllable for the Chao contour already on the card.
- `GET /api/admin/me`
- `GET /api/admin/deepseek-balance` — `{ status: "ok", available, low, balances, checkedAt }` or `{ status: "unsupported" | "unconfigured" | "error", message }`
- `GET /api/admin/users` — query `from` / `to` (`YYYY-MM-DD`, default start of current month → today UTC). Usage columns sum **whole calendar months** overlapping the range. Legacy `month=YYYY_MM` still works.
- `GET /api/admin/users.csv`
- `GET /api/admin/users/:userId/usage` — same `from` / `to`; returns per-month rows plus a `total` for the range
- `PATCH /api/admin/users/:userId/plan`
- `POST /api/admin/users/:userId/reset-usage`
- `PATCH /api/admin/users/:userId/disabled`
- `GET /api/admin/audit`
- `GET /api/admin/bug-reports`
- `PATCH /api/admin/bug-reports/:reportId/status`
- `POST /api/admin/bug-reports/:reportId/ai-answer`
- `GET /api/admin/email/templates`
- `POST /api/admin/email/templates`
- `DELETE /api/admin/email/templates/:templateId`
- `GET /api/admin/email/contacts`
- `POST /api/admin/email/preview`
- `POST /api/admin/email/draft`
- `POST /api/admin/email/send`
- `GET /api/admin/email/sends`
- `GET /api/admin/push/stats`
- `GET /api/admin/push/sends`
- `POST /api/admin/push/send` — `{ confirm: true, payload, targetMode, dryRun?, ttl?, urgency?, topic?, plans?, userIds?, emails? }`
- `POST /api/admin/resend-audience/sync`
- `POST /api/admin/household-usage/backfill` — fold legacy `usage_months` into `household_usage_months` for all months (idempotent)

Public (optional Bearer JWT):

- `GET /api/practice-partner/leaderboard` — global Practice Partner ranks (`entries`, `me`, `limit`). Ranked by XP, then best streak, then passes. Signed-in callers get `isYou` / `me`. Migration `037_practice_partner_leaderboard.sql`.
- `PUT /api/practice-partner/leaderboard` — signed-in only. Body `{ xp, bestStreak, totalPasses }`. Server keeps the higher totals and sets `display_name` from the Account Hub username. A zero score does not create a row.
- `GET /api/push/config` — `{ configured, publicKey, subject }`
- `POST /api/push/subscribe` — browser `PushSubscription` JSON
- `POST /api/push/unsubscribe` — `{ endpoint, deleteRow? }`

## PWA push notifications

Admin tab **Push** sends Web Push to devices that opted in (Account hub → Notifications).

1. Apply migration `supabase/migrations/024_push_notifications.sql`.
2. Generate keys: `npx web-push generate-vapid-keys`
3. Set on the API / Vercel:

```bash
VAPID_PUBLIC_KEY=...
VAPID_PRIVATE_KEY=...
VAPID_SUBJECT=mailto:help@jyuttranslate.com
```

`VAPID_SUBJECT` must be a `mailto:` or `https:` URI — Apple rejects bare email addresses.

Composer supports title/body, icon/badge/image, deep link, tag/renotify, require-interaction, silent, lang/dir, vibrate, up to 2 actions, TTL/urgency/topic, targeting (self / admins / signed-in / guests / plans / user IDs / emails / all), dry-run, local preview, and send history.

### iPhone / iPad

Web Push on iOS only works from an **Add to Home Screen** web app (iOS 16.4+), not from a Safari tab. Each device must opt in separately — a desktop subscription does not cover the phone.

Checklist when “send successful” but no iPhone banner:

1. Open JyutTranslate from the Home Screen icon (not Safari).
2. Account → enable Notifications (allow the system prompt).
3. Admin → Push stats: **Apple** count ≥ 1 for that account.
4. Send to **Self** with the phone locked / app backgrounded; check Focus / Notification settings for JyutTranslate.
5. Re-open the Home Screen app once after a deploy so the service worker updates.
