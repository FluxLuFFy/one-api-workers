# One API Gateway Upgrade Plan

Date: 2026-12-12 · Status: PLAN ONLY, awaiting Nihal's approval before any code
Research: Firecrawl (19 credits) + GitHub metadata + local code audit of this repo.

## 0. TL;DR

Our gateway already has more than it looks like: multi-provider channels with
presets, failover priority, retries, D1 request-log stats, day/night console.
The price shows $0 not because the math is missing — the pricing engine exists
(`src/billing.ts`, `src/admin/token_utils.ts`, Pricing page) — but because
**no prices are configured for the live models, units are confusing, cache
creation isn't priced, and there's no auto price list**. Phase 1 fixes pricing
end-to-end (manual editor + cached prices + optional auto-sync). Later phases
add rate limits, budgets, response cache, guardrails-lite, and a UI pass so
the console stops looking AI-generated. Everything maps to Workers + R2 + D1;
no Docker/Postgres/Redis.

---

## 1. Feature matrix — popular gateways

Stars/licenses verified 2026-12-12 via GitHub API. Feature claims from
Firecrawl-scraped READMEs/docs (LiteLLM, new-api, Bifrost, Portkey, one-api).

| Project | Stars | License | Deploy model | Notes |
|---|---|---|---|---|
| LiteLLM (BerriAI) | 64,982 | NOASSERTION (mixed; check per-file) | Docker/VPS, Postgres+Redis | The feature benchmark. Virtual keys, budgets, guardrails, admin UI |
| new-api (QuantumNous) | 53,363 | **AGPL-3.0** | Docker/VPS, MySQL/PG/SQLite+Redis | one-api successor; channels, ratios, subscriptions. **Do not copy code** (AGPL) |
| one-api (songquanpeng) | 37,550 | MIT | Docker/VPS | Original of our lineage (via Tokinx fork) |
| Portkey gateway | 13,504 | MIT | Node/Docker or hosted | Guardrails (40+), smart/semantic cache, analytics |
| Bifrost (maximhq) | 10,361 | Apache-2.0 | Single Go binary/Docker | Performance, load balancing, budgets, minimal overhead |
| **Ours (Tokinx fork, 29★ upstream)** | — | none declared upstream | **Cloudflare Workers + R2 + D1** | Serverless, $0 idle, no VPS to babysit |

### Feature comparison (✓ have · ◐ partial · ✗ missing)

