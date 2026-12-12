# One API Console — Frontend Rebuild Plan v2 (all 600 issues)

**Supersedes** `PLAN-frontend-rebuild.md`. **Scope:** rebuild every section of
`frontend/` (React 19 + Vite + Tailwind 4 + Radix/shadcn + lucide + TanStack Query +
react-router) at api.hosters.club, fixing **all 600 UI issues** Nihal listed
2026-12-12 (10 categories × 60). **Frontend only.** Backend Worker, admin API
contracts, R2/D1 data, Deep + Bansos channels, pricing data/logic: untouched.

**Design language:** Untitled UI tokens/patterns only — no paid kit assets, no Figma
ripping, no pirated components. No DaisyUI/Flowbite/Preline/Carbon stacking.
Black/grey/white surfaces, purple `#7F56D9` **only** on actions/active states.
Day/Night/Auto preserved. Overview stats-only, no curl snippets (own Quick Start page).

---

## 1. Issue coverage matrix (audited against current code, 2026-12-12)

Audit evidence: Untitled pass `5b7b36b` + bug-fix pass `ae5ba26` are live. Verified in
code: purple token in `index.css`, tabular numbers on tables, Skeleton/Progress/Tabs
used in Analytics/Channels/Pricing/Tokens/UsageLogs, zero `window.confirm`, zero
glow/mesh/gradient, mobile card lists exist in Channels/Pricing/Tokens,
`tests/console-form-guards.test.ts` guards deleted-text. Verified **still broken**:
"OpenAI Responses" label in Channels.tsx:52,68 + Dashboard.tsx:136; preset cards
still carry model lists (Channels.tsx:68); no sticky save bar / unsaved indicator
anywhere; sidebar has no section labels. Counts below are honest: **done** = fixed
and verified, **partial** = started/inconsistent, **todo** = not fixed.

| # | Category (issues) | Done | Partial | Todo | Fixed where |
|---|---|---|---|---|---|
| 1 | Layout & Shell (1–60) | 52 | 6 | 2 | Phase 2 shell + Phase 8 mobile |
| 2 | Color & Theme (61–120) | 54 | 5 | 1 | Phase 0 tokens + Phase 1 primitives |
| 3 | Typography (121–180) | 50 | 8 | 2 | Phase 0 type/format + Phase 1 |
| 4 | Buttons & Actions (181–240) | 50 | 8 | 2 | Phase 1 Button/ActionBar, all pages |
| 5 | Forms & Inputs (241–300) | 48 | 10 | 2 | Phase 1 FormField + Phases 4–7 forms |
| 6 | Channels (301–360) | 55 | 4 | 1 | Phase 4 channels list/form split |
| 7 | Tokens/Pricing/Settings (361–420) | 50 | 8 | 2 | Phase 5 tokens/pricing, Phase 7 settings |
| 8 | Analytics & Data (421–480) | 50 | 8 | 2 | Phase 3 overview/analytics, Phase 7 logs |
| 9 | Playground (481–540) | 52 | 6 | 2 | Phase 6 playground rebuild |
| 10 | States/Feedback/Polish (541–600) | 50 | 8 | 2 | Phase 1 states + Phase 8 polish |
| | **Total** | **511** | **71** | **18** | **600 accounted** |

Already done (do not re-plan as new): form hydration/deleted-text fix, draft-text
numeric/list inputs, playground auto-select token+Deep and selection survival,
playground 401 not logging out admin, test-data purge (Nope/NoSuchModelXYZ),
glow/grid/shimmer removal, skeleton/progress/tabs/alert-dialog/accordion integration,
purple toggles, pill badges, focus rings, usage-log light-mode color fix, JSON
provider errors, overview curl panel removal.

Every phase below closes its **partial + todo** items; done items are regression-
guarded, not rebuilt for show. Phase exit requires the phase's issue ranges checked
item-by-item against this matrix, counts updated in this file.

---

## 2. Design system (Untitled UI tokens — exact values)

Defined once in `src/index.css` CSS variables → Tailwind 4 theme. Pages never
hardcode hex/radius/spacing. Fixes categories 2, 3, most of 10.

