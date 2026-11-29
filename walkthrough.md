# Security Summary

**Reviewed Files**: 68
**Issues Resolved**: 17

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Unsanitized HTML | `desktop/parser_2gis/web/static/index.html` | 2605 | Plan titles, badges, descriptions, and IDs were inserted into the license plan grid without HTML escaping. | High | Fixed | Escaped all plan fields (`id`, `title`, `badge`, `description`, `price`, `days`) with `esc(...)` before rendering markup. |
| Missing Access Check | `server/appRoutes.ts` | 721 | `POST /api/app/demo` checked subscription status and features but skipped mandatory Telegram channel subscription verification. | Medium | Fixed | Added `checkChannelSubs(user.tgId)` enforcement returning `403 channels_required` when required channels are not joined, and stripped `system_fingerprint` from proxied AI replies. |
| Unsafe Object Key Lookup | `server/routes.ts` | 307 | `POST /api/search/maps/trial/start` read `req.body?.labels?.[url]` directly, allowing inherited prototype properties to be read if supplied. | Medium | Fixed | Validated `labels` is a plain object and guarded key reads with `Object.hasOwn(labelsMap, url)`. |
| Unvalidated Link Scheme | `server/routes.ts` | 372 | `POST /api/search/maps/trial/status` accepted arbitrary link strings returned by the worker without scheme validation. | Medium | Fixed | Restricted `url` values to `http://` or `https://` links and set non-matching values to `null`. |
| Desktop License Forgery & Env Bypass | `desktop/parser_2gis/license.py`, `server/appRoutes.ts`, `.github/workflows/build-app.yml` | 22 | `FRACS_OWNER_MODE=1` granted permanent Ultra access, `FRACS_SITE_URL` could redirect checks in built binaries, and `fracs_license.json` stored unsigned expiry/feature fields. | Critical | Fixed | Removed owner mode, disabled env overrides in frozen builds, signed `/api/app/verify` payloads with Ed25519 (`nonce`, `keyHash`, `issuedAt`), enforced CI pubkey injection, and required valid signatures for offline grace. |
| Missing App Version Check | `server/appRoutes.ts` | 168 | Clients could bypass outdated-version blocking on `/api/app/verify` by omitting the `version` field. | High | Fixed | Required a valid numeric `version` on every verify request and returned HTTP `426 update_required` when missing, malformed, or below `appMinVersion`. |
| Frame Same-Origin Exposure | `server/appRoutes.ts` | 1825 | Public review pages (`/v/:id`) used `sandbox allow-scripts allow-same-origin`, letting user-published scripts access main site cookies and APIs. | Critical | Fixed | Removed `allow-same-origin` from the `Content-Security-Policy` header on `/v/:id` (`sandbox allow-scripts allow-forms allow-popups`). |
| Tamperable Plan Grants & Time Stacking | `server/db.ts`, `server/config.ts` | 489 | Plan entitlements were loaded from mutable DB rows, legacy/empty plans returned invalid `['start']`, and switching plans stacked full Start days onto Ultra. | High | Fixed | Locked `features` to `PLANS` in code, mapped missing/legacy plans to full Start entitlements, and converted remaining subscription time proportionally by daily price ratio when changing tiers. |
| Missing Tier Gates on Export, AI & Cards | `server/appRoutes.ts`, `server/routes.ts`, `server/payments.ts`, `desktop/parser_2gis/web/server.py`, `desktop/parser_2gis/web/ai_agent.py`, `desktop/parser_2gis/web/tg_routes.py` | 3819 | Start users could hit XLSX/JSON exports, `/api/ai/phrases`, and `/api/ai/test` directly; PRO users lacked server-rewritten phrase access or hit general chat, and Start cards failed to strip `owner` data or enforce limits. | High | Fixed | Gated exports on `export_pro`, AI test/phrases on active license + plan codes, rebuilt PRO phrase requests strictly server-side, restricted token packs and broadcasts to Ultra, allowed PRO postcard uploads, and enforced Start owner stripping, card size/count limits, and broadcast rate/length limits. |
| Unvalidated Card Links & Unescaped Update Modal | `server/appRoutes.ts`, `src/cabinet/gis/BasePanel.tsx`, `desktop/parser_2gis/web/static/base.js`, `desktop/parser_2gis/web/static/index.html` | 1628 | `POST /api/app/cards` persisted unvalidated `url`/`ymaps` schemes, client card views rendered raw hrefs, `showUpdateDialog` interpolated `latest_version`/`download_url` without escaping, and `OwnerModal` checked `@` inside phone numbers. | High | Fixed | Required `http://`/`https://` URLs in `POST /api/app/cards`, sanitized card links via `safeHref`/`safeUrl`, escaped and scheme-validated `showUpdateDialog`, and fixed phone `tel:` rendering in `OwnerModal`. |
| Card Path Injection & Missing Local Broadcast Gate | `desktop/parser_2gis/web/server.py`, `desktop/parser_2gis/web/static/base.js`, `desktop/parser_2gis/web/static/index.html` | 435 | Card proxy routes passed `card_id` straight into backend API URLs without validation/encoding, masked backend 4xx/5xx statuses as HTTP 200, and lacked a local Ultra broadcast gate on `/send` and `/send-report`. | High | Fixed | Enforced `^[A-Za-z0-9_-]{1,64}$` on `card_id` in Python routes, encoded IDs with `encodeURIComponent` in JS, propagated backend error HTTP statuses via `_proxy_resp`, and required `tg_broadcast`/`business` locally on card send endpoints. |
| Unrefunded AI Token Window on Rejected Requests | `server/appRoutes.ts` | 1056 | `POST /api/app/ai` reserved worst-case tokens in `ai-tok-6h:${uid}` before USD budget checks and upstream calls, never refunding that window on USD rejections or upstream failures. | Medium | Fixed | Added `refundBudgetWindow` calls on `ai-tok-6h:${uid}` whenever global/user USD caps reject a request, when all upstream providers fail, or in the unexpected error handler. |
| Telegram Business Event Gap & PRO AI UX Ordering | `server/bot.ts`, `desktop/parser_2gis/web/ai_agent.py`, `desktop/parser_2gis/web/static/index.html` | 1001 | Polling and `startBot()` webhook setup omitted `business_connection` from `allowed_updates`, `/api/ai/chat` failed key check before PRO/Ultra check, and `index.html` UI gating raced on startup. | Medium | Fixed | Added `business_connection` to `allowed_updates` in `poll()` and `startBot()`, checked `_has_feature(need)` before `api_key` in `ai_chat`, updated `applyFracsFeatures()` to re-render results/history/Telegram controls, and guarded `aiChatSend` for PRO own-key layout builds. |
| In-Memory Email OTP in Serverless Production | `server/auth.ts` | 144 | Resend email OTP challenges lived in a process-local `Map` (`localOtps`), breaking verification across serverless instances and relying on per-IP throttling only. | High | Fixed | Replaced `localOtps` with an HMAC-signed `HttpOnly` challenge cookie (`fracs_email_otp`) scoped to `/api/auth/email`, backed by a persistent single-use `jti` check and per-email verification rate limits. |
| Desktop AI Endpoints Bypassing License & Update Gate | `desktop/parser_2gis/web/server.py` | 240 | `_license_gate()` exempted all `/api/ai/*` routes, allowing unlicensed or outdated clients to access `/api/ai/upload`, `/api/ai/preview/*`, `/api/ai/download/*`, `/api/ai/sites`, and related routes without `426` or `402` enforcement. | High | Fixed | Removed the blanket `/api/ai/` exemption so every `/api/ai/*` endpoint enforces `426 update_required` and `402 license` (keeping only `/api/ai/providers` readable after version check for UI dropdown rendering). |
| Frozen Binary `.env` Overrides & Leftover Demo Code | `desktop/parser_2gis/web/ai_agent.py`, `server/config.ts`, `server/providers.ts`, `src/` | 109 | Frozen desktop builds still loaded local `.env` files and dev API key/URL env vars, while `server/config.ts`, `server/providers.ts`, and unused frontend files still carried `mock`/demo generators. | Medium | Fixed | Disabled `_load_dotenv()` and dev env overrides when `getattr(sys, 'frozen', False)` is true, removed mock defaults and fake demo generators, and deleted unused dev/preview/demo files. |
| Missing Slug Conflict Check & Telegram SDK CSP Mismatch | `server/db.ts`, `vercel.json` | 804 | Local `demoCreate` overwrote another user's active custom slug instead of throwing `slug_taken`, and static CSP report headers omitted `https://telegram.org`. | Low | Fixed | Added active-slug ownership conflict checking in `memDemos` and aligned `vercel.json` CSP `script-src` with `server/security.ts`. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Model Masking | `server/appRoutes.ts`, `desktop/parser_2gis/web/ai_agent.py` | Provider keys (`OPENROUTER_API_KEY`, `COHERE_API_KEY`) stay strictly on the backend; clients see only the `fracs-ai` alias and never receive internal provider metadata. |
| Session & Admin Access Control | `server/auth.ts`, `server/webapp.ts`, `server/adminRoutes.ts` | Browser sessions use `HttpOnly` HMAC-SHA256 cookies (`SameSite=None; Secure`), one-time Telegram login tokens expire on first claim, and admin routes verify signed Telegram Mini App data against `ADMIN_TG_ID`. |
| Origin & Request Rate Checks | `server/security.ts`, `server/db.ts`, `server/appRoutes.ts` | State-changing routes enforce same-origin checks (`csrfGuard`) and sliding-window rate limits with fail-closed behavior on sensitive endpoints (including card sends and verification). |
| Payment Webhooks & Grants | `server/payments.ts`, `server/bot.ts`, `server/db.ts` | CryptoBot and xRocket webhooks verify HMAC/secret signatures and re-confirm invoice status before activating plans; promo code usage counts increment only after payment confirmation. |
| Sandbox Isolation | `server/appRoutes.ts`, `desktop/parser_2gis/web/ai_agent.py` | Hosted demo review pages (`/v/:id`) and local desktop preview pages serve generated HTML inside isolated opaque-origin sandboxes without `allow-same-origin`. |
| Signed Desktop Licensing | `desktop/parser_2gis/license.py`, `server/appRoutes.ts`, `.github/workflows/build-app.yml` | Positive verification responses carry an Ed25519 signature over `nonce`, `keyHash`, `until`, `features`, and `issuedAt`; frozen builds ignore URL/key env overrides and reject tampered offline cache. |