| Feature | LiteLLM | new-api | Portkey | Bifrost | Ours |
|---|---|---|---|---|---|
| Multi-provider (OpenAI/Claude/Gemini/Azure/custom) | ✓ 100+ | ✓ | ✓ | ✓ | ◐ 5 types + presets |
| Load balancing across keys/channels | ✓ weighted | ✓ | ✓ weighted | ✓ | ◐ priority P0–P5, no weights/round-robin |
| Fallback / failover chain | ✓ | ✓ | ✓ | ✓ | ✓ priority + status fallback |
| Retries + backoff + Retry-After | ✓ | ✓ | ✓ | ✓ | ✓ (added 2026-12-12) |
| Virtual keys (scoped API keys) | ✓ | ✓ tokens | ✓ | ✓ | ✓ tokens w/ channel scope |
| Budgets/quotas per key | ✓ | ✓ | ✓ | ✓ | ◐ per-token quota, postpaid only |
| Budgets per user/team/org | ✓ | ✓ users/groups | ✓ | ✓ | ✗ single admin |
| Rate limits RPM/TPM per key/model | ✓ | ✓ | ✓ | ✓ | ✗ (only admin-login limit) |
| Per-model pricing input/output | ✓ auto JSON | ✓ ratios | ✓ pricing DB | ✓ | ◐ engine yes, nothing configured |
| Cached-token pricing (read) | ✓ `cache_read_input_token_cost` | ✓ cache ratio | ✓ | ✓ | ◐ `cache` field exists, unconfigured, not displayed per-request |
| Cache-creation pricing (write) | ✓ `cache_creation_input_token_cost` (+1hr tier) | ◐ | ◐ | ◐ | ✗ field doesn't exist |
| Manual price override per model | ✓ config | ✓ UI | ✓ | ✓ | ◐ Pricing page exists, confusing units, no per-channel editor clarity |
| Auto-sync price list | ✓ `model_prices_and_context_window.json` | ◐ built-in ratios | ✓ pricing DB 40+ providers | ◐ | ✗ |
| Per-request fixed pricing | ◐ | ✓ | ◐ | ◐ | ✓ request mode |
| Usage analytics (req/tokens/cost/latency) | ✓ | ✓ | ✓ | ✓ | ✓ D1 request_logs (since 2026-12-12) |
| Request logs / traces | ✓ callbacks (Langfuse etc.) | ✓ logs | ✓ | ✓ | ◐ logs table, no trace export |
| Response cache (exact) | ✓ Redis | ◐ | ✓ smart cache | ✓ | ✗ |
| Semantic cache | ◐ | ✗ | ✓ | ◐ | ✗ (skip, see §4) |
| Guardrails (PII, injection, moderation) | ✓ | ◐ | ✓ 40+ | ✓ | ✗ |
| Model aliasing/mapping | ✓ | ✓ | ✓ | ✓ | ✓ (Deep → upstream) |
| Streaming | ✓ | ✓ | ✓ | ✓ | ✓ incl. responses translation |
| Embeddings/images/audio | ✓ | ✓ | ✓ | ✓ | ◐ audio speech only |
| `/v1/responses` served by any channel type | ✓ | ◐ | ◐ | ✓ | ◐ responses-type channels only; openai-type can't serve it |
| Admin UI quality | ◐ functional | ◐ dense | ✓ polished hosted | ◐ minimal | ◐ dark/day/night but "AI-generated" feel |
| Multi-user accounts/roles | ✓ | ✓ | ✓ | ◐ | ✗ single admin token |
| Alerting (budget/webhook) | ✓ | ◐ | ✓ | ✓ | ✗ |

**Takeaway:** the big four win on (a) pricing data out of the box, (b) rate
limits + budgets hierarchy, (c) response caching, (d) guardrails, (e) polish.
We win on deployment: zero servers, global edge, R2/D1 free tiers.

---

## 2. Gap analysis (ours)

**Have:** channels+presets+grouping, failover priority, retries/backoff,
virtual tokens with quota, model aliasing, streaming + chat↔responses
translation, auto-check channel type, D1 stats (requests/success/tokens/
latency, today/7d/30d, per-model/token, recent), day/night/auto console,
Ctrl+K, quick-start snippets, health test, duplicate channel.

**Partial:**
- Pricing engine + Pricing page exist, but live models have no prices → $0.
- Cached *read* tokens are extracted and priced if `cache` set, but never
  shown as "cached: X tokens @ $Y, saved $Z" in UI/logs.
- Quota is postpaid (charge after delivery; concurrent overshoot possible).
- Load balancing is priority-only (no weights, no least-latency).
- `/v1/responses` only from responses-type channels.

**Missing:** rate limits (RPM/TPM), budgets per user/team, cache-creation
pricing, auto price sync, response cache, guardrails, embeddings/images
routes, alerting, trace export, multi-admin.

---

## 3. Pricing fix design (Phase 1 — the urgent one)

### Why price isn't counting today
1. `calculateUsageCost()` (`src/admin/token_utils.ts`) returns `totalCost: 0,
   hasPricing: false` when no pricing entry matches the model. Live models
   (`Deep`, `Deepseek-4.1-flash-1017-SS+`) have no configured prices, so every
   request logs cost 0. Verified in DEPLOY-NOTES: "totalCost stays 0 until
   model pricing is configured."
2. Units are a trap: volume-mode fields are **USD per 1M tokens**, raw quota
   units are **1e9 = $1** (`src/billing.ts`), legacy scale 1e6, request-mode
   fields are fixed USD per success — three unit systems, UI labels don't make
   this obvious, 6-decimal inputs invite per-token values (1e-6× undercharge).
3. No `cache_creation` price field; Claude cache-write tokens are extracted
   for stats but priced at $0 / folded incorrectly.
4. Alias vs upstream name: pricing lookup tries requested model then fallback
   upstream id — good — but UI doesn't show which name a price attaches to.