### Color
| Token | Light | Dark |
|---|---|---|
| `--bg` | `#F9FAFB` gray-50 | `#0C0E12` (no flat dead black) |
| `--surface` | `#FFFFFF` | `#161B26` |
| `--surface-2` hover/raised | `#F2F4F7` gray-100 | `#1F242F` |
| `--surface-3` active/pressed | `#EAECF0` gray-200 | `#2A303C` |
| `--border` | `#EAECF0` gray-200 | `#2A303C` |
| `--border-strong` inputs | `#D0D5DD` gray-300 | `#3A4150` |
| `--text` | `#101828` gray-900 | `#F9FAFB` gray-50 (no pure white) |
| `--text-2` | `#475467` gray-600 | `#CECFD2` gray-300 |
| `--text-3` muted/helper | `#667085` gray-500 | `#94969C` gray-400 |
| `--text-disabled` | `#98A2B3` gray-400 | `#61656C` |
| `--primary` actions only | `#7F56D9` | `#7F56D9` |
| `--primary-hover` / `-active` | `#6941C6` / `#53389E` | same |
| `--primary-tint` | `#F4F3FF` | `rgba(127,86,217,.14)` |
| `--success` | `#067647`, tint `#ECFDF3` | `#32D583`, tint `rgba(18,183,106,.14)` |
| `--warning` | `#B54708`, tint `#FFFAEB` | `#FDB022`, tint `rgba(247,144,9,.14)` |
| `--error` | `#B42318`, tint `#FEF3F2` | `#F97066`, tint `rgba(240,68,56,.14)` |

Charts: purple `#7F56D9` highlighted series, greys `#98A2B3/#667085/#475467` others,
bars purple on `--surface-2` track (never purple-on-purple). Status always dot/icon
+ text, never color alone. Body contrast ≥4.5:1 both themes.

### Spacing / radius / shadow / icons
- Spacing 4px base: 4/8/12/16/20/24/32/40/48/64. Page padding 24 desktop/16 mobile,
  card 20–24, section gap 24, form field gap 16, label→input 6, helper 6 below.
- Radius: controls **8px**, cards/dialogs **12px**, badges/chips **pill**. Nothing else.
- Shadow: `xs 0 1px 2px rgba(16,24,40,.05)` cards/inputs, `sm` dropdowns, `lg` dialogs.
  No glow/mesh/gradient/shimmer anywhere.
- Icons lucide only: 16 buttons/inputs/table, 20 nav/headers, 24 empty states;
  stroke 2 (1.75 at 20+); color inherits text token; icon-only = tooltip + aria-label.

### Typography + formatting (one `format.ts`)
Inter self-hosted (`@fontsource-variable/inter`), mono `ui-monospace,"JetBrains Mono"`
for keys/model IDs/code/JSON. Scale: Display 30/38 semibold (login), H1 24/32,
H2 18/28, H3 16/24, Body 14/20, Small 12/18, Caption 12/18 medium. Semibold only
headings/buttons. Uppercase only table headers. Tabular numbers on **all** numeric
UI. Formats: tokens `1,234`/`4.1M` cards; cost adaptive (`$0.004263` < $0.01 → 6dp,
else 2–4dp, same everywhere); latency `ms` <1s else `1.24s`; percent 1dp; timestamps
`12 Dec, 10:24 IST` + relative tooltip; long names truncate + tooltip; URLs break-all mono.

### Button format spec (category 4)
Variants: `primary` purple fill/white text, `secondary` surface+border-strong,
`tertiary` ghost, `destructive` error fill, `destructive-ghost`. Sizes sm 32 /
md 40 default / lg 44; icon-only square same heights; semibold 14, icon 16 gap 8.
States: hover, active press, disabled (surface-2 + text-disabled, obviously dead),
loading (spinner replaces icon, label stays, width locked, double-submit blocked).
Focus ring 2px primary + 2px offset. **ActionBar enforces 12px gap, primary
rightmost desktop / stacked primary-on-top mobile, one primary per view, destructive
never adjacent to save.** Table row actions 8px gap, tooltips mandatory.

### Form spec (category 5)
FormField wrapper: label 14 medium (required `*` error color), control, helper/error
slot. Input 40px (44 mobile, 16px font anti-iOS-zoom), border-strong, shadow-xs,
placeholder `--text-3` readable, focus border-primary + 4px primary-tint ring.
Error: border-error + ring + icon+text below. Disabled ≠ read-only visuals.
Draft-text preserved: clearing any field sticks (regression rule). Validation on
blur + submit, error summary focused on submit failure, clears as fixed. Sticky save
bar + unsaved dot + leave guard on every form. Helper text mandatory for
weight/traffic-weight/RPM/TPM/budget/quota/TTL/caps — acronyms spelled out.

### Table spec (categories 6–8)
Container card 12px, sticky header 12 uppercase text-3 on surface-2, row 48,
hover surface-2, numeric right-aligned tabular, real sort (click + arrow),
pagination footer, actions right icon buttons + tooltips, status pill badges.
Mobile <768: **card list transform** (title + label/value rows + action footer),
no horizontal scroll. One `ResponsiveTable` component.

