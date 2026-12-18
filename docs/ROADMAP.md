# Roadmap

Status snapshot - what's real vs. not yet. Update this alongside `CHANGELOG.md`.

## Done

- **Docker/Postgres running locally; full stack exercised live end to end**:
  signup, records, workflows (trigger → action actually executes), pipelines
  + stage moves, associations, rollups, email mini-app, all confirmed
  against the real database - not just type-checked. Full test suite: **20
  passed, 0 skipped.**
- **Two real security/correctness bugs found and fixed by that live pass**:
  row-level security was unconditionally bypassed by the superuser DB role
  in both local dev and the written prod config (fixed with a dedicated
  restricted role, `packages/db/sql/create-app-role.sql`); five tables added
  across earlier sessions (`RollupDefinition`, `EmailSequence` and its
  children, `EmailSendLog`) had no RLS at all, not just bypassed (fixed, and
  now covered by a permanent regression test,
  `rlsCoverage.integration.test.ts`, so this can't silently reoccur). Full
  writeup in `docs/CHANGELOG.md` 2026-11-20.
- **A real transaction bug fixed**: `POST /email/send` rethrowing inside its
  own transaction was erasing the very failure log it had just written;
  fixed to match the (already-correct) catch-inside-transaction pattern the
  workflow engine and sequence processor already used.
- **Production Docker images built, fixed, and run for the first time** -
  found and fixed a real OpenSSL dependency gap in `apps/api/Dockerfile`,
  then ran the full `docker-compose.prod.yml` stack (Postgres + API +
  nginx/web) and completed a real signup through nginx on port 80.
- **AI assistant verified live against a real Claude API call** (2026-11-23) -
  real `ANTHROPIC_API_KEY` obtained via the Team plan's included monthly API
  credit. Confirmed end to end: create a contact through `/ai/act` → a real
  row lands in Postgres tagged `actorType: "AI"` → a follow-up message in a
  separate HTTP request correctly recalls context via conversation memory.
  Found and fixed a real gap in the same pass: there was no way for the
  assistant to read data back at all (`create_record`/`update_record` only,
  no `list_records`/`get_record`) - it could create and change data but not
  answer "what's on this record right now" without guessing. Fixed; the
  assistant now self-corrects a wrong guess once it can actually check.
- Multi-tenant data model (generic objects/properties/records), RLS, audit log
- Auth (signup/login, JWT, bcrypt)
- Contacts/companies/deals/meetings/**tickets** as seeded object types (no hardcoded CRM tables)
- Custom object types and properties, including retrofittable uniqueness
- Associations with labeled, cardinality-enforced relationships
- Workflow automation engine - all 4 action types execute: `update_property`,
  `create_record`, `create_association`, `send_email`
- Rollup properties (live-computed, filterable)
- Pipelines + stage board UI with **drag-and-drop** (dropdown kept as an
  accessible fallback) and a **live pipeline report** (count/value/weighted
  value per stage, using the `probability` field)
- Email mini-app: standalone send + multi-step sequences with templating,
  per-step delay, **retry with exponential backoff** (3 attempts, 1h/2h/4h)
  before giving up on a step, background processor (interval-based,
  single-instance)
- AI assistant with real write access via the shared service layer (25 tools,
  now including data lookup - `list_records`/`get_record`), real multi-turn
  conversation memory, verified live against a real Claude API call, the
  "confirmation gate" design question explicitly resolved (see
  `docs/ARCHITECTURE.md`), and **prompt caching enabled and verified live**
  (2026-11-24) - two consecutive calls logged ~9,000 cache-read tokens
  against ~2 real input tokens each. **Switched to `claude-sonnet-5-5`**
  (2026-11-24, explicit user decision) - ~2x cheaper than Opus 5.5; verified
  live with correct memory recall and correct association-label behavior
  after the switch, caching still healthy (13,616 cache-read tokens)
- **Reporting dashboard** (2026-11-24) - per-object-type record counts with
  7/30-day recency, and counts grouped by any property's value (deals by
  stage, tickets by priority, etc.), both live-computed. `get_report_overview`
  / `get_property_breakdown` AI tools (27 total) and a `Reports` section in
  the web UI. Not a custom report builder - a first real dashboard. See
  `docs/CHANGELOG.md` 2026-11-24.
- Minimal web UI (auth, contacts, AI chat transcript, drag-and-drop pipeline
  board, reports, page builder)
- **Marketing/landing pages (CMS MVP)** (2026-11-24/25) - typed-block pages
  (heading/paragraph/image/button/divider), DRAFT/PUBLISHED lifecycle, served
  as real server-rendered HTML at a public, unauthenticated URL
  (`/public/pages/:tenantSlug/:pageSlug`). `create_page`/`update_page_blocks`/
  `set_page_status`/`list_pages`/`get_page` AI tools (32 total). Found and
  fixed a real deploy-time gap before it shipped: neither the dev nor prod
  reverse proxy forwarded the new `/public/` prefix. Content is
  HTML-escaped and URLs scheme-checked against `javascript:` injection,
  test-covered. Deliberately not a WYSIWYG editor, no themes, no custom
  domains, no forms, no analytics - see `docs/CHANGELOG.md` 2026-11-24/25.
- **Calendar mini-app** (2026-11-25) - real Google Calendar OAuth
  (per-user connection, not per-tenant), encrypted token storage, on-demand
  refresh, availability check (`freeBusy`), create/list events, all live
  end-to-end through the signed-`state` callback flow (the one step a human
  must click through - Google's own consent screen - wasn't clicked in this
  pass, but everything around it was exercised live). `check_calendar_availability`/
  `list_upcoming_calendar_events`/`create_calendar_event` AI tools (35 total).
  Found and fixed a real pre-existing gap in the same pass: `APP_URL` was
  never set on the prod API service at all. See `docs/ARCHITECTURE.md` ->
  "Calendar mini-app" and `docs/CHANGELOG.md` 2026-11-25. Outlook/Microsoft
  Graph sync is not built - Google only, for now.
- **CRM maturity push: navigation shell, Settings, Campaigns, billing
  scaffolding** (2026-11-26) - real left-nav sidebar (`react-router-dom`)
  replacing the single scrolling Dashboard; one generic, property-driven
  Object Workspace (list/detail/associate) giving Companies/Tickets/Meetings
  real frontend UI for the first time and making associations visible and
  manageable in the UI for the first time; a Settings page (team/roles,
  object & property management, account) gated to owner/admin, including a
  real invite-by-email flow; a new Campaign marketing object type
  (seeded for new tenants, backfilled for existing ones) working immediately
  through the existing generic records/associations machinery; and a full
  Stripe billing schema/routes/UI (checkout, portal, webhook) built and
  verified everywhere reachable without real credentials, blocked on the
  user supplying `STRIPE_SECRET_KEY`/`STRIPE_WEBHOOK_SECRET`/
  `STRIPE_PRICE_ID` for the live checkout → webhook round trip. Found and
  fixed a real security bug in the same pass: role checks trusted the JWT's
  baked-in role claim instead of the current database value, so a
  demotion didn't take effect until the token expired. See
  `docs/ARCHITECTURE.md` -> "Navigation shell & the generic Object
  Workspace", "Settings & roles", "Billing", and `docs/CHANGELOG.md`
  2026-11-26. Not browser-verified visually (no working browser automation
  in this dev environment) - verified instead via typecheck, production
  build, the full test suite, and extensive live endpoint exercise.
- **Integration platform: scoped private app tokens + outgoing/incoming
  webhooks** (2026-11-26) - HubSpot-style integration surface for a
  tenant's own tools (Zapier, Make, scripts), distinct from the still-
  deprioritized app marketplace. Five-scope private app tokens
  (`crm.read`/`crm.write`/`automation.read`/`reports.read`/
  `webhooks.manage`) enforced by a centralized, fail-closed route allowlist
  requiring zero changes to any existing route file; outgoing webhooks
  dispatched from the existing workflow-trigger call site with HMAC-signed,
  fast-retried delivery; incoming webhooks as unguessable per-source URLs
  writing through the same `createRecord()` as every other path. Two narrow
  SECURITY DEFINER Postgres functions solve the "resolve a bearer token to
  its tenant before a tenant context exists" problem without weakening RLS
  generally. Found and fixed three real bugs during live verification:
  `tokenHash` leaking in the create-token response, webhook/incoming-webhook
  secrets leaking in list responses, and the incoming-webhook URL missing
  the required `/api` prefix (would have 404'd in both dev and prod). Fully
  live-verified: scope gating, revocation, a real signed webhook delivery
  received and independently verified, and a real inbound record creation
  through the actual proxy path with no auth header. See
  `docs/ARCHITECTURE.md` -> "Integration platform" and
  `docs/CHANGELOG.md` 2026-11-26.
- **Visual workflow & sequence builders** (2026-11-26) - the highest-value
  remaining gap against HubSpot per explicit prioritization: both engines
  were already fully functional, only the UI was API/AI-only.
  `Workflows.tsx`/`Sequences.tsx` are now real builders (per-action-type
  forms, add/remove actions and steps, delete, enroll a specific record),
  calling the exact same endpoints the API/AI already used - no new write
  path. Found and fixed two real bugs: a latent order-numbering collision
  that would have triggered the first time an action/step was deleted and
  a new one added (fixed to `max(order)+1` before the delete routes
  shipped), and a plain-`Error` validation path in `enrollRecord` that
  surfaced as an opaque 500 instead of a clear 400. Live-verified end to
  end including the delete-then-re-add collision scenario. See
  `docs/ARCHITECTURE.md` -> "Visual workflow & sequence builders" and
  `docs/CHANGELOG.md` 2026-11-26.
- **Permissions & teams** (2026-11-27) - custom, tenant-defined permission
  sets (capability checklist: `manage_team`/`manage_account`/
  `manage_billing`/`manage_integrations`) as an alternative to the fixed
  owner/admin/member role, plus Teams (organizational grouping only - not
  HubSpot's deeper record-visibility rules). Every existing role-gated
  route now checks capabilities instead, with a backward-compatible
  fallback verified live: a user with no permission set assigned behaves
  byte-for-byte like the old role check, confirmed by demoting a test user
  and re-checking every previously-gated route, then confirmed a custom
  permission set scopes access exactly as configured. Cross-tenant
  isolation for teams verified live. See `docs/ARCHITECTURE.md` ->
  "Permissions & teams" and `docs/CHANGELOG.md` 2026-11-27.
- **Marketing depth: Lists (segmentation) + campaign attribution
  reporting** (2026-11-27) - STATIC and DYNAMIC (filter-based, live-
  computed, never cached) lists, plus a campaign-attribution report
  built entirely from existing data (campaigns, associations, deal
  amounts), grouped by whatever association label the tenant actually
  uses rather than a fixed vocabulary. 5 new AI tools (35 -> 41 total).
  Live-verified the core "dynamic" property: a list excluded a deal below
  its threshold, then picked it up on the very next read after that
  deal's property changed, with no manual re-add. See
  `docs/ARCHITECTURE.md` -> "Marketing depth: Lists & campaign
  attribution" and `docs/CHANGELOG.md` 2026-11-27.
- **Security hardening pass** (2026-11-27) - explicit user ask. Three
  real, concrete fixes (not a generic checklist): CORS allowlist
  (replacing `origin: true`) with a hard 403 for disallowed origins,
  SSRF protection on outgoing webhook URLs (a tenant could previously
  register a cloud-metadata or internal-network URL and the server would
  fetch it), and rate limiting (`@fastify/rate-limit`, tightest on
  `/auth/login`, `/auth/signup`, `/inbound/:token`). Found and fixed a
  real bug live-testing the rate limiter itself: the catch-all error
  handler silently flattened `@fastify/rate-limit`'s 429 to a 500. Every
  fix live-verified with real requests. See `docs/ARCHITECTURE.md` ->
  "Security model" and `docs/CHANGELOG.md` 2026-11-27.
- **App marketplace page, and making Settings discoverable** (2026-11-27) -
  user reported being unable to find object/property editing or
  integrations at all; root cause was Settings already having both (Team /
  Objects & properties / Account / API & Webhooks tabs) but surfaced as two
  unlabeled links below a divider at the bottom of the sidebar - fixed with
  an "Admin" label. The genuinely missing piece was a user-facing, browsable
  app marketplace (distinct from both the token/webhook developer platform
  and the still-deprioritized third-party-developer-apps concept, item 14
  below) - built as `/marketplace`: a real Google Calendar connect card
  (reuses the existing OAuth flow), honest "connect via API" cards for
  Zapier/Make/Typeform pointing at the already-built private-app-token/
  webhook platform, and honestly-labeled "Coming soon" cards for Slack/
  Gmail/Outlook rather than faking them. See `docs/ARCHITECTURE.md` ->
  "Integration platform" -> "App marketplace page (user-facing) vs. the
  developer platform above" and `docs/CHANGELOG.md` 2026-11-27.
- **Tasks (first-class object) + `FieldType.USER`** (2026-11-27) - first
  item off the "add all of these completely" gap list. `task` object type
  required zero new backend infrastructure (same `OBJECT_TYPE_DEFS`
  mechanism as Campaign); `FieldType.USER` is a new, reusable property type
  (stores a `User.id`, rendered as a `<select>` of tenant users) available
  to any object type going forward, not Task-specific. Live-verified
  against a fresh signup. See `docs/ARCHITECTURE.md` -> "Core data model"
  and `docs/CHANGELOG.md` 2026-11-27.
- **CSV import/export for any object type** (2026-11-27) - second item off
  the gap list. Generic (works for any object type, no per-type code) since
  the object model itself is generic. One `withTenant` transaction per
  import row, not one around the whole batch - live-verified that a row
  after a duplicate-email failure still gets created, proving row failures
  don't cascade and kill the rest of the import. See
  `docs/ARCHITECTURE.md` -> "Import/export" and `docs/CHANGELOG.md`
  2026-11-27.
- **Saved (named, reusable) reports** (2026-11-27) - third item off the gap
  list. Not a general-purpose query/chart builder - a tenant names and
  saves a specific object-type+property breakdown; only the definition is
  persisted, the result is always recomputed live. Live-verified full
  CRUD + result round trip; `SavedReport` added to RLS coverage in the
  same change. See `docs/ARCHITECTURE.md` -> "Saved reports" and
  `docs/CHANGELOG.md` 2026-11-27.
- **Embeddable lead-capture forms** (2026-11-27) - fourth item off the gap
  list. Public side is a server-rendered, no-JS `<form>` (works as a bare
  `<iframe>` embed on any site), submission writes through the same
  `createRecord()` as every other path. Live-verified the full real-world
  path: created via the API, fetched the public page unauthenticated,
  submitted as a real `application/x-www-form-urlencoded` POST, confirmed
  the contact record landed. `LeadForm` added to RLS coverage in the same
  change. See `docs/ARCHITECTURE.md` -> "Embeddable lead-capture forms"
  and `docs/CHANGELOG.md` 2026-11-27.
- **Public meeting-booking page** (2026-11-27) - fifth item off the gap
  list. Reuses the existing Google Calendar mini-app rather than a second
  integration; one freebusy call per page view, not one per slot. Fixed
  UTC business-hours slots (deliberate simplification, see "Next" below
  for the timezone-negotiation follow-up). Live-verified full CRUD and the
  public page's clean 503 when the owner has no calendar connected (same
  external-credential boundary as the original Calendar mini-app - the
  slot/booking path itself needs a real connected Google account to
  exercise end-to-end). `BookingPage` added to RLS coverage in the same
  change. One transient test-runner timeout during this session (not
  reproducing on a clean re-run, not a code regression). See
  `docs/ARCHITECTURE.md` -> "Public meeting-booking page" and
  `docs/CHANGELOG.md` 2026-11-27.
- **Dedup/data-quality tooling** (2026-11-27) - sixth item off the gap
  list. Detection (group by one property's normalized value) + merge
  (fill-gaps-only property merge, association repointing). Found and
  fixed 2 real bugs live-verifying it: a `PropertyUniqueValue`
  claim-ordering bug in merge itself, and a pre-existing (not introduced
  by this feature) gap where any Prisma `*OrThrow` miss surfaced as a bare
  500 instead of a 404, fixed globally in the error handler. See
  `docs/ARCHITECTURE.md` -> "Dedup / data-quality tooling" and
  `docs/CHANGELOG.md` 2026-11-27.
- **Team-based record visibility** (2026-11-28) - seventh item off the gap
  list. Opt-in, default-visible-to-everyone (user-confirmed design choice,
  not assumed) - every existing record keeps today's behavior exactly.
  Enforced in one place (`recordsService.ts`'s `RecordViewer`), shared by
  REST routes and the AI assistant's record-lookup tools. Live-verified
  with real cross-user access control (forged session tokens for an
  in-team and an out-of-team member, not just unit tests): correct
  list/fetch visibility both ways, a clean 404 (not 403) for a restricted
  record, owner bypass confirmed. **Deliberately narrow scope**: only the
  direct record-read paths - reports/rollups/dynamic lists remain
  tenant-wide (see item below). See `docs/ARCHITECTURE.md` -> "Team-based
  record visibility" and `docs/CHANGELOG.md` 2026-11-28.
- **Finer permission matrix** (2026-11-29) - eighth item off the gap list,
  the second security-relevant change from the 2026-11-28 check-in.
  Per-object-type view/create/edit (not delete - no record-delete route
  exists), opt-in/default-allow, owner/admin bypass - same
  backward-compatibility shape as every other permission check in this
  app. One shared enforcement core (`lib/roles.ts`) wired into both the
  REST routes and the AI assistant's record tools. Live-verified with
  real cross-user enforcement (a restricted member correctly blocked on
  one object type, unaffected on every other; owner bypass confirmed; a
  different member with no permission set completely unaffected).
  `ObjectPermission` added to RLS coverage in the same change. See
  `docs/ARCHITECTURE.md` -> "Finer permission matrix" and
  `docs/CHANGELOG.md` 2026-11-29.
- **Live chat / conversations inbox** (2026-11-30) - ninth and final item
  off the "add all of these completely" gap list (see the note at the top
  of "Next" below - this closes out that whole batch). Public widget
  (the one embed in this app that ships real client-side JS, since live
  polling can't be done without it) + an authenticated inbox, both polling
  every few seconds - no websockets, consistent with this app's existing
  `setInterval`-processor posture. Visitor identity via a per-browser
  token, never a login; a wrong token on someone else's conversation id
  gets a clean 404, not 403. Live-verified the full real path: widget
  render, visitor message, agent inbox reply, visitor poll picking up the
  reply, cross-visitor token isolation, auto-reopen on a new visitor
  message after the agent closed it. Deliberately scoped down from a
  production live-chat product (no typing indicators/attachments/bots/
  offline-hours). See `docs/ARCHITECTURE.md` -> "Live chat / conversations
  inbox" and `docs/CHANGELOG.md` 2026-11-30.

**The explicit gap list from the user's "add all of these completely"
instruction is now fully built**: Tasks, import/export, saved reports,
embeddable lead-capture forms, public meeting-booking page, dedup/
data-quality tooling, team-based record visibility, a finer permission
matrix, and live chat/conversations - all nine items done, documented, and
live-verified (not just type-checked). What's left below is either
blocked on the user's own external credentials (items 1, 8), genuinely
out of scope for now (14), or smaller polish/scaling items that were never
part of that explicit list.

- **Generic record deletion** (2026-11-30) - found while planning Quotes:
  there was no way to delete a `CrmRecord` anywhere in the app. New
  `deleteRecord()`, `DELETE /records/:type/:id` (visibility + the finer
  permission matrix's `canDelete` both enforced), a `delete_record` AI
  tool, and a confirm-guarded "Delete" button in the Object Workspace.
  Live-verified: created then deleted a contact, confirmed a clean 404.
  See `docs/ARCHITECTURE.md` -> "Generic record deletion" and
  `docs/CHANGELOG.md` 2026-11-30.
- **Quotes/CPQ** (2026-11-30) - first item off the user's second gap list
  (Sales Hub priority: this + the product catalog it needs are
  foundational for deal forecasting and line items). Built entirely on
  the generic object model - no new tables, no migration. A shareable,
  unauthenticated quote view with no-JS Accept/Decline. Live-verified the
  full real path: created a quote, added/removed line items with correct
  total recalculation each time, sent it, accepted it as a customer
  would, confirmed the status flip. See `docs/ARCHITECTURE.md` -> "Quotes
  / CPQ" and `docs/CHANGELOG.md` 2026-11-30.
- **Deal forecasting** (2026-11-30) - third item off the user's second gap
  list. Reuses the pipeline report's exact weighted-value math, bucketed
  by month-of-close_date instead of stage - no new model. Closed-won
  counts at full value, closed-lost excluded. Live-verified the actual
  math with a real pipeline (an Open 50% deal + a Closed Won deal, same
  month): forecast correctly showed `totalValue: 3000`,
  `weightedValue: 2500`. See `docs/ARCHITECTURE.md` -> "Deal forecasting"
  and `docs/CHANGELOG.md` 2026-11-30.
- **Lead scoring** (2026-11-30) - fourth item off the user's second gap
  list. Point-based rules reusing Lists' condition-matching operators
  (extracted to a shared `lib/conditionMatching.ts` in the same change).
  Deliberately live-computed, never stored - documented tradeoff: can't be
  filtered/sorted on at the database level. Live-verified the actual
  scoring math (two rules, one contact matching both scored 8, one
  matching neither scored 0, leaderboard sorted correctly). See
  `docs/ARCHITECTURE.md` -> "Lead scoring" and `docs/CHANGELOG.md`
  2026-11-30.
- **Knowledge base / help center** (2026-11-30) - fifth item off the
  user's second gap list. Mirrors the existing Pages feature's
  conventions closely, reusing `LandingPageStatus` rather than a second
  identical enum. Live-verified the full real path: draft invisible to
  public search, publish made it findable by both browse and keyword
  search, article page correctly split its body into paragraphs. See
  `docs/ARCHITECTURE.md` -> "Knowledge base / help center" and
  `docs/CHANGELOG.md` 2026-11-30.
- **Customer self-service portal** (2026-11-30) - sixth item off the
  user's second gap list; auth method (magic link by email) confirmed
  with the user before building. A portal "user" is a Contact record, not
  a User row. Live-verified the full real path except actual email
  delivery (same SMTP-not-configured boundary as the earlier team-invite
  flow): anti-enumeration behavior confirmed, then a forged magic-link
  JWT exercised verify -> session -> home end to end (tampered token ->
  clean 400, missing session -> clean 401, valid session -> correct
  ticket/quote list). Deliberately read-only for this first pass - no
  ticket creation/replies from the portal yet (tracked below). See
  `docs/ARCHITECTURE.md` -> "Customer self-service portal" and
  `docs/CHANGELOG.md` 2026-11-30.
- **SLA automation** (2026-11-30) - seventh item off the user's second gap
  list; genuinely the thing the existing workflow engine couldn't do
  (time-based, not event-based). A new 5-minute poller, same pattern as
  the email sequence/webhook pollers. Live-verified the actual poller
  behavior twice: a real escalation applied once, then a second poll run
  confirmed via an unchanged `updatedAt` that the idempotency check
  actually prevents a duplicate write. See `docs/ARCHITECTURE.md` -> "SLA
  automation" and `docs/CHANGELOG.md` 2026-11-30.
- **Surveys** (2026-11-30) - eighth item off the user's second gap list.
  A dedicated `Survey`/`SurveyResponse` pair, not the generic object
  model - a response is a flat answer set, not really "a record."
  Live-verified the actual aggregation math: a rating averaged exactly
  right across two responses, a choice breakdown counted correctly, a
  text answer came through as submitted. See `docs/ARCHITECTURE.md` ->
  "Surveys" and `docs/CHANGELOG.md` 2026-11-30.
- **Bulk marketing email blasts** (2026-11-30) - ninth item off the
  user's second gap list; distinct from 1:1 email sequences. Reuses List
  for audience selection rather than reinventing it; a blast can only be
  sent once. Live-verified the full real path except actual delivery
  (same SMTP-not-configured boundary as earlier email features): correct
  per-recipient template substitution confirmed via `EmailSendLog`, the
  blast still completed and reported an honest `recipientCount: 0`
  despite both sends failing, and a second send attempt was correctly
  rejected with a clean 409. See `docs/ARCHITECTURE.md` -> "Bulk
  marketing email blasts" and `docs/CHANGELOG.md` 2026-11-30.
- **On-page analytics + A/B testing** (2026-11-30) - tenth/eleventh items
  off the user's second gap list. Found and fixed a real bug
  live-verifying it: the auto-appended CTA button rendered as a dead
  `href="#"` because the existing tenant-content URL-safety check
  (correctly) rejects relative URLs, but this href was server-built, not
  tenant input - fixed by building it as an absolute URL instead of
  loosening that check. Live-verified the actual mechanics: both variants
  really got served across repeated requests, a real conversion click
  logged correctly and redirected, and a forged `page` query param was
  rejected by the validation guard. See `docs/ARCHITECTURE.md` ->
  "On-page analytics & A/B testing" and `docs/CHANGELOG.md` 2026-11-30.
- **SEO basics** (2026-11-30) - twelfth item off the user's second gap
  list. Meta description per page, per-tenant sitemap + robots.txt.
  Live-verified the real output: meta description rendered in the served
  page, sitemap correctly listed both published pages as valid XML,
  robots.txt correctly pointed at it. See `docs/ARCHITECTURE.md` -> "SEO
  basics" and `docs/CHANGELOG.md` 2026-11-30.
- **Team-based visibility extended to reports/rollups/dynamic lists**
  (2026-11-30) - closed the documented gap tracked as item 16 below.
  Live-verified against a real tenant with two teams: a restricted member
  saw fewer records/lower totals than an owner across the overview,
  property breakdown, campaign attribution, a saved report, a dynamic
  list, and a rollup - all for the exact same underlying data. See
  `docs/ARCHITECTURE.md` -> "Team-based record visibility" and
  `docs/CHANGELOG.md` 2026-11-30.
- **Timezone negotiation on the public booking page** (2026-11-30) -
  closed the visitor-facing half of item 15 below: slots now render in
  the visitor's own timezone (auto-detected, with a zero-JS manual
  picker fallback) instead of forcing UTC. See `docs/ARCHITECTURE.md` ->
  "Public meeting-booking page" and `docs/CHANGELOG.md` 2026-11-30.
- **CMS themes + a true WYSIWYG preview for Pages** (2026-11-30) - closed
  item 6 below: a small fixed set of CSS themes, and a live preview pane
  that renders the editor's current unsaved content through the exact
  same renderer the public page uses. Live-verified the preview matches
  what actually goes live byte-for-byte. See `docs/ARCHITECTURE.md` ->
  "Pages / CMS: themes and WYSIWYG preview" and `docs/CHANGELOG.md`
  2026-11-30.
- **"Last owner" protection** (2026-11-30) - closed item 3 below:
  demoting or removing a tenant's sole owner is now a clean 409 instead
  of a silent self-lockout. See `docs/ARCHITECTURE.md` -> "Settings &
  roles" and `docs/CHANGELOG.md` 2026-11-30.
- **Fresh HubSpot gap pass: workflow conditions, dashboards, playbooks,
  blog, traffic attribution** (2026-11-30) - a second, from-scratch gap
  check (not the earlier user-supplied gap lists) found five concrete,
  buildable items: workflow if/then conditional actions, dashboards
  (pinning saved reports), playbooks, a CMS Hub blog distinct from Pages,
  and UTM/referrer traffic-source attribution on page analytics. All
  five live-verified against a real tenant in the same pass. A separate,
  concurrently-run verification pass also re-confirmed everything built
  earlier this session still works (73 live checks, full test suite,
  full build, zero real failures). See `docs/ARCHITECTURE.md` ->
  "Workflow conditional actions (if/then)", "Dashboards", "Playbooks",
  "Blog (CMS Hub)", "Traffic-source attribution on page views", and
  `docs/CHANGELOG.md` 2026-11-30.
- **Field-level permissions, email deliverability, multi-touch
  attribution, custom report builder + charting** (2026-12-01) - closed
  four of the seven items from an honest "are we 100% a HubSpot clone"
  answer given directly to the user. `Dashboard` reshaped to pin either
  report type. Found and fixed a real bug live-verifying it: the
  unsubscribe link's token as a path param 414'd (exceeded Fastify's max
  param length) - moved to a query param. See `docs/ARCHITECTURE.md` ->
  "Field-level permissions", "Email deliverability: unsubscribe &
  suppression", "Multi-touch attribution", "Custom report builder (with
  charting)", "Dashboards", and `docs/CHANGELOG.md` 2026-12-01.
- **Background processor concurrency safety** (2026-12-01) - mostly
  closed item 12 below: the sequence processor and webhook delivery
  poller now claim rows with `SELECT ... FOR UPDATE SKIP LOCKED`, no job
  queue needed. Verified the actual lock behavior with two real
  overlapping transactions, not just "it still works." See
  `docs/ARCHITECTURE.md` -> "Background processor concurrency safety"
  and `docs/CHANGELOG.md` 2026-12-01.
- **Ad platforms, social scheduling, calling - scaffolded to the
  credential boundary** (2026-12-01) - closed item 8 below and added
  new items 19 (ads/social) tracking what's left; built completely up
  to needing real external accounts, same posture as Calendar/Stripe
  before their first live connection. A new shared `lib/
  externalOAuth.ts` covers all three OAuth-based integrations (ads x3,
  social x3) instead of six near-duplicate copies. Live-verified every
  piece testable without real credentials: clean 412s naming missing
  env vars, a social post's two distinct failure stages (not connected
  vs. not implemented), a real Twilio API call failing cleanly and
  being recorded (not silently dropped), and the call-status webhook's
  HMAC signature algorithm verified directly (valid/tampered/wrong-key
  all behaving correctly). Explicitly NOT attempted: enterprise SSO/
  SAML (new item 20) - a deliberate scope call given its security
  sensitivity and the lack of a real identity provider to test against,
  not an oversight. See `docs/ARCHITECTURE.md` -> "Ad platform
  integrations (scaffolded)", "Social media scheduling (scaffolded)",
  "Calling mini-app (scaffolded)", and `docs/CHANGELOG.md` 2026-12-01.
- **Workflow webhook actions, cross-object reports, sales documents,
  video** (2026-12-01) - closed all four "genuinely missing" items from
  a second gap pass. Found and fixed a real, serious bug live-verifying
  the webhook action: an external call inside the same db transaction as
  its triggering record mutation could blow Prisma's ~5s transaction
  timeout and fail the WHOLE transaction, not just the action - fixed
  with a shared `lib/fetchWithTimeout.ts` applied to every place in the
  app with the same exposure (SMTP, OAuth token exchange, Twilio, Google
  Calendar). Deliberately did NOT add a "run custom code" action
  (real sandboxing is out of scope; a naive implementation would be an
  RCE hole) or real file-hosting for documents/video (needs real object-
  storage credentials, same class as Stripe/Twilio). See
  `docs/ARCHITECTURE.md` -> "Workflow webhook actions (Operations Hub
  parity)", "Custom report builder (with charting)" (cross-object join),
  "Sales documents (tracked sharing)", "Video (embed + view tracking)",
  and `docs/CHANGELOG.md` 2026-12-01.
- **Price books for Quotes/CPQ** (2026-12-10) - second item off a fresh
  HubSpot-parity audit pass (the product catalog itself, item one, was
  already built and wired in - confirmed by grepping for it before writing
  anything). Reusable price lists over the product catalog, same
  no-new-tables approach as Quotes/CPQ itself: `price_book`/
  `price_book_entry` are ordinary seeded object types, an entry's
  `price_book_id`/`product_id` are plain string properties (not
  Associations - no list-valued relationship to justify one). A quote's
  line-item price resolves server-side (its own price book, else the
  tenant's one default book, else the product's base price) and ignores
  whatever unitPrice the client sent for a catalog pick - closes a latent
  soft spot where a client could otherwise submit any price it wanted for
  a cataloged product. Live-verified the full path via curl, including a
  deliberately wrong client-sent price being silently overridden by the
  resolved price book price. See `docs/ARCHITECTURE.md` -> "Price books"
  and `docs/CHANGELOG.md` 2026-12-10.
- **Global header search bar** (2026-12-10) - third item off the same
  HubSpot-parity audit pass. A `/search?q=` endpoint fans one query out
  across every core object type at once, grouped by type - not built on
  the existing per-object-type `search` param, which matches
  `CrmRecord.primaryLabel`, a column the UI never actually populates (so
  in practice it matched almost nothing). Searches each type's real
  display property inside `properties` instead, bounded to each type's
  200 most recent records rather than an unbounded scan - a real
  full-text/trigram index is the natural follow-up if a tenant's
  per-type record count ever grows past where that bound stops being
  representative, not yet needed at this app's current scale. 7 new
  integration tests
  (including team-based visibility still being respected), live-verified
  via curl and a Puppeteer UI pass. See `docs/ARCHITECTURE.md` -> "Global
  search" and `docs/CHANGELOG.md` 2026-12-10.
- **Multi-currency on deals/quotes** (2026-12-10) - fourth item off the
  same HubSpot-parity audit pass. Opt-in: a seeded `currency` object type
  (code, name, manually-entered `rate_to_base`, `is_base`), a currency
  selector on deal creation and on quotes, and currency-aware formatting
  everywhere a money amount renders. Conversion is wired into every place
  that sums a currency-bearing amount across records - pipeline/forecast
  reports, the home dashboard's open-deal-value stat, target account
  rollups, campaign/multi-touch attribution - rather than the generic
  rollups engine or Custom Reports, which remain deliberately
  currency-blind (a materially bigger, separate architectural problem,
  not silently papered over). A tenant that sets up no currency sees
  zero behavior change. 9 new integration tests including the
  pipeline/forecast report's actual cross-currency conversion math,
  live-verified via curl and a Puppeteer UI pass. See
  `docs/ARCHITECTURE.md` -> "Multi-currency" and `docs/CHANGELOG.md`
  2026-12-10.
- **Goals (KPI/quota tracking)** (2026-12-10) - fifth item off the same
  HubSpot-parity audit pass, picked after a fresh codebase sweep (this
  app is extremely mature - nearly every commonly-cited HubSpot feature
  was already built) confirmed Goals was fully absent with zero trace
  and had no credential blocker, unlike everything else left on this
  list. A seeded `goal` object type tracks five live-computed metrics
  (deals closed count/revenue, new contacts, calls logged, tasks
  completed) per rep or company-wide over a date range, reusing
  multi-currency's conversion for revenue goals. Attribution
  deliberately uses `CrmRecord.createdBy` rather than adding a new
  deal-ownership/reassignment concept (a separate, bigger feature). 4 new
  integration tests, live-verified via curl and a Puppeteer UI pass. See
  `docs/ARCHITECTURE.md` -> "Goals" and `docs/CHANGELOG.md` 2026-12-10.
- **List-page layout, saved views, workflow creation page** (2026-12-10) -
  direct production feedback (a real screenshot, not the audit pass):
  table/kanban pages now use the available screen width instead of a
  narrow centered column with a big empty gutter; saved views gained an
  explicit "+ New view" creation panel instead of requiring a filter
  first plus a native `window.prompt()`; workflow creation moved to its
  own page (`/automation/workflows/new`) instead of an inline wizard
  above the list table. Verified via a Puppeteer UI pass. See
  `docs/ARCHITECTURE.md` -> "List-page layout, saved views, workflow
  creation" and `docs/CHANGELOG.md` 2026-12-10.
- **Multi-select and calculation property types** (2026-12-10) - prompted
  by screenshots of HubSpot's own property-creation UI, which offers both
  field types and Nova didn't. `MULTI_SELECT` reuses `ENUM`'s
  `options.choices` shape, rendered as a checkbox list. `CALCULATION` is
  a formula-derived, never-stored number, evaluated by a small
  hand-written recursive-descent parser (`lib/formulaEval.ts`) -
  deliberately not `eval()`/`new Function()`, so there's no
  code-execution surface at all, rather than a sandboxed one. Also fixed
  two adjacent pre-existing gaps: a missing `options.choices` editor in
  Settings' property-creation form, and `USER` properties being rejected
  by the backend's field-type validator. New unit tests for the formula
  parser, calculate/strip helpers, and multi-select empty-value handling.
  See `docs/ARCHITECTURE.md` -> "Multi-select and calculation properties"
  and `docs/CHANGELOG.md` 2026-12-10.
- **Deal splits** (2026-12-10) - credits one deal's amount across multiple
  reps, each as its own `deal_split` record (percent + server-computed
  amount) associated to the deal, no new schema. Rejects over-100%
  allocation with a clear error; a deal's splits are queryable/filterable
  for free via the generic record list, and a new "Revenue by rep (deal
  splits)" report groups credited amount by rep across every deal. New
  integration tests covering add/update/remove/over-allocation/
  recalculate; verified live via curl and a Puppeteer UI pass. See
  `docs/ARCHITECTURE.md` -> "Deal splits" and `docs/CHANGELOG.md`
  2026-12-10.
- **"Enroll in a sequence" workflow action** (2026-12-10) - prompted by a
  side-by-side look at HubSpot's own workflow action picker, which has
  this and Nova's didn't. Reuses the existing email-sequences module with
  no new enrollment machinery. Re-enrolling an already-enrolled record is
  a no-op (checked before attempting, not caught after - avoids aborting
  the triggering transaction). New integration tests covering a
  successful enrollment, an inactive-sequence failure, and the no-op
  re-enrollment path; verified live via curl and a Puppeteer UI pass. See
  `docs/ARCHITECTURE.md` -> "'Enroll in a sequence' workflow action" and
  `docs/CHANGELOG.md` 2026-12-10.
- **Workflow trigger: list membership changes** (2026-12-11) - closes the
  "Memberships" tab gap from HubSpot's own trigger picker (alongside
  "Enroll in a sequence" from the same side-by-side screenshot review).
  Fires on both STATIC lists (direct call from the explicit
  add/remove-member write) and DYNAMIC lists (detected as a side effect
  of `record_created`/`property_changed`, since DYNAMIC membership is
  never stored). New integration tests covering a STATIC list's
  enter/exit and a DYNAMIC list's filter-boundary crossing; wired into
  the "Create workflow" wizard. See `docs/ARCHITECTURE.md` -> "Workflow
  trigger: list membership changes" and `docs/CHANGELOG.md` 2026-12-11.
- **Workflow triggers: the "Events" tab** (2026-12-11) - closes the other
  half of the same HubSpot trigger-picker gap: `email_opened`,
  `email_clicked`, `call_logged`, `sms_received`. A new
  `evaluateTriggersForRecord` helper resolves a trigger's object type from
  just a `recordId`, since `EmailSendLog`/`CallActivity`/`SmsMessage`
  don't store one directly; no-ops for an unattributed inbound call/text,
  same as HubSpot's own behavior. New integration tests covering all
  four (including the first-open/first-click-only and
  attributed-vs-unattributed-inbound-call cases); verified live via the
  full workflows/email/calling/sms/engagements/records/lists suite with
  no regressions. See `docs/ARCHITECTURE.md` -> "Workflow triggers: the
  'Events' tab" and `docs/CHANGELOG.md` 2026-12-11. HubSpot's own trigger
  picker's remaining tabs (page views/forms, which need a visitor-identity
  system this app doesn't have) stay out of scope.
- **Sequences: task steps** (2026-12-11) - found via a fresh HubSpot
  feature-gap audit (sequences aren't email-only in HubSpot; this app's
  were). A step can now be a Call/Manual-email/To-do task reminder,
  optionally pausing the sequence until that task is marked done. No new
  infrastructure - reuses the existing `task` object type and the same
  create-record-and-associate pattern manual engagement logging already
  uses. New integration tests covering immediate-advance and pause/resume
  (including a tick that must NOT resume early); found and fixed a real
  bug along the way (the processor's "nothing due" early-exit was also
  skipping the resume check). See `docs/ARCHITECTURE.md` -> "Sequences:
  task steps" and `docs/CHANGELOG.md` 2026-12-11.
- **Deal forecast categories** (2026-12-11) - another gap from the same
  audit pass. New rep-set `forecast_category` picklist on Deal (`pipeline`
  / `best_case` / `most_likely` / `commit`), seed-only (no migration,
  backfilled to existing tenants at boot same as `priority`/`deal_type`).
  Deliberately independent of stage `probability` - a rep can mark a deal
  "Commit" regardless of what its stage says. New
  `getForecastByCategoryReport`/`GET /pipelines/:pipelineId/forecast-by-
  category` breaks down open deals by this property (an "not_set" bucket
  covers deals created before this feature, omitted once nothing is
  actually unset), surfaced on the Reports page alongside the existing
  month x probability forecast table. No auto-set-on-stage-change hook -
  deferred, since no stage-transition workflow trigger exists yet to hang
  one off of. New integration tests covering the independence-from-
  stage-probability case, the not_set bucket, and closed-lost exclusion.
  See `docs/ARCHITECTURE.md` -> "Forecast categories" and
  `docs/CHANGELOG.md` 2026-12-11.
- **Reusable email template library** (2026-12-11) - the last of the
  small gaps from the same audit pass. New `email_template` object type
  (`name`/`subject`/`body`/`category`), seed-only, same pattern as
  `canned_reply`/Snippets but with its own subject - distinct from a
  Snippet, which has no subject and is only ever pasted into a reply
  being composed. New dedicated management page (`/email-templates`,
  under Marketing), and a "Use template..." picker added to the one-off
  email composer, Email blasts, and Sequences' EMAIL step editor - all
  three reuse the existing `renderTemplate()` merge-field engine with
  zero new code. No new Prisma model/migration, no new frontend
  dependency (stays a plain textarea). Researched against the other
  remaining gap (a rule-based chatflow bot) first - chatflows would need
  >= 3 new Prisma models, new `Conversation` state, and nontrivial public
  widget-JS changes (buttons, not just free text), so this, the
  materially lighter and lower-risk build, went first. See
  `docs/ARCHITECTURE.md` -> "Reusable email templates" and
  `docs/CHANGELOG.md` 2026-12-11.
- **Chatflows** (2026-12-11) - the last gap from the same audit pass, and
  the one genuine new-Prisma-model build among the four (`Chatflow`/
  `ChatflowNode`/`ChatflowOption`, plus `Conversation.chatflowId`/
  `currentChatflowNodeId`/`botActive` and a new `BOT` sender type - real
  conversation-flow state, not CRM record data, so the usual seed-only
  property trick didn't apply). A rule-based, if/then branching bot for
  the public chat widget, distinct from both the AI assistant and a
  human agent's reply - a fixed decision tree with buttons, no model call
  involved. Only one chatflow active per tenant at a time. The widget
  (previously free-text-only) now renders clickable option buttons; a
  visitor typing free text instead of clicking always hands off to a
  human, same as reaching a node with no buttons. Builder at
  `/chatflows`, same flat step-list shape as Sequences. New integration
  tests covering the start, both ways a flow can end, the free-text
  handoff, cross-node option validation, and node-deletion cleanup. This
  closes out every item from the fresh HubSpot-gap audit run earlier in
  this pass (task steps, list-membership/Events triggers, forecast
  categories, email templates, chatflows). See `docs/ARCHITECTURE.md` ->
  "Chatflows" and `docs/CHANGELOG.md` 2026-12-11.
- **Record owner property + "Rotate record to owner" workflow action**
  (2026-12-11) - first item from a SECOND fresh HubSpot-gap audit (ran
  after the five items above all shipped). Contact/Company/Deal gained a
  standard `owner_id` ("Owner") property, seed-only `USER`-typed, same
  pattern as every other default property; Ticket's own pre-existing one
  is untouched. New `rotate_owner` workflow action distributes that
  owner across a team or a hand-picked list of people - round robin
  (persists its position on the action's own config between runs),
  random, or load-balanced (fewest existing records of that type) - with
  a required fallback owner for an empty pool. New builder UI; new
  integration tests covering all three strategies, team membership, and
  the fallback/error paths. The other three candidates from this same
  audit (recurring revenue on Deals, primary company + structured
  association labels, Marketing Events/webinars) remain queued below.
  See `docs/ARCHITECTURE.md` -> "Record owner property + 'Rotate record
  to owner' workflow action" and `docs/CHANGELOG.md` 2026-12-11.
- **Recurring revenue on Deals (MRR/ARR tracking)** (2026-12-11) - second
  item from the same second audit. Three new seed-only Deal properties
  (`recurring_revenue_amount`/`recurring_revenue_type`/
  `recurring_revenue_inactive_date`) feed a new `getMrrByMonthReport`,
  counting only closed-won deals from their close date through either
  now or their inactive date (capped at 36 months/deal). Surfaced on
  Reports as "MRR / ARR by month". New integration tests covering the
  active range, the inactive cutoff, and exclusion of open/closed-lost/
  non-recurring deals. See `docs/ARCHITECTURE.md` -> "Recurring revenue /
  MRR tracking" and `docs/CHANGELOG.md` 2026-12-11.
- **Primary company + structured association labels** (2026-12-11) -
  third item from the same second audit. New `Association.isPrimary`
  (small migration), scoped to (fromRecord, the other side's object
  type) rather than `label` - only one association to a given object
  type is primary at a time, auto-set on the first and reassignable
  afterward via a new `setAssociationPrimary`. `AssociationDefinition`
  (per-pair reusable labels) is now exposed explicitly via
  create/list/delete routes plus a Settings "Association labels"
  manager; the record sidebar's "+ Add" form offers a picklist once any
  exist for that exact pair, with a "★ Primary"/"Make primary"
  affordance per associated record. New integration tests covering
  auto-primary, reassignment, and definition CRUD. See
  `docs/ARCHITECTURE.md` -> "Primary company / structured association
  labels" and `docs/CHANGELOG.md` 2026-12-11.
- **Marketing Events / webinar registration tracking** (2026-12-12) -
  fourth and last item from the second audit, closing it out entirely.
  New seed-only `marketing_event`/`event_registration` object types (no
  migration), same join-record pattern as quote line items/deal splits.
  New `register_for_marketing_event` workflow action (idempotent, same
  as `enroll_in_sequence`). New `/marketing-events` page
  (list + per-event registrant management with a status dropdown), new
  builder UI. New integration tests covering registration, idempotent
  re-registration, status updates/rejection, and the workflow action's
  success/failure paths. See `docs/ARCHITECTURE.md` -> "Marketing Events
  / webinar registration tracking" and `docs/CHANGELOG.md` 2026-12-12.
- **Bulk actions on list/table views** (2026-12-12) - first item from a
  third fresh HubSpot-gap audit. New `POST /records/:objectTypeName/bulk`
  (update/delete/add-to-list/remove-from-list/enroll-in-sequence,
  recordIds capped at 500) looping each id through the existing
  single-record service functions - same validation/auth/audit per row,
  partial-success results instead of all-or-nothing. New checkbox column
  + `BulkActionBar` in `ObjectWorkspace.tsx`. New integration tests
  covering bulk update, delete, add-to-list, and one-bad-id
  partial-success. See `docs/ARCHITECTURE.md` -> "Bulk actions on
  list/table views" and `docs/CHANGELOG.md` 2026-12-12.
- **Workflow date-based/recurring triggers** (2026-12-12) - second item
  from the third audit. New `date_reached` trigger
  (`{propertyName, offsetDays}`, no new model) plus a new hourly
  `dateTriggerProcessor.ts` poller - the first workflow trigger with no
  mutation to fire synchronously from. Dedupes to one run per
  record/workflow/day. New trigger-picker UI and summary rendering. New
  integration tests covering offset timing and same-day dedup. See
  `docs/ARCHITECTURE.md` -> "Workflow date-based/recurring triggers" and
  `docs/CHANGELOG.md` 2026-12-12.
- **Conversations inbox routing/assignment rules** (2026-12-12) - third
  item from the third audit. New `ConversationRoutingRule` (small
  migration, one row per tenant) - auto-assigns every brand-new
  conversation via the same round_robin/random/load_balanced strategies
  as `rotate_owner`. New "Set up auto-assignment" panel. New integration
  tests covering round-robin order, load balancing, no-rule no-op,
  resume-not-reroute, and empty-pool rejection. See
  `docs/ARCHITECTURE.md` -> "Conversations inbox routing/assignment
  rules" and `docs/CHANGELOG.md` 2026-12-12.
- **@mentions in notes** (2026-12-12) - fourth item from the third audit.
  Plain-text `@Full Name` matching against the tenant's real user list (no
  rich-text/autocomplete widget exists yet, so no structured mention
  token) - a per-user escaped-name regex, longest-name-first so a
  multi-word name isn't stolen by a shorter coincidental match. Fires the
  existing best-effort notification path (`note_mention` type), excludes
  self-mentions, no new model needed (reuses `Note`/`Notification`). New
  composer hint text. New integration tests covering mention-notifies,
  self-mention-excluded, and no-mention-no-notification. See
  `docs/ARCHITECTURE.md` -> "@mentions in notes" and `docs/CHANGELOG.md`
  2026-12-12.
- **Recycle bin / restore deleted records** (2026-12-12) - first item from
  a fourth fresh HubSpot-gap audit. `deleteRecord` used to be a real
  `db.crmRecord.delete()` - no undo. New nullable `CrmRecord.deletedAt`
  (small migration) - "delete" now means "move to the recycle bin";
  `listRecords`/`getRecord`/global search/dedup-matching all exclude it
  (same documented-boundary pattern as `visibleTeamId` - reports/rollups/
  dynamic lists stay tenant-wide). New `restoreRecord`/`purgeRecord`/
  `listDeletedRecords`, a "Recently deleted" panel per object type with
  Restore/Delete forever, and a daily background purge past a 90-day
  retention window. New integration tests covering soft-delete/restore/
  purge and the retention-window purge processor. See
  `docs/ARCHITECTURE.md` -> "Recycle bin / restore deleted records" and
  `docs/CHANGELOG.md` 2026-12-12.
- **Quote line-item discounts & tax** (2026-12-12) - second item from the
  fourth audit. New optional `discount_type`/`discount_value`/`tax_rate`
  properties on the existing `quote_line_item` object type - no new
  model, picked up by existing tenants via the boot-time property
  backfill. `computeLineTotal` applies the discount before the tax,
  clamped to a minimum of 0. New Discount/Tax columns in both the
  internal quote editor and the public quote page. New integration
  tests covering no-discount, percent discount + tax, flat-amount
  discount, and the negative-total clamp. See `docs/ARCHITECTURE.md` ->
  "Quote line-item discounts & tax" and `docs/CHANGELOG.md` 2026-12-12.
- **Granular email subscription types / preference center** (2026-12-12) -
  third item from the fourth audit. New `SubscriptionType` +
  `SubscriptionTypeOptOut` models - a contact can opt out of one category
  while staying subscribed to another, via a public preference-center
  page (`/public/preferences?token=...`) reusing the existing unsubscribe
  token scheme. `sendEmail` gained an optional `subscriptionTypeId`
  param, checked in addition to (not instead of) the existing global
  `EmailSuppression` check. Email blasts can be tagged with a
  subscription type; every marketing email's footer now links to the
  preference center alongside the existing unsubscribe link. New
  Settings -> Email section to manage subscription types. New
  integration tests covering per-type opt-out, global unsubscribe
  overriding per-type state, and the preference-center round-trip. See
  `docs/ARCHITECTURE.md` -> "Granular email subscription types /
  preference center" and `docs/CHANGELOG.md` 2026-12-12.
- **Real-time duplicate warning at record creation** (2026-12-12) -
  fourth and final item from the fourth audit. New
  `checkDuplicateValue` - the synchronous, single-value counterpart to
  the existing pull-based `findPotentialDuplicates` scan - and a new
  `GET /records/:objectTypeName/duplicate-check` route. New
  `DuplicateWarning` web component, debounced 500ms, wired into both the
  record create form and the record edit form next to every `isUnique`
  property, showing a non-blocking inline banner linking to the matching
  record(s). New integration tests. This closes out every item from the
  fourth HubSpot-gap audit (recycle bin, quote discounts/tax,
  subscription types, real-time duplicate warning). See
  `docs/ARCHITECTURE.md` -> "Real-time duplicate warning at record
  creation" and `docs/CHANGELOG.md` 2026-12-12.
- **Exclude list support for email blasts** (2026-12-12) - first item
  from a fifth fresh HubSpot-gap audit. New nullable
  `EmailBlast.excludeListId` FK to `List` (named relations, since
  `EmailBlast` now has two separate FKs to `List`). New shared
  `resolveBlastRecipients` helper drops any record that's a member of
  both the audience list and the exclude list before sending, used by
  all three send paths. New "Exclude list" dropdown in the blast
  composer. New integration tests covering a plain send and an A/B test
  send. See `docs/ARCHITECTURE.md` -> "Exclude list support for email
  blasts" and `docs/CHANGELOG.md` 2026-12-12.
- **Required properties per pipeline stage (stage-gating)** (2026-12-14) -
  second item from the fifth HubSpot-gap audit. New nullable
  `PipelineStage.requiredProperties: Json?`. `moveRecordToStage` now
  rejects a move with `StageRequiredPropertiesError` (400, missing
  properties' labels) when a required property is still empty on the
  record - the move can supply the missing fields in the same call via a
  new `properties` param. New `updateStageRequiredProperties` to set/clear
  a stage's gate after creation. Web: a gear toggle on each
  `PipelineBoard` column opens a checkbox picker of the deal object
  type's properties; a blocked drag-and-drop move surfaces the error
  inline via the board's existing error state. New integration tests. See
  `docs/ARCHITECTURE.md` -> "Required properties per pipeline stage
  (stage-gating)" and `docs/CHANGELOG.md` 2026-12-14.
- **Line items directly on Deals (not just inside Quotes)** (2026-12-14) -
  third item from the fifth HubSpot-gap audit. `addLineItem`/
  `removeLineItem` (`quotesService.ts`) now take either `quoteId` or
  `dealId` - no new Prisma model, reuses the existing `quote_line_item`
  object type and `Association`. Recalculating the owner's total writes
  `amount` for a deal, `total_amount` for a quote unchanged. New
  `GET`/`POST`/`DELETE /deals/:dealId/line-items` routes. New
  `DealLineItems.tsx` card on the deal detail page. Also fixes a
  pre-existing bug where a soft-deleted ("removed") line item kept
  counting toward the recalculated total. See `docs/ARCHITECTURE.md` ->
  "Line items directly on Deals" and `docs/CHANGELOG.md` 2026-12-14.
- **Calls-to-action (CTA) tool** (2026-12-14) - fourth item from the
  fifth HubSpot-gap audit. Two new small Prisma models: `CallToAction`
  and `CtaEvent` (view/click tracking, same `isClick` flag shape as
  `LeadFormView.isConversion`). New public embed + click-tracking
  redirect flow, rate-limited like other unauthenticated write routes.
  New `CallsToAction.tsx` admin page patterned on `Forms.tsx`, routed at
  `/ctas`. See `docs/ARCHITECTURE.md` -> "Calls-to-action (CTA) tool" and
  `docs/CHANGELOG.md` 2026-12-14.
- **Pop-up/slide-in lead-capture forms with display rules** (2026-12-14) -
  fifth and final item from the fifth HubSpot-gap audit, closing it out.
  No new Prisma model - `LeadForm` gains `displayType`
  (`inline`/`popup`/`slide_in`/`banner`) and `triggerConfig: Json?`
  (`time_delay`/`scroll_percent`/`exit_intent`). New
  `updateLeadFormDisplay` (`PATCH /lead-forms/:id/display`) and a new
  public `widget.js` script (`lib/popupFormScript.ts`) that shows the
  form inside pop-up/slide-in/banner chrome once its trigger fires.
  `Forms.tsx` gained display-rules controls and a per-form editor. See
  `docs/ARCHITECTURE.md` -> "Pop-up/slide-in lead-capture forms with
  display rules" and `docs/CHANGELOG.md` 2026-12-14.
- **Workflow performance/enrollment analytics** (2026-12-14) - first item
  from a sixth fresh HubSpot-gap audit. No new Prisma model - new
  `getWorkflowRunStats` aggregates the existing `WorkflowRun` rows
  (`totalEnrolled`/`currentlyActive`/`succeeded`/`failed`/`goalMet`/
  `goalMetRate`/`byStatus`), routed as `GET /workflows/:id/stats`. Web: a
  new `WorkflowStats` summary line above the run-history table on a
  workflow's "History" tab. See `docs/ARCHITECTURE.md` -> "Workflow
  performance/enrollment analytics" and `docs/CHANGELOG.md` 2026-12-14.
- **Scheduled report/dashboard email digest** (2026-12-14) - second item
  from the sixth HubSpot-gap audit. No new Prisma model - `Dashboard`
  gains `digestFrequency`, `digestRecipientUserIds: String[]`, and
  `lastDigestSentAt`. New `setDashboardDigest` (`PATCH
  /dashboards/:id/digest`); new hourly poller
  (`dashboardDigestProcessor.ts`) emails each due dashboard's live result
  to its recipients. `Dashboards.tsx` gained a `DashboardDigestEditor`.
  See `docs/ARCHITECTURE.md` -> "Scheduled report/dashboard email digest"
  and `docs/CHANGELOG.md` 2026-12-14.
- **Sign in/up with Google** (2026-12-14) - ad-hoc user request, not a
  HubSpot-gap audit item. "Sign in with Google"/"Sign up with Google"
  buttons on the auth screen, backed by a real OAuth2 Authorization Code
  flow (separate Google Cloud client from the Calendar mini-app's).
  `User.passwordHash` is now nullable for Google-only accounts. New
  routes `GET /auth/google/start`, `GET /auth/google/callback`,
  `POST /auth/google/complete-signup` (two-step signup, since Google
  never provides a company name); new web route `/auth/google/continue`.
  Scaffolded to the credential boundary like every other OAuth
  integration - fails loudly but cleanly without real Google credentials
  configured. See `docs/ARCHITECTURE.md` -> "Sign in/up with Google" and
  `docs/CHANGELOG.md` 2026-12-14.
- **Quote/CPQ approval process** (2026-12-14) - third item from the sixth
  HubSpot-gap audit. No new Prisma model - `quote`'s `status` ENUM gains
  `pending_approval`/`approved`/`rejected`, plus new `approver_id`
  (`USER` fieldType) and `approval_note` properties. New
  `requestQuoteApproval`/`approveQuote`/`rejectQuote`
  (`quotesService.ts`), gated to the quote's assigned approver or an
  owner/admin. `Quotes.tsx` gained a `QuoteApproval` component. See
  `docs/ARCHITECTURE.md` -> "Quote/CPQ approval process" and
  `docs/CHANGELOG.md` 2026-12-14.
- **Territory-based record routing** (2026-12-14) - fourth item from the
  sixth HubSpot-gap audit. No new action type, no new Prisma model - an
  additive extension of `rotate_owner`'s `config`: an optional `rules`
  array (same shape as a `branch` action's arms) that picks each target
  record's pool by matching its own properties, first rule to match wins,
  falling back to `fallbackUserId` when none match or the matched pool is
  empty. `WorkflowBuilder.tsx` gained a "Route by territory" mode. See
  `docs/ARCHITECTURE.md` -> "Territory-based record routing" and
  `docs/CHANGELOG.md` 2026-12-14.
- **Parent-record timeline roll-up** (2026-12-14) - fifth and final item
  from the sixth HubSpot-gap audit. A Company's timeline now rolls up
  the activity of up to 20 associated Contacts, matching HubSpot's real
  Company-specific behavior (no general parent/child mechanic was
  introduced). `getRecordTimeline` gained an optional `objectTypeName`
  param; `TimelineEntry`/`TimelineEntryDto` gained `sourceRecordId`/
  `sourceLabel`, set only on a rolled-up entry. See
  `docs/ARCHITECTURE.md` -> "Parent-record timeline roll-up" and
  `docs/CHANGELOG.md` 2026-12-14.
- **Scheduled page publishing** (2026-12-15) - first item from a seventh
  fresh HubSpot-gap audit (scheduled page publishing, per-user email
  signature, FILE custom property type, auto-associate Contact-to-Company
  by email domain, sequence auto-unenroll on reply). Ports Blog's
  `scheduledAt` + poller pattern 1:1 onto `LandingPage` - new
  `scheduledAt` column, new `schedulePage` reusing `blogService.ts`'s
  `InvalidScheduleError`, new `pageScheduleProcessor.ts`. See
  `docs/ARCHITECTURE.md` -> "Scheduled page publishing" and
  `docs/CHANGELOG.md` 2026-12-15.
- **Per-user email signature** (2026-12-15) - second item from the
  seventh gap audit, completed as in-flight work ahead of the new phased
  upgrade roadmap below (which replaces further ad-hoc gap-audit cycles).
  New `User.emailSignature`, same self-service posture as
  `callForwardingNumber`. Auto-appended only on the one-off email
  composer's sends, not sequences/blasts/workflow actions. See
  `docs/ARCHITECTURE.md` -> "Per-user email signature" and
  `docs/CHANGELOG.md` 2026-12-15.
- **Calculation-property date arithmetic** (2026-12-15) - first item
  under the phased upgrade roadmap below, Phase 1 / Objects & Properties.
  `CALCULATION` formulas can now do date math (`renewal_date - today`,
  `end_date - start_date`) - a real HubSpot community complaint (HubSpot's
  own calculated properties have no date-math support), so this is a
  genuine upgrade over HubSpot, not just parity. See
  `docs/ARCHITECTURE.md` -> "Calculation-property date arithmetic" and
  `docs/CHANGELOG.md` 2026-12-15.
- **FILE custom property type** (2026-12-15) - second item under Phase 1
  / Objects & Properties, and the same gap originally flagged (but not
  yet built) by the seventh gap audit. Reuses the existing generic
  upload endpoint - a `FILE` property's value is just its public URL,
  stored like `URL`, no new model. See `docs/ARCHITECTURE.md` -> "FILE
  custom property type" and `docs/CHANGELOG.md` 2026-12-15.
- **Stage-entry restriction for pipelines** (2026-12-15) - first item
  under Phase 1 / Pipelines & Deal Management, closing out that part.
  A real HubSpot community request ("let me choose what stage a deal can
  be created into") HubSpot itself still doesn't offer. New
  `PipelineStage.isCreateStage` flag (default true); `assertStageAllowsCreate`
  blocks direct record creation into a restricted stage, but
  `moveRecordToStage` is unaffected. See `docs/ARCHITECTURE.md` ->
  "Stage-entry restriction for pipelines" and `docs/CHANGELOG.md`
  2026-12-15.
- **Action-level scope for object permissions** (2026-12-15) - first item
  under Phase 1 / Permissions & Data Visibility. A real HubSpot community
  request ("let a rep edit/delete their own records but not a teammate's")
  HubSpot itself still doesn't offer at the action level. Replaces
  `ObjectPermission.canEdit`/`canDelete` booleans with `editScope`/
  `deleteScope` (`NONE`/`OWN`/`TEAM`/`ALL`); bulk actions now resolve scope
  per-record. See `docs/ARCHITECTURE.md` -> "Action-level scope for object
  permissions" and `docs/CHANGELOG.md` 2026-12-15.
- **Hide empty fields toggle on the record properties panel** (2026-12-15)
  - first item under Phase 1 / Record UI/UX, closing out Phase 1. A real
  HubSpot community complaint: no clean way to hide blank properties from
  the record view without removing each one from the layout by hand. Pure
  frontend preference (localStorage), no schema change. See
  `docs/ARCHITECTURE.md` -> "Hide empty fields toggle on the record
  properties panel" and `docs/CHANGELOG.md` 2026-12-15.
- **Sequence performance dashboard** (2026-12-16) - first item under Phase
  2 / Sequences & 1:1 Email, closing a parity gap found before the
  feedback-grounded research pass for this part: the open/click tracking
  data already existed per-sequence but was never rolled up anywhere in
  the UI. New `EmailSendLog.sequenceStepId` column, `getSequenceAnalytics`
  (enrollment-status funnel + per-step open/click rates), and a
  "Performance" panel in `Sequences.tsx`. See `docs/ARCHITECTURE.md` ->
  "Sequence performance dashboard" and `docs/CHANGELOG.md` 2026-12-16.
- **Smart reply detection for sequences** (2026-12-16) - second item under
  Phase 2 / Sequences & 1:1 Email, from a feedback-grounded research pass:
  a real, multi-year HubSpot community complaint that an out-of-office/
  auto-reply wrongly force-unenrolls a contact, with HubSpot's only fix a
  plan-gated on/off toggle for the whole rule - not a real/auto-reply
  distinction. New `EmailEnrollmentStatus.REPLIED`, keyword-based
  `isLikelyAutoReply` check, and `handleInboundReplyForSequences` wired
  into the existing inbound-email path. See `docs/ARCHITECTURE.md` ->
  "Smart reply detection for sequences" and `docs/CHANGELOG.md`
  2026-12-16.
- **Meeting-link merge tag** (2026-12-16) - third item under Phase 2 /
  Sequences & 1:1 Email, from the same research pass: real complaints
  that HubSpot's meeting-link token isn't auto-hyperlinked, supports only
  one default link per owner, and resolves to the template's creator
  rather than the actual sender in a shared/team sequence. New
  `{{meeting_link}}` / `{{meeting_link:<bookingPageId>}}` merge tags
  resolved per-send via `renderMeetingLinks`, using the real sender
  (`EmailSequenceEnrollment.enrolledByUserId` for a sequence step, the
  session user for a one-off send); auto-hyperlinking came free from the
  existing tracked-HTML builder. See `docs/ARCHITECTURE.md` ->
  "Meeting-link merge tag" and `docs/CHANGELOG.md` 2026-12-16.
- **Conditional open/click branching for sequences** (2026-12-16) -
  fourth item under Phase 2 / Sequences & 1:1 Email: a single,
  tightly-scoped binary condition per EMAIL step - "if not opened within
  N hours, skip straight to a different step" - deliberately not a
  general condition/flow-builder engine. New
  `EmailSequenceStep.branchAfterHours` / `branchIfNotOpenedStepId`,
  `EmailSequenceEnrollment.pendingBranchCheckStepId`,
  `setSequenceStepBranch`, and a `resolveBranchCheck` resolution pass in
  the sequence processor; a branch target must be a later step in the
  same sequence, which is the whole safety net against a cycle. See
  `docs/ARCHITECTURE.md` -> "Conditional open/click branching" and
  `docs/CHANGELOG.md` 2026-12-16.
- **Lightweight A/B testing for sequence steps** (2026-12-16) - fifth and
  final item under Phase 2 / Sequences & 1:1 Email: split enrollment
  50/50 between two email variants on one EMAIL step, no statistical-
  significance engine or auto-winner-selection (unlike `EmailBlast`'s
  `subjectB` test). New `EmailSequenceStep.variantBSubject`/
  `variantBBody`, `setSequenceStepVariant`, a 50/50 coin flip in the
  sequence processor reusing `sendEmail`'s existing `variant` attribution
  param, and a `variantTest` per-variant rollup in
  `getSequenceAnalytics`. See `docs/ARCHITECTURE.md` -> "Lightweight
  sequence step A/B testing" and `docs/CHANGELOG.md` 2026-12-16.
- **Clone a quote** (2026-12-17) - first item under Phase 2 / Quotes-CPQ,
  from a feedback-grounded research pass: HubSpot's own community ideas
  forum has a long-running, still-open request for this. New
  `cloneQuote` copies a quote's name/price book/currency and line items
  (keeping each line item's exact quoted price rather than re-resolving
  it from the catalog) into a new `draft` quote with no carried-over
  approval or signature state. See `docs/ARCHITECTURE.md` -> "Clone a
  quote" and `docs/CHANGELOG.md` 2026-12-17.
- **Auto-expiring quotes** (2026-12-17) - second item under Phase 2 /
  Quotes-CPQ, closing a parity gap found in that part's own audit:
  `expiration_date` was cosmetic only. New `"expired"` quote status, a
  daily `processAllDueQuoteExpirations` sweep, and a live (not just
  daily-ticked) expiration check in both the public accept/decline path
  and the public quote page's renderer. See `docs/ARCHITECTURE.md` ->
  "Auto-expiring quotes" and `docs/CHANGELOG.md` 2026-12-17.
- **Quote PDF export** (2026-12-17) - third item under Phase 2 / Quotes-
  CPQ, closing another parity gap found in that part's own audit: no
  downloadable PDF, only the hosted web page. New `pdfkit`-based
  `generateQuotePdf`, an authenticated download route plus an
  unauthenticated public one. See `docs/ARCHITECTURE.md` -> "Quote PDF
  export" and `docs/CHANGELOG.md` 2026-12-17.
- **Customer-selectable optional line items** (2026-12-17) - fourth and
  final item under Phase 2 / Quotes-CPQ, from HubSpot's own community
  ideas forum: a real, still-open request for buyer-facing optional
  add-on items. New `quote_line_item.is_optional`, an "Include" checkbox
  column on the public quote page, and server-side enforcement that
  actually removes an unchecked optional item (never a required one) on
  accept. This completes Phase 2's Quotes/CPQ part. See
  `docs/ARCHITECTURE.md` -> "Customer-selectable optional line items" and
  `docs/CHANGELOG.md` 2026-12-17.
- **Flexible buffer time & minimum notice on booking pages** (2026-12-18)
  - first item under Phase 2 / Meetings & Calling, from a feedback-
  grounded research pass: HubSpot's own community ideas forum has real,
  still-open complaints about buffer time being capped at 1 hour and not
  independently configurable, and minimum notice being limited to a
  coarse preset list. New `BookingPage.bufferBeforeMinutes`/
  `bufferAfterMinutes`/`minimumNoticeHours`, enforced both when listing
  slots and again at the final booking re-check. See
  `docs/ARCHITECTURE.md` -> "Flexible buffer time & minimum notice on
  booking pages" and `docs/CHANGELOG.md` 2026-12-18.
- **Call recording playback & analytics** (2026-12-18) - second item
  under Phase 2 / Meetings & Calling: G2 reviews of HubSpot's calling
  tool call out recording as valuable where present and note call
  analytics often lives outside the CRM. Recording is now actually
  turned on (it never was before), a new authenticated route proxies the
  audio for an on-page player without ever exposing Twilio credentials
  to the browser, and a new outcome/talk-time/recorded-count breakdown
  is surfaced directly on the Calling page. See `docs/ARCHITECTURE.md`
  -> "Call recording playback & analytics" and `docs/CHANGELOG.md`
  2026-12-18.
- **Inbound call record-pop notification** (2026-12-18) - third item
  under Phase 2 / Meetings & Calling, from a real, open request on
  HubSpot's own Ideas Forum: automatically surface the matched contact
  record when an inbound call comes in. Built on the existing poll-based
  Notification center (no websocket/SSE layer exists in this app) - a
  new app-wide toast, polling every 5s, pops with the matched contact's
  name and a link, or the raw phone number if unmatched. See
  `docs/ARCHITECTURE.md` -> "Inbound call record-pop notification" and
  `docs/CHANGELOG.md` 2026-12-18.
- **Group meeting links** (2026-12-18) - fourth and final item under
  Phase 2 / Meetings & Calling: HubSpot's "team event" booking pages
  put every selected host in the SAME meeting (all must be free),
  unlike rotation's "pick one available host". New
  `BookingPage.isGroupMeeting`, an intersection-based
  `getAvailableSlots` mode (`requireAllHostsFree`), and a new
  `assignGroupHosts` host-assignment path that invites every other host
  on the organizing host's calendar event. This completes Phase 2's
  Meetings & Calling part. See `docs/ARCHITECTURE.md` -> "Group meeting
  links" and `docs/CHANGELOG.md` 2026-12-18.
- **Forecast roll-up by owner** (2026-12-18) - first item under Phase 2
  / Forecasting, from a real HubSpot community-ideas complaint: a rep
  with zero open pipeline simply vanishes from HubSpot's forecast
  report instead of showing a visible "nothing in pipeline" status. New
  `getForecastByOwnerReport` groups the existing weighted-forecast math
  by `owner_id`, scoped to a Team via `TeamMembership`, listing every
  team member explicitly (even at zero pipeline). See
  `docs/ARCHITECTURE.md` -> "Forecast roll-up by owner" and
  `docs/CHANGELOG.md` 2026-12-18.
- **Configurable forecast date field** (2026-12-18) - second item under
  Phase 2 / Forecasting, fixing a limitation HubSpot's own support
  staff confirmed is impossible today: the forecast report can only
  bucket by close date. `getForecastReport` gained `dateProperty?`
  (defaults to `close_date`) so a tenant can forecast against any DATE
  property on Deal. See `docs/ARCHITECTURE.md` -> "Configurable
  forecast date field" and `docs/CHANGELOG.md` 2026-12-18.
- **Forecast reconciliation** (2026-12-18) - third and final item under
  Phase 2 / Forecasting, grounded in a real HubSpot community-ideas
  complaint: HubSpot's stage-probability and category-based forecasts
  can show two disconnected totals for the same pipeline with no way
  to see why. New `getForecastReconciliationReport` puts both numbers
  side by side with the delta between them made explicit. This
  completes Phase 2's Forecasting part and Phase 2 (Sales Hub)
  overall. See `docs/ARCHITECTURE.md` -> "Forecast reconciliation" and
  `docs/CHANGELOG.md` 2026-12-18.

## Phased upgrade roadmap (started 2026-12-15)

Replaces the "launch an Nth fresh gap audit" cadence above. 6 phases, one
HubSpot product area each; parts within a phase are built in order. Per
part: (1) a quick parity check against HubSpot's real current behavior,
(2) a feedback-grounded upgrade pass - live web research (G2, Capterra,
Reddit, HubSpot's own community ideas forum) into real, current
complaints/requests about that specific feature, then 2-4 concrete
improvements grounded in that research, built with the same one-item-at-
a-time discipline (code, tests, docs, commit, push, CI green) as every
prior shipped item. Credential-blocked items (real Stripe/Twilio/ad-
platform credentials, real hosting/domain, SSO/SAML, third-party
marketplace, mobile app) stay excluded regardless of where they'd
otherwise fall.

1. **Core CRM** - Objects & Properties (done - date arithmetic + FILE
   property type, 2026-12-15), Pipelines & Deal Management (done - stage-
   entry restriction, 2026-12-15), Permissions & Data Visibility (done -
   action-level scope, 2026-12-15), Record UI/UX (done - hide empty
   fields toggle, 2026-12-15). *(done)*
2. **Sales Hub** - Sequences & 1:1 Email (done - sequence performance
   dashboard, smart reply detection, meeting-link merge tag, conditional
   open/click branching, and lightweight step A/B testing all shipped,
   2026-12-16), Quotes/CPQ (done - clone a quote, auto-expiring quotes,
   PDF export, and customer-selectable optional line items all shipped,
   2026-12-17), Meetings & Calling (done - flexible buffer time &
   minimum notice, call recording playback & analytics, inbound call
   record-pop notification, and group meeting links all shipped,
   2026-12-18), Forecasting (done - forecast roll-up by owner,
   configurable forecast date field, and forecast reconciliation all
   shipped, 2026-12-18). *(done)*
3. **Marketing Hub (+ CMS)** - Email/Blasts (done - bounce/complaint
   suppression webhook, per-contact send-time personalization, and the
   bounce/complaint-rate health dashboard all shipped, 2026-12-18), Forms
   & Pages (in progress - conditional/dependent form fields and
   honeypot spam protection shipped 2026-12-19; landing page click
   tracking still to come), Workflows & Automation, Lead Scoring &
   Attribution. *(in progress)*
4. **Service Hub** - Tickets/Helpdesk & SLA, Knowledge Base & Portal,
   Conversations & Live Chat, Surveys. *(not started)*
5. **Reporting + Operations Hub** - Reports & Dashboards, Data Quality &
   Dedup, Automation/Webhooks & Custom Code. *(not started)*
6. **Platform/Admin** - Teams & Permissions, Security & Compliance,
   Notifications, Integrations/API Experience. *(not started)*

## Next (in rough priority order)

-1. **HubSpot-parity pass** - ran an explicit audit against HubSpot's
   current feature set (2026-12-03); all 8 real gaps identified from that
   audit have now shipped (see `docs/CHANGELOG.md` 2026-12-03 entries and
   `docs/ARCHITECTURE.md` -> "HubSpot-parity pass: quotes, CMS depth,
   surveys", "Round-robin meeting assignment", "Ad platform integrations
   (scaffolded)" for the TikTok connector, and "Custom theme packaging").
   Two related, separately-queued items were raised by the user after the
   original 8-item audit (not part of it) - both are now done: Slack
   notifications (2026-12-03), Marketplace's first real, non-blocked
   install (see `docs/ARCHITECTURE.md` -> "Slack notifications"), and the
   help desk agent workflow (2026-12-03) - queues, assignment rules,
   canned replies, and a "my open tickets" view on top of the existing
   `ticket` object type (see `docs/ARCHITECTURE.md` -> "Help desk agent
   workflow"). Nothing left pending from this list.

0. **Deploy to the actual Hostinger VPS** - deferred at the user's request in
   favor of finishing more buildable features first (2026-11-20). The local
   build-verification pass proved the Docker images and compose file work;
   the real VPS, domain, and TLS are a separate step whenever this is picked
   back up. See `docs/DEPLOY.md`.
1. **Finish wiring real Stripe credentials** - create a Stripe account (test
   mode), one recurring Price, and the webhook endpoint; supply
   `STRIPE_SECRET_KEY`/`STRIPE_WEBHOOK_SECRET`/`STRIPE_PRICE_ID` so the
   checkout → webhook → `Subscription` round trip can be live-verified with
   real tokens (schema/routes/UI are already built - see
   `docs/ARCHITECTURE.md` -> "Billing").
2. ~~Browser-level visual verification~~ - **unblocked 2026-12-01**. The
   earlier blocker (no `chromium-cli`, a scratch Playwright Chromium
   *download* stalling) turned out to be specific to Playwright trying
   to fetch its own bundled browser - this machine has a real Chrome
   install (`C:\Program Files\Google\Chrome\Application\chrome.exe`)
   that was never tried directly. `puppeteer-core` (no bundled-browser
   download at all) pointed at that executable works cleanly. First real
   use of it immediately found and fixed a genuine, previously-invisible
   bug: every bare `<label>Text<input/></label>` pair across 8
   components (auth screen, booking pages, etc.) rendered with the label
   text cramped against/overlapping the input, because `label` had no
   layout rule and inline default flow just happened to not wrap for
   most label lengths - fixed with one global rule (`label { display:
   flex; flex-direction: column; gap: 0.3rem; }` in `styles.css`),
   verified not to regress the two places that deliberately want a label
   and its control on the same row (`.checkbox-field`, `.button-like-
   label`), both of which already set their own `display` with higher
   specificity. Full before/after screenshot comparison, plus a
   logged-in dashboard/Settings/Booking-pages pass, confirmed the fix
   and found no further regressions. The broader "verify everything
   since 2026-11-26" sweep this item originally asked for is still only
   spot-checked, not exhaustive - revisit with this now-working tool if
   a specific screen is in question.
3. ~~"Last owner" protection~~ - **done 2026-11-30** (see Done above):
   demoting or removing a tenant's sole owner is now a clean 409, not a
   silent lockout. See `docs/ARCHITECTURE.md` -> "Settings & roles".
4. ~~DNS-rebinding-proof SSRF protection~~ - **done 2026-12-01**. The
   webhook-URL safety check (2026-11-27) validated at registration time
   only; a new `lib/safeFetch.ts` re-validates at dispatch time via a
   custom `undici` `Agent` `connect.lookup` that checks the resolved
   address at the exact moment of connecting (not a separate pre-check,
   which would just reopen the same race). Also fixed a second real
   transaction-timeout bug found along the way: `webhookDelivery.ts`'s
   own `fetch()` had no timeout wrapper at all. See
   `docs/ARCHITECTURE.md` -> "Security model".
5. ~~Live chat/conversations inbox~~ - shipped 2026-11-30 (see Done
   above). This numbered slot is intentionally left as a placeholder
   rather than renumbering every item below it (same convention as item 7).
6. ~~Page WYSIWYG editor~~ - **done 2026-11-30** (see Done above): a true
   live preview (`POST /pages/:id/preview`, reusing the exact public
   renderer, no DB write) plus a small fixed set of CSS themes. Still
   block-based, not a drag-drop canvas or rich-text engine - that was a
   deliberate scope call, not an oversight. This numbered slot is left as
   a placeholder rather than renumbering every item below it (same
   convention as items 5/7).
7. ~~Data-quality tooling~~ - shipped 2026-11-27 (see Done above), along
   with import/export. This numbered slot is intentionally left as a
   placeholder rather than renumbering every item below it.
8. ~~Calling/SMS mini-app~~ - **scaffolded to the credential boundary
   2026-12-01, credential model corrected same day**: `placeCall` makes a
   real Twilio API call, the status webhook does real signature
   verification. Originally had each tenant paste their own Twilio
   Account SID/Auth Token - functional but the opposite of "connect
   easily" (direct feedback). Reworked to match every other integration's
   two-layer pattern: ONE master Twilio account (operator-configured
   once) backs every tenant via auto-created Twilio Subaccounts -
   "Enable calling" is now a single button, no form, no Twilio account or
   API keys from the tenant at all. Still needs you to fund one real
   master Twilio account to exercise end to end - that part can't be
   built further without it. See `docs/ARCHITECTURE.md` -> "Calling
   mini-app (scaffolded)". **Real two-leg click-to-call added same day**:
   `placeCall` no longer dials the record's number directly - it rings
   the rep's own phone first (`User.callForwardingNumber`, self-service),
   then bridges to the record's number via real TwiML once the rep
   answers, the same pattern every real calling product uses without a
   browser softphone SDK.
9. **Outlook/Microsoft Graph calendar sync** - a second calendar provider
    alongside Google; would be the trigger for the "second mini-app provider +
    waterfall pattern" item below.
10. **Second mini-app provider + waterfall pattern** - once there's a second
    provider for some capability (e.g. a second email provider, or
    enrichment), build the ColdIQ-style "one tool interface, provider
    fallback underneath" abstraction rather than exposing per-provider tools
    to the AI assistant.
11. **Rebrand pass** when a final name is chosen - see `docs/ARCHITECTURE.md` →
    "Renaming the product" (should be a ~5 minute change).
12. ~~Horizontal scaling of the sequence/webhook/SLA processors~~ -
    **mostly done 2026-12-01**: the sequence processor and webhook
    delivery poller now claim rows with `SELECT ... FOR UPDATE SKIP
    LOCKED` (no job queue needed - reuses the transaction `withTenant`
    already opens), verified safe against real concurrent claims. The
    SLA poller was deliberately left as-is - its own idempotency check
    already prevents a double *action*, just not duplicate scan reads,
    and its candidates are ordinary `CrmRecord` rows where locking would
    risk contending with normal user traffic. A genuine job-queue
    service (Redis/BullMQ or similar) is still the eventual answer if
    this app ever needs true multi-instance work distribution beyond
    "don't double-process the same row," not just correctness under it.
    See `docs/ARCHITECTURE.md` -> "Background processor concurrency
    safety".
13. **Mobile app** - a genuinely separate project/platform choice (native vs.
    React Native vs. PWA), not an incremental addition to this codebase. Not
    scoped at all yet.
14. **App marketplace / third-party developer platform** - deliberately
    deprioritized (2026-11-24, reaffirmed 2026-11-26): this only has value
    once outside developers actually want to build apps for *other* tenants
    to install, which isn't the case yet - distinct from the private-app-
    token integration platform just built, which is about a tenant's own
    tools. Revisit once Nova has real external users or integration
    partners.
15. ~~Timezone negotiation on the public meeting-booking page~~ - **done
    2026-12-01** (visitor side done 2026-11-30). Slots render in
    whatever IANA zone a `?tz=` query param names (auto-detected via a
    progressively-enhancing inline script, with a zero-JS manual
    `<select>` fallback). The host-side half closed 2026-12-01:
    `BookingPage.hostTimezone` anchors the 9:00-17:00 business-hours
    window to the host's own zone via a new `lib/timezoneMath.ts`
    (`wallTimeToUtc`), set from a `<select>` in the booking-pages admin
    UI, backed by `PATCH /booking-pages/:id/timezone`. See
    `docs/ARCHITECTURE.md` -> "Public meeting-booking page".
16. ~~Extend team-based record visibility to reports/rollups/dynamic
    lists~~ - **done 2026-11-30**. `reportsService.ts`,
    `rollupsService.ts`, `listsService.ts`'s dynamic-list filtering, and
    `savedReportsService.ts` all now take a `RecordViewer` and apply the
    same visibility rule as `listRecords`/`getRecord`, live-verified
    end to end. See `docs/ARCHITECTURE.md` -> "Team-based record
    visibility".
17. ~~Customer portal write access~~ - **done 2026-12-01**. A new
    `ticket_reply` object type (auto-backfilled, no manual migration) +
    `portalService.ts`'s `requireOwnTicket` authorization check let a
    customer file a new ticket and reply to their own ticket's thread
    from the portal, writing through the same `createRecord`/
    `createAssociation` as every other path in this app. A contact
    guessing another contact's ticket id gets a 404, not a 403 - same
    "don't confirm existence" reasoning as `RecordNotVisibleError`.
18. ~~Customer portal session as a real cookie, not a query param~~ -
    **done 2026-12-01**. Added `@fastify/cookie`; the portal session now
    travels as an httpOnly, `SameSite=Lax` cookie scoped to
    `/public/portal` instead of a `?session=` query param, so the token
    no longer leaks via browser history or a `Referer` header.
19. **Finish the ad platform / social scheduling integrations**
    (2026-12-01) - scaffolded to the credential boundary (see
    `docs/ARCHITECTURE.md` -> "Ad platform integrations (scaffolded)" /
    "Social media scheduling (scaffolded)"). Needs, in order: (a) you to
    register a developer app with each platform and supply its
    `CLIENT_ID`/`CLIENT_SECRET`, (b) a "pick which ad account/page to
    use" step after the first real OAuth connect (every platform
    requires this, not built yet), (c) the actual campaign-spend/ROI
    sync call and the actual post-publish API call, both of which need a
    real connected account to build correctly against real response
    shapes.
20. **Enterprise SSO/SAML** - explicitly NOT attempted in the 2026-12-01
    gap-closing pass, a deliberate scope call rather than an oversight:
    a correct SAML implementation is genuinely security-sensitive (XML
    signature verification, replay protection) and should lean on a
    trusted library, not hand-rolled crypto, and there is no real
    identity provider (Okta/Azure AD test tenant or similar) in this
    environment to build or verify it against. Lower business value than
    the rest of this list for a CRM at this stage - revisit if/when a
    customer specifically requires it.
21. ~~Real file hosting for sales documents/video~~ - **done 2026-12-01**.
    One generic `POST /uploads` (not a per-feature upload path) stores a
    tenant's file in the platform's own shared S3-compatible bucket
    (`lib/objectStorage.ts`, works with real AWS S3 or R2/B2/Spaces/MinIO),
    isolated by a `tenantId/` key prefix - same "operator holds the
    credential, not each tenant" model as Stripe/Twilio, not a per-tenant
    "bring your own bucket" flow (there's no sane version of that for a
    CRM's own file attachments). Pasting an externally-hosted URL still
    works unchanged - uploading is just a second way to get the same
    `fileUrl`/`embedUrl` these features already accepted. See
    `docs/ARCHITECTURE.md` -> "Real file uploads (object storage)".
22. ~~Workflow custom-code actions~~ - **done 2026-12-01**. Not built
    alongside the webhook action (same day, earlier pass) because a
    naive implementation (`new Function()`/`vm`) would be a real RCE
    hole; built properly once `isolated-vm` (genuine V8 isolates, not
    the deprecated `vm2`) was confirmed to work in this environment. A
    new `run_code` workflow action runs in `lib/sandboxedCodeRunner.ts`:
    fresh isolate per execution, 32MB memory limit, timeout capped to
    100-2000ms, zero injected capabilities beyond a read-only
    `properties` copy (no network/filesystem/`require` at all), result
    must be a flat object of primitives (`__proto__`/`constructor`/
    `prototype` keys stripped, 10,000-char size cap). Live-verified:
    correct computation, infinite loops killed by timeout, zero access
    to `require`/`process`/`fetch`, and a memory-limit overrun surfaces
    its real error message (a disposal-error-masking bug found and
    fixed along the way - see `docs/CHANGELOG.md`).
23. ~~Recurring revenue on Deals (MRR/ARR tracking)~~ - **done
    2026-12-11**. See the shipped-items log above and
    `docs/ARCHITECTURE.md` -> "Recurring revenue / MRR tracking".
24. ~~Primary company + structured association labels~~ - **done
    2026-12-11**. See the shipped-items log above and
    `docs/ARCHITECTURE.md` -> "Primary company / structured association
    labels".
25. ~~Marketing Events (webinar/event registration tracking)~~ - **done
    2026-12-12**. See the shipped-items log above and
    `docs/ARCHITECTURE.md` -> "Marketing Events / webinar registration
    tracking". This closes out every item from the second HubSpot-gap
    audit (rotate-owner, recurring revenue, primary company/association
    labels, marketing events).
26. ~~Bulk actions on list/table views~~ - **done 2026-12-12**. First item
    from a third fresh HubSpot-gap audit. See the shipped-items log above
    and `docs/ARCHITECTURE.md` -> "Bulk actions on list/table views".
27. ~~Workflow date-based/recurring triggers~~ - **done 2026-12-12**.
    Second item from the third audit. See the shipped-items log above and
    `docs/ARCHITECTURE.md` -> "Workflow date-based/recurring triggers".
28. ~~Conversations inbox routing/assignment rules~~ - **done
    2026-12-12**. Third item from the third audit. See the shipped-items
    log above and `docs/ARCHITECTURE.md` -> "Conversations inbox
    routing/assignment rules".
29. ~~@mentions in notes~~ - **done 2026-12-12**. Fourth item from the
    third audit. See the shipped-items log above and
    `docs/ARCHITECTURE.md` -> "@mentions in notes".
30. ~~NPS-specific survey scoring~~ - **false positive, already done**.
    Fifth item from the third audit, but checking `surveysService.ts`
    found this was already shipped on 2026-12-03 (`"nps"` question type
    with promoter/passive/detractor buckets and an NPS score, plus a
    CSAT score on rating questions) - see `docs/CHANGELOG.md` 2026-11-30
    "Surveys" and the follow-up NPS/CSAT entry on 2026-12-03. No code
    change needed; this closes out every item from the third
    HubSpot-gap audit (bulk actions, date triggers, conversation
    routing, @mentions, NPS scoring).
31. ~~Recycle bin / restore deleted records~~ - **done 2026-12-12**.
    First item from a fourth fresh HubSpot-gap audit. See the
    shipped-items log above and `docs/ARCHITECTURE.md` -> "Recycle bin /
    restore deleted records".
32. ~~Quote line-item discounts & tax~~ - **done 2026-12-12**. Second
    item from the fourth audit. See the shipped-items log above and
    `docs/ARCHITECTURE.md` -> "Quote line-item discounts & tax".
33. ~~Granular email subscription types / preference center~~ - **done
    2026-12-12**. Third item from the fourth audit. See the shipped-items
    log above and `docs/ARCHITECTURE.md` -> "Granular email subscription
    types / preference center".
34. ~~Real-time duplicate warning at record creation~~ - **done
    2026-12-12**. Fourth and final item from the fourth audit - this
    closes out every item from the fourth HubSpot-gap audit (recycle bin,
    quote discounts/tax, subscription types, real-time duplicate
    warning). See the shipped-items log above and
    `docs/ARCHITECTURE.md` -> "Real-time duplicate warning at record
    creation".
35. ~~Exclude list support for email blasts~~ - **done 2026-12-12**.
    First item from a fifth fresh HubSpot-gap audit. See the
    shipped-items log above and `docs/ARCHITECTURE.md` -> "Exclude list
    support for email blasts".
36. ~~Required properties per pipeline stage (stage-gating)~~ - **done
    2026-12-14**. Second item from the fifth HubSpot-gap audit. See the
    shipped-items log above and `docs/ARCHITECTURE.md` -> "Required
    properties per pipeline stage (stage-gating)".
37. ~~Line items directly on Deals (not just inside Quotes)~~ - **done
    2026-12-14**. Third item from the fifth HubSpot-gap audit. See the
    shipped-items log above and `docs/ARCHITECTURE.md` -> "Line items
    directly on Deals".
38. ~~Calls-to-action (CTA) tool~~ - **done 2026-12-14**. Fourth item from
    the fifth HubSpot-gap audit. See the shipped-items log above and
    `docs/ARCHITECTURE.md` -> "Calls-to-action (CTA) tool".
39. ~~Pop-up / slide-in lead-capture forms with display rules~~ - **done
    2026-12-14**. Fifth and final item from the fifth audit - this closes
    out every item from the fifth HubSpot-gap audit (exclude list support
    for email blasts, required properties per pipeline stage, line items
    directly on Deals, the CTA tool, and pop-up/slide-in lead-capture
    forms). See the shipped-items log above and `docs/ARCHITECTURE.md` ->
    "Pop-up/slide-in lead-capture forms with display rules".
40. ~~Workflow performance/enrollment analytics~~ - **done 2026-12-14**.
    First item from a sixth fresh HubSpot-gap audit (workflow performance
    analytics, scheduled report/dashboard email digests, quote/CPQ
    approvals, territory-based record routing, parent-record timeline
    roll-up). See the shipped-items log above and
    `docs/ARCHITECTURE.md` -> "Workflow performance/enrollment
    analytics".
41. ~~Scheduled report/dashboard email digest~~ - **done 2026-12-14**.
    Second item from the sixth HubSpot-gap audit. See the shipped-items
    log above and `docs/ARCHITECTURE.md` -> "Scheduled report/dashboard
    email digest".
42. ~~Quote/CPQ approval process~~ - **done 2026-12-14**. Third item from
    the sixth HubSpot-gap audit. See the shipped-items log above and
    `docs/ARCHITECTURE.md` -> "Quote/CPQ approval process".
43. ~~Territory-based record routing~~ - **done 2026-12-14**. Fourth item
    from the sixth HubSpot-gap audit. See the shipped-items log above and
    `docs/ARCHITECTURE.md` -> "Territory-based record routing".
44. ~~Parent-record timeline roll-up~~ - **done 2026-12-14**. Fifth and
    final item from the sixth HubSpot-gap audit. See the shipped-items
    log above and `docs/ARCHITECTURE.md` -> "Parent-record timeline
    roll-up".
45. ~~Scheduled page publishing~~ - **done 2026-12-15**. First item from
    a seventh fresh HubSpot-gap audit. See the shipped-items log above
    and `docs/ARCHITECTURE.md` -> "Scheduled page publishing".
46. ~~Per-user email signature~~ - **done 2026-12-15**. Second item from
    the seventh gap audit, completed as in-flight work ahead of the new
    "Phased upgrade roadmap" (see above) which replaces further
    ad-hoc gap-audit cycles going forward. See the shipped-items log
    above and `docs/ARCHITECTURE.md` -> "Per-user email signature".
47. ~~Calculation-property date arithmetic~~ - **done 2026-12-15**. First
    item under the "Phased upgrade roadmap" (Phase 1 / Objects &
    Properties). See the shipped-items log above and
    `docs/ARCHITECTURE.md` -> "Calculation-property date arithmetic".
48. ~~FILE custom property type~~ - **done 2026-12-15**. Second item
    under the "Phased upgrade roadmap" (Phase 1 / Objects & Properties).
    See the shipped-items log above and `docs/ARCHITECTURE.md` -> "FILE
    custom property type".