---

## PoC Verification

### Unsanitized HTML in Desktop License Plan Grid

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unsanitized HTML Rendering |
| Impact | High |
| Affected File | `desktop/parser_2gis/web/static/index.html:2595-2612` |
| Test Scenario | Plan payload containing `title: "<img src=x onerror=alert(1)>"` rendered in `renderPlans(plans, current)` |

#### How It Was Fixed
Added a local `esc` helper inside the license overlay script and wrapped every dynamic attribute and text field (`p.id`, `p.title`, `p.badge`, `p.description`, `price`, `days`) before writing into `grid.innerHTML`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `loadPlans()` fetches `/api/plans` and calls `renderPlans(d.plans, lic)`. | Payload enters renderer |
| 2 | At `desktop/parser_2gis/web/static/index.html:2605-2608`, `esc(...)` encodes `<`, `>`, `"`, `'`, and `&` into HTML entities. | Markup characters neutralized |
| 3 | `grid.innerHTML` receives escaped strings only. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Any HTML or script characters in plan metadata render strictly as plain text and cannot execute in the desktop view.

---

### Missing Channel Subscription Check on Demo Publishing

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Access Check |
| Impact | Medium |
| Affected File | `server/appRoutes.ts:714-725` |
| Test Scenario | `POST /api/app/demo` called with a valid Ultra license key while `checkChannelSubs(user.tgId)` returns `false` |