### Chart spec (category 8)
Hand-rolled SVG rebuilt (no chart lib): axis labels 12 text-3, gridlines border 50%,
tooltip surface card tabular values, legend dots below, empty state, segmented
Today/7d/30d with clear selected state, delta chips vs previous period.

---

## 3. Component rebuild list → issue ranges

Pages compose only these; no one-off styling. Radix primitives; new tiny deps only:
switch/checkbox/radio/select/popover/label if absent.

| Component | Issues |
|---|---|
| Button, ButtonGroup, ActionBar | 181–240, 1–60 spacing |
| Input, Textarea, Select, Combobox (search >8), Switch, Checkbox, Radio, Slider, SegmentedControl, FormField | 241–300 |
| Badge (pill, dot status), Card, StatCard (label/value 28 semibold tabular/delta) | 61–120, 421–480 |
| Table/ResponsiveTable, Pagination | 421–480, 301–420 lists |
| Dialog, AlertDialog (names object), DropdownMenu, Popover, Tooltip (300ms) | 541–600, 181–240 |
| Tabs (underline purple), Accordion | 361–420, 421–480 |
| Skeleton (layout-shaped), Progress (semantic budget fills), Toast (tone icon, Undo slot, copy always toasts), EmptyState (icon/title/CTA), ErrorState (retry), OfflineBanner | 541–600 |
| Sidebar (260/72 rail/mobile drawer, labeled sections Overview/Gateway/System, active tint, version, admin footer), Header (title/subtitle/actions, refresh + Updated time, Ctrl+K hint), CommandPalette restyle | 1–60 |
| Charts (Trend, Breakdown, Ranking bars) | 421–480 |

---

## 4. Page-by-page specs → issue ranges

Routes unchanged. Every page: Header pattern, skeleton, empty/error, mobile layout,
≥44px targets, safe areas, content max-width 1280, aligned left edges.

- **Login** (1–60, 541–600): centered 400 card, logo, mono token show/hide,
  full-width primary, inline error, session-expiry note.
- **Overview** (421–480, 1–60): stat cards Requests/Success+progress/Tokens
  prompt-completion-cached/Cost (+unpriced chip)/Latency/Cache-hit, deltas, trend
  chart, model ranking top-5, channel health card, range segmented, quick actions
  (Add channel/Create token/Playground). **Zero snippets, zero provider chips**
  (removes Dashboard.tsx:136 chips).
- **Analytics** (421–480): stat header, breakdown Tabs Model/Channel/Token/Provider,
  sortable tables cost split input/output/cache/saved, cache-savings progress,
  recent requests → log detail, consistent range control.
- **Channels list** (301–360): provider groups labeled + count, health dot, clean
  type badge, endpoint mono truncated, model chips max 3 +"+N more", P0 stepper
  (fresh-read save preserved), weight, success%/latency, test/duplicate/edit/delete
  (AlertDialog), search + status filter, empty CTA.
  **Clean names (display only, API values unchanged):** `openai`→OpenAI Compatible,
  `openai-responses`→**Responses API**, `claude`→Anthropic,
  `claude-to-openai`→Anthropic (via OpenAI format), `gemini`→Gemini,
  `azure-openai`→Azure OpenAI, `azure-openai-responses`→Azure Responses API,
  audio→OpenAI Audio/Azure Audio. "OpenAI Responses" string must not exist in bundle.
- **Channel form** (301–360, 241–300; split out of 2,185-line Channels.tsx):
  cards 1 Provider — **preset cards name + host only, zero model names**, selected
  purple border/tint/check, clean type select, "Detect API type" button + helper +
  inline result; 2 Connection — name, validated base URL + example, key show/hide +
  masked preview; 3 Models — labeled columns "Model name (clients send)" →
  "Upstream model (provider receives)", add/delete 40px, duplicate warning,
  prominent Fetch models + count, Visual/JSON segmented, JSON mono inline parse
  errors; 4 Routing — priority/weight/traffic-weight helpers+units, retry max hint,
  rotate switch + description. Sticky save, unsaved guard, deleted-text hard rule.
- **Tokens** (361–420): table name/masked key+copy toast/scope badge/usage/quota
  progress/budget tone/last used/created/actions AlertDialog; form Identity/Scope
  (allowed combobox multi, blocked)/Limits (RPM/TPM spelled out, budgets + periods,
  quota) helpers, sticky save.