### Design
- **Canonical unit (decision needed, recommendation):** store prices as
  **USD per 1M tokens** for input / output / cache_read / cache_creation, and
  **USD per request** for fixed mode. Display everywhere with the unit in the
  label. Keep raw quota units internal only (1e9 = $1), never shown as money.
- **Schema** (extend `ModelPricing`, backward compatible):
  ```ts
  { billingMode: "volume"|"request",
    input, output, cache /* = cache_read, keep name for compat */,
    cacheCreation /* NEW */, request /* legacy fixed */ }
  ```
- **Cost formula (volume):**
  `cost = (uncached_prompt×input + cached_read×cache + cache_creation×cacheCreation + completion×output) / 1e6`
  Note: upstream `prompt_tokens` semantics differ — OpenAI includes cached in
  prompt total; our usage normalizer already excludes cached from prompt for
  chat and handles Claude read/creation separately. Phase 1 must add unit
  tests pinning this per provider shape so cached tokens are never
  double-charged at full input rate.
- **Manual price editor (UI):** Pricing page rebuilt as a table: model,
  channels serving it, mode toggle, Input / Output / Cached read / Cache
  write / Per-request fields with `$ / 1M tokens` suffixes, live example
  ("1k in + 500 cached + 500 out = $0.00xxxx"), per-channel override section,
  bulk paste (JSON/CSV), "unpriced models" warning banner listing models seen
  in request_logs with no price. Save = existing `/api/admin/pricing` +
  channel `model_pricing`, with read-back verification (save-bug lesson).
- **Auto-sync (optional, Phase 1b):** fetch LiteLLM's
  `model_prices_and_context_window.json` (public raw file; data, not code —
  check its license/attribution before bundling; safer: fetch at runtime on
  admin click, cache in R2 `config/pricing-cache.json`, never overwrite manual
  entries). Map `input_cost_per_token×1e6 → input`,
  `cache_read_input_token_cost×1e6 → cache`,
  `cache_creation_input_token_cost×1e6 → cacheCreation`. Show diff preview
  before applying. Manual always wins.
- **Display:** Analytics + recent requests gain cached tokens, cache hit %,
  cost split (input/output/cache), "saved by cache" estimate
  (`cached×(input−cache)/1e6`). Request log rows store the price snapshot used
  (already stores cost; add `pricing_source: manual|channel|auto|none`).
- **Backfill:** historical rows stay $0 (prices unknown then) — label stats
  "cost counted from <date>". Optional recompute job over request_logs with
  current prices, clearly marked estimated. Recommendation: skip backfill,
  start clean.