#### How It Was Fixed
Added `await checkChannelSubs(user.tgId)` immediately after the subscription expiry check in `POST /api/app/demo`, matching all other licensed `/api/app/*` endpoints.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/app/demo` receives a bearer license key and resolves the Ultra user (`server/appRoutes.ts:718-721`). | Request enters handler |
| 2 | Line `721` executes `if (!(await checkChannelSubs(user.tgId)))` and receives `false`. | Access denied early |
| 3 | Server responds with HTTP `403` (`{ ok: false, error: 'channels_required' }`) without storing demo HTML. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Users who leave required Telegram channels can no longer publish public demo pages until they re-subscribe.

---

### Unsafe Prototype Key Lookup in Trial Maps Start

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unsafe Object Key Lookup |
| Impact | Medium |
| Affected File | `server/routes.ts:297-310` |
| Test Scenario | `POST /api/search/maps/trial/start` with `labels: { "toString": "polluted", "https://2gis.ru/moscow/search/...": "Москва" }` |

#### How It Was Fixed
Validated that `req.body?.labels` is a non-array plain object and replaced direct bracket lookup with `Object.hasOwn(labelsMap, url)`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Trial search payload arrives at `POST /api/search/maps/trial/start`. | Payload enters handler |
| 2 | At `server/routes.ts:297-309`, `labelsMap` only resolves keys where `Object.hasOwn(labelsMap, url)` is true. | Inherited keys ignored |
| 3 | Forwarded worker payload receives only explicitly supplied own label values or `""`. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Dynamic key indexing on `labels` can never read inherited prototype properties.

---

### Unvalidated Link Scheme in Trial Maps Status

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unvalidated External Link Scheme |
| Impact | Medium |
| Affected File | `server/routes.ts:365-374` |
| Test Scenario | Worker status response containing `record.url = "javascript:alert(1)"` alongside `"https://2gis.ru/moscow/firm/123"` |

#### How It Was Fixed
Trimmed incoming `record.url` values and accepted only links matching `/^https?:\/\//i`, normalizing all other strings to `null`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/search/maps/trial/status` maps worker records into `MapsRow` items. | Worker row parsed |
| 2 | At `server/routes.ts:365-372`, `/^https?:\/\//i.test(rawUrl)` rejects `"javascript:alert(1)"` and accepts `"https://2gis.ru/moscow/firm/123"`. | Unsafe scheme blocked |
| 3 | Response `trialRows[0].url` is `null` while `trialRows[1].url` remains `"https://2gis.ru/moscow/firm/123"`. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Non-HTTP(S) links cannot be saved in search history or passed to client result cards.

