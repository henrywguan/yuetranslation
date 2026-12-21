# Security baseline — JyutTranslate

Full-project Security Guardian pass (code review + safe `/api/health` + `npm audit`).  
Re-run via **Vulnerability Scanner** automation or chat: follow `docs/agents/security-guardian.md`.

Date: 2026-09-04 · Scope: repo `main` + local cloud env health (not production HTTP)  
Updated: **2026-09-19** — Harbor Quest + Practice Partner full-repo rescan  
Updated: **2026-10-01** — Deep attack-surface research (all routes + prod); see [`security-attack-surface-2026-10-01.md`](./security-attack-surface-2026-10-01.md)  
Updated: **2026-12-21** — Full-repo + `#/chat` / agent-browser weekly (Project Library: `docs/security-weekly-2026-12-21-code.md`) + fix PR for chat `fetch_url` SSRF parity

---

## Executive summary (2026-12-21)

| Area | Status |
| --- | --- |
| Secrets / client `VITE_*` | **Healthy** — no service-role / Stripe / Azure keys committed |
| Health / auth-config | **Healthy** — `security:api-health` fail=0; slim readiness; anon key by design |
| Open mode / CORS / admin / webhooks | **Healthy** — fail-closed; allowlist CORS; `requireAdmin`; Stripe + auth hooks verified |
| Agent-browser SSRF / idle boot / abort | **Healthy on main** (#891) — mapped IPv4, no `fda.gov` false positive, no idle VM boot |
| Chat `fetch_url` SSRF | **FIXED this pass** — aligned with agent-browser helpers (mapped IPv4, DNS all, credentials) |
| Chat Inbox stub sandbox | **Open (High)** — Family-gated but `node`/`python` on API host when Fly unset — NEEDS_HUMAN |
| Harbor / Practice boards | **Accepted (beta)** — client-trusted scores |
| Guest unlimited TTS | **Accepted product** |
| Full weekly narrative | Cursor Project Library → `docs/security-weekly-2026-12-21-code.md` |

### Prior executive summary (2026-10-01)

| Area | Status |
| --- | --- |
| Prod `jyuttranslate.com` | **Healthy** — `mode: cloud`; HSTS/nosniff; no open-mode |
| Token exfil via `?api=` | **FIXED** — same-origin API base only |
| Open redirects (query / push) | **FIXED** — URL allowlist |
| Speech TTL vs prepaid | **FIXED** — TTL ≤ debit |
| `forDocs` Vision without page burn | **FIXED** — 1 docs page / success |
| Household invite null-email steal | **FIXED** — email required |
| OOXML zip bomb | **HARDENED** — entry/text caps |
| Harbor / Practice leaderboards | **Accepted (beta)** — client-trusted scores OK; not cheat-proof esports. Revisit only if abuse shows up. |
| Guest unlimited TTS | **Accepted product** — Harbor/Free guest TTS stays uncapped by IP (Azure TTS effectively free) |
| Full narrative | [`security-attack-surface-2026-10-01.md`](./security-attack-surface-2026-10-01.md) |

### Prior executive summary (2026-09-19)

| Area | Status |
| --- | --- |
| Secrets in repo / client bundles | **Healthy** — no service-role / Stripe / Azure keys committed |
| Open mode / login defaults | **Healthy** — `YUE_OPEN_MODE` fail-closed `'0'`; `vercel.json` pins `0` + `YUE_REQUIRE_LOGIN=1` |
| CORS | **Healthy** — allowlist (not `origin: true`) |
| Admin / Stripe / auth webhooks | **Healthy** — `requireAdmin`; Stripe `constructEvent`; Standard Webhooks on auth hooks |
| Guest / paid-API abuse | **Hardened** — guest IP RL + device/network guest ids; speech-token prepaid; docs page metering |
| Harbor Quest | **New focus** — auth on sync/gift OK; **client-trusted scores** remain High (product); RL + RLS hardenings shipped this pass |
| Practice Partner | **Admin-only** — guests cannot reach DeepSeek; uncapped admin turns remain NEEDS_HUMAN |
| Health info disclosure | **Healthy** — slim readiness; entitlement snapshot for SPA bootstrap |
| Safe health probe | `npm run security:api-health` → **fail=0** (2026-09-19) |
| `npm audit --omit=dev` | **web: 0**; **api: 3 moderate** (`qs` via Express — see Low) |

---

## Critical

None.

---

## High

### [High] Chat Inbox stub sandbox allowlists Node/Python on API host (2026-12-21)
- **Category:** abuse / injection
- **Evidence:** Default stub driver; `SANDBOX_STUB_BINARIES` includes interpreters; Fly fallback creates stub. Family/Business + RL only.
- **Impact:** Entitled user can exec on the API host process (SSRF/CPU) when Fly is not configured.
- **Fix:** Fly-only on Vercel, or strip interpreters from stub in production.
- **Fixability:** NEEDS_HUMAN
- **Why:** Product + Fly billing decision.

### [High] Harbor Quest client-trusted progress drives global leaderboard
- **Category:** abuse
- **Evidence:** `PUT /api/harbor-quest` accepts client `xp` / `gold` / `correctCount` / inventory (sanitized caps only) then `syncHarborLeaderboard` upserts absolute values. No server verification of pier/arena clears.
- **Impact:** Any signed-in Free account can max the public leaderboard and invent cosmetics within allowlists.
- **Fix:** Server-authoritative awards (event log / signed deltas), or stop accepting absolute XP/gold; monotonic `greatest()` on board upsert; anti-cheat rate caps on score deltas.
- **Fixability:** NEEDS_HUMAN
- **Why:** Trust model and schema design are product decisions — not a one-line patch.

### [High] Guest TTS uncapped per-IP — ACCEPTED (product) + Harbor amplification
- **Category:** abuse / metering
- **Evidence:** Guests get `ttsUnlimited: true`; no guest IP RL on `/api/tts` (2000 char/request cap). Harbor `#/learn` auto-speak / pier audio calls the same path (`harborSpeak.ts`). Henry: Azure TTS effectively free — keep unlimited.
- **Impact:** Guest or scripted Harbor play can call Azure TTS without an IP budget.
- **Fix:** Only if product changes — guest TTS IP RL / daily budget; or local samples for drills.
- **Fixability:** NEEDS_HUMAN
- **Why:** Unlimited guest/Harbor TTS is an explicit product choice.

### [High] In-memory guest IP RL reset on cold start / multi-instance — residual
- **Category:** abuse
- **Evidence:** `guestRateLimit.ts` Map windows; best-effort on Vercel.
- **Impact:** Scrapers can exceed per-instance limits across isolates.
- **Fix:** Redis/Upstash shared limiter + keep edge Firewall.
- **Fixability:** NEEDS_HUMAN

---

## Medium

### [Medium] Harbor inventory / gift economy spoofable
- **Category:** abuse
- **Evidence:** Sanitize accepts allowlisted gear into `owned`/`banked`; `POST /api/harbor-quest/gift` transfers lanterns/titles to any signed-in UUID (leaderboard exposes `userId`).
- **Impact:** Infinite cosmetics within allowlist; gift spam.
- **Fix:** Server ownership ledger; gift rate already added this pass — further economy rules need product OK.
- **Fixability:** NEEDS_HUMAN
- **Why:** Economy policy.

### [Medium] Admin Practice Partner LLM uncapped + no RPM
- **Category:** abuse / metering
- **Evidence:** `POST /api/admin/practice-partner/chat` — `requireAdmin` only; `practice_partner_count` view-only; no IP/user RL.
- **Impact:** Stolen admin JWT burns DeepSeek (and follow-on TTS) without a product brake.
- **Fix:** Per-admin RPM + optional monthly hard cap before consumer launch.
- **Fixability:** NEEDS_HUMAN
- **Why:** Admin policy / numbers.

### [Medium] Practice Partner client-controlled chat history (injection)
- **Category:** injection
- **Evidence:** Client sends full `{role,content}[]`; server only prepends fixed system prompt.
- **Impact:** Low while admin-only; **High** if reused for consumer Practice Partner.
- **Fix:** Server-side session store before consumer launch.
- **Fixability:** NEEDS_HUMAN for consumer design; scaffolding AUTOMATED later.

### [Medium] Signed-in Free accounts skip guest IP RL on paid paths
- **Category:** abuse
- **Evidence:** `allowGuestIpOrReject` returns true when Bearer present.
- **Impact:** Free scrapers hit plan caps without IP throttling.
- **Fix:** Per-user RL buckets or WAF.
- **Fixability:** NEEDS_HUMAN

### [Medium] `/api/docs/*` has no IP rate limit
- **Category:** abuse
- **Evidence:** Login + page meters only.
- **Impact:** Burst Vision/model until pages exhaust.
- **Fixability:** NEEDS_HUMAN

### [Medium] Unauthenticated push subscribe — HARDENED (IP RL)
- **Status:** Fixed 2026-09-19 — `allowIpRateOrReject` on subscribe/unsubscribe (default **20**/min, `YUE_PUSH_SUBSCRIBE_RL_PER_MIN`).
- **Residual:** Still optional-auth; bots can fill table slowly within RL.
- **Fixability:** Done / further auth-required = NEEDS_HUMAN

---

## Low

### [Low] Public leaderboard returns account UUIDs
- **Category:** leak
- **Evidence:** `userId` on each entry; used for gifts/presence.
- **Fixability:** NEEDS_HUMAN (identity design)

### [Low] Harbor / push 500s returned raw DB messages — HARDENED
- **Status:** Fixed 2026-09-19 — generic client messages; details logged server-side.

### [Low] Practice Partner returned model name to UI — HARDENED
- **Status:** Fixed 2026-09-19 — model stays in audit only; UI no longer shows it.

### [Low] Practice Partner usage meter was fire-and-forget — HARDENED
- **Status:** Fixed 2026-09-19 — `await addPracticePartnerCount` (still fail-open on meter errors).

### [Low] `X-Powered-By: Express` — HARDENED
- **Status:** Fixed 2026-09-19 — `app.disable('x-powered-by')`.

### [Low] Harbor progress RLS allowed client writes bypassing API sanitize — HARDENED
- **Status:** Fixed 2026-09-19 — migration `035_harbor_quest_progress_service_role_writes.sql` drops insert/update/delete policies (keep SELECT). **Apply in Supabase SQL Editor.**
- **Fixability:** Done (ops: apply migration)

### [Low] Public `GET /api/auth-config` returns anon key — by design
- **Fixability:** NEEDS_HUMAN (Supabase RLS audit)

### [Low] Duplicate migration prefix `025_*.sql`
- **Fixability:** NEEDS_HUMAN if not already applied

### [Low] `npm audit` api: moderate `qs` via Express 4.22.2
- **Category:** other
- **Evidence:** `npm audit --omit=dev` in `apps/api` — GHSA-x5fp-wj9c-mxmx / GHSA-4mjr-xmp4-gh2g; web clean.
- **Impact:** DoS/array-limit issues in querystring parsing — mitigated somewhat by JSON body limits; still worth upgrading when Express patches land.
- **Fix:** `npm audit fix` / bump Express when compatible.
- **Fixability:** NEEDS_HUMAN (dependency bump / lockfile review)

---

## AUTOMATED hardenings shipped this pass (2026-09-19)

1. Harbor PUT / gift per-user rate limits (`YUE_HARBOR_PUT_RL_PER_MIN` default 120, gift 30)
2. Push subscribe/unsubscribe IP rate limit (default 20/min)
3. Generic Harbor / push error messages (no raw Supabase strings to clients)
4. `app.disable('x-powered-by')`
5. Practice Partner: await usage meter; omit `model` from JSON response
6. Migration `035` — Harbor progress writes service-role only
7. Docs: list `POST /api/admin/practice-partner/chat` in `docs/admin.md`
8. Extended `guestRateLimit.smoke.ts` for IP + user buckets

---

## Healthy controls already in place

- Production `vercel.json`: `YUE_OPEN_MODE=0`, `YUE_REQUIRE_LOGIN=1`, guest live **30 min** + Cam **30 scan credits**
- Code default `YUE_OPEN_MODE=0` (fail-closed)
- Live speech token gated + prepaid debit; Cam scan credits; docs page metering
- Guest IP RL: translate / breakdown / speech-token / camera
- Guest identity anchors (device + network)
- Admin routes: `requireAdmin` (email allowlist + role) — including Practice Partner
- Practice Partner: **not** in consumer app; no public `/api/practice*`
- Harbor GET/PUT/gift require auth; public leaderboard is read-only by design
- Leaderboard table: RLS SELECT public, no client writes
- Stripe webhook signature; auth hooks Standard Webhooks; signup notify `timingSafeEqual`
- CORS allowlist; JSON body 256kb default / 12mb Cam+docs
- History 14-day TTL prune (client + API + `026`)
- `.gitignore` excludes `.env`
- `npm run security:api-health` fail=0
- Cloud `AGENTS.md` forbids unapproved metered API calls from agents

---

## Harbor Quest / Practice Partner — gate matrix

| Surface | Guest | Free signed-in | Admin |
| --- | --- | --- | --- |
| `#/learn` play (local) | Yes | Yes | Yes |
| `PUT /api/harbor-quest` | 401 | Yes (scores client-trusted) | Yes |
| Leaderboard GET | Public | Public | Public |
| Harbor gift | 401 | Yes | Yes |
| Practice Partner LLM | 401 | 403 | Yes (uncapped) |
| Harbor TTS via `/api/tts` | Unlimited (product) | Plan meters | Plan meters |

---

## Recommended next actions for Henry (NEEDS_HUMAN)

1. **Decide Harbor trust model** — accept cosmetic leaderboard spoofing for beta, or design server-authoritative XP/gold.
2. Apply **`035_harbor_quest_progress_service_role_writes.sql`** in Supabase SQL Editor (and earlier gaps `022`/`023` TTS columns if still missing).
3. Before consumer Practice Partner: hard turn cap + RPM + server-side history.
4. Optional: guest TTS IP RL if Harbor auto-speak costs spike; Upstash shared RL; Express/`qs` bump when ready.
5. Confirm Vercel `YUE_APP_URL=https://www.jyuttranslate.com` for CORS.
6. **Promote CSP from Report-Only to enforced** (`vercel.json`): `Content-Security-Policy-Report-Only` is live alongside enforced `Content-Security-Policy: frame-ancestors 'self'`, and Mermaid is pinned with SHA-384 SRI (`renderChatMarkdown.tsx`). After soaking across `#/app` (Solo, Conversation + Azure STT/TTS, Cam, Docs PDF), `#/chat` (Mermaid, web search, artifacts), `#/learn` (Harbor Quest 3D + Supabase Presence), `#/pricing` (Stripe redirect), and Google/Apple OAuth with zero unexpected console violations:
   - Optional: pass `isEvalSupported: false` in `apps/web/src/lib/pdfDocTranslate.ts` if `pdf.worker.min.mjs` logs a benign feature-test `new Function("")` report during PDF upload.
   - Replace the `Content-Security-Policy` value in `vercel.json` with the soaked policy and remove `Content-Security-Policy-Report-Only`.
   - Keep `apps/web/src/lib/csp.smoke.ts` green whenever editing inline `<script>` blocks in `apps/web/index.html` or bumping the pinned Mermaid version.