- **Seed prices for Deep:** Nihal enters nbgate's actual rates once in the new
  editor (we don't invent provider pricing).

---

## 4. Architecture mapping → Workers + R2 + D1

| Their stack piece | Ours | Verdict |
|---|---|---|
| Postgres/MySQL config+logs | R2 config JSON + D1 logs/counters | ✓ already done; add indexes as needed |
| Redis rate-limit/cache | D1 counters (atomic UPDATE) + Cache API / KV-style R2 | ◐ D1 fine at our scale; exact response cache via Workers Cache API keyed by hash(model+messages+params), TTL configurable, only for non-streaming temp=0-ish requests, opt-in per token |
| Docker/VPS process | Worker (edge, stateless) | ✓ advantage; watch CPU-time limits on big JSON/stream transforms |
| Background jobs (price sync, alerts) | Cron Triggers | ✓ daily price-sync check + budget alerts |
| Semantic cache (embeddings+vector DB) | Vectorize (paid-ish) | ✗ skip — cost/complexity, exact cache covers most |
| Guardrails services | In-Worker checks: regex PII/secrets scrub, max tokens, blocked models, optional moderation API call | ◐ lite version only; no 40-provider guardrail zoo |
| Multi-tenant orgs/teams | D1 tables if ever needed | ✗ skip until there's a second user |
| Trace export (Langfuse/OTel) | `waitUntil` POST to webhook | ◐ cheap to add later |

**Licenses — learn/reimplement, don't lift code blindly:**
new-api AGPL-3.0 → **no code copying** (would force AGPL on ours).
LiteLLM NOASSERTION/mixed → treat as reference only.
Portkey MIT, one-api MIT, Bifrost Apache-2.0 → copying permitted with
attribution/NOTICE, but our codebase is TypeScript-on-Workers; reimplementing
features in our style is cleaner than transplanting. Price *data* from
LiteLLM JSON: fetch at runtime, attribute in UI footer.

---

## 5. UI redesign direction (kill the AI-generated look)

Reference points: Linear/Vercel-density consoles, Portkey hosted polish,
Bifrost minimalism. Rules (Nihal's standing taste):
- Premium glassy black/grey/white; **purple only on actions**; distinct
  surface layers (bg / card / popover / border), professional contrast.
- No gradient text/buttons, no mesh/dotted backgrounds, no centered-icon
  feature cards, no emoji icons (Lucide only), concrete labels.
- Data-dense tables over card soup: channels, pricing, logs as real tables
  with sticky headers, tabular numbers, sparklines only where they earn it.
- Day / Night / Auto toggle stays; both themes first-class.
- Lovable "One API Console" project (41168180-…) exists as a UI draft —
  option: port its best screens in, or restyle current frontend. Decide
  after Nihal reviews the Lovable preview; do not run two consoles.
- Every save shows read-back verification; every number shows its unit.

---

## 6. Phased implementation plan

### Phase 1 — Pricing works end-to-end (do first)
Scope: `cacheCreation` field + cost formula + tests; Pricing page rebuild
(table editor, units, example calculator, unpriced-models warning, bulk
paste); analytics cost split + cached/saved display; seed Deep prices with
Nihal; optional 1b auto-sync from LiteLLM JSON with diff preview.
Files: `src/billing.ts`, `src/admin/token_utils.ts`, `src/admin/pricing_api.ts`,
`src/admin/channel_api.ts`, `src/analytics/*`, `frontend/src/pages/Pricing.tsx`,
`frontend/src/pages/Analytics.tsx`, `tests/`.
Verify: unit tests per provider usage shape; live Deep request → cost > 0,
cached split shown; quota decrements by exact raw amount; unpriced model
warns instead of silently $0. Effort: ~1 focused session (+1 for 1b).

### Phase 2 — Rate limits + budgets hardening
RPM/TPM per token and per model (D1 minute buckets, atomic increment,
429 + Retry-After); daily/monthly budget caps per token with alert webhook;
optional pre-reservation estimate to close postpaid overshoot.
Files: `src/providers/shared/auth.ts`, new `src/ratelimit.ts`, `src/db/`,
token admin API + UI. Verify: hammer test script, 429 shape OpenAI-style.
Effort: ~1 session.

### Phase 3 — Routing quality
Weighted load balancing within priority tier; least-latency option using
request_logs p50; `/v1/responses` served by openai-type channels via reverse
translation (chat upstream); embeddings + images routes.
Files: `src/providers/shared/channel-resolver.ts`, new provider proxies.
Verify: distribution test, Codex-style responses client against Deep.
Effort: 1–2 sessions.

### Phase 4 — Response cache + guardrails-lite
Exact-match cache (Cache API, opt-in per token/model, TTL, cache-hit header
+ stats); PII/secret regex scrub toggle; max-output-tokens cap; blocked
keyword/model lists. Files: new `src/cache.ts`, `src/guardrails.ts`, UI
settings. Verify: second identical request = hit, $0 upstream, stats show it.
Effort: ~1 session.

### Phase 5 — UI pass
Apply §5 across console (or port approved Lovable screens), tables-first,
unit-labelled numbers, pricing/analytics polish. Files: `frontend/src/**`.
Verify: screenshots day+night, 390px mobile, click-through of save flows.
Effort: 1–2 sessions.

### Explicitly skipped
Semantic cache, multi-tenant orgs/teams, 40+ guardrail providers,
Analytics Engine (paid), Docker/VPS anything.

---

## 7. Decisions for Nihal before Phase 1 code

1. Canonical price unit = USD per 1M tokens (recommended) — confirm.
2. Auto-sync price list from LiteLLM JSON (runtime fetch, manual wins) — yes/no.
3. nbgate Deep actual input/output/cached rates (he enters in editor).
4. Lovable console: port it, or restyle current frontend in Phase 5.
5. Historical cost backfill: skip (recommended) or estimated recompute.