---

### Desktop License Forgery, Owner-Mode Bypass & Server Override

#### Summary
| Field | Value |
|---|---|
| Issue Type | Client License Bypass & Cache Forgery |
| Impact | Critical |
| Affected File | `desktop/parser_2gis/license.py`, `server/appRoutes.ts:157-214`, `.github/workflows/build-app.yml:43-58` |
| Test Scenario | `FRACS_OWNER_MODE=1` set in env, forged `fracs_license.json` with `until: "2099-01-01T00:00:00Z"`, and stale `issuedAt` with forged `checked_at` tested offline |

#### How It Was Fixed
Removed `_owner_mode()` and `FRACS_OWNER_MODE` across `license.py` and `ai_agent.py`, disabled `FRACS_SITE_URL`/`FRACS_LICENSE_PUBKEY` env overrides in frozen binaries, added Ed25519 response signing on `POST /api/app/verify` binding `nonce`, `keyHash`, `until`, `features`, and `issuedAt`, required `FRACS_LICENSE_PUBKEY` during CI builds, and required valid signatures and fresh signed `issuedAt` timestamps for offline grace mode.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `desktop/parser_2gis/license.py` checks `check(force=True)` while `FRACS_OWNER_MODE=1` is set and no license key is saved. | Env variable ignored; returns `ok: False, reason: 'no_key'` |
| 2 | Forged `fracs_license.json` with `until: "2099-01-01T00:00:00Z"` and missing/invalid `signed_payload`/`sig` is tested offline. | `_verify_signed_envelope` returns `None`; fails closed (`offline`) |
| 3 | Signed payload whose `issuedAt` is 2 hours old with forged `checked_at = now` is tested offline. | `now - issued_at >= OFFLINE_GRACE_S`; fails closed (`offline`) |
| 4 | `POST /api/app/verify` with valid `version` and `nonce` signs envelope with Ed25519 private key and passes `publicKey` verification. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Desktop licensing cannot be bypassed with environment flags, local cache edits, or untrusted verification servers.

