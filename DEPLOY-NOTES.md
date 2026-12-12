# Deployment notes (Nihal's Cloudflare, 2026-12-11)

- Worker: `one-api` → https://one-api.drsudo.workers.dev
- Admin login token: see `admin-credentials.txt` in this folder (chmod 600, do not commit/share).
- Resources created for this deploy (nothing existing was touched):
  - R2 bucket `one-api-config` (binding `CONFIG_R2`)
  - D1 database `one-api` (binding `DB`, id in wrangler.jsonc)

## Hybrid storage adaptation
Upstream stored everything in D1 + Analytics Engine. This deployment:
- **R2** holds all configuration: channel configs incl. per-channel model
  pricing (`config/channels/<key>.json`), API token configs — name, channel
  scope, total quota (`config/tokens/<key>.json`), and settings incl. global
  model pricing / billing / system config (`config/settings/<key>.json`).
  See `src/storage/r2-config.ts`.
- **D1** keeps only what needs atomic increments / transactional state:
  per-token usage counters (`api_token_usage`, atomic conditional UPDATE so
  concurrent requests can't race the quota) and admin sessions / login
  challenges / rate limits.
- **Analytics Engine: token created, enablement blocked on dashboard.**
  Account API token "one-api analytics" (id 10166aa723acf3ca01d4c24d31fd9800,
  Account Analytics Read only, this account) created 2026-12-11; value in
  `cf-analytics-token.txt` (chmod 600, do not commit/share). wrangler.jsonc
  already carries the `USAGE_ANALYTICS` binding (dataset
  `usage_events_by_token`) and CF_API_TOKEN/CF_ACCOUNT_ID as required
  secrets. Redeploy attempt failed with CF error 10089: "You need to enable
  Analytics Engine" — Nihal must enable it at
  https://dash.cloudflare.com/c29cea07f556929b07b9c9d5fe72e742/workers/analytics-engine
  (may require Workers Paid plan). After that, redeploy (below; deploy
  script bindings already updated) and analytics goes live. Until then the
  running Worker still has analytics disabled and works normally.

## Redeploy
```bash
bun install
bun run build                      # typecheck + frontend -> public/
bun build src/index.ts --format=esm --target=browser --minify --outfile /tmp/one-api-index.js
python3 /tmp/deploy_one_api.py     # assets session + PUT script via CF API token
```
(The deploy script was written for this session; recreate from
`~/workspace/custom-connectors/custom.cloudflare-api/bin/deploy_worker.py`
pattern if /tmp is gone. Bindings: DB d1, CONFIG_R2 r2_bucket, ASSETS assets,
DISABLE_ANALYTICS_QUERIES plain_text, ADMIN_TOKEN secret_text.)

## Verified live 2026-12-11 ~23:20 IST
Root console 200, admin login with generated token 200 + session cookie,
db_initialize ok (v0.0.6), channel create/list/delete, token create/list
(usage 0)/delete, pricing get, `/v1/models` with a test token returned the
test channel's model. Test data cleaned up afterwards; R2 bucket contains
`config/settings/db_version.json`.

## Update 2026-12-11 late: responses channels on chat route + auto-detect
- `openai-responses` / `azure-openai-responses` channels now serve
  `/v1/chat/completions` via translation to upstream `/v1/responses`
  (`src/providers/shared/chat-to-responses.ts`, incl. SSE streaming).
  Route policy allows them; resolver error now names wrong-type channels.
- Auto-detect: `POST /api/admin/channel-detect` (config body, or
  `{channel_key}` to probe a saved channel server-side) probes chat vs
  responses with a tiny request and returns supported/recommended_type.
  Channel upsert auto-corrects type only on clear mismatch
  (opt out `auto_detect:false`) and read-back-verifies persisted type.
  Console channel form has an "Auto check" button next to type selector.
- Save-staleness hardening: admin API `Cache-Control: no-store`, frontend
  admin fetches `cache: no-store`, toggle-enabled re-reads fresh config
  before whole-config save, save UI verifies server-returned type.
- Redeploy bindings (analytics OFF, no paid plan): DB d1, CONFIG_R2,
  ASSETS, DISABLE_ANALYTICS_QUERIES=true plain_text, ADMIN_TOKEN secret.
  Do NOT re-add USAGE_ANALYTICS/CF_API_TOKEN bindings from the old
  /tmp/deploy_one_api.py; use the v2 variant without them.
- Verified live 2026-12-11 ~23:45 IST: console 200 with Auto check in
  bundle; detect Deep = chat 200 + responses 200, recommended openai,
  no mismatch; /v1/models lists Deep + Deepseek-4.1-flash-1017-SS+;
  chat model Deep 200; temp openai-responses channel routed chat request
  to upstream (401 placeholder key, not 400 model-not-supported);
  type update via console API read back correctly; temp data cleaned up.

## Update 2026-12-11 late: dark UI + extra features
- Dark theme is now the default (explicit saved "light" opts out; toggle in
  sidebar persists to localStorage). Tokens: bg #08090a, card #101114,
  popover #16171b, border #23242b, purple #7c6cf0 on actions only, 8px
  radius, Inter. Tailwind class-based dark variant enabled.
- Better Design MCP was called (find-design-system) but the free quota
  (25 queries) is exhausted; applied the Linear Quality kit tokens
  retrieved earlier the same day instead.
- Extra features: dashboard overview cards (channels/tokens/models/
  gateway status), Quick start panel (base URL copy, model picker,
  curl/Python/JS snippets), Ctrl+K command palette (pages/channels/
  tokens, copy model name), channel duplicate (starts disabled),
  one-click channel health test (channel-detect) with status dot,
  token copy base-URL + copy-curl buttons. Existing search, quota bars,
  usage reset, copy token retained.
- Verified live on api.hosters.club: console 200 with dark class, new
  bundle strings present, /v1/models 401 unauthenticated, authenticated
  models Deep + Deepseek-4.1-flash-1017-SS+, chat Deep 200, detect Deep
  chat+responses 200. chat-to-responses tests 4/4.

## Update 2026-12-12: /v1 root JSON
- `GET /v1` and `GET /v1/` return 200 JSON (`object:"api"`, message,
  version, endpoints). With a valid Bearer/x-api-key token the response
  also includes `models` (same list as `/v1/models`); invalid token
  returns OpenAI-style 401 `invalid_api_key`; no token returns basic
  info only. Unknown `/v1/*` returns OpenAI-style JSON 404
  `unknown_endpoint`; `/v1/models` invalid key now JSON 401 too.
- Verified live on api.hosters.club + workers.dev: /v1 200, temp token
  root+models list Deep + Deepseek-4.1-flash-1017-SS+ (temp token
  deleted, then 401), unknown path JSON 404, /v1/models unauth 401,
  console 200. Deploy script's final GET-script verify step throws
  (script body is JS, not JSON) after the PUT succeeds — live checks
  above confirm the deploy landed. Analytics remains off.

## Update 2026-12-12: D1 dashboard stats + day/night/auto theme + audit fixes
- Root cause of all-zero analytics: writes went to Analytics Engine
  (no binding, no-op) and queries were disabled
  (DISABLE_ANALYTICS_QUERIES=true returned empty shapes).
- Fix: every /v1 request (chat/responses/messages/audio, sync+stream,
  success+failure incl. early auth/model/quota failures) is logged to
  D1 `request_logs` (additive table + ts/token/model indexes, 90-day
  opportunistic prune). Overview/trend/breakdown/events/usage-logs APIs
  aggregate from D1 with unchanged shapes (`sampled:false`); overview
  also returns windows today/last7Days/last30Days. Analytics page shows
  window cards and auto-refreshes overview/trend every 30s.
- Stats start from this deploy; earlier requests cannot be backfilled.
  totalCost stays 0 until model pricing is configured.
- Theme: Day (light) / Night (dark, default) / Auto (system
  prefers-color-scheme, live listener) toggle in the always-visible
  header (sun/moon/monitor + label) and sidebar; persisted in
  localStorage `theme`, pre-paint script in index.html prevents flash.
- Audit fixes: fail-closed config reads (R2 error/corrupt JSON no longer
  disables Telegram or makes models free); token/system config
  validation (omitted channel_keys, -0.6 quota, partial system config
  rejected); quota accounting records actual delivered cost; cached
  tokens extracted for chat + Claude; success without upstream usage is
  estimated/counted instead of dropped; double-log guard; token key
  fragments no longer logged; constant-time admin token compare;
  malformed admin JSON returns 400; token reset/delete 404 on missing;
  corrupt R2 rows logged; display-decimals default 6; obsolete
  precision-migration tests removed, R2 mock added to test helper,
  request-logs tests added (36/36 pass).
- Deploy bindings: DB, CONFIG_R2, ASSETS,
  DISABLE_ANALYTICS_QUERIES=false, ADMIN_TOKEN. No Analytics Engine.
- Verified live 2026-12-12: overview 0 -> 2 Deep chats (417+416 tokens,
  cached 384) + 1 bad-model failure = requests 3, successes 2,
  failures 1, totalTokens 833; streaming Deep request logged
  (requests 4, successes 3, totalTokens 1263); breakdowns/events/
  usage-logs/trend consistent; temp tokens deleted; console 200 with
  Day/Night/Auto + prefers-color-scheme in live bundle, light+dark CSS
  vars present; /v1 200, /v1/models unauth 401.

## Update 2026-12-12: gateway upgrade phases 1-5 (plan PLAN-gateway-upgrade.md)
- P1 pricing: USD/1M canonical, cache-read + cache-write prices, cost split
  + cache savings + pricing_source in request_logs, unpriced warnings,
  request-mode USD/request unit fix. Deep left unpriced (rates unknown,
  not invented) — Nihal enters nbgate rates in Pricing page.
- P1b LiteLLM price auto-sync preview/apply, manual always wins.
- P2 per-token RPM/TPM (D1 minute buckets, 429+Retry-After), daily/monthly
  USD budget caps (402), webhook alerts at 80/100%.
- P3 weighted balancing within priority tier (traffic_weight), /v1/responses
  via openai-type channels (reverse translation incl. stream), embeddings +
  images routes, audio speech via openai channels.
- P4 exact response cache (D1, opt-in token/global, x-one-api-cache header,
  cache-hit stats), guardrails-lite (PII scrub, blocked keywords/models,
  max output cap, token allowed/blocked models) via /api/admin/features.
- P5 UI: gradients/mesh/glow removed, solid purple charts, tabular numbers,
  sticky table headers, Overview stats-only (QuickStart snippets removed,
  component deleted), day/night/auto kept.
- Skipped: semantic cache (vector DB), multi-tenancy, Analytics Engine
  (paid), audio transcription multipart, trace export.
- Deploy script recreated at /tmp/deploy_one_api.py (bindings DB, CONFIG_R2,
  ASSETS, DISABLE_ANALYTICS_QUERIES=false, ADMIN_TOKEN). Note ~15s
  propagation after PUT before new routes answer.

## Update 2026-12-12: console bugfix pass
- Root cause of "deleted text reappears": channel/token form-init effects
  depended on query data, so background refetches reloaded saved config over
  edits. Forms now initialize once per route; pricing/settings hydrate once
  (refetch only appends new pricing rows); numeric/comma-list inputs use
  draft text so clearing a field sticks.
- Playground: auto-selects first saved token + Deep model, pasted unknown
  tokens still offer enabled models, valid selections survive token edits,
  usage + latency badges, upstream error messages preserved (no admin
  logout on playground 401).
- Provider early errors are OpenAI-style JSON (model_not_supported etc.),
  not plain text. Removed glow/grid/shimmer CSS; usage-log detail uses
  theme tokens (was hardcoded slate, broken in light mode).
- Test residue purged from request_logs: Nope + NoSuchModelXYZ rows.
  Bansos channel/models are the user's, untouched.
- Deploy metadata MUST include {"type":"assets","name":"ASSETS"} binding
  or console 500s while /v1 still works.

## Update 2026-12-12: shadcn formalized + Untitled UI design direction
- Added frontend/components.json matching existing @ aliases, Tailwind 4
  src/index.css tokens, lucide. Existing ui components/theme NOT overwritten
  by the shadcn CLI; new components added manually in the same style:
  skeleton, separator, progress, tabs, accordion, avatar, alert-dialog,
  scroll-area (+ their Radix primitives). Sidebar/form/popover not added:
  existing custom sidebar kept; forms are custom state (no react-hook-form).
- Integrated: skeleton loading (analytics/channels/tokens/pricing/usage
  logs/breakdowns), progress (success rate, cache hit rate, token quota),
  tabs (analytics breakdowns), alert-dialog replaces window.confirm for
  channel/token delete + token reset, accordion (settings cache/guardrails),
  scroll-area + separator + avatar (sidebar).
- Untitled UI applied as design language only (no paid kit/Figma assets):
  neutral grey scale, purple primary #7f56d9 (actions only), 8/12px radii,
  subtle borders/shadow-xs, purple toggles, pill badges, sidebar active tint.
  Day/night/auto preserved; overview remains stats-only.
- DaisyUI/Flowbite/Preline/Carbon deliberately NOT installed (competing
  design systems). HyperUI/Untitled = reference only.
- Also fixed conditional-hooks crash risk in GatewayFeaturesSection.
- Verified: typecheck + build clean, tests 54/54, console 200, /v1 JSON,
  /v1/models 401 unauth, Deep chat+stream 200 via temp token (deleted).

## Update 2026-12-12: multi-endpoint failover + full rebuild to prod
- Channel config: ordered `endpoints[]` ({id,label,endpoint,api_key,enabled});
  legacy endpoint+api_keys migrate automatically (one entry per key). Routing
  tries endpoints in order (healthy first); 429 (Retry-After, default 60s),
  401/403 (15min auth cooldown), 5xx/network (30s) mark endpoint cooling in
  D1 `endpoint_health` and switch to next endpoint, then next channel.
  Streaming failover only before first byte. Health API:
  GET /api/admin/channels/:key/endpoint-health,
  POST .../endpoint-health/:id/reset. Console: Endpoints & keys rows with
  status badges/test/reset/reorder.
- Nihal approved preview UI; Phases 3/5/6/7/8 deployed to prod with this.
  Preview redeploy: scripts/deploy_preview.py.
- Verified live: console 200, /v1 JSON, /v1/models 401 unauth, temp channel
  bad-key endpoint 401 -> auth_failed, good endpoint 200 (Deep upstream),
  temp channel/token deleted, test log row purged. Tests 70/70.
- Bug fix: type-only re-export in responses-stream-utils broke runtime import
  under bun (export type now).