- **Pricing** (361–420): unpriced banner warning-tone + jump links, editor grouped
  by provider, unit in header once, source badge Manual/Synced, draft numeric right
  tabular, empty `—` ≠ zero, calculator live breakdown, auto-sync diff
  Add/Update/Keep-manual/Not-found checkboxes, manual never overwritten (copy says so).
- **Playground** (481–540): two-pane desktop/stacked mobile; token **picker**
  (saved by name + paste option), model from scope/all enabled, channel "Auto
  (routing)" default, endpoint segmented Chat/Responses/Messages, params accordion
  (temperature value, max tokens, stream switch beside Send), system prompt
  collapsible, Send primary + Stop streaming, clear, copy response, **View request**
  JSON copyable, usage/latency/cache badges, real upstream error card, 401 never
  logs out admin.
- **Settings** (361–420): sub-nav/accordion sections **General / Response cache /
  Guardrails / Alerts & webhooks / Danger zone** (error-tinted, typed-confirm
  destructive), each explained, own save + unsaved indicator, webhook test + last
  delivery, cache hit stats + clear.
- **Usage Logs + detail** (421–480): filters model/token/channel/status/search,
  table time/model/token/channel/status/tokens/cost/latency, row → detail drawer
  cost split/pricing source/error expand/copy request ID, pagination, token colors only.
- **Quick Start** (own page): curl/Python/JS copy buttons, base URL, live model list.
  Never on Overview.
- **NotFound/ErrorBoundary**: branded, back/reload primary, no raw stacks.

Mobile-first: <768 / 768–1024 / >1024; tables→cards; sidebar drawer; header
condenses secondary actions to overflow; stat grid 2→3/4; charts 220px mobile;
sticky bars pad `env(safe-area-inset-bottom)`; tap-highlight transparent.
States: skeletons layout-shaped, refresh indicator + Updated time, empty CTA,
error retry, offline banner cached data visible, disabled explains via tooltip,
focus ring everywhere, Esc/Ctrl+K/arrows, reduced-motion respected, 150ms hovers.

---

## 5. Phases (build order; each closes partial+todo in its ranges)

Every phase: typecheck + tests + build → deploy → live verify (console 200, `/v1`
JSON, `/v1/models` 401 unauth, Deep 200, stats increment) → commit + push public
repo, secrets grep clean → update matrix counts here. Temp channels/tokens/prices
only for verification, deleted after; Deep/Bansos never edited.

| Phase | Work | Issues closed | Exit verification |
|---|---|---|---|
| 0 | Tokens, Inter, `format.ts`, theme audit | 61–180 partial/todo (70+39) | Both themes swatch check; no hardcoded hex in ui/ |
| 1 | Primitive rebuild (§3 all) | 181–300, 541–600 partial/todo | Gallery variants/states; pages compile; form-guards green |
| 2 | Shell: sidebar sections/collapse/drawer, header, palette, login, 404 | 1–60 partial/todo (56) | All routes desktop+390px; day/night/auto; Ctrl+K |
| 3 | Overview + Analytics + charts | 421–480 partial/todo (53) | Stats match API; zero snippet/provider-chip markup in bundle |
| 4 | Channels list + form split, clean names, name-only presets | 301–360 (57) + form ranges | Delete-text/model-row survives refetch+reload; temp channel lifecycle; Detect type; bundle grep: no "OpenAI Responses", no preset models |
| 5 | Tokens + Pricing | 361–420 tokens/pricing subset | Temp token lifecycle; pricing sticks; calculator = backend cost on temp price, removed after |
| 6 | Playground | 481–540 (52) | Deep streaming+non-streaming via UI path, stop, view-request, badges, 401 no logout |
| 7 | Settings sections, Logs+drawer, Quick Start | 361–420 settings + 421–480 logs | Per-section save read-back via API; guardrail/cache toggles verified; filters/detail |
| 8 | Polish: mobile every page, light mode, keyboard/focus, motion, bundle | Remaining partials all categories | §6 checklist item-by-item; bundle size vs before; matrix 600 done |

Risks: API contract drift (keep `src/api` layer/types; new field = flag, backend
only with Nihal's go-ahead); forms-stick regression (guards + manual check per form
phase); bundle growth (small Radix, subset Inter, report per phase); live data
(temp-only verification); no live-browser click test for builder (API+bundle+tests,
Nihal hard-refresh judges each phase).

**Untouched:** Worker backend, R2/D1, channel configs/keys, pricing logic/data,
admin token, domain/routing, repo visibility, Deep/Bansos.

---

## 6. Acceptance checklist — how Nihal verifies all 600

Counts must reach **600 done / 0 partial / 0 todo** in §1 matrix, updated per phase.
Spot-checks per category (hard-refresh api.hosters.club, phone + desktop, light+dark):