---

### Missing App Version Bypass on Verification

#### Summary
| Field | Value |
|---|---|
| Issue Type | Outdated Client Version Bypass |
| Impact | High |
| Affected File | `server/appRoutes.ts:168-178` |
| Test Scenario | `POST /api/app/verify` called with missing `version` and with `"1.8.0"` when `APP_MIN_VERSION="1.9.0"` |

#### How It Was Fixed
Validated that `req.body.version` matches `/^\d+(?:\.\d+){1,3}$/` and is not below `config.appMinVersion`, returning HTTP `426 update_required` otherwise.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/app/verify` receives `{ key }` with no `version`. | `validVer` evaluates `false` |
| 2 | Handler immediately returns HTTP `426` (`{ ok: false, reason: 'update_required' }`). | Bypass blocked |
| 3 | `POST /api/app/verify` receives `{ key, version: "1.8.0" }`. | `semverLt` returns `true` -> HTTP `426`; **Handled Safely** |

#### Conclusion
**Fix Verified** - Clients must report a valid current version and cannot omit `version` to evade forced updates.

---

### Public Review Frame Same-Origin Exposure

#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-Script Origin Exposure |
| Impact | Critical |
| Affected File | `server/appRoutes.ts:1821-1829` |
| Test Scenario | `GET /v/:id` serving user-published review HTML containing `<script>` tags |

#### How It Was Fixed
Removed `allow-same-origin` from the `Content-Security-Policy` header on `GET /v/:id`, serving review pages strictly with `'sandbox allow-scripts allow-forms allow-popups'`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Subscriber creates demo page via `demoCreate` containing an inline script. | Demo stored |
| 2 | `GET /v/:id` returns HTTP `200` with `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups`. | Opaque origin enforced; `allow-same-origin` absent |
| 3 | Scripts execute isolated from site cookies, storage, and `/api/*` endpoints. | **Handled Safely** |

#### Conclusion
**Fix Verified** - User-published review pages can no longer read main-origin sessions or issue authenticated requests.

---

### Mutable Plan Grants & Subscription Stacking

#### Summary
| Field | Value |
|---|---|
| Issue Type | Entitlement Tampering & Upgrade Duration Multiplication |
| Impact | High |
| Affected File | `server/db.ts`, `server/config.ts` |
| Test Scenario | Mutated `start` plan features saved in `data/plans.json`, legacy `'month'` plan lookup, and 300-day Start subscription extended by 30 days on Ultra |

#### How It Was Fixed
Enforced `PLANS[*].features` from code inside `clonePlans`, `loadLocalPlans`, `getPlans`, `savePlans`, and `updatePlan`; defaulted missing/legacy plans to full Start features (`['base', 'telegram', 'cards']`); and converted remaining subscription time proportionally (`curRate / nextRate`) in `extendSubscription` when changing plans.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `savePlans` attempts to store `['fracs_ai', 'owners']` on `start`, then `getPlans()` loads plans. | `enforcePlanFeatures` restores `['base', 'telegram', 'cards']` |
| 2 | `getActiveFeatures` inspects legacy `'month'` user without explicit tier. | Returns `['base', 'telegram', 'cards']` |
| 3 | User with 300 days on Start extends +30 days on Ultra (`1800` vs `4500` RUB/30d). | Remaining converts to `~120d + 30d = ~150d` instead of `330d`; **Handled Safely** |

#### Conclusion
**Fix Verified** - Database tampering, legacy plan fallback errors, and low-tier-to-Ultra duration stacking are blocked.

---

### Missing Tier Gates on Exports, AI, Cards & Broadcasts

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Feature & Rate Authorization |
| Impact | High |
| Affected File | `server/appRoutes.ts`, `server/routes.ts`, `server/payments.ts`, `desktop/parser_2gis/web/server.py`, `desktop/parser_2gis/web/ai_agent.py`, `desktop/parser_2gis/web/tg_routes.py` |
| Test Scenario | Start user calling `/cards` with `owner`, `/cards/:id/postcard`, oversized card JSON; PRO user calling `/api/app/ai` with site build prompt, `/cards/:id/send`, `/api/app/ai/buy`, `createPayment` pack, and `/api/payments/request` pack |

#### How It Was Fixed
Added `export_pro` enforcement to desktop `/api/download`, `/api/history/<hid>/download`, and `/api/tg/export`; enforced active license and tier features on desktop `/api/ai/phrases`, `/api/ai/test`, and `/api/ai/start`; restricted `POST /api/app/ai` PRO requests strictly to server-rebuilt phrase prompts (`max_tokens: 1200`, fast model, zero images); stripped `owner` on Start card saves with 32 KB / 500 card caps; allowed PRO & Ultra postcard uploads while restricting broadcasts and token pack purchases strictly to Ultra.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Start saves card containing `{ owner: { name: "HiddenOwner" } }` via `POST /api/app/cards`; second card > 32 KB. | `owner` stripped on save; oversized card rejected with HTTP `413` |
| 2 | PRO calls `POST /api/app/ai` with website-generation prompt or `imageCount: 1`. | Rejected with HTTP `402` (`fracs_ai_required`) |
| 3 | PRO uploads postcard (`POST /api/app/cards/:id/postcard`) vs sends broadcast (`/send`) or buys token pack (`/ai/buy`, `createPayment`, `/payments/request`). | Postcard passes tier gate (400 empty PNG); send & pack purchases denied (`402`/`403`); **Handled Safely** |

#### Conclusion
**Fix Verified** - Plan boundaries for Start, PRO, and Ultra hold consistently across backend APIs, payments, and desktop endpoints.

---

### Unvalidated Card Links & Unescaped Desktop Update Dialog

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unsafe Link Scheme & Unescaped Markup |
| Impact | High |
| Affected File | `server/appRoutes.ts:1628-1633`, `src/cabinet/gis/BasePanel.tsx:71-180`, `desktop/parser_2gis/web/static/base.js:16-269`, `desktop/parser_2gis/web/static/index.html:3266` |
| Test Scenario | `POST /api/app/cards` submitted with `data.url = "javascript:alert(1)"` and `showUpdateDialog` invoked with `<script>` inside `latest_version` or `javascript:` inside `download_url` |

#### How It Was Fixed
Validated `data.url` and `data.ymaps` against `/^https?:\/\//i` on `POST /api/app/cards`, wrapped card anchors with `safeHref` in React (`BasePanel.tsx`) and `safeUrl` in desktop `base.js`, fixed `OwnerModal` phone `tel:` links, and escaped `d.latest_version` plus validated `d.download_url` (`/^(\/|https?:\/\/)/i`) in `showUpdateDialog`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/app/cards` inspects `rawData.url` and `rawData.ymaps` (`server/appRoutes.ts:1628-1633`). | Non-HTTP(S) string returns HTTP `400 bad_url` |
| 2 | `BasePanel.tsx` and `base.js` render card buttons via `safeHref`/`safeUrl`. | Unsafe schemes fall back to disabled/safe handling |
| 3 | `showUpdateDialog` validates `dl` and wraps both `d.latest_version` and `dl` with `esc(...)` (`index.html:3266`). | **Handled Safely** |

#### Conclusion
**Fix Verified** - Saved card URLs and desktop update prompts cannot execute script payloads or inject unsafe links.

---

### Card Route ID Validation, Status Propagation & Local Broadcast Gate

#### Summary
| Field | Value |
|---|---|
| Issue Type | Path Validation & Missing Local Tier Enforcement |
| Impact | High |
| Affected File | `desktop/parser_2gis/web/server.py:435-523`, `desktop/parser_2gis/web/static/base.js:374-522`, `desktop/parser_2gis/web/static/index.html:2509` |
| Test Scenario | `POST /api/cards/..%2Fadmin/send` and PRO user calling `POST /api/cards/abc123/send` or `POST /api/cards/send-report` |

#### How It Was Fixed
Added `_CARD_ID_RE = re.compile(r'^[A-Za-z0-9_-]{1,64}$')` validation on `card_id` across `/api/cards/<card_id>`, `/postcard`, and `/send` in `desktop/parser_2gis/web/server.py`, URL-encoded `id` with `encodeURIComponent` in desktop JS callers, preserved backend 4xx/5xx statuses via `_proxy_resp`, and required `'tg_broadcast'` or `'business'` locally on `/send` and `/send-report`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Desktop `DELETE /api/cards/<card_id>` or `POST /api/cards/<card_id>/send` receives a traversal or malformed ID. | `_CARD_ID_RE.fullmatch` fails -> HTTP `400 bad_card_id` |
| 2 | PRO user calls `POST /api/cards/abc123/send` or `/api/cards/send-report`. | Local `feats` lacks `'tg_broadcast'`/`'business'` -> HTTP `403 ultra_required` |
| 3 | Upstream backend returns HTTP `402`/`403`/`426` on `/api/cards*` or `/api/business/state`. | `_proxy_resp` forwards exact status so client interceptor reacts; **Handled Safely** |

#### Conclusion
**Fix Verified** - Desktop card proxy endpoints validate identifiers, enforce Ultra broadcast restrictions locally, and forward backend authorization errors faithfully.

---

### Unrefunded AI Token Window on Rejected or Failed Requests

#### Summary
| Field | Value |
|---|---|
| Issue Type | Quota Accounting Leak |
| Impact | Medium |
| Affected File | `server/appRoutes.ts:1056-1067,1343-1368` |
| Test Scenario | Ultra user hits `POST /api/app/ai` when global/user USD limit triggers or all upstream providers fail after `reserveBudgetWindow('ai-tok-6h:...')` |

#### How It Was Fixed
Added `await refundBudgetWindow('ai-tok-6h:' + uid, tokReserved)` in the global daily USD limit guard, the user daily USD limit guard, the `!okUpstream` branch, and the route `catch` block whenever `tokReserved > 0`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/app/ai` reserves `worstTokens` in `ai-tok-6h:${uid}`. | `tokReserved` holds reserved amount |
| 2 | USD ceiling or upstream provider failure aborts completion (`server/appRoutes.ts:1056-1067, 1344-1365`). | `refundBudgetWindow` credits back `tokReserved` |
| 3 | Rejected or failed requests leave the user's 6-hour token window intact. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Failed AI generations and USD safety rejections no longer consume user 6-hour token quotas.

---

### Business Connection Updates & PRO Own-Key Layout Enforcement

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Update Subscription & TierUX Ordering |
| Impact | Medium |
| Affected File | `server/bot.ts:1001,1091`, `desktop/parser_2gis/web/ai_agent.py:3591-3602`, `desktop/parser_2gis/web/static/index.html:2607-2668` |
| Test Scenario | Telegram Business connection update sent in polling/startup webhook mode; Start/PRO users clicking AI-agent or «Собрать макет» |

#### How It Was Fixed
Included `'business_connection'` in `allowed_updates` for `poll()` and `startBot()` in `server/bot.ts`; checked `_has_feature(need)` before `not api_key` in `ai_agent.py:ai_chat` so Start gets `403 pro_required` while PRO without an API key gets `400 no_api_key` explaining own-key usage; guarded `aiChatSend` and refreshed results/history/Telegram controls on `applyFracsFeatures()`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Bot polls `getUpdates` or registers webhook via `startBot()`. | `'business_connection'` updates arrive alongside messages and callbacks |
| 2 | Start vs PRO without API key sends message in `/api/ai/chat` (`ai_agent.py:3591-3602`). | Start gets `403 pro_required`; PRO gets `400 no_api_key` |
| 3 | Client `aiChatSend` checks active config & key before calling `/api/ai/chat` or `startAgent`. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Business Bot connections stay synchronized across deployment modes and PRO «Собрать макет» strictly enforces own-API-key usage with clear error messaging.

---

### Serverless Email OTP Challenge & Replay Protection

#### Summary
| Field | Value |
|---|---|
| Issue Type | Non-Persistent Auth State |
| Impact | High |
| Affected File | `server/auth.ts:144-292` |
| Test Scenario | User requests OTP via `POST /api/auth/email/start` on lambda A and submits code to `POST /api/auth/email/verify` on lambda B, or attempts to replay a valid OTP cookie twice |

#### How It Was Fixed
Removed the in-memory `localOtps` map and issued an HMAC-signed `HttpOnly` challenge cookie (`fracs_email_otp`) carrying `{ email, otpHash, jti, exp }`. On verification, `verifySignedOtpCookie` validates the signature, expiry, email binding, and OTP hash with constant-time comparisons, then consumes `otp-used:${jti}` via persistent fail-closed `rateLimit(..., 1, OTP_TTL_MS, true)` while also enforcing a per-email verification limit (`auth-email-addr-verify:${email}`).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/auth/email/start` sends Resend email and sets signed `fracs_email_otp` cookie (`server/auth.ts:285-288`). | Challenge travels statelessly via `HttpOnly` cookie |
| 2 | `POST /api/auth/email/verify` enforces IP+email and per-email rate limits (`server/auth.ts:313-314`). | Cross-IP brute force blocked |
| 3 | `verifySignedOtpCookie` validates signature, hash, and consumes `otp-used:${jti}` (`server/auth.ts:195-210`). | Single-use login succeeds; replay rejected |

#### Conclusion
**Fix Verified** - Resend email OTP login works reliably across stateless serverless instances and blocks challenge replay and distributed code guessing.

---

### Desktop AI Route License & Update Gate Enforcement

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Access & Version Check |
| Impact | High |
| Affected File | `desktop/parser_2gis/web/server.py:232-254` |
| Test Scenario | Outdated or unlicensed local client calls `POST /api/ai/upload`, `GET /api/ai/sites`, or `GET /api/ai/download/<job_id>` directly |

#### How It Was Fixed
Removed `/api/ai/` from the blanket exemption in `_license_gate()`. All `/api/ai/*` routes now pass through the `426 update_required` check and require an active signed license (`402 license`), with only `GET /api/ai/providers` allowed when unlicensed (after passing the version check) so UI dropdowns remain informative.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request arrives at `/api/ai/upload` (`desktop/parser_2gis/web/server.py:233`). | Enters `_license_gate()` |
| 2 | `fracs_license.check()` returns `update_required: true` or `ok: false`. | Checked before route dispatch |
| 3 | Gate returns HTTP `426` or HTTP `402` immediately (`server.py:242-251`). | **Handled Safely** |

#### Conclusion
**Fix Verified** - Outdated or unlicensed desktop instances cannot access AI uploads, local site listings, previews, or exports via `/api/ai/*`.

---

### Frozen Build Environment Isolation & Demo Removal

#### Summary
| Field | Value |
|---|---|
| Issue Type | Environment Override & Mock Data Removal |
| Impact | Medium |
| Affected File | `desktop/parser_2gis/web/ai_agent.py:109-133,1327,3225`, `server/config.ts:109,113`, `server/providers.ts` |
| Test Scenario | Frozen `.exe` launched alongside a local `.env` containing `OPENROUTER_API_KEY` or `FRACS_DEMO_BASE_URL`, or backend running with `MAPS_PROVIDER`/`TG_PROVIDER` unset |

#### How It Was Fixed
Skipped `_load_dotenv()` and zeroed out dev environment overrides (`OPENROUTER_API_KEY`, `COHERE_API_KEY`, `TWENTYFIRST_API_KEY`, `FRACS_DEMO_BASE_URL`, `FRACS_PIPELINE`) whenever `sys.frozen` is true in `ai_agent.py`. Removed all mock/demo provider defaults and synthetic business/Telegram generators from `server/config.ts` and `server/providers.ts`, and deleted unused demo/dev files.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Frozen desktop app imports `ai_agent.py` with local `.env` present. | `_IS_FROZEN` is `True`; `.env` is skipped |
| 2 | Module constants evaluate env vars (`ai_agent.py:114-133, 1327, 3225`). | All dev key/URL overrides resolve to `''` |
| 3 | Unconfigured backend search checks `config.mapsProvider` / `config.tgProvider`. | Fails closed without fabricating rows |

#### Conclusion
**Fix Verified** - Production binaries ignore local `.env` key overrides and the server contains zero mock data generators.