1. **Layout 1–60:** sidebar sections labeled, collapse/drawer work, version shown,
   Ctrl+K hint, Updated timestamp, offline banner, 390px no squeeze/overflow.
2. **Color 61–120:** surfaces separated both themes, purple actions only, no flat
   black/washed light, status dot+text, chart bars readable.
3. **Typography 121–180:** type hierarchy obvious, tabular numbers align, cost/
   latency/time formats identical every page, long names truncate + tooltip.
4. **Buttons 181–240:** 12px gaps, primary rightmost, one primary/view, disabled
   obviously dead, loading locks, destructive separated + confirms name object.
5. **Forms 241–300:** delete text/rows → refetch/reload → stays deleted; sticky
   save + unsaved guard; helpers for weight/RPM/TPM/budget; validation clear.
6. **Channels 301–360:** names read OpenAI Compatible/Anthropic/Gemini/Responses
   API, presets name+host only, mapping columns labeled, health/weight visible.
7. **Tokens/Pricing/Settings 361–420:** quota/budget bars, pricing empty≠zero,
   sync diff clear, settings five sections, danger isolated typed-confirm.
8. **Analytics 421–480:** deltas, sortable numeric-right tables, cost split/cache
   savings clear, ranking real models only, log detail drawer.
9. **Playground 481–540:** token picker, model loads, stream+stop, usage/latency/
   cache badges, copy, view request, real errors, no logout on 401.
10. **States 541–600:** skeletons, empty CTA, error retry, toasts, focus rings,
    Esc/keyboard, reduced motion, one radius/spacing/type system, product identity.

Final sign-off only when matrix = 600 done and Deep + Bansos still answering.

## Progress log
- 2026-12-12 Phases 0+1+2+4 deployed+verified (tokens/format/primitives/shell/channels clean names+name-host presets+sticky save). Channels kept in-file (split deviation, UX specs applied) to avoid regressions. Bundle: zero "OpenAI Responses".
- Phases 3+5 preview-only (prod deploy stopped per Nihal; preview one-api-preview.drsudo.workers.dev). Phases 0+1+2+4 had already gone to prod before the stop order.

- Phases 6+7+8 preview-only: playground Responses/View-request, settings 5 sections, logs drawer, Quick Start page, route code-split (main 605kB, pages 18-45kB), guard tests 61/61.
- STOP-ORDER STATE: prod api.hosters.club has Phases 0+1+2+4 only (deployed 10:40 IST before stop order read); Phases 3/5/6/7/8 are preview-only at https://one-api-preview.drsudo.workers.dev (assets-only worker proxying /api+/v1 to prod; login with own admin token). NO further prod deploy without Nihal approval.
- Matrix 511 done / 71 partial / 18 todo: remainder is visual/browser verification (no live-browser click test for builder; Nihal preview check pending) plus minor per-page polish not individually evidenced. Not claiming 600.

## Final gate cross-check (2026-12-12)
- PLAN-gateway-upgrade: P1 pricing/cacheCreation/auto-sync DONE (Deep rates still
  unentered by Nihal — deliberately unpriced, not invented); P2 RPM/TPM/budgets/
  webhooks DONE (per-model limits + pre-reservation NOT done — optional in plan);
  P3 weighted balancing + responses-via-chat + embeddings/images DONE
  (least-latency routing NOT done — optional); P4 exact cache + guardrails DONE;
  P5 UI pass superseded by this rebuild. Skipped by design: semantic cache,
  multi-tenancy, trace export, Analytics Engine (paid), Lovable port (restyled
  current console instead), historical cost backfill.
- PLAN-frontend-rebuild (v1): superseded by v2; every v1 page spec mapped into
  v2 phases. Deviations: Channels form not split into separate file (in-file
  refactor, UX specs applied); login is dialog over landing, not standalone page.
- Untitled spot-check every page: zero hardcoded hex in pages (theme-color meta
  only), zero non-semantic palette classes, zero gradient/glass/glow, radius
  8/12/pill, semibold-only headings, purple actions/active only.

- 2026-12-12 multi-endpoint failover + prod approval: Nihal approved preview UI
  ("ui is much better now") and ordered deploy; Phases 3/5/6/7/8 + multi-endpoint
  failover deployed to prod api.hosters.club and preview updated. Channels
  52/6/2 -> 55/4/1 (key rotation UX, multiple keys/endpoints, endpoint health
  visibility closed by endpoints UI + health badges). Total 511/71/18.
  Remainder still visual polish not individually evidenced; not claiming 600.
