# Architecture

## What this is

A CRM platform intended to match HubSpot's functional breadth (contacts, companies,
deals, pipelines, custom objects, email sequences, meetings, workflow automation,
reporting) for real production use - not a demo - with two deliberate differentiators:

1. **An agentic AI assistant** that can actually create and modify data (a property,
   a workflow, a record, an association) from a plain-language instruction, by calling
   the same internal service layer a human action in the UI calls - not a chatbot that
   only explains how to do something.
2. **Mini-app integrations**: each connected app (email, calendar, Slack, etc.) is
   built as an independently usable module, not just a one-way data sync into the CRM.

## Why this project exists

Growlyze validated and was contracted to implement a HubSpot CRM build for a client
(via Upwork). The client cancelled mid-engagement because their own in-house,
AI-assisted build caught up fast enough to finish it themselves. That's the direct
motivation for this project: package that capability as a product instead of billing
hours for bespoke HubSpot implementations. Concrete HubSpot gaps and a feature
checklist from that engagement (see "Differentiators" and "Core data model" below)
carried directly into this design.

## Renaming the product

"Nova" is a temporary codename. Rebranding later requires touching exactly one file:
`packages/config/src/index.ts` (and the `APP_NAME` env var). The only hardcoded
exception is the `<title>` in `apps/web/index.html`, which is static HTML and needs a
one-line edit at rename time. No other file should ever hardcode the product name -
always import `brand.name` from `@nova/config`. The internal package scope (`@nova/*`)
is a dev-only identifier and does not need to change even after rebranding, the same
way most products keep an internal codename in their repo long after shipping under a
different public name.

## Stack, and why it's not a copy of HubSpot's

HubSpot's own stack (per their engineering/careers pages): Java/Scala backend,
React + TypeScript frontend, MySQL + HBase + ElasticSearch + Kafka, AWS + Kubernetes,
~hundreds of services across 24+ teams. That architecture is the result of 15+ years
of growth at a scale we don't have yet - copying it on day one means paying
Java-monolith-and-microservice-sprawl complexity costs before we have the problems
that justify them.

What we're using instead, and why:

| Layer | Choice | Reasoning |
|---|---|---|
| Backend | TypeScript / Node.js, modular monolith (Fastify) | One language across backend, frontend, and the AI tool layer; shares types; matches the AI-SDK ecosystem we need for tool-calling. |
| Frontend | React + TypeScript | Same reasoning as HubSpot here - it's genuinely the right tool for data-dense enterprise UI. |
| Database | PostgreSQL (+ pgvector), not MySQL+HBase | JSONB gives flexible custom properties without per-field migrations; native row-level security gives us DB-enforced multi-tenant isolation; pgvector keeps future semantic search/AI grounding in the same database as the structured CRM data instead of a bolted-on separate vector store. |
| Events/automation | Started as a direct DB write path; will move to a queue once volume demands it | Avoids operating Kafka-scale infra before we have Kafka-scale volume. |
| AI integration | Anthropic Claude, tool-calling via the official `@anthropic-ai/sdk`, against the exact same service functions the REST routes call | This is the core safety property: the AI assistant has no separate, looser write path than a human user does. |

## Core data model: generic objects, not hardcoded tables

Contacts, companies, deals, meetings, and tickets are **not** separate database tables. They're rows in
`ObjectTypeDefinition` (seeded per tenant, `isSystem: true` so they can't be deleted),
with their fields defined in `PropertyDefinition` and their data stored as JSONB on a
single generic `CrmRecord` table. This mirrors how HubSpot itself models custom
objects, and means "contact", "deal", "ticket", and any future custom object (a
"project", a "subscription") are handled by identical code paths - there is no special case to
duplicate when a tenant adds a custom object.

See `packages/db/prisma/schema.prisma` for the full model (associations, pipelines,
workflow scaffolding, audit log).

**Tasks** (2026-11-27) are the clearest proof of this: a `task` object type
(subject/type/status/priority/due date/assigned to) added to
`seedDefaults.ts`'s `OBJECT_TYPE_DEFS` list, same as Campaign before it -
no new table, no new routes, no new frontend component. It gets the
Object Workspace, associations, workflows, rollups, lists, and AI tools
for free, same as every other object type.

**`FieldType.USER`** (also 2026-11-27, introduced for Task's "assigned to")
is the first property type that references a platform user rather than
free text. It stores a plain `User.id` string - no dedicated relation
column, since property values live inside `CrmRecord.properties`' JSON
blob, same convention as `CrmRecord.createdBy`/`AuditLog.actorId`.
`ObjectWorkspace.tsx` resolves it to a `<select>` of the tenant's users
(via the existing `GET /users`, fetched lazily only when an object type
actually has a USER property) both for editing and for display. Any
object type can use it going forward - e.g. a future "deal owner" property
needs no new field-type work, just adding one property definition.

## Security model

- **Row-level security at the database layer, not just application convention.**
  Every tenant-scoped table has a Postgres RLS policy (`packages/db/sql/enable-rls.sql`)
  keyed on `app.tenant_id`, which `packages/db/src/client.ts`'s `withTenant()` sets at
  the start of every transaction. Even if a service function forgets a `WHERE tenantId
  = ...` clause, the database itself refuses to return or write another tenant's rows.
  **This SQL file must be run once by hand after the first migration** - Prisma's
  schema language can't express RLS policies, so they live outside the schema.
- **The running app connects as a separate, privilege-restricted role - never the
  migration owner.** Postgres superusers (and any role with `BYPASSRLS`) ignore row
  security unconditionally, even on a table with `FORCE ROW LEVEL SECURITY` set - this
  isn't a gap `enable-rls.sql` can close by itself. The role a Docker Postgres image
  creates from `POSTGRES_USER` is a superuser, so it must be reserved for migrations
  only. `packages/db/sql/create-app-role.sql` creates a second role (`nova_app`,
  `NOSUPERUSER NOBYPASSRLS`) with only the DML privileges the app needs; the running
  API, the email-sequence processor, and the test suite all connect through
  `APP_DATABASE_URL` (that role), never `DATABASE_URL` (the migration owner) -
  enforced by `packages/db/src/client.ts` throwing at startup if `APP_DATABASE_URL`
  is unset, rather than silently falling back to the superuser connection. This was
  found by the cross-tenant RLS integration test failing the first time this stack
  ran against a real database - see `docs/CHANGELOG.md` 2026-11-20.
- **Every mutation is audited** (`AuditLog`), human or AI-initiated, in the same
  database transaction as the mutation itself - so an audit entry can never be
  dropped independently of the write it describes.
- **Passwords** are hashed with bcrypt (12 rounds); sessions are signed JWTs
  (`JWT_SECRET`, 7-day expiry). No plaintext credentials are ever stored or logged.
- **Role/capability checks re-read the database, never the JWT's role claim.**
  A JWT's `role` is a snapshot from login time; trusting it in
  `requireCapability()` (`apps/api/src/lib/roles.ts`) would mean a demotion doesn't take effect
  until the demoted user's existing token expires (up to 7 days) - found and
  fixed live while verifying the Settings feature, see `docs/CHANGELOG.md`
  2026-11-26.
- **Three narrow, deliberate exceptions to "every tenant-scoped table has
  RLS"**, all SECURITY DEFINER Postgres functions
  (`packages/db/sql/bearer-lookup-functions.sql`): resolving an API token,
  an incoming-webhook token, or a login email to its tenant is a
  chicken-and-egg problem under RLS (you can't set `app.tenant_id` before
  you know which tenant the credential belongs to). Each function executes
  with its owner's (superuser) privileges internally. The API-token and
  webhook-token functions are only ever called with an exact, unguessable,
  already-possessed secret - there is no enumeration path, and the
  restricted `nova_app` role still cannot read `ApiToken` or
  `IncomingWebhookEndpoint` by any other means. See "Integration platform"
  below. `lookup_user_by_email` (added 2026-12-10) is the same pattern for
  `POST /auth/login`: it returns only `id`/`tenantId`/`passwordHash`/`role`
  for the oldest account matching an email (email is unique per-tenant, not
  globally, so more than one tenant's user can share one), and every row it
  can return is still gated by the caller needing the matching bcrypt
  password - this closed a severe pre-existing bug where login rejected
  every correct email/password pair unconditionally, because the plain
  `prisma.user.findFirst` lookup ran with no tenant context and `User`'s RLS
  policy silently matched zero rows. Undetected until now because every
  prior verification pass signed up fresh or reused an already-issued
  bearer token rather than exercising a returning user's login - see
  `docs/CHANGELOG.md` 2026-12-10.
- **CORS is allowlisted, not `origin: true`.** The frontend is always
  same-origin through the Vite dev proxy / prod nginx and never needs
  cross-origin access; `origin: true` (reflecting any requesting origin)
  existed only as an unused-by-anything permissive default. Replaced with
  an allowlist of `brand.url` plus an optional `CORS_ALLOWED_ORIGINS` env
  var (for a tenant calling the API from their own site's browser-side JS
  with a private app token) - a disallowed origin gets a hard 403, not
  just a missing CORS header, since Bearer-token auth means a browser
  still *sends* a simple request regardless of CORS (only the
  *response-reading* is normally blocked), so merely omitting the header
  wouldn't stop a blind write from taking effect if an attacker page ever
  held a leaked token.
- **Rate limiting** (`@fastify/rate-limit`): a 200/minute-per-IP global
  default, tightened per-route on the three that matter most -
  `POST /auth/login` (5/minute, anti-brute-force), `POST /auth/signup`
  (5/hour, anti spam-tenant-creation), and `POST /inbound/:token` (30/
  minute - the one unauthenticated, write-capable route, where a leaked
  URL shouldn't mean unlimited record creation). Requires `trustProxy: true`
  on the Fastify instance *and* nginx forwarding `X-Forwarded-For` (not
  just `X-Real-IP`, which Fastify's `trustProxy` doesn't read) - without
  both, every request behind prod nginx would share one IP-keyed bucket.
  **Found and fixed a real bug live-testing this**: the existing catch-all
  error handler only mapped specific custom error *classes* to HTTP
  statuses and hardcoded 500 for everything else, so a 429 from
  `@fastify/rate-limit` (which throws a plain `Error` with `statusCode: 429`
  set, not a custom class) was silently flattened to a 500. Fixed by
  having the fallback branch honor any already-set `error.statusCode` in
  the 4xx range before defaulting to 500 - this also fixed the same
  flattening for the CORS-rejection error below and any other
  Fastify-ecosystem error with its own status code.
- **SSRF protection on outgoing webhooks, including DNS rebinding**
  (`apps/api/src/lib/urlSafety.ts`, `apps/api/src/lib/safeFetch.ts`):
  `webhookDelivery.ts` and `workflowEngine.ts`'s `call_webhook` action
  both dispatch to a URL the tenant supplied - with no validation, a
  tenant could register `http://169.254.169.254/latest/meta-data/`
  (cloud metadata) or an internal `10.x`/`172.16-31.x`/`192.168.x`/
  `localhost` address (IPv4 or IPv6; `isPrivateAddress` in
  `urlSafety.ts` covers both families) and the server would fetch it
  from inside its own network. Two layers, not one:
  - `assertPublicHttpUrl` rejects non-http(s) schemes and those address
    ranges at *creation* time (`POST /webhook-subscriptions`, adding a
    `call_webhook` action) - fast, synchronous, no DNS lookup, so it's
    immediate feedback on an obviously bad URL.
  - `safeFetch` (added 2026-12-01, closing the gap this section used to
    document as a known limitation) re-validates at *dispatch* time,
    which a creation-time check alone can never catch: a DNS-rebinding
    attack points a hostname at a public IP when it's registered and a
    private one later, so the two checks happen at different moments
    against different DNS answers. `safeFetch` is a drop-in for `fetch()`
    built on `undici`'s `Agent` with a custom `connect.lookup` - the
    resolved address is validated **inside the same lookup the TCP
    connection itself uses**, not in a separate resolution beforehand,
    which is what actually closes the gap (a separate pre-check would
    just reopen the identical race). Every real dispatch site
    (`webhookDelivery.ts`, `workflowEngine.ts`'s `call_webhook`) uses
    `safeFetch`, never a bare `fetch()`.
  - **A second real transaction-timeout bug found applying this**:
    `webhookDelivery.ts`'s own `fetch()` call - inside the same
    `withTenant` transaction as the delivery-queue claim - had no
    timeout wrapper at all, the identical exposure already found and
    fixed for `call_webhook` (see the CHANGELOG entry for that date).
    `safeFetch` carries its own 3s `AbortController` timeout, so
    switching to it fixed this second instance for free.
  - Live-verified: a hostname that resolves privately (`localhost` ->
    `127.0.0.1`/`::1`) is rejected with a clear message at the exact
    dispatch call (unwrapped from undici's generic "fetch failed"
    wrapper via `.cause`), a real public URL still round-trips
    end-to-end through the same `Agent`, and a full workflow run
    (contact created -> `call_webhook` -> a real external endpoint)
    completes successfully through `safeFetch` without blocking the
    triggering transaction.

## Two concrete HubSpot gaps this is built to close

1. **Retrofittable property uniqueness.** HubSpot only lets you mark a property
   "unique" at creation time. Here, `enablePropertyUniqueness()`
   (`apps/api/src/modules/properties/propertiesService.ts`) can turn uniqueness on for
   an *existing* property at any time: it backfills a shadow table
   (`PropertyUniqueValue`, keyed by a hash of the value) from current data, and - if
   two existing records already collide - rejects the whole operation and reports
   exactly which values conflict, instead of silently corrupting data.
2. **Scoped automation, never implicit "all associated records".** HubSpot's
   deal-won → lifecycle-stage automation applies to every associated contact by
   default, with the opt-out setting buried in Settings. Here, every
   `WorkflowAction` carries a required `scopeConfig` naming exactly which association
   label and record(s) it targets, and every `Association` is created under an
   explicit label with a cardinality enforced by `AssociationDefinition`
   (`apps/api/src/modules/associations/associationsService.ts`) - there is no
   "apply to everything associated" code path to accidentally hit.

## What FoxReach and ColdIQ tell us about the integration/mini-app layer

Neither is a CRM, so neither is a model for the core - but each informs the
integration architecture. (Corrected from an earlier pass of this doc, which
described ColdIQ from stale third-party sources rather than its live product -
see `docs/CHANGELOG.md` 2026-11-19 if comparing against an older copy.)

- **FoxReach** bundles several single-purpose tools (email warmup, sequencing,
  multi-inbox rotation, a unified inbox) behind one dashboard, while each piece stays
  usable on its own, and exposes its own feature set as an MCP server + REST API.
  That's the shape mini-apps here follow: `apps/api/src/modules/email/` is usable
  standalone (`POST /email/send`) and also plugs into the workflow engine
  (`send_email` action) - the same module, two entry points, no separate "AI version"
  of the capability.
- **ColdIQ**'s actual product (coldiq.com) is a self-serve data platform: its own
  700M+ record database plus **"waterfall routing"** across 40+ external providers -
  each lookup tries ColdIQ's own data first, then the best-performing provider for
  that field, falling back through the rest, all behind one API/MCP server. The
  lesson for us: when a second provider exists for the same capability (a second
  email provider, an enrichment source), expose **one tool interface with provider
  fallback underneath**, not a separate tool per provider. Not needed yet with a
  single SMTP provider - revisit when a second one is added (see `docs/ROADMAP.md`).

## Calendar mini-app (Google Calendar OAuth)

The first mini-app that needs a *user-level* external OAuth connection rather
than one tenant-wide credential (unlike SMTP, which is one set of credentials
for the whole tenant). `apps/api/src/modules/calendar/`:

- **Per-user, not per-tenant.** `CalendarConnection` is unique on
  `(tenantId, userId, provider)` - each human connects their own Google
  account, since a calendar belongs to a person, not a company. The AI
  assistant's calendar tools act on the logged-in session's own `userId`.
- **The OAuth callback is unauthenticated by necessity** - Google redirects
  the user's raw browser back to the API with no bearer token. Identity and
  CSRF protection both come from a short-lived (10 min), purpose-tagged JWT
  passed as the `state` param (`calendarService.ts` ->
  `createConnectState`/`verifyConnectState`), signed with the same
  `JWT_SECRET` as real sessions but with a `purpose` claim so it can never be
  mistaken for one. The callback path is listed explicitly in
  `plugins/auth.ts`'s `PUBLIC_ROUTES` - same pattern as the public landing
  page prefix, different reason (identity-via-signed-param vs.
  genuinely-public content).
- **Same redirect URI in dev and prod**: `${APP_URL}/api/integrations/google-calendar/callback`,
  since both Vite's dev proxy and nginx's prod config forward `/api/*` to this
  server's root - one value to paste into the Google Cloud Console, not two.
- **Tokens are encrypted at rest** (`apps/api/src/lib/crypto.ts`, AES-256-GCM,
  keyed by `ENCRYPTION_KEY`) - a leaked refresh token is standing access to
  someone's real calendar, unlike most of this app's other stored data.
- **Access tokens refresh on demand**, not on a schedule: every call to
  `getValidAccessToken` checks `expiresAt` (60s buffer) and refreshes +
  persists before use, so there's no separate background refresh job to keep
  correct.
- Scope is deliberately the narrow `calendar.events` (read/write events only),
  not the full `calendar` scope - least privilege, since event
  create/check-availability is all this integration does.

This is also the template for the **next** OAuth-based mini-app (calling/SMS,
see `docs/ROADMAP.md`) and for eventually building the "one tool interface,
provider fallback underneath" pattern once a second calendar provider
(Outlook/Microsoft Graph) is added - see the ColdIQ section above.

## Ad platform integrations (scaffolded)

Google Ads, Facebook Ads, and LinkedIn Ads (added 2026-12-01), structurally
complete but deliberately stopped at the credential boundary, same posture
as Calendar/Stripe before their first real account connected: **this
project has no registered developer app with any of the three platforms**,
so there's nothing further to build without the user going and creating
one. What exists:

- `lib/externalOAuth.ts` - a generic OAuth2 connect flow (signed `state`,
  code exchange, `assertConfigured`) shared by all six ad/social
  providers, rather than six near-duplicate copies of
  `calendarService.ts`'s pattern. Every provider's `authUrl`/`tokenUrl`
  (`modules/ads/adProviders.ts`) is the platform's real, public,
  documented OAuth endpoint - not a placeholder - the only missing piece
  is each platform's `CLIENT_ID`/`CLIENT_SECRET`.
- `AdAccountConnection` (unique per tenant+platform, encrypted tokens at
  rest, same as `CalendarConnection`) - one connection per platform per
  tenant, not per-user, since an ad account belongs to the business.
- `assertConfigured` throws a clean, named `ExternalProviderNotConfiguredError`
  (mapped to **412**, same tier as `CalendarNotConnectedError`) the
  instant a connect attempt is made with no `CLIENT_ID` set - never
  reaches a real token endpoint with empty credentials.
- **What's explicitly not built**: picking *which* ad account to sync
  once connected (every platform requires this as a separate step after
  OAuth) and the actual campaign-spend/ROI sync call itself
  (`syncAdCampaignData` throws a clear, named error explaining exactly
  that). Both need a real connected account to build against correctly.

Live-verified the entire boundary that's actually testable without real
credentials: connection list starts empty, a connect attempt returns a
clean 412 naming exactly which env vars are missing (not a crash or an
opaque 500).

**TikTok Ads (added 2026-12-03) deliberately does NOT go through
`lib/externalOAuth.ts`/`modules/ads/adProviders.ts` at all.** That generic
flow hardcodes standard OAuth2 wire format - `client_id`/`code` query
params, a form-urlencoded token POST, and a flat `{access_token: ...}`
JSON response. TikTok's Marketing API OAuth uses none of that: the
authorize URL takes `app_id` (TikTok's own term for its client id) and no
`scope`/`response_type`, the redirect back carries the code as `auth_code`
rather than `code`, the token exchange is a JSON POST body shaped
`{app_id, secret, auth_code}`, and the response wraps the real payload
under `.data` (`{code, message, data: {access_token, advertiser_ids}}`).
Reusing the generic helpers unchanged would have produced something that
compiles and looks identical to the other three connectors but is
actually broken the instant it hits a real TikTok endpoint - sending
`client_id=` where TikTok expects `app_id=`, and failing to find
`access_token` at the top level of the response. `modules/ads/
tiktokAdsOAuth.ts` is a small, dedicated implementation of the same
signed-state-JWT + encrypted-token-storage pattern, correct for TikTok's
actual wire format; `adAccountsService.ts`'s `getAdAuthUrl`/
`handleAdOAuthCallback` branch on `platform === "TIKTOK_ADS"` to use it
instead of the generic path, and `publicAdCallbackRoutes.ts` registers
TikTok's callback route separately (reading `auth_code`, not `code`) since
forcing it through the one-route-per-`AD_PROVIDERS`-entry loop would have
meant either breaking that loop's assumption for the other three or
silently reading the wrong query param for TikTok. Everything else
(`AdAccountConnection` storage, the connect/disconnect/sync routes, the
412-on-unconfigured contract) is identical across all four platforms -
only the OAuth wire format itself needed special-casing. TikTok Marketing
API access tokens are also long-lived with no refresh-token/expiry in the
same sense as the other three, so `expiresAt`/`refreshTokenEnc` are simply
left unset for this provider - the existing nullable columns already
accommodate that.

## QuickBooks accounting connector (scaffolded)

Same scaffold posture as the ad platforms above, for QuickBooks (Intuit)
invoicing (added 2026-12-04) - structurally complete OAuth2 connect/
disconnect/status, stopped at the credential boundary since this project
has no registered Intuit developer app. One `QuickBooksConnection` per
tenant (not per-platform like the ad connectors, since QuickBooks is a
single-company-at-a-time integration).

**Why this gets its own OAuth module instead of reusing
`lib/externalOAuth.ts`** (same reasoning as TikTok Ads above, different
specifics): Intuit's token endpoint authenticates with an HTTP Basic Auth
header (`base64(client_id:client_secret)`) rather than form-body
credentials, and the OAuth callback redirect carries an extra `realmId`
query param - the QuickBooks company ID, required for every subsequent
QuickBooks API call and obtainable no other way. The generic flow has
nowhere to put that third value. `modules/accounting/quickBooksOAuth.ts` is
a small, dedicated implementation (own signed-state-JWT pair, own
`parseQuickBooksTokenResponse` kept separate from the network call so it's
unit-testable without mocking `fetch`), and
`publicQuickBooksCallbackRoutes.ts` captures `realmId` straight off the
callback query string into `handleQuickBooksCallback`.

**What's explicitly not built**: the actual Invoice-creation API call
(`pushQuoteToQuickBooks` throws a clear, named error explaining exactly
that) - pushing an accepted Quote to QuickBooks as an Invoice needs a real,
live QuickBooks sandbox company to build and test the request shape
against, same "honest scaffold, not a silent no-op" posture as
`syncAdCampaignData`.

## Automation platforms guide (Zapier/Make/n8n)

Closes the "connect Zapier, Make.com, n8n natively" request (added
2026-12-04) - but unlike QuickBooks/the ad platforms above, this is
**not** an OAuth scaffold, because there is nothing to scaffold: getting
Nova actually *listed* in any of those three platforms' app directories
requires an external, non-code developer-partner submission to each
platform individually - outside what this codebase can do for itself, and
not attempted here. What closes the gap instead is that this app's REST
API, Private app tokens (`apiTokens` module), Outgoing webhooks
(`webhookSubscriptionsService.ts`), and Incoming webhooks
(`incomingWebhooksService.ts`) already give Zapier's "Webhooks by Zapier",
Make's "Webhooks"/"HTTP" modules, and n8n's "Webhook"/"HTTP Request" nodes
everything they need to integrate today - that plumbing was just buried
as bare CRUD panels in `IntegrationsSettings.tsx` with no guidance on how
to actually wire it up to any of the three.

`apps/web/src/AutomationPlatforms.tsx` is a documentation/quick-start
page, not new backend capability: one section per platform, each showing
the real webhook delivery payload shape (`{eventType, payload: {objectType,
recordId, before, after}}`, taken straight from `webhookDelivery.ts`'s
actual signed request body) for the "trigger from Nova" direction, and a
real `curl` example against `POST /api/records/:objectTypeName` built
from the tenant's actual `contact` object type properties (via
`useObjectTypes()`, not a guessed/hardcoded shape) for the "write into
Nova" direction, plus the simpler no-auth incoming-webhook path for
basic record creation. Linked from the Marketplace's "Connect without
code" section and from the main nav (Tools group).

## Connected apps (Settings) vs Marketplace

Added 2026-12-04, matching HubSpot's own real split rather than
inventing a new pattern: HubSpot keeps its public App Marketplace
(browse, discover, connect something new) separate from Settings ->
Integrations -> Connected apps (manage everything you've already
connected, in one consolidated list). This app had only the former
(`apps/web/src/Marketplace.tsx`) - there was no single place to see
"what's connected right now" across every category without scrolling
the whole marketplace grid.

`apps/web/src/ConnectedApps.tsx`, mounted as a new tab in
`Settings.tsx`, is that consolidated view: one table, grouped by the
same categories Marketplace already uses (Calendar & scheduling,
Advertising, Social media, Communication, Accounting), each row backed
by the same status/disconnect API calls its Marketplace card already
uses (`getCalendarStatus`/`disconnectCalendar`, `listAdConnections`/
`disconnectAdAccount`, `listSocialConnections`/`disconnectSocialAccount`,
`getSlackStatus`/`disconnectSlack`, `getQuickBooksStatus`/
`disconnectQuickBooks`) - no new backend route, no second source of
truth for connection state. Disconnecting from either page updates the
same underlying row, so the two views can never drift out of sync with
each other.

Marketplace's own "Connected apps" heading was renamed to "Featured"
(it was always a curated subset - Calendar/Slack/QuickBooks - not the
full picture) with a banner pointing to the new Settings tab for anyone
looking for the complete list.

## Social media scheduling (scaffolded)

Same scaffold posture as ad platforms above, for Facebook/LinkedIn/X post
scheduling - reuses the exact same `lib/externalOAuth.ts` connect flow
(`SocialAccountConnection`, `modules/social/socialProviders.ts`).
`SocialPost` (DRAFT -> SCHEDULED -> POSTED/FAILED) is a real, usable
scheduling queue even before any account is connected - what's missing is
only the final "actually call the platform's publish API" step
(`publishToPlatform` in `socialPostsService.ts`), isolated as its own
function specifically so the boundary is one clear line, not scattered
through the poller.

## Slack notifications

Unlike the ad platform and social scaffolds above, Slack notifications are a
real, complete integration with nothing blocked on external credentials.
That's because Slack Incoming Webhooks don't need a registered OAuth app at
all - a tenant creates the webhook from their own Slack workspace's "Incoming
Webhooks" settings and pastes the resulting `https://hooks.slack.com/...` URL
into Nova. There's no client ID/secret pair for us to own, and therefore
nothing for us to be waiting on.

`modules/slack/slackIntegrationService.ts` stores that URL encrypted at rest
(`SlackIntegration`, the same `tenantId @unique` singleton shape as
`TwilioConnection`), via the existing `crypto.ts` `encryptSecret`/
`decryptSecret` pair. `assertSlackWebhookUrl` layers a Slack-specific check on
top of the general `assertPublicHttpUrl` SSRF guard: it requires the
hostname to be exactly `hooks.slack.com`, so a tenant can't point this at an
arbitrary internal URL under the guise of "my Slack webhook." Posting the
actual message goes through `safeFetch`, same as every other outbound-URL
feature, for the DNS-rebinding-safe dispatch-time check.

Rather than hardcoding Slack calls at specific trigger points (new deal, new
ticket, etc.), it's wired in as a Workflow action
(`send_slack_message` in `workflowEngine.ts`'s `runAction`). Nova's workflow
engine already fires on generic triggers like `property_changed` across every
object type, so a Slack notification for "deal stage changed" or "high-value
ticket created" is just a tenant adding an action to an existing workflow and
writing a `{{property}}` template - no new trigger types or special-cased
code paths needed, and it composes with the conditions/scoping tenants
already use for email and task-creation actions.

Gmail and Microsoft 365 remain "Coming soon" placeholders on the Marketplace
page - those genuinely do need a registered OAuth app and real client
credentials, unlike Slack.

The poller (`processAllDueSocialPosts`, same `setInterval` + `SELECT ...
FOR UPDATE SKIP LOCKED` pattern as the email sequence/webhook pollers -
see "Background processor concurrency safety" above, built in from the
start here rather than retrofitted) produces two distinct, honest
failure modes depending on how far a post actually got:

1. No connection for that platform -> `FAILED`, `"<platform> is not
   connected for this tenant"`.
2. A real connection exists but `publishToPlatform` isn't built yet ->
   `FAILED`, `"<platform> publishing is not implemented yet..."`.

Live-verified both paths distinctly: a scheduled post with no connection
came back `FAILED` with the first message; a second post, with a
(test-inserted) connection present, came back `FAILED` with the second,
different message - proving the poller genuinely progresses through both
real stages rather than failing the same way regardless of state.

## Calling mini-app (scaffolded)

Twilio, following HubSpot's own Calling Extensions SDK shape (the
provider does the actual calling; this CRM owns the activity log) per
`docs/ROADMAP.md` item 8.

**Credential model corrected 2026-12-01** (direct follow-up feedback:
calling should "connect easily... no need to API", matching how HubSpot
itself requires zero setup from an end customer). The original design had
each tenant paste in their own Twilio Account SID/Auth Token/From Number
- functional, but the opposite of "just click Connect": it required the
tenant to go create a Twilio account, find those values in Twilio's
console, and understand what they even are. Every *other* scaffolded
integration (Calendar, Ads, Social) already uses the correct two-layer
SaaS pattern - one platform-level app registration, N tenants self-serve
connect - so Calling was the one inconsistent piece, not a reasonable
exception: Twilio just doesn't use OAuth the way those do, which is what
motivated the original "paste credentials" design, but that conflated
"no OAuth exists" with "the tenant must provide a credential at all."

The fix: one master Twilio account (`TWILIO_MASTER_ACCOUNT_SID`/
`TWILIO_MASTER_AUTH_TOKEN`, operator-configured once, same tier as
`STRIPE_SECRET_KEY`) backs every tenant via **Twilio Subaccounts** - a
tenant's "Enable calling" is now a single button, no form at all:

1. `connectTwilio` creates a Twilio Subaccount for the tenant under the
   master account (`POST /2010-04-01/Accounts.json`, Basic-auth'd as the
   master) - real per-tenant isolation and Twilio-side billing
   visibility, without the tenant ever touching Twilio.
2. Using the *subaccount's own* freshly-minted credentials (Twilio
   returns them from step 1), finds an available local number
   (`AvailablePhoneNumbers`) and purchases it (`IncomingPhoneNumbers`),
   wiring its `StatusCallback` at this app's own
   `/public/calling/status/:tenantId` webhook - a step the original
   design left for the tenant to configure manually in their own Twilio
   console and never actually told them to do.
3. Stores the subaccount's sid/token/number in `TwilioConnection`
   (`accountSid`/`authTokenEnc`/`fromNumber`, same shape as before, plus
   `phoneNumberSid` so disconnecting can release the number). `placeCall`
   is **unchanged** - it only ever read this row, regardless of whether a
   human or `connectTwilio` populated it.
4. Disconnecting releases the number and closes the subaccount
   (best-effort - the local row is removed either way, so a flaky Twilio
   API call never blocks a tenant from disabling calling) so the
   operator isn't billed for an orphaned number.

`TwilioNotConfiguredError` (platform-level: no master credentials at
all, so calling isn't available for *any* tenant yet) is distinct from
the pre-existing `TwilioNotConnectedError` (tenant-level: this tenant
hasn't clicked "Enable calling" yet) - both map to a clean 412.

- **Real two-leg click-to-call** (added 2026-12-01): `placeCall` doesn't
  dial the record's number directly - it dials the REP's own phone first
  (`User.callForwardingNumber`, self-service via `PATCH
  /calling/my-number`, not admin-gated, since every rep sets their own),
  and only once they answer does Twilio fetch `Url` (pointed at this
  app's own `/public/calling/voice/:tenantId/:callId`) to learn what to
  do next - which bridges to the record's number via `renderBridgeTwiml`
  (`<Dial callerId="{tenant's Twilio number}">{record's number}</Dial>`).
  This is the same two-leg "ring the agent, then connect" pattern every
  real calling product (HubSpot included) uses for click-to-call that
  doesn't require a browser-based softphone SDK. The voice endpoint is
  verified the same `X-Twilio-Signature` way as the status webhook below
  - never trusts the path alone - and 404s for an unknown `callId`/
  tenant. `AgentPhoneNotSetError` (no `callForwardingNumber` set yet) is
  checked after `TwilioNotConnectedError`, both mapped to a clean 412.
  `placeCall` makes a REAL `fetch` call to Twilio's actual REST API
  (`POST /2010-04-01/Accounts/{Sid}/Calls.json`) - not a stub. Whether it
  *succeeds* depends entirely on the subaccount's credentials being real
  (i.e. on the operator's master account being real and funded, since
  that's what subaccounts inherit from); a failure is caught and recorded
  as a `CallActivity` row with `status: "FAILED"`, never silently
  dropped, and the route itself still returns 201 (the call *attempt* was
  tracked successfully, same "operation framework succeeded even though
  the external action didn't" philosophy as `emailBlastsService.ts`
  reporting a real `recipientCount: 0`).
- `GET/POST /public/calling/status/:tenantId` - the tenant is named in
  the path (Twilio has no bearer token to send), but every request is
  then verified against *that tenant's own* stored `authToken` via
  Twilio's real, documented `X-Twilio-Signature` HMAC-SHA1 scheme
  (`verifyTwilioSignature`) - the path alone is never trusted. Correct
  per Twilio's published algorithm (verified directly: a self-signed
  request round-trips valid, a tampered signature/param/wrong-authToken
  are each independently rejected) - genuinely untestable end-to-end
  without a real Twilio account to receive a live signed callback from,
  and in production the exact request URL Fastify reconstructs
  (`req.protocol`/`req.hostname`/`req.url`) must match whatever URL
  Twilio was actually configured to call, which depends on the real
  reverse-proxy forwarding setup - a known, common fragility of this
  verification style behind any proxy, not specific to this
  implementation.

Live-verified: `POST /calling/connect` with no master credentials
configured gets a clean 412 with a message naming exactly which env vars
are missing; `GET /calling/connection` correctly reports
`{connected: false}` beforehand. **A real bug found live-testing the UI,
not the API**: the shared frontend `request()` helper unconditionally
set `Content-Type: application/json` even for a bodyless request, which
Fastify's body parser rejects outright ("Body cannot be empty when
content-type is set to 'application/json'") - invisible when testing the
route directly with `curl` (no `Content-Type` sent), only surfaced
through the actual browser UI. Fixed by only setting that header when a
body is actually present; the Settings page now shows the real,
intended 412 message end-to-end.

## Power dialer (added 2026-12-09)

HubSpot's power dialer steps a rep through a list, one contact after
another. Built as `apps/web/src/PowerDialer.tsx`, reached via a new
"Power dial" link next to any list whose object type has a phone-type
property (`Lists.tsx`), or directly at `/power-dialer?listId=<id>`.

Deliberately zero new backend code: the session is pure frontend state
over four already-existing endpoints -
`getListRecords`/`placeCall`/`setCallOutcome`/`listCallActivities`. The
queue is the list's records filtered down to ones with a non-empty value
in whichever property has `fieldType === "PHONE"` on that object type -
looked up generically rather than hardcoded to `contact`'s `phone`
property, so any object type with a phone field is dialable. Session
state (queue, current index, dialed count) lives only in
`DialerSession`'s component state, not persisted anywhere - refreshing or
navigating away just ends the session, which is fine since nothing about
dialing needs to survive a reload. After placing a call, a 2s-interval
poll (capped at 60s) rereads `listCallActivities` for the one matching
call ID to show its live status, rather than adding a new
single-call-status endpoint.

**Documented limitation, not a bug**: per the Calling mini-app section
above, Twilio integration here is two-leg click-to-call with no browser
Voice SDK - every "Call" click re-rings the rep's own phone first, then
bridges to the contact once answered. HubSpot's power dialer instead
connects seamlessly in-browser via WebRTC. Matching that would mean
building Twilio Voice SDK support, a materially larger and separate piece
of work, not attempted here.

Live-verified (no real Twilio credentials in this dev tenant): the Lists
page shows "Power dial" only for a phone-capable list; the entry page
lists available lists; picking one shows the single-contact dialer card
with correct progress ("Contact 1 of 1") and phone number; "Call" surfaces
the expected "Twilio is not connected for this tenant..." error; "Skip"
correctly advances to a "Dialed N of M" done screen.

## Import/export

`apps/api/src/modules/importExport/` - CSV export (`GET /records/:type/export`)
and import (`POST /records/:type/import`) for any object type, generic
because the object model is generic: the column list is just that object
type's `PropertyDefinition` names, so there is nothing per-object-type to
write or maintain.

The one real design decision: import opens a **separate `withTenant`
transaction per row**, not one transaction around the whole batch. Postgres
aborts an entire transaction the instant one statement inside it errors -
a per-row failure (duplicate email, missing required field) is the
*expected* case for a bulk import, not exceptional, so a single
batch-wide transaction would mean the first bad row kills every row after
it too. One transaction per row isolates each row's outcome from every
other row's, at the cost of N round trips instead of 1 - fine at the
2000-row-per-call cap this is limited to. Live-verified the exact failure
mode this avoids: a row *after* a duplicate-email failure still succeeded.

CSV encode/decode is a small hand-rolled RFC4180 implementation
(`csv.ts`), not a library - property values are flat strings/numbers/
booleans, never nested, so this is genuinely a few lines of logic.
Exposed through the same private-app-token allowlist as everything else
(`crm.read`/`crm.write`), so Zapier/Make-style bulk automation gets it too,
not just the UI's "Export CSV"/"Import CSV" buttons on every object type's
list view.

## Saved reports

`apps/api/src/modules/reports/savedReportsService.ts` - a tenant can name
and save a specific (object type, property) breakdown and revisit it,
rather than re-picking the same two dropdowns in Reports.tsx every time.
Deliberately not a general-purpose query/chart builder (no filters, no
joins, no arbitrary aggregation) - the `SavedReport` row only stores the
*definition* (which object type, which property); `GET /saved-reports/:id/result`
recomputes the breakdown from current data on every read via the existing
`getPropertyBreakdown`, same "live-computed, never cached" philosophy as
rollups and Lists elsewhere in this doc.

## Embeddable lead-capture forms

`apps/api/src/modules/forms/` - a `LeadForm` is a named (object type,
field list) definition; the public side
(`/public/forms/:tenantSlug/:formId[/submit]`, same `/public/` prefix and
tenant-by-slug lookup as published pages) server-renders a plain
`<form method="POST">` with **no JavaScript** - deliberate, so the embed
is a bare `<iframe src="...">` that works regardless of the embedding
site's own JS/CSP. Submission writes through the exact same
`createRecord()` every other path uses, `actorType: "SYSTEM"` (same
convention as incoming webhooks), rate-limited the same as `/inbound/:token`
(30/minute - the other unauthenticated, write-capable route).

A plain HTML form POST sends `application/x-www-form-urlencoded`, not
JSON - `publicLeadFormRoutes.ts` registers its own content-type parser
scoped to just that route file, not wrapped with `fastify-plugin`, same
encapsulation pattern `billingWebhookRoutes.ts` uses for its raw-body JSON
parser: the parser must stay contained to this one route, not replace the
global JSON parser every other route depends on.

`escapeHtml`/`safeUrl` live in `lib/html.ts`, shared between page and form
rendering - the two places tenant-authored content reaches an anonymous
visitor's browser, and so the actual trust boundary in both.

## Public meeting-booking page

`apps/api/src/modules/meetings/` - reuses the existing Google Calendar
mini-app (`calendarService.ts`) rather than building a second calendar
integration. A `BookingPage` always checks its creator's own connected
calendar; the public side
(`/public/book/:tenantSlug/:pageId[/submit]`, same `/public/` prefix,
tenant-by-slug lookup, and no-JS `<form>` pattern as lead-capture forms)
makes **one** Google freebusy call for the whole 7-day window and computes
candidate slots locally against the returned busy intervals, rather than
one API call per candidate slot (which would be 50+ calls per page view).

**Timezone negotiation (visitor side, added 2026-11-30)**:
`bookingPageRenderer.ts` renders every slot in whichever IANA zone the
request's `?tz=` query param names (validated against the full
`Intl.supportedValuesOf("timeZone")` list, ~417 zones, falling back to
UTC for a missing or invalid value - a cosmetic display choice, not a
security check, so an invalid zone is never an error). The `startISO`
value submitted on booking is untouched UTC either way, so `bookSlot`
needed no changes. A plain `<select name="tz">` + GET-form submit button
lets a visitor change it with zero JS (same "works as a bare `<iframe>`
embed" requirement as the rest of this page); a small inline script
progressively enhances this by auto-detecting
`Intl.DateTimeFormat().resolvedOptions().timeZone` and reloading once
with `?tz=` set - guarded so it only fires when the URL doesn't already
carry `tz`, so it can never loop, and is silently skipped entirely with
JS off.

**Host-side business hours (added 2026-12-01)**: the 9:00-17:00 window
is now anchored to the booking page's own `hostTimezone` field
(`BookingPage.hostTimezone`, default `"UTC"` for pages created before
this existed) rather than fixed UTC - closing the other half of ROADMAP
item 15. The owner sets it from a `<select>` in the booking-pages admin
UI (`apps/web/src/BookingPages.tsx`, defaulting a new page to the
browser's own detected zone), backed by `PATCH
/booking-pages/:id/timezone`; both routes validate against the same
`Intl.supportedValuesOf("timeZone")` list via `lib/timezoneMath.ts`'s
`isValidTimeZone` (shared with the visitor-side check above), rejecting
an unrecognized zone with a 400 (`InvalidTimeZoneError`) rather than
silently falling back - unlike the visitor-facing `?tz=` param, this one
*is* a real input, not a cosmetic display choice, so it's worth a clear
error.

The actual wall-clock -> UTC conversion lives in `lib/timezoneMath.ts`'s
`wallTimeToUtc` - built on `Intl.DateTimeFormat`, no new dependency. It
is NOT a naive single offset-lookup: computing a timezone's UTC offset at
a *guessed* instant and applying it once is wrong exactly at a DST
boundary, where the offset at the corrected instant can differ from the
offset used to get there. `wallTimeToUtc` computes the offset twice (at
the naive guess, then again at the corrected candidate) and only
re-corrects if they disagree - this was caught by an earlier, genuinely
buggy version that iterated "until no change", compared against the
wrong (stale) value, and silently overshot by a full offset-width on
every zone tested; the two-step form was verified against five cases
(EST, EDT, India's +5:30 half-hour offset, UTC, PST) before being wired
into `bookingPagesService.ts`.

`getAvailableSlots`'s pure computation (date iteration, weekend
skipping, per-slot `wallTimeToUtc` conversion, busy-interval exclusion)
is split out as `computeAvailableSlots`, taking `busyIntervals` as a
plain input instead of calling Google itself - this is what let the
integration be live-verified (correct 9am-5pm Eastern slot boundaries
across a weekend skip and a busy-interval exclusion) without a real
connected Google Calendar, which the slot-listing path still needs
end-to-end (see below).

Booking re-checks availability immediately before writing (handles two
visitors racing for the same slot), finds-or-creates the visitor's Contact
by email via the same `PropertyUniqueValue` uniqueness index
`createRecord()` already maintains (reused as a lookup, not a new parallel
path), creates a Meeting record, associates the two through the real
`createAssociation()` (cardinality-checked, same as every other
association in the app - never a raw `db.association.create`), and
creates an actual Google Calendar event inviting the visitor as an
attendee.

Like the original Calendar mini-app, the slot-listing/booking path itself
needs a real, connected Google account to exercise end-to-end - not
reproducible in this dev environment without clicking through Google's
own consent screen. What's verified here: full CRUD, and the public page
returning a clean 503 with a clear message (not a fake success or an
opaque 500) when its owner has no calendar connected.

## Dedup / data-quality tooling

`apps/api/src/modules/records/dedupService.ts` - detection groups existing
records of one object type by one property's trimmed, case-insensitive
value (only groups of 2+ are duplicates); merge keeps a "primary" and
deletes a "duplicate", **filling gaps only** - a value the duplicate has
that the primary lacks gets copied over, never overwriting what the
primary already has - through the existing `updateRecord()`, and
re-points the duplicate's associations onto the primary (never a raw
`db.association.create`/update bypassing `createAssociation()`'s
cardinality check for the *initial* association - though a **known,
documented limitation** is that cardinality is not re-validated on the
*repointed* association, since enforcing it mid-merge would mean silently
dropping a link the tenant may still want instead of merging).

**A real correctness bug found live-verifying this**: filling a gap for a
*unique* property failed, because the duplicate record still owned that
value's `PropertyUniqueValue` row until its own deletion - which happens
*after* the primary's gap-fill update in the same merge. Fixed by
releasing the duplicate's `PropertyUniqueValue` claim on the properties
being copied immediately before the copy. The failed first attempt rolled
back cleanly (the whole merge runs inside one `withTenant` transaction;
Postgres aborts the transaction entirely on any error) - verified no
partial state before retrying with the fix.

**A second, pre-existing bug surfaced (not introduced) by the same
verification**: any `findFirstOrThrow`/`findUniqueOrThrow` Prisma call
throws a `PrismaClientKnownRequestError` (code `P2025`) when nothing
matches, which the catch-all error handler had no case for - every such
call in the app was surfacing as a bare 500 instead of a 404. Fixed
globally in `server.ts`, not just for this feature - same "catch-all
swallowed a real error class" shape as the rate-limit/CORS `statusCode`
bug from the earlier security pass (see "Security model" above).

## Team-based record visibility

Opt-in, default-visible: `CrmRecord.visibleTeamId` (nullable) - every
existing record and every record created without setting it stays visible
to everyone, byte-for-byte the same as before this feature existed. An
owner/admin always sees everything, same bypass tier used everywhere else
capability/role checks exist in this app. This was a deliberate,
user-confirmed design choice (2026-11-28), not assumed - the alternative
(default-restricted until explicitly shared) risks silently hiding
existing data from people who could see it a moment before.

`recordsService.ts`'s `RecordViewer` (`{isAdminOrOwner, teamIds}`) and
`isVisibleTo` are the one enforcement point for `listRecords`/`getRecord` -
shared by the REST routes (`recordsRoutes.ts`) and the AI assistant's
`list_records`/`get_record` tools via `lib/recordViewer.ts`'s
`resolveRecordViewer`, so a human and the AI assistant can never
disagree about what a given person can see. The visibility condition is
folded into the Prisma `where` clause for `listRecords`, not applied as an
app-level post-filter - a post-filter after `take`/`skip` pagination would
silently return fewer rows than requested without the caller knowing more
exist on the next page. `getRecord` throws `RecordNotVisibleError` on a
restricted record a viewer can't see, mapped to a **404, not 403** - same
"don't confirm something exists to someone who shouldn't know" reasoning
used for token/webhook secrets elsewhere in this doc.

**Extended to aggregates and lists (2026-11-30)**: `reportsService.ts`
(`getOverview`/`getPropertyBreakdown`/`getCampaignAttribution` and
`savedReportsService.ts`'s `getSavedReportResult`), `rollupsService.ts`'s
`computeRollupsForRecord`, and `listsService.ts`'s `getListRecords` (both
STATIC membership and DYNAMIC live-filtering) now all take a `viewer:
RecordViewer` and fold the same `{visibleTeamId: null} OR
{visibleTeamId: {in: viewer.teamIds}}` condition into their own `CrmRecord`
queries - an admin/owner still bypasses it, same tier as everywhere else.
Every REST route resolves the viewer via `resolveRecordViewer` before
calling in; the AI assistant's equivalent tools do the same. One
deliberate exception: `emailBlastsService.ts`'s `sendEmailBlast` passes an
explicit admin-equivalent viewer (`{isAdminOrOwner: true, teamIds: []}`)
to `getListRecords` rather than the sender's own - "send this blast to
everyone configured on the list" was never in scope for a per-sender
visibility restriction, so a blast still reaches the list's full
membership regardless of who clicks send.

## Generic record deletion

`recordsService.ts`'s `deleteRecord()` - there was no way to delete a
`CrmRecord` anywhere in the app before this (confirmed: no route, no
service function). Found while planning Quotes/CPQ, which genuinely needs
to remove a line item. Associations referencing the record cascade-delete
with it (`ON DELETE CASCADE` on `Association.fromRecord`/`toRecord` - see
schema.prisma), same cascade `dedupService.ts`'s merge already relies on
when it deletes the losing duplicate. No workflow trigger fires on
delete - there is no `record_deleted` trigger type (only
`record_created`/`property_changed`), a deliberate scope boundary, not an
oversight.

`DELETE /records/:objectTypeName/:id` is visibility-gated (same
`RecordViewer` check as every other record read/write) and then checked
against `requireObjectAction(..., "delete")` - this is the first thing to
actually enforce the finer permission matrix's `canDelete` flag, which had
sat unused since 2026-11-29 for exactly this reason (no delete route to
enforce it on). Also exposed as a `delete_record` AI tool and a "Delete"
button in the Object Workspace, guarded by a confirm prompt since it's
irreversible.

## Quotes / CPQ

`modules/quotes/` - built entirely on the generic object model: `product`,
`quote`, and `quote_line_item` are ordinary seeded object types
(`seedDefaults.ts`), not new tables, and needed no migration at all. A
line item is its own object type rather than a list-valued field on Quote,
because the generic model has no list-valued property - only associations
to other records (see "Core data model" above) - associated to its quote
via label `line_item_of`.

`quote.total_amount` is maintained by `quotesService.ts`, not user-edited
directly - there's no "computed/read-only property" concept in the
generic model, so keeping it in sync on every line-item add/remove is this
service's job, the same way `Conversation.lastMessageAt` or a saved
report's result are kept current by their own service rather than the
generic write path.

The shareable quote view (`/public/quotes/:tenantSlug/:quoteId`, same
`/public/` prefix as lead forms/booking pages) needs no visitor-token
scheme the way the chat widget does - a quote has no notion of "this
visitor's own conversation" to protect; the quote id itself is the
shareable secret, same trust model as a shared document link. Response
actions (Accept/Decline) are plain no-JS `<form>` POSTs, consistent with
lead forms/booking pages.

## Price books (added 2026-12-10)

`modules/priceBooks/` - reusable price lists over the product catalog
(HubSpot's term for the same concept): a different customer segment or
channel can see a different price for the same product without
duplicating the catalog. Same no-new-tables approach as Quotes/CPQ above:
`price_book` and `price_book_entry` are ordinary seeded object types.

An entry's `price_book_id`/`product_id` are plain string properties
holding another record's id, not Associations - the same pattern
`FieldType.USER` already uses for a `User.id` reference, and the right
one here since there's no list-valued relationship to justify an
Association (see "Core data model" above): one entry always belongs to
exactly one book and prices exactly one product. `priceBooksService.ts`
fetches-and-filters these in application code rather than a JSON-path DB
query, the same convention `recordsService.ts`'s `listRecords` uses for
any `properties`-JSON lookup.

A quote's own `price_book_id` property (unset by default) picks which
book its catalog line items price against; `resolveEffectivePriceBookId`
falls back to the tenant's one `price_book` with `is_default: true`, and
`setDefaultPriceBook` is the only way to flip that flag - it unsets every
other book's default in the same call, an invariant the generic
object-property model can't express on its own and so is enforced here
instead of left to two separate client PATCHes.

**The server, never the client, resolves the price a catalog line item is
actually charged.** `quotesService.ts`'s `addLineItem` accepts an optional
`productId` alongside the free-text `unitPrice`; when `productId` is set,
the real price comes from `resolveEffectiveUnitPrice` (the effective
book's override entry, else the product's own base `unit_price`) and the
client-supplied `unitPrice` is discarded. This closes a latent soft spot
where a client could otherwise submit any price it wanted for a cataloged
pick - found while building this feature, not a user-reported bug. A
manual, non-catalog line item (no `productId`) still uses the typed-in
`unitPrice` exactly as before - this only applies once a real catalog
product is behind the line item.

## Global search (added 2026-12-10)

`modules/search/` - the header search bar (HubSpot's top-nav search),
fanning one query out across every core object type at once, grouped by
type. Deliberately NOT built on `recordsService.ts`'s `listRecords`
`search` param (a DB-level `CrmRecord.primaryLabel` contains-match added
2026-12-09 for the record-association type-ahead picker): `primaryLabel`
is effectively always null in practice - every create path in the app
(`ObjectWorkspace.tsx`'s generic create form, Quotes, Price books, ...)
omits it, relying instead on a type-specific property inside `properties`
(`name`, `subject`, `first_name`/`last_name`, ...) for display. A global
search needs its own per-object-type map of which `properties` keys to
search/display (`DISPLAY_PROPERTIES` in `searchService.ts`) rather than
trusting a column the UI never actually populates.

Deliberately excludes "child"/join object types a user wouldn't search
for directly by name - `quote_line_item`, `price_book_entry`,
`ticket_reply`, `canned_reply`, `page_theme` - the same object types
HubSpot's own global search omits.

**Bounded, not exhaustive.** Each object type's candidate pool is its
most recent 200 records, filtered in application code - the same
fetch-then-filter convention `listRecords`' ad hoc filter path already
uses for anything inside the `properties` JSON blob, rather than a
separate DB-level JSON-path query per (type, property) combination. A
match older than that recency window won't surface. Accepted tradeoff
for this app's scale; flagged in `docs/ROADMAP.md` as a deeper indexing
problem (e.g. a trigram or full-text index over a materialized search
column) if a tenant's per-type record count ever grows past where this
stops being representative.

## Multi-currency (added 2026-12-10)

`modules/currencies/` - opt-in multi-currency support for deals and
quotes (HubSpot's "multiple currencies" setting). Modeled as a `currency`
object type (`code`, `name`, `rate_to_base`, `is_base`), the same generic
`ObjectTypeDefinition`/`CrmRecord` pattern as every other feature in this
app, rather than a dedicated Prisma model - chosen for consistency with
price books/products/quotes, even though a one-off `TenantCurrency` table
+ `Tenant.baseCurrency` column would also have fit. A tenant that never
creates a `currency` record keeps behaving exactly as before (empty
`currencies` array, every `convertToBase` call is a no-op) - this is a
strictly additive, opt-in feature.

`rate_to_base` means "multiply an amount in this currency by this number
to get it in the base currency"; the base currency's own row always has
`rate_to_base: 1`. `setBaseCurrency` enforces the same "exactly one
is-default" invariant as `price_book.is_default` - flips every sibling
row's `is_base` so only the target ends up `true`. Rates are entered
manually (no live FX API - the same "no external credentials available"
constraint that blocks live Stripe/Twilio integration elsewhere); a
tenant is expected to keep its own rates current, and changing which
currency is base does NOT auto-recompute the others' rates (HubSpot
itself has the same manual-rate-entry expectation).

`deal.currency` and `quote.currency` are plain TEXT properties (a
currency code, not a formal relation), consistent with the
"store another record's identifier as a plain string property" pattern
used elsewhere (`price_book_entry.product_id`, `quote.price_book_id`).

**Where conversion is actually applied**: only at the handful of call
sites that SUM a currency-bearing amount across multiple records -
`pipelinesService.ts`'s `getPipelineReport`/`getForecastReport`,
`homeService.ts`'s `getHomeSummary` open-deal-value stat,
`targetAccountsService.ts`'s `listTargetAccounts` open-deal-value rollup,
and `reportsService.ts`'s `getCampaignAttribution`/
`getMultiTouchAttribution` deal-value credit totals. A single quote's own
`total_amount` is display-only and never summed across quotes, so it
needs currency-aware *formatting* (`apps/web/src/money.ts`'s
`formatMoney`) but no conversion.

**Deliberate, known limitation**: the generic rollups engine
(`rollupsService.ts`/`aggregate.ts`) and Custom Reports' SUM/AVG
aggregates over an arbitrary numeric property on an arbitrary object type
are NOT currency-aware. Properly fixing that would require generically
knowing which property pairs with which currency property for any object
type a tenant defines - a materially bigger architectural change than
this round's scope. Flagged here rather than silently producing a wrong
number; see `docs/ROADMAP.md` if this needs to be revisited.

## Goals (added 2026-12-10)

`modules/goals/` - HubSpot's per-rep (or whole-team) KPI/quota tracking:
set a target for a metric over a date range and see live progress against
it. Confirmed by an explicit audit pass (grepping the whole codebase) to
be the clearest fully-absent HubSpot Sales/Marketing Hub feature with no
credential blocker, after price books/global search/multi-currency closed
out the prior round's gaps.

Modeled as a seeded `goal` object type (`name`, `metric` ENUM,
`target_value`, `period_start`/`period_end`, `assigned_user_id` -
`FieldType.USER`, same convention `task.assigned_to_user_id` already
uses) - the same generic `ObjectTypeDefinition`/`CrmRecord` pattern as
every other feature this session, not a dedicated Prisma model. A goal's
own create/edit/delete rides the generic `/records/goal` routes; the only
bespoke route is `GET /goals` (optionally `?mine=true` to scope to the
caller), which returns each goal enriched with its live-computed
`currentValue`/`progressPercent` - `goalsService.ts`'s
`listGoalsWithProgress`.

**Deliberately live-computed, never stored** - same "never a stale cached
counter" philosophy as rollups/forecast/lead scoring elsewhere in this
app (see "Lead scoring" below). `assigned_user_id` left blank means a
company-wide goal: the metric sums/counts across every user in the
tenant rather than one person, avoiding the need for a separate
Team-scoped goal type.

Five metrics (`GoalMetric` in `goalsService.ts`), each computed from the
real records that already exist, not a new log table:
- `deals_closed_count`/`deals_closed_revenue` - deal records whose
  current `stage_id` belongs to a stage with `isClosedWon: true`
  (`pipelinesService.ts`'s own stage model), filtered by `close_date`
  falling inside the goal's period, attributed by `CrmRecord.createdBy`.
  Revenue is converted into the tenant's base currency first
  (`currenciesService.ts`'s `convertToBase`) - the same cross-currency
  concern multi-currency's pipeline/forecast reports already solved for.
- `new_contacts_count` - `contact` records whose `CrmRecord.createdAt`
  falls inside the period, attributed the same way.
- `calls_logged_count` - `CallActivity` rows (manually logged or real
  Twilio-backed calls both write this table - see "Manual engagement
  logging") within the period, attributed by its own `createdBy` column.
- `tasks_completed_count` - `task` records with `status: "completed"`
  and `assigned_to_user_id` matching the goal's user. **Known
  approximation, stated plainly**: `task` has no dedicated
  "completed at" timestamp, so this uses `CrmRecord.updatedAt` as a
  proxy - a later edit to an already-completed task would also count as
  "just completed". Acceptable at this app's scale; flagged here rather
  than silently assumed exact.

Attribution deliberately uses `CrmRecord.createdBy` (the record's
creator) rather than adding a new `deal.owner_id`/`contact.owner_id`
property - `deal` has no owner/reassignment concept yet, and adding one
would be a materially bigger, separate feature (deal reassignment UI,
rollups needing to follow a change of ownership) than this round's scope.
Documented here as a deliberate scope boundary: a reassigned deal's
quota credit still reflects who originally created it, not whoever
currently "owns" it.

## List-page layout, saved views, workflow creation (production feedback, 2026-12-10)

Three UX fixes made directly from a production screenshot review, not the
HubSpot-parity audit list:

- **List/kanban pages now use the available screen width.** `.app-content`
  defaulted to a 1100px max-width everywhere (reports, settings, record
  detail, list pages alike), which left a large empty gutter on a wide
  screen for any page that's mostly a table or a kanban board - a
  production screenshot of the Contacts list showed this plainly. Added
  `.app-content:has(table)` and `.app-content:has(.pipeline-board)`
  overrides (1700px), same `:has()` targeting convention the record-detail
  page's own width override already used. Deliberately scoped to
  table/kanban pages only - prose-heavy pages (reports, settings forms)
  keep the narrower, more readable 1100px default.
- **Saved views gained an explicit creation panel.** Object list pages
  (`ObjectWorkspace.tsx`) already had saved "views" (named, filtered,
  column-customized lists, backed by the existing generic `List` model) -
  but the only way to create one was to build an ad hoc filter first,
  then answer a native `window.prompt()` for its name. A new
  `ViewEditor` panel (name input, a column checklist, and an optional
  filter section with explanatory "leave blank to include every record"
  text) replaces that: a "+ New view" button opens it blank, and
  FilterBar's "Save as view" opens the same panel pre-filled with the
  current ad hoc filter/columns instead of the old prompt. An empty
  filter (`{match:"all", conditions:[]}`) is a real, valid view - the
  existing `matchesFilter`'s own vacuous-true case for zero conditions -
  so a view can be "just these columns, every record", which the old
  flow couldn't express without a throwaway always-true condition.
- **Workflow creation moved to its own page.** The 3-step creation wizard
  (name -> trigger -> review) used to render inline above the workflow
  list table, the same place the step-by-step builder itself used to live
  before it got its own page. New `NewWorkflow.tsx` at
  `/automation/workflows/new` now owns that wizard exclusively;
  `Workflows.tsx` is back to just a "+ Create workflow" button (now a
  plain navigation) plus the list table - matching how the step-editor
  already has its own full page rather than being squeezed into the list.

## Multi-select and calculation properties (added 2026-12-10)

Two new `FieldType`s, prompted by a side-by-side look at HubSpot's own
property-creation UI, which offers both. Both reuse `PropertyDefinition`'s
existing `options: Json?` column rather than adding dedicated schema -
the only migration is the `FieldType` enum addition.

- **`MULTI_SELECT`** stores a `string[]` of chosen values in
  `CrmRecord.properties`, using the same `options: { choices: [...] }`
  shape `ENUM` already had. Rendered as a checkbox list
  (`propertyFields.tsx`'s `PropertyInput`) instead of ENUM's single
  `<select>`; the list page shows each selected value as its own pill
  (`ObjectWorkspace.tsx`'s `displayValue`). `matchesCondition`'s
  `is_empty`/`is_not_empty` and `recordsService.ts`'s required-field
  check both now also treat an empty array as "not set" - everything
  else (`equals`/`contains`) works "well enough" via `String()` coercing
  an array to a comma-joined string, an accepted imprecision. Creating a
  custom `ENUM` or `MULTI_SELECT` property via Settings now has a real
  choices editor (comma/newline separated) - previously there was no UI
  for `options.choices` at all, so a custom `ENUM` property silently got
  no choices.
- **`CALCULATION`** is never stored - its value is always derived from
  the record's other `NUMBER` properties via a formula string
  (`options: { formula: "..." }`), recomputed on every read, same
  "live-computed, never stale" discipline as rollups/forecast/lead
  scoring. The formula grammar is deliberately narrow (`+ - * / ( )`,
  numeric literals, property-name identifiers) and evaluated by a
  hand-written recursive-descent parser (`lib/formulaEval.ts`) - there is
  no `eval()`/`new Function()` anywhere, so unlike the workflow
  `run_code` action (which needed a real `isolated-vm` sandbox) there is
  no code-execution surface to sandbox in the first place. A formula
  referencing a missing or non-numeric property resolves to `null`
  rather than throwing.
  `properties/calculatedProperties.ts` provides the two halves:
  `applyCalculatedProperties` (compute and overlay onto a record before
  it's returned to the client - wired into all four `recordsRoutes.ts`
  endpoints) and `stripCalculatedProperties` (discard any client-submitted
  value for a `CALCULATION` field before it reaches validation/storage -
  same "never trust a client value for server-derived data" rule the
  price book's `resolveEffectiveUnitPrice` already follows). A
  `CALCULATION` property can't be `isRequired`/`isUnique` at creation
  time (`propertiesService.ts`'s `createProperty` forces both off) and
  its form input is always a disabled/read-only display.

## Calculation-property date arithmetic (added 2026-12-15)

Phase 1 ("Core CRM" -> "Objects & Properties") upgrade, grounded in a
real, recurring HubSpot community complaint: HubSpot's own calculated
properties have no date-math support - no `TODAY()`, no way to compute
"days since" or "days until" a date property (see the roadmap's phased
upgrade log for the cited threads). `CALCULATION` formulas previously
only read `NUMBER` properties (`calculatedProperties.ts`'s
`numericValues` map silently dropped anything that didn't coerce via
`Number(value)`, which excludes date strings entirely). Now:

- A `DATE`/`DATETIME` property's value is converted to a whole-number
  epoch-day count (`toEpochDay`, floor of `Date.parse(value) / 86_400_000`)
  before being added to `numericValues`, instead of being dropped. Two
  date properties can now be subtracted directly (`end_date - start_date`)
  to get a day count - still the same bounded `+ - * / ( )` grammar in
  `lib/formulaEval.ts`, completely unchanged; only the value-building step
  in `calculatedProperties.ts` changed.
- A synthetic `today` identifier (current epoch-day count) is always
  available to a formula without needing to exist as a real property,
  enabling `renewal_date - today` ("days until renewal") or
  `today - created_date` ("days since created") - the exact shape of
  calculation HubSpot users have asked for and don't have. A real
  property literally named `today` would take precedence (last write in
  the value map wins), an accepted, unlikely-to-matter edge case.
- An unparseable or missing date value still resolves the formula to
  `null`, same "not computable right now" tolerance as a missing numeric
  property - no new failure mode.

## FILE custom property type (added 2026-12-15)

Phase 1 ("Core CRM" -> "Objects & Properties") second upgrade - closes a
long-standing parity gap (HubSpot has had a File property type on
custom objects for years; Nova's `FieldType` enum had no equivalent).
Deliberately the smallest possible implementation: reuses the already-
existing generic upload endpoint (`POST /uploads`, `lib/objectStorage.ts`,
built earlier for sales documents/videos) rather than adding any new
storage model.

- A `FILE` property's value is just the uploaded object's public URL -
  a plain string in `CrmRecord.properties`, exactly like `URL`. No new
  Prisma model, no dedicated column; only the `FieldType` enum gained a
  value.
- `propertyFields.tsx`'s `PropertyInput` renders a new `FileInput`
  component for it: a file picker that calls `api.uploadFile` (the same
  client helper `SalesDocuments.tsx`/`Videos.tsx` already use) and stores
  the returned URL via `onChange`, plus a "View uploaded file" link when
  a value is already set. `coerceProperties` needed no change - a `FILE`
  value is a plain string like any other non-special-cased field type.
- `ObjectWorkspace.tsx`'s `displayValue` renders a `FILE` value as a
  clickable "File" link in list views, instead of the raw URL string.
- Deliberately excluded from the AI assistant's property-creation tool
  (`ai/tools.ts`'s `FieldTypeEnum`) - that list is already a curated
  subset excluding `USER`/`MULTI_SELECT`/`CALCULATION` too, not "every
  type without extra options," so this isn't a new exception to an
  existing rule.

## Deal splits (added 2026-12-10)

Credits one deal's amount across multiple reps - a frequently-requested
HubSpot feature, and a documented limitation of HubSpot's own
implementation (splits aren't well supported in its custom report
builder). Built entirely on the generic object model, no new schema:

- `deal_split` is an ordinary seeded object type (`seedDefaults.ts`), not a
  list-valued field on `deal` - the generic model has no list-valued
  property, only associations to other records, same reasoning as
  `quote_line_item` (see "Quotes/CPQ" below). Associated to its deal via
  label `"split_of"`. Properties: `rep_user_id` (`USER`), `percent`
  (`NUMBER`, what a rep actually sets), `amount` (`NUMBER`, server-computed).
- `modules/deals/dealSplitsService.ts` is the whole feature: `addSplit`/
  `updateSplitPercent`/`removeSplit`/`listSplits`/`recalculateSplitAmounts`.
  `amount` is always computed server-side as `percent/100 * deal.amount` -
  never trusted from the client, same "the server resolves a derived money
  value" posture as `priceBooksService.ts`'s `resolveEffectiveUnitPrice`.
  Adding/editing a split is rejected (`ValidationError`, mapped to a 400)
  if the total allocated percent across a deal's splits would exceed 100%.
- **Known limitation, accepted rather than engineered around**: `amount`
  is a snapshot, recalculated whenever a split itself is added/edited/
  removed. There is no live/calculated-property concept that can reach
  across records (`CALCULATION` properties, added earlier the same day,
  only read their own record - see "Multi-select and calculation
  properties" above), so if a deal's own `amount` is later edited directly
  through the generic property form without anyone touching a split
  afterward, every split's stored `amount` goes stale until the next split
  edit, or until `POST /deals/:dealId/splits/recalculate` is called - the
  frontend's "Recalculate" button (`DealSplits.tsx`) exists for exactly
  that case.
- Because a split is an ordinary `CrmRecord`, it's automatically
  queryable/filterable through the generic record list/saved-views system
  for free, and a tenant can already build a per-deal "total split amount"
  rollup through the existing generic `RollupDefinition` mechanism with no
  new code. The one thing the generic model can't do - "total credited
  value per rep across every deal" - is a bespoke report:
  `getDealSplitAttribution` (`reportsService.ts`, `GET
  /reports/split-attribution`), same grouped-in-JS,
  converted-through-`convertToBase` shape as `getCampaignAttribution`/
  `getMultiTouchAttribution`, surfaced on the Reports page as "Revenue by
  rep (deal splits)".

## Deal forecasting

`getForecastReport` (`pipelinesService.ts`, next to `getPipelineReport`) -
reuses the exact same weighted-value math and per-stage record query as
the pipeline report, just bucketed by month-of-`close_date` instead of by
stage. Same live-computed-not-cached philosophy as every other report in
this app - no new model, no migration, no stored forecast.

Closed-lost deals are excluded (they don't forecast future revenue).
Closed-won deals count at their **full value**, not their stage's
probability - made explicit here rather than relying on every tenant
configuring a closed-won stage at exactly 100%.

### Forecast categories (added 2026-12-11)

`getForecastByCategoryReport` (`pipelinesService.ts`, next to
`getForecastReport`) is a second, orthogonal breakdown of the same open
deals, grouped by a new rep-set `forecast_category` ENUM property
(`pipeline` / `best_case` / `most_likely` / `commit`, seeded on Deal in
`seedDefaults.ts`) instead of by close-date month. Deliberately **not**
derived from stage `probability` - a rep can mark a deal "Commit" even if
its stage's weighted probability disagrees, which is the entire point of
having a separate property. A deal with no `forecast_category` set
(every deal created before this feature) lands in a `not_set` bucket
rather than being guessed into one of the four real categories, which
is omitted entirely once no open deal actually has an unset category.

No schema migration needed - like `priority`/`deal_type` before it, this
is purely a new seeded `PropertyDefinition` row, backfilled to existing
tenants by `backfillObjectTypesForTenant` at boot.

No auto-set-on-stage-change hook exists: `workflowEngine.ts` has no
stage-transition trigger to hang it off, and `moveRecordToStage`
(`pipelinesService.ts`) has no ad-hoc logic for it either. Left as a
manually-set property for this first pass - a later increment could add
one once there's a real stage-change trigger to use.

Surfaced on the Reports page as "By forecast category" (`Reports.tsx`'s
`ForecastSection`), alongside the month x probability table above it.

### Recurring revenue / MRR tracking (added 2026-12-11)

A third `pipelinesService.ts` report, `getMrrByMonthReport`, for
HubSpot Sales Hub Enterprise-parity recurring-revenue reporting -
distinct from both reports above it, which cover one-off deal `amount`.
Three new seed-only Deal properties: `recurring_revenue_amount`
(NUMBER), `recurring_revenue_type` (ENUM: `new_business` / `expansion` /
`renewal`), `recurring_revenue_inactive_date` (DATE) - no migration,
same `backfillObjectTypesForTenant`-at-boot path as every other seeded
property.

Only **closed-won** deals count (recurring revenue that hasn't actually
closed isn't real revenue yet) - unlike `getForecastReport`, which
includes every open deal weighted by probability. A closed-won deal
with `recurring_revenue_amount` set contributes that amount to every
month from its `close_date`'s month through either the current month
(still active, the default) or the month before
`recurring_revenue_inactive_date` if one is set - whichever is sooner.
Capped at 36 months per deal so one old deal with no inactive date set
can't make the report iterate unboundedly. Same "skip, don't guess"
posture as the rest of this file: a deal missing `close_date` or
`recurring_revenue_amount` contributes nothing.

Surfaced on the Reports page as "MRR / ARR by month" (`Reports.tsx`'s
`ForecastSection`, a line chart plus a table), below the forecast
sections above it - `arr` is simply `mrr * 12`, computed on the way out
rather than stored.

## Lead scoring

`modules/scoring/` - point-based rules (`ScoringRule`: property + operator
+ value -> +/- points) evaluated against a record's current properties.
Reuses the exact same condition-matching operators Lists' dynamic filters
already used; `matchesCondition` was extracted out of `listsService.ts`
into a shared `lib/conditionMatching.ts` once this became a second real
caller, rather than duplicating the operator logic.

**Deliberately live-computed, never stored** - same philosophy as
rollups/reports/forecast elsewhere in this app: `getLeadScores` fetches
the rules and every record fresh on each call and sums matching rule
points. The tradeoff, stated plainly: a lead score can't be filtered or
sorted on at the database level the way a real stored property can (e.g.
inside a dynamic List's filter conditions) - a documented scope boundary,
not an oversight.

## Knowledge base / help center

`modules/knowledgeBase/` - mirrors `pagesService.ts`'s conventions closely
(same `withPublicUrl` pattern, same draft/published lifecycle via the
reused `LandingPageStatus` enum rather than a second identical one, same
public-route "return null instead of throwing" shape for a clean 404
without leaking which case it was). Plain-text body rendered as
paragraphs split on blank lines - same "no WYSIWYG yet" stance as
`LandingPage`'s typed blocks, simpler here since an article is prose, not
a sequence of distinct block types.

Public, unauthenticated help center at `/public/kb/:tenantSlug` (a
searchable list - title/body substring match, computed on every request,
no search index) and `/public/kb/:tenantSlug/:slug` (the article). A
draft article is invisible to both, same as a draft `LandingPage`.

## Customer self-service portal

`modules/portal/` + `lib/portalAuth.ts` - a portal "user" is a **Contact
record, not a User row**, and never has a password; auth method (magic
link by email) was a user-confirmed design decision, since this is a new,
separate identity system from both staff JWT sessions (`lib/auth.ts`) and
API tokens.

Two new signed, short-lived, purpose-tagged JWTs - same pattern as
`calendarService.ts`'s OAuth connect state - a 15-minute magic-link token
and a 7-day portal session token, both stateless (no new session table;
`purpose` keeps the token kinds from being confused with each other or a
real staff session even though all are HS256 JWTs signed by the same
key). The session token travels as a `session` query param on portal
links, not a cookie - a documented simplification (no `@fastify/cookie`
dependency yet).

`requestMagicLink` is deliberately identical whether or not a contact
with that email exists - same anti-enumeration reasoning as a
password-reset flow - but a genuine operational failure (SMTP not
configured) is NOT swallowed the same way; that's a real 500 worth
surfacing, unlike "no such contact."

The portal home page lists a contact's own tickets/quotes via the same
generic Association traversal every other feature uses - no dedicated
"portal visibility" concept. Deliberately **read-only** for this first
pass: no ticket creation or replies from the portal yet, tracked in
`docs/ROADMAP.md`.

## SLA automation

`modules/sla/` - genuinely the thing the workflow engine (above) cannot
do: every `WorkflowAction` trigger is event-driven, fired synchronously
from inside the mutation that caused it. An SLA rule fires on the
**passage of time** instead, which needs its own periodic poller
(`slaService.ts`'s `processSlaRules`, registered in `index.ts` alongside
the email sequence processor and webhook delivery poller - same
single-instance `setInterval` pattern this app uses in place of a real
job queue, checked every 5 minutes since SLA thresholds are measured in
hours).

The rule's `actionProperty`/`actionValue` pair **is** the idempotency
check - the poller skips any record that already has that property set to
that value, so it's safe to re-scan every active rule against every
matching record on every single run without ever double-applying a
breach action. Reuses the same condition-matching operators as Lists/lead
scoring (`lib/conditionMatching.ts`).

Live-verified the actual poller behavior, not just that the code runs: a
high-priority ticket correctly escalated past threshold, a low-priority
one stayed untouched, and running the poller a second time left the
escalated ticket's `updatedAt` unchanged - proof the idempotency check
prevents a duplicate write.

## Help desk agent workflow

`modules/helpdesk/` - queues, assignment rules, canned replies, and a "my
open tickets" view, closing the gap that tickets previously had zero
staff-facing workflow (only the generic Object Workspace, identical to any
other object type, and the customer-facing portal in `modules/portal/`).

**Queues reuse the existing Pipeline system rather than a new model.**
`pipelinesService.ts` already seeds `pipeline_id`/`stage_id` as plain
TEXT properties on any object type and provides generic
create/list/move-to-stage operations - there is nothing queue-specific
about a Kanban board of records grouped by stage. Every tenant gets one
default "Support" pipeline (New / Open / Waiting on customer / Closed),
created idempotently by `ensureDefaultTicketPipeline` (skips creation if
the tenant already has any pipeline for `ticket`) - at signup for new
tenants, and via a one-time boot-time sweep
(`backfillDefaultTicketPipelines`, registered in `index.ts` alongside
`backfillObjectTypes`) for tenants that existed before this feature
shipped. A second, bespoke "queue" model would have duplicated
Pipeline/PipelineStage for no reason.

**Assignment is least-loaded, not strict round-robin** - the same
reasoning as the round-robin meeting-assignment feature
(`bookingPagesService.ts`'s `pickRotationHost`): alternating turns in a
fixed order can hand the next ticket to someone already overloaded,
while picking whoever currently has the fewest open tickets self-corrects
regardless of history. `TicketAssignmentRule` (its own Prisma model, not
a `CrmRecord` - it's tenant configuration, not a business record, same
category as `SlaRule`) holds an ordered list of conditions
(`lib/conditionMatching.ts`'s shared operator vocabulary, same as
Lists/Lead Scoring/SLA/Dynamic Content) each with a candidate pool
(`assigneeUserIds`). `assignTicket` evaluates active rules in `order`,
first match wins, then counts each candidate's current open-ticket load
and assigns to the lowest. A ticket matching no rule is left unassigned
rather than erroring - silence, not a thrown error, is the correct
outcome when a tenant simply hasn't configured routing for some case yet.
Load-counting fetches by `owner_id` at the database level (a clean JSON-
path equality filter) and then checks "not closed" in application code
via `matchesCondition` - there's no clean Prisma JSON-path "not equals"
shape, and an absent `status` has to read as "open" (there is no stored
ENUM default in this model), which `matchesCondition`'s `not_equals`
already encodes correctly without a special case.

**Staff-facing ticket replies mirror `portalService.ts`'s customer-facing
flow rather than extending it.** Both write through the same
`ticket`/`ticket_reply` object types and the same `"reply_to"`
association label, so either side's reply thread is just "every
association off this ticket whose other end is a `ticket_reply`." The
staff side (`helpDeskService.ts`'s `addStaffTicketReply`) has no
contact-ownership check - any staff member in the tenant can reply to
any ticket, there's no "this ticket belongs to this rep" concept - and
stamps `author_type: "staff"` instead of `"customer"`, which is what lets
either UI tell the two kinds of reply apart when rendering the thread.
A customer-filed ticket (`portalService.ts`'s `createPortalTicket`) gets
the same default-pipeline placement and auto-assignment call as a
staff-created one, so it doesn't skip the queue just because it came in
through the portal.

Canned replies (`canned_reply` object type: `title`, `body`) are managed
entirely through the existing generic `/records/canned_reply` CRUD - no
dedicated routes, following this codebase's "a reusable snippet is just
a record" convention (same as `page_theme`/`product`). The reply composer
loads them to prefill (not auto-send) the textarea, so a canned reply is
always a starting point a rep can edit, never a blind auto-send.

## Surveys

`modules/surveys/` - same no-JS embeddable `<form>` pattern as lead
forms/booking pages/quotes, but `Survey`/`SurveyResponse` are a dedicated
pair of tables rather than reusing the generic object model: a response
isn't really "a record of an object type" the way a Task or Quote is - a
flat answer set keyed to one specific question list fits a dedicated pair
of tables better than forcing it through `CrmRecord`.

`Survey.questions` is a loosely-typed ordered array, validated per-type at
save/render time - same tradeoff `CrmRecord.properties`/`LandingPage.blocks`
already make. `getSurveyResults` is live-computed, never cached, same
philosophy as rollups/reports/lead scoring elsewhere in this app: ratings
averaged, choices counted per option, text answers listed as-is.

## Bulk marketing email blasts

`modules/emailBlasts/` - distinct from `EmailSequence` (multi-step,
per-recipient individual enrollment): a blast is a one-time send of one
email to a whole List at once. **Deliberately reuses `List` for audience
selection** rather than reinventing it - a List is already STATIC or
DYNAMIC and `getListRecords()` already resolves either kind live, so a
blast's audience is just "whichever List this points at, resolved at send
time," and subject/body reuse the exact same `{{property_name}}`
template placeholders as sequences via `renderTemplate()`.

Every individual send goes through the exact same `sendEmail()` (and
`EmailSendLog`) as every other email path - no parallel send/log
mechanism - with each recipient's send isolated in its own try/catch
(same per-item-failure-isolation pattern as the CSV importer), so one bad
address doesn't abort the rest of the blast. A blast can only be sent
once - a second attempt on an already-`sent` blast is a clean 409, not a
silent re-send to the whole list again.

Live-verified the actual per-recipient template substitution (not just
that sending runs): two recipients' sends were logged with subjects "Hi
Hot" and "Hi Cold" respectively, proving `{{first_name}}` was filled in
per-recipient, not just once for the whole blast.

## Email deliverability: unsubscribe & suppression

Added 2026-12-01 - a real compliance/deliverability gap: nothing stopped
a marketing email going out to someone who'd already asked not to
receive one, and there was no unsubscribe mechanism at all.
`sendEmail()` (the one shared entry point every email path in this app
already goes through - sequences, blasts, the workflow engine's
`send_email` action, the direct `/email/send` route, the AI's
`send_email` tool) gained a `category?: "transactional" | "marketing"`
param, **defaulting to "marketing"** - the conservative default, since a
new call site that forgets to pass it gets suppression-checked rather
than silently bypassing it.

- **Marketing sends** check `EmailSuppression` first; a suppressed
  address gets an `EmailSendLog` row with `status: "suppressed"` and the
  function returns **without throwing or attempting SMTP** - same "log
  clearly, never silently vanish" posture the workflow engine's if/then
  skip already established. Every marketing send also gets an
  unsubscribe footer appended (`lib/unsubscribeToken.ts`'s signed,
  purpose-tagged, 1-year JWT - same pattern as `lib/portalAuth.ts`'s
  magic link).
- **Transactional sends** (team invites, portal magic links - the two
  existing call sites updated to pass `category: "transactional"`) skip
  the suppression check entirely and get no footer: an account holder
  can't "unsubscribe" from their own sign-in link.
- `GET /public/unsubscribe?token=...` - **found a real bug while
  building this**: the token was first wired as a path param
  (`/public/unsubscribe/:token`), and a real signed JWT is long enough to
  exceed Fastify's default max path-param length, 414'ing on first live
  test. Fixed by moving it to a query param, matching the convention
  `portalService.ts`'s magic-link verify route already uses for the
  identical reason.

Live-verified the complete real path: an unsubscribe link correctly
suppressed an address (idempotent - clicking it twice is a no-op, not an
error); a marketing send to that address logged `"suppressed"` and never
touched SMTP; a marketing send to a *different*, non-suppressed address
still attempted real delivery (logged `"failed"` only because SMTP isn't
configured in this dev environment - proving suppression isn't a global
kill switch); a garbage/invalid token got a clean 400.

## SEO basics

`LandingPage.metaDescription`, rendered as `<meta name="description">` by
`pageRenderer.ts` when present, plus a per-tenant
`GET /public/sitemap/:tenantSlug` and `GET /public/robots/:tenantSlug` -
the minimum a search engine actually needs to find and index a tenant's
published pages.

Deliberately **not** `...tenantSlug.xml`/`...tenantSlug.txt`: Fastify's
router (find-my-way) treats a route param as capturing the whole path
segment, so a literal extension glued onto the param would just become
part of the captured value, not a separate static suffix the router
matches on. A sitemap URL's actual `Content-Type` and XML body are what
search engines read, not its literal file extension (confirmed against
Google's own sitemap documentation), so this works regardless of URL
shape - caught during planning, before it became a live bug.

## Pages / CMS: themes and WYSIWYG preview

Pages remain block-based (`LandingPage.blocks`, typed `PageBlock[]`
rendered by `pageRenderer.ts`) - this didn't become a drag-drop visual
canvas or a rich-text engine. Two concrete gaps closed instead (2026-11-30,
ROADMAP's "CMS WYSIWYG editor"/"CMS themes" items):

**Themes**: `LandingPage.theme` (`PageTheme` enum: `DEFAULT`/`DARK`/
`BOLD`/`MINIMAL`) selects one of a small, fixed set of CSS-custom-property
presets baked into `pageRenderer.ts` (`THEME_VARS`) - never tenant-authored
CSS, so it can't widen the existing trust boundary (every block value is
still escaped/URL-checked the same as before). `PATCH /pages/:id/theme`
+ an `update_page_theme` AI tool mirror every other page-mutation route.

**WYSIWYG preview**: `POST /pages/:id/preview` takes the editor's
*current, possibly-unsaved* `{blocks, theme, metaDescription}` and runs
them through the exact same `renderPageHtml()` the public route calls -
no DB write, no parallel rendering path, so what an editor previews is
byte-for-byte what would actually go live on save+publish. `Pages.tsx`
renders the result in a sandboxed `<iframe srcDoc>` beside the block
list, re-fetched on every block/theme/meta-description change. Live-
verified: previewing an unsaved heading + `DARK` theme showed both in the
returned HTML while the page's persisted `blocks` stayed `[]`; saving,
setting the theme, and publishing then produced a public page whose HTML
matched the preview exactly (same heading text, same theme CSS variable).

## On-page analytics & A/B testing

`PageView` (one row per view, one per conversion click, live-aggregated
on read - never a rolling counter column, same "no cached value to drift
under concurrent writes" reasoning as rollups) is wired into the existing
`publicPagesRoutes.ts` page-view route as a best-effort, fire-and-forget
write that never blocks or fails the actual render.

`PageAbTest` (`modules/pages/abTestsService.ts`) splits traffic between
two *existing* `LandingPage` rows at one shared public slug
(`/public/ab/:tenantSlug/:slug`) - a weighted random pick, no sticky
session/cookie (documented scope boundary: a returning visitor could see
either variant on a later visit; fine for comparing aggregate conversion
rate across many visits, not for "consistent per-visitor experience").
The rendered variant gets one automatically appended call-to-action
button whose click is logged as a conversion for that variant before
redirecting - the tenant never has to manually wire up a conversion link
inside their page content. The convert endpoint validates the
visitor-supplied `page` query param against the test's own two actual
variant ids before logging anything against it, rather than trusting an
arbitrary id - low-stakes (marketing attribution, not access control),
but validated anyway since it's a trivial check.

Because `PageView` is per-page, a variant's A/B results include *all*
traffic to that page, not only traffic that arrived through the test - a
page viewed both via its own plain URL and via a running test accumulates
both into the same count. This is correct, not a bug: analytics are
unified per page; an A/B test's "results" are simply a slice of a page's
overall traffic.

**A real bug found live-verifying this**: the CTA button initially
rendered as a dead `href="#"`. `renderPageHtml`'s `extraCta` href went
through the existing `safeUrl()` (`lib/html.ts`), which only recognizes
fully-qualified http(s) URLs - correct for *tenant-authored* button
hrefs (the actual threat it guards against), wrong for this
server-built href, which isn't tenant input at all. Fixed by building it
as an absolute URL (`${brand.url}/public/ab/...`), the same convention
lead-form/booking-page embed URLs already use, rather than loosening the
safety check itself.

## Live chat / conversations inbox

`apps/api/src/modules/conversations/` - public widget backend
(`/public/chat/:tenantSlug/...`, same `/public/` prefix and tenant-by-slug
pattern as lead forms/booking pages) plus an authenticated inbox
(`conversationsRoutes.ts`). **The one public-facing embed in this app that
genuinely ships client-side JavaScript** (`chatWidgetRenderer.ts`, vanilla,
no framework) - lead forms and booking pages are deliberately no-JS
`<form>` pages, but live message polling is the entire point of a chat
widget and cannot be done without it.

A visitor's identity is a `visitorToken` the widget generates once and
keeps in its own `localStorage` (same-origin as the iframe, since the
embed URL is this app's own `/public/` prefix) - no login, and the same
conversation persists across page reloads. Every public route re-checks
that token against the conversation's actual `visitorToken`
(`requireOwnConversation` in `conversationsService.ts`); a mismatch throws
`VisitorTokenMismatchError`, mapped to a **404, not 403** - same
"don't confirm something exists to someone who shouldn't know" reasoning
used for restricted records and token/webhook secrets elsewhere in this
doc. A new visitor message auto-reopens a conversation the agent had
closed; an agent message never changes status on its own.

Both the widget and the authenticated `Conversations.tsx` inbox poll every
few seconds for new messages - no websockets, consistent with this app's
existing `setInterval`-processor posture elsewhere (the sequence
processor, the webhook delivery poller), not a separate decision.

Deliberately scoped down from a production live-chat product: no typing
indicators, file attachments, canned responses/bots, or offline-hours
handling.

## Background processor concurrency safety

Closes most of the "horizontal scaling" gap (added 2026-12-01) without
standing up a real job queue (Redis, a queue service) - the sequence
processor and the webhook delivery poller both now claim their due rows
with `SELECT ... FOR UPDATE SKIP LOCKED` instead of a plain `findMany`.
Since `withTenant` already wraps the entire per-tenant processing pass in
one transaction (`packages/db/src/client.ts`), the row lock the claim
query takes is held for the whole processing loop, not just the
`SELECT` - a second API instance's concurrent poller tick, running the
identical claim query for the same tenant, simply gets back **zero
rows** for anything already claimed, instead of fetching (and
re-sending/re-delivering) the same row. No new table, no new
infrastructure - this reuses the transaction the app already opens.

**The SLA poller was deliberately left as `findMany`, not given the same
treatment** - it doesn't have the correctness bug the other two have.
Its own idempotency check (`actionProperty`/`actionValue` already set to
the target value) means a second concurrent run re-scanning the same
records produces no duplicate *write*, only duplicate *read* work - and
its candidates are ordinary `CrmRecord` rows, not a dedicated queue
table, so locking them would risk contending with normal user traffic
reading/editing those same records for a benefit that doesn't exist here.

Live-verified the actual locking behavior directly (not just "it still
works"): two overlapping transactions both ran the real claim query
against the same due `EmailSequenceEnrollment` row - the first claimed it
and held the lock for 1.5s to simulate in-flight processing; the second,
issued concurrently, came back with **zero** rows for the whole window,
proving a concurrent second instance genuinely cannot double-claim it.
Single-instance correctness was re-verified separately: a real enrollment
was still processed normally (one `EmailSendLog` row, not duplicated) and
the webhook poller still ran cleanly with no regression.

## Growlyze brand theme

Added 2026-12-01, replacing the placeholder palette `styles.css`'s token
block had carried since the first UI pass (`--color-primary: #4f46e5`,
an arbitrary indigo, explicitly commented as "pending the real brand
spec"). The values below were read directly off growlyze.com's own
**computed styles** via the browser automation unblocked earlier this
session (`getComputedStyle()` on the live page's body/buttons/cards/
`:root` custom properties) - not guessed from a screenshot, not copied
from inline markup, the actual rendered values:

- **Background** `#f5f0e6` (warm cream, not white) / **text**
  `#140827` (a near-black deep navy, not pure black) - both read from the
  site's own `--background`/`--foreground` CSS custom properties.
- **Primary accent** `#f55809` (vivid orange) - the exact fill color of
  the Growlyze logo's icon background, confirmed as the same color used
  for the hero's highlighted text and the primary button border.
- **Secondary accent** `#9a57ff` (purple) - the site's "See client
  results" button background; exposed as `--color-accent-purple` for a
  future second action tier, not force-fitted into existing UI that was
  designed around a single accent.
- **Typeface**: Switzer, loaded from Fontshare's free CDN
  (`api.fontshare.com`) in `index.html` - the same font the real site
  uses, falls back to `system-ui` if that CDN is ever unreachable (the
  app never depends on it loading to be usable).
- **Corner rounding**: buttons at 12px, cards at 14-24px on the real
  site - `--radius-sm`/`--radius-md` bumped from the placeholder's
  4px/8px to 10px/16px to match that softer, rounder character without
  adding a third radius token for a distinction the app's existing UI
  doesn't need.
- The hub-nav top bar and "Book a call"-style buttons share one dark
  navy on the real site (the same `#140827` as the body text) - carried
  through to `--sidebar-bg`, so the app's top nav and the site's primary
  button read as the same material.

**A real pre-existing bug found auditing every color reference while
doing this**: `.link-button` referenced `var(--color-accent, #2563eb)` -
`--color-accent` was never defined anywhere in `:root`, so that rule had
been silently stuck on its hardcoded blue fallback the whole time,
never actually following the theme at all. Fixed to reference
`--color-primary` directly.

**A real CSS specificity bug found live-screenshotting the open hub-nav
dropdown, not in review**: `.hub-nav-tab:hover` was meant to show a dark
navy hover state, but the generic `button:hover:not(:disabled)` rule
earlier in the file actually has higher specificity than a bare
class+pseudo selector - `:not()` counts its own argument's specificity,
making that selector (0,2,1) against `.hub-nav-tab:hover`'s (0,2,0) - so
every hub tab solid-oranged on hover instead. Fixed by qualifying with
the element type (`button.hub-nav-tab:hover`, specificity (0,2,1)),
which ties the generic rule and wins on source order (defined later in
the file).

Live-verified: the auth screen, dashboard, an open hub-nav dropdown, and
the AI assistant panel all render with the new palette correctly, via
real screenshots of the running app, not just a visual read of the CSS.

## Navigation shell & the generic Object Workspace

Before 2026-11-26 the entire web app was one scrolling `Dashboard.tsx` with no
routing and no per-record detail view - Companies, Tickets, and Meetings had
backend support but zero frontend UI. `apps/web/src/`:

- **A real nav shell** (`Layout.tsx`, `react-router-dom`). Originally a left
  sidebar with every group permanently expanded - replaced 2026-12-01 (see
  "HubSpot-style top navigation" below) after direct feedback that the AI
  assistant and Settings page were both too hard to find.
- **One generic, property-driven workspace, not one page per object type.**
  `ObjectWorkspace.tsx` is mounted at `/objects/:objectTypeName[/:id]` for
  every object type - contact/company/deal/ticket/meeting/campaign and any
  custom type a tenant creates later - and renders its list/detail columns
  from that type's `PropertyDefinition`s (fetched once via
  `objectTypesContext.tsx`, the same source the sidebar uses to list every
  object type, including custom ones, with zero per-type frontend code).
  Deals keep the richer drag-and-drop `PipelineBoard` as their primary view;
  the workspace covers everything else. This is also where associations
  become visible/manageable for the first time: a record's detail view lists
  its associations across every object type and can create new ones through
  the existing generic `POST /associations` - no new backend code.
- **HubSpot-style filters and saved Views on every object list** (added
  2026-12-01, direct follow-up feedback: "add filter and view contacts and
  all other objects like that"). `ObjectList`'s `FilterBar` builds an
  ad-hoc `{match, conditions}` group (property/operator/value rows) from
  the object type's own `PropertyDefinition`s; `GET /records/:objectTypeName`
  now accepts that group as a JSON-encoded `?filter=` query param,
  re-validated server-side with the exact same `FilterConfigSchema` a
  saved list's `filterConfig` uses (`lib/conditionMatching.ts`) - an
  ad-hoc filter and a saved one can never drift in shape. Clicking "Save
  as view" doesn't introduce a new concept: it's a `POST /lists` call
  (type `DYNAMIC`) against the *existing* Lists feature - a saved View
  and a dynamic List are the same underlying row, just surfaced as tabs
  above the table instead of only on the dedicated `/lists` page. A
  selected view tab fetches via the already-existing
  `GET /lists/:listId/records`, so this needed almost no new backend code
  - `matchesFilter` (the all/any-of-conditions evaluator) was lifted out
  of `listsService.ts` into the shared lib specifically so both paths
  stay one implementation. Column headers sort client-side; a bare "Load
  more" button extends the unfiltered/ad-hoc-filtered page by `PAGE_SIZE`
  (a saved view has no pagination at all, matching `getListRecords`'s
  existing "fetch the whole dynamic membership" behavior for DYNAMIC
  lists). Live-verified: an ad-hoc filter narrowing 3 contacts to 2 by
  `email contains "acme.com"`, saving it as a view, and fetching that
  view back - all via real HTTP against a running tenant - plus the
  identical flow driven through the actual browser UI (see "Browser-level
  visual QA").
- **`GET /auth/me`** is the one place the client learns who's logged in
  (name, role, tenant) - the JWT itself is never decoded client-side.

## HubSpot-style top navigation, a persistent Settings menu, and an always-visible AI assistant

**The problem, reported directly**: the original left sidebar
(`Sidebar.tsx`, removed 2026-12-01) rendered every group - CRM, Marketing,
Automation, Insights, Tools - fully expanded, all at once, by default:
roughly 35+ links stacked vertically with no limit. Two consequences, both
reported as real usability failures rather than found in review: the AI
assistant was just the 3rd of 5 links in the "Tools" group, easy to miss
entirely; and Settings/Billing sat at the very bottom of that whole list,
under an "Admin" heading only visible after scrolling past everything
else. Neither was undiscoverable by accident - they were simply buried.

**The fix** replaces the sidebar with HubSpot's actual information
architecture, not just a cosmetic adjustment:

- **`HubNav.tsx`** - a single row of "hub" tabs (CRM, Marketing, Sales,
  Service, Automation, Reporting, Tools, plus Custom objects when a
  tenant has any) across the top of the page, each opening a dropdown of
  its own links on click - one group visible at a time, not all 35+
  links permanently on screen. Folding a tenant's custom object types
  into their own "Custom objects" tab is the same logic the old sidebar
  had, moved here. A dropdown closes on an outside click, `Escape`, or
  navigating (so it never lingers over the new page).
- **The hub split itself follows HubSpot's real categorization**
  (`navGroups.ts`, corrected 2026-12-01 after direct follow-up feedback -
  the first pass had simply rendered the old sidebar's groups
  horizontally, which still dumped Sales Hub and Service Hub tools into
  one "CRM" bucket). CRM now holds only the core shared records
  (Contacts/Companies/Deals/Tickets/Conversations/Meetings/Tasks); Sales
  and Service are their own tabs for the tools specific to each
  (Quotes/Playbooks/Calling/Documents/Videos/Sequences under Sales;
  Knowledge base/SLA automation/Surveys under Service, matching real
  HubSpot's placement of feedback surveys under Service Hub, not
  Marketing); Automation is now just Workflows, a genuinely
  single-purpose hub rather than mixed with Sequences.
- **`AdminMenu.tsx`** - Settings/Billing moved into a gear-icon (⚙) dropdown
  that lives in the header's top row, next to the user's name and Log
  out - always on screen, on every page, regardless of which hub tab is
  open. This is the direct fix for "where is the settings page": it no
  longer depends on scrolling to the bottom of anything.
- **`AssistantWidget.tsx`** - the AI assistant is no longer a nav
  destination you have to go find at all. It's a floating circular button
  fixed to the bottom-right corner of every authenticated screen
  (`Layout.tsx` renders it once, outside the routed `<Outlet>`), opening a
  slide-up chat panel in place - the same pattern HubSpot's own Breeze AI,
  and most other product copilots, use. The chat logic itself (`POST
  /assistant`, history, the clear-chat call) was extracted into a shared
  `useAssistantChat()` hook so the floating widget and the still-reachable
  full `/assistant` page (unchanged, just no longer linked from the nav)
  share one real implementation instead of two copies of the same
  API-calling code.
- Two label-position variants that deliberately keep a control on the same
  line as its text - checkbox labels (`.checkbox-field`, e.g. the
  permission-set checkboxes in Settings) and `.button-like-label` (file
  upload buttons) - already set their own `display` with higher
  specificity than the nav rework touched, so neither needed a change.

**Live-verified** (this dev environment's browser automation - see
"Browser-level visual QA" below): a hub tab's dropdown opens correctly
over the page content, the gear menu lists Settings/Billing and
navigates correctly, and the AI widget opens, renders the chat form, and
closes - all via real clicks against the running app, not just a static
screenshot.

## Settings & roles

`User.role` (`owner | admin | member`, a plain string - see "Core data
model") gates real functionality, via `apps/api/src/lib/roles.ts`'s
`requireCapability()` (superseded `requireRole()` - see "Permissions &
teams" below):

- **Re-reads the role from the database on every call, not from the JWT.**
  `session.role` is a claim baked into the token at login; trusting it would
  mean demoting someone from admin to member doesn't take effect until their
  existing 7-day token expires - exactly backwards for an access-control
  check that's supposed to apply immediately. Found live while verifying this
  feature (see `docs/CHANGELOG.md`), not a hypothetical.
- **Team invites reuse the Calendar OAuth callback's pattern**: a signed,
  purpose-tagged JWT (`purpose: "user_invite"`, 7-day expiry) carries the
  invite instead of a persisted row, emailed via the existing SMTP mini-app.
  `POST /auth/accept-invite` verifies it and creates the `User` directly -
  nothing to clean up if it's never accepted.
- **Object/property management** is a UI over the already-existing
  `objectTypesService`/`propertiesService` endpoints (used by the AI
  assistant and API since before this feature) - Settings doesn't introduce a
  separate, more-powerful write path.
- **"Last owner" protection (added 2026-11-30):** `usersService.ts`'s
  `assertNotLastOwner()` blocks demoting (`updateUserRole`) or removing
  (`removeUser`) a user who currently holds the `owner` role when they're
  the tenant's only one (`LastOwnerError`, mapped to **409**) - a no-op
  check for every other user/role change, so it never blocks ordinary
  team management. Live-verified: demoting or deleting the sole owner was
  rejected; inviting a second owner then demoting/removing the first
  succeeded; demoting/removing that second (now sole) owner was rejected
  again.

## Permissions & teams

HubSpot-style **custom permission sets** (a named, capability-checklist
alternative to the fixed role) and **Teams** (organizational grouping) -
deliberately *not* HubSpot's deeper team-based record-visibility rules,
which are a separate, much larger feature. `apps/api/src/modules/
permissionSets/` and `apps/api/src/modules/teams/`:

- **Backward-compatible by construction, not by convention.** Every
  existing `requireRole(["owner","admin"])` call site (~8, across users/
  tenant/billing/webhooks/tokens/inbound-webhooks) was replaced with
  `requireCapability(req, "manage_x")`
  (`manage_team | manage_account | manage_billing | manage_integrations` -
  mapped 1:1 from the routes that already existed, not a broader
  capability matrix). `requireCapability` checks the user's assigned
  `PermissionSet` if one exists; if not - true for every user created
  before this feature, and every user in a tenant that never creates a
  permission set - it falls back to *exactly* the old owner/admin check.
  Live-verified: demoted a user to member via direct SQL (bypassing the
  API, which would have been self-locking), confirmed every gated route
  still 403s identically to before this feature existed, then created a
  permission set with only `manage_integrations`, assigned it, and
  confirmed that user could manage API tokens/webhooks but still got 403
  on billing/team/account.
- **`GET /auth/me` computes and returns `capabilities: string[]`** - the
  frontend (`Layout.tsx`, `Settings.tsx`, `Billing.tsx`) only ever checks
  `me.capabilities.includes(...)` and never needs to know permission sets
  exist at all; the same `capabilitiesFor()` function backs both the API
  response and the server-side `requireCapability` check, so the two can
  never disagree about what a user can do.
- **Teams were organizational grouping only at first** - `Team` +
  `TeamMembership`, displayed and manageable from Settings. **Updated
  2026-11-28**: teams now also gate record visibility - see "Team-based
  record visibility" earlier in this doc. `TeamMembership` itself didn't
  change; a team just gained a second use.
- **Cross-tenant isolation verified live**, not just assumed from RLS: a
  second tenant's owner got an empty team list and a failed (if generically
  -500'd, rather than a clean 404 - consistent with every other
  `findFirstOrThrow`-based "not found in this tenant" check elsewhere in
  this codebase, not a new gap) delete attempt against the first tenant's
  team.

## Finer permission matrix

`lib/roles.ts`'s `ObjectAction`/`checkObjectAction`/`requireObjectAction`/
`assertObjectAction` - a third, orthogonal axis alongside capabilities
(account-level admin actions) and visibility (WHICH records). This one
governs WHAT ACTIONS a permission-set-assigned person may take on a given
object type (view/create/edit/delete - `canDelete` is enforced by
`DELETE /records/:type/:id`, added 2026-11-30 alongside generic record
deletion).

Same backward-compatibility shape as every other check in this app: a
`ObjectPermission` row's absence for a (permission set, object type) pair
means unrestricted; a user with no permission set at all - still the
common case - is completely unaffected; an owner/admin always bypasses it.
`requireObjectAction` (routes, opens its own `withTenant`, same convention
as `requireCapability`) and `assertObjectAction` (the AI assistant's
tools, which already have an open `db` from their own `withTenant` call)
share one `checkObjectAction` core, so a human and the AI can never
disagree about what's allowed - wired into all 4 `recordsRoutes.ts`
endpoints and the AI's `create_record`/`list_records`/`get_record`/
`update_record` tools. An API-token session skips the check entirely -
already authorized at a coarser grain by its own scope allowlist, and a
token has no permission set to look up in the first place.

`PUT /permission-sets/:id/object-permissions` does a whole-matrix replace
(send every rule you want kept), same shape as `update_page_blocks` -
not an incremental patch.

Live-verified with real cross-user enforcement: a permission set denying
create/edit (not view) on one object type correctly blocked a real
member-role user from creating a record of that type (clean 403), left
every *other* object type completely unaffected for that same user, left
the tenant owner able to create regardless (bypass), and left a
*different* member with no permission set assigned completely unaffected
(backward compatibility).

## Action-level scope for object permissions

Phase 1 (Core CRM), Part 3 (Permissions & Data Visibility) of the phased
upgrade roadmap - an upgrade to the finer permission matrix above, grounded
in a real HubSpot community request: "let a rep edit/delete their own
records but not a teammate's" (HubSpot's own permission model only offers
Owned-only/Team-only/Everything at the *view* level, not per action -
users have been asking for the same control on edit/delete for years).

`ObjectPermission.canEdit`/`canDelete` (booleans) are replaced by
`editScope`/`deleteScope` (`ObjectActionScope`: `NONE`/`OWN`/`TEAM`/`ALL`).
`ALL`/`NONE` are exactly the old `true`/`false`; `OWN`/`TEAM` are new.
`view`/`create` are untouched - they stay plain booleans (view visibility
is already handled per-record by `CrmRecord.visibleTeamId` elsewhere, and
create has no existing record to own).

`lib/roles.ts`'s `recordMatchesScope(db, { tenantId, userId, scope, record
})` is the one place this is evaluated: `OWN` matches when the record's
`owner_id` property (the same `USER`-fieldType property every default
object type already seeds, and the convention every owner-aware feature -
territory routing, round-robin assignment, help desk queues - already
reads/writes) equals the acting user; `TEAM` is `OWN` plus the record's
`visibleTeamId` matching one of the user's own teams (the exact same
membership check team-based record visibility already uses, reused here
as an action-scope check instead of a view-visibility one). An object
type with no `owner_id` property just never satisfies `OWN`/`TEAM` - inert,
not a crash. `ALL` always matches; `NONE` never does; `OWN`/`TEAM` fail
closed when no record is available to check against.

Single-record routes (`PATCH`/`DELETE /records/:type/:id`, restore, purge,
plus the record-scoped routes in `campaignAssetsRoutes.ts`,
`companyHierarchyRoutes.ts`, `emailRoutes.ts`, `engagementsRoutes.ts`,
`smsRoutes.ts`) pass the record's id into `requireObjectAction` so
`OWN`/`TEAM` can be evaluated; omitting it (there's nothing to check
against) fails closed, same as `NONE`. The bulk-action route
(`POST /records/:type/bulk`) can't resolve `OWN`/`TEAM` once for a whole
batch - different records may have different owners/teams - so it only
rejects upfront on `NONE` (`resolveHumanObjectActionScope`) and otherwise
checks each record individually inside its existing per-record loop,
reusing the same partial-success behavior (`{ recordId, ok, error }` per
row) the loop already had.

One known, accepted gap: `GET /records/:type/deleted` (the recycle-bin
list) checks `delete` with no specific record in scope, so an `OWN`/`TEAM`-
scoped admin can't currently view that list at all (only `ALL`/`NONE`
resolve meaningfully there) - a narrow limitation on an already-coarse
recycle-bin permission, not a correctness issue for any tenant using the
default `ALL` scope (unaffected either way).

Web: `Settings.tsx`'s object-permissions editor keeps plain checkboxes for
View/Create, and gained a 4-option `<select>` (Everyone's records / Own +
team's records / Only own records / Not allowed) for Edit/Delete.

## Field-level permissions

A second, finer layer under `ObjectPermission` (added 2026-12-01, closing
a real HubSpot parity gap): WHICH PROPERTIES of an object type a
permission set may view/edit, not just whether the object type as a
whole is - e.g. hiding a `ssn` field from most reps while leaving the
rest of the `contact` record visible. `FieldPermission` (unique on
`permissionSetId`+`objectTypeId`+`propertyName`) has the exact same
"row absence = unrestricted" backward-compatibility shape as every other
permission check in this app, and the exact same owner/admin bypass.

**Deliberately enforced as a wrapper AROUND `recordsService.ts`'s
existing calls, not inside them** - `lib/roles.ts`'s `getViewFieldRules`/
`redactProperties` (read side) and `assertFieldsEditable` (write side)
are called from `recordsRoutes.ts`'s four endpoints and the AI
assistant's `create_record`/`list_records`/`get_record`/`update_record`
tools, the same call sites `requireObjectAction`/`assertObjectAction`
already wrap. `recordsService.ts` itself - and its many other callers
(workflow engine, dedup, import/export, ...) - is completely unchanged,
so this couldn't introduce a regression in any of those paths. A
restricted property is **redacted** from a read (quietly absent from the
returned `properties`, not nulled - indistinguishable from "this record
never had that property set"), and **rejected** from a write with a
named `ForbiddenError` (403) - never silently dropped, so a caller never
mistakes a rejected write for a successful one.

`PUT /permission-sets/:id/field-permissions` replaces the whole rule set
for **one object type at a time** (not the whole permission set, unlike
`object-permissions`) - a tenant configures field rules one object type
at a time in the UI, so a global replace on every save would wipe out
every other object type's already-configured rules.

Live-verified with real cross-user enforcement: a permission set with
`contact.ssn` set to `canView: false, canEdit: false` - a restricted
member's `GET` on a contact (both single-record and list) came back
with `ssn` completely absent from `properties` while every other field
was intact; the same member's `PATCH` attempt to change `ssn` was
rejected with a clean 403 naming the exact property; the same member
editing a *different*, unrestricted field on the same record succeeded
normally; the owner saw `ssn` the whole time (bypass).

## Billing

Real SaaS billing - Growlyze charges tenants, one Stripe subscription per
tenant (not per user, unlike a per-seat product). `apps/api/src/modules/billing/`:

- **Tenant identity flows through Stripe's own metadata, not a lookup.** A
  webhook event carries no tenant context by default, and `Subscription` is a
  tenant-scoped table under RLS - so resolving "which tenant does this
  Stripe customer belong to" can't be an RLS-bypassing query. Instead,
  `tenantId` is set in `metadata` on both the Checkout Session and (via
  `subscription_data.metadata`) the Subscription object itself at creation
  time, so every later webhook event already carries it.
- **Checkout/portal redirect the full browser**, same pattern as the
  Calendar OAuth connect flow: the client gets a URL from a `POST`, then sets
  `window.location.href` to it; the return trip carries a one-shot
  `?billing=success|cancelled` query param read once and stripped (same
  `useCalendarRedirectResult` pattern, duplicated as `useBillingRedirectResult`
  in `Billing.tsx`).
- **The webhook route needs the exact raw bytes Stripe sent** to verify its
  signature, not a re-parsed-then-reserialized JSON object. Its route module
  is deliberately *not* wrapped with `fastify-plugin`, so overriding the
  `application/json` content-type parser to buffer mode stays scoped to that
  one route's encapsulation context instead of breaking every other route's
  JSON body parsing (the inverse of why `plugins/auth.ts`'s hook *is*
  wrapped with `fastify-plugin` - here we want containment, there we needed
  escape).
- Not yet live-verified against a real Stripe account (schema, routes, and
  UI are built and typecheck/build clean; the checkout → webhook →
  `Subscription` row round trip needs a real `STRIPE_SECRET_KEY`/
  `STRIPE_WEBHOOK_SECRET`/`STRIPE_PRICE_ID` to exercise for real) - see
  `docs/ROADMAP.md`.

## Integration platform

HubSpot-style integration surface for a single tenant's own tools (Zapier,
Make, a script) - deliberately distinct from the (still deprioritized) app
marketplace, which would be about outside developers building apps for
other tenants to install. `apps/api/src/modules/apiTokens/` and
`apps/api/src/modules/webhooks/`:

- **Scoped private app tokens**, not one all-or-nothing key. Five
  capability-level scopes (`crm.read`, `crm.write`, `automation.read`,
  `reports.read`, `webhooks.manage`) - not a per-object-type matrix, which
  would require threading scope checks through every existing route and
  risk missing one. Only `tokenHash` (SHA-256 - a 256-bit random token needs
  no slow hash, unlike a password) is stored; the plaintext is shown exactly
  once, at creation.
- **A centralized, fail-closed route allowlist**, not scope checks scattered
  across route files. `plugins/auth.ts`'s `TOKEN_ALLOWED_ROUTES` (mirrors
  the existing `PUBLIC_ROUTES` Set convention) is the one place that defines
  what a token session can reach at all; a route not listed there is 403
  before its handler runs, so a new route added later is excluded from the
  token surface by default. This meant **zero changes to any existing
  route file** (records/associations/reports/workflows/sequences) to expose
  them to tokens.
- **Outgoing webhook dispatch hooks into the existing trigger-evaluation
  call site**, not new instrumentation in `recordsService`/
  `associationsService`. `workflowEngine.ts`'s `evaluateTriggers` - already
  invoked from inside the same transaction as every record/association
  mutation - calls `dispatchWebhookEvent` right alongside running matching
  workflows, writing one `WebhookDeliveryLog` row per active subscription.
  Actual HTTP delivery happens later, out of band, via a 15-second
  `setInterval` poller (`webhookDelivery.ts`) - same single-instance
  polling shape as the email sequence processor, just a faster retry
  schedule (immediate/+1min/+10min, 3 attempts) since webhook consumers
  expect near-real-time delivery, unlike an email send. Each delivery is
  HMAC-SHA256 signed (`X-Nova-Signature`) with the subscription's own
  secret.
- **Incoming webhooks are a different mechanism from "call the API with a
  token."** A token proves identity via a header; an incoming webhook is a
  per-source, unguessable URL (`${APP_URL}/api/inbound/:token`) that needs
  no header at all, for senders that can only POST to a plain URL
  (typical no-code/webhook-only tools). Pre-bound to exactly one object type
  at creation, it writes through the exact same `createRecord()` every
  other path uses - no parallel write logic. The route lives under a new
  `/inbound/` prefix in `plugins/auth.ts`, same unauthenticated-prefix
  pattern as `/public/`, and - like the OAuth redirect URI - needs the
  `/api` prefix in its public URL so the dev proxy/nginx actually route it
  to this server instead of falling through to the SPA (a real bug caught
  and fixed during live verification of this feature).
- **Two RLS-bypassing lookup functions are the one carve-out**, not a
  general exception - see "Security model" above for why they're narrow and
  safe by construction.

### App marketplace page (user-facing) vs. the developer platform above

Two different things share the word "integrations," and it's worth keeping
them apart:

1. **The developer platform above** (tokens/webhooks) - the building blocks.
2. **`apps/web/src/Marketplace.tsx`** (`/marketplace` route, in the "Tools"
   hub tab, visible to every user - connecting your own Google
   Calendar isn't an admin action) - a browsable, HubSpot-style page of
   *specific* integrations built on top of (1): Google Calendar is a real,
   working connect/disconnect card (reuses the existing OAuth flow from
   `Calendar.tsx`); Zapier/Make/Typeform are "connect via API" cards that
   link straight to Settings -> API & Webhooks, since those genuinely are
   already connectable today through private app tokens and incoming
   webhooks - not a placeholder; Slack/Gmail/Outlook are honestly labeled
   "Coming soon" (no OAuth app registered for them yet), not faked as
   working.

A **true third thing stays deprioritized**: outside developers building an
installable app that other tenants add from a public listing (OAuth app
registration, app review, a public listing surface). Nothing in this
section is that - every card here is either Nova's own first-party
integration or a pointer back at this tenant's own developer platform.

Settings supports a `?tab=integrations` query param
(`useSearchParams` in `Settings.tsx`) specifically so the marketplace
page's "Connect via API" / "Build your own" links land directly on the
right tab instead of dumping the user on Settings' default "Team" tab.

## Visual workflow & sequence builders

Both engines (`workflowEngine.ts`, `sequencesService.ts`'s processor) were
already fully functional end to end before this - the gap was entirely UI:
`Workflows.tsx`/`Sequences.tsx` only listed and toggled them. The builders
call the exact same `POST /workflows`, `POST /workflows/:id/actions`,
`POST /sequences`, `POST /sequences/:id/steps`, `POST /sequences/:id/enroll`
endpoints that already existed for API/AI use - no parallel "UI write path".

- **Per-action-type forms**, not a generic JSON textarea: `update_property`,
  `create_record`, `create_association`, and `send_email` each render their
  own fields (and `create_association` reuses the same object-type ->
  record-search picker pattern as the Object Workspace's associate UI),
  since each action's `config` shape is genuinely different - a single
  generic form would just be a worse JSON editor.
- **A real latent bug found and fixed before it could bite**: both
  `addWorkflowAction` and `addSequenceStep` numbered a new row's `order` by
  counting existing rows (`workflow.actions.length` /
  `stepCount`). That's correct only as long as nothing is ever deleted -
  the builder's first real feature requirement (a "Remove" button) would
  have made it collide: delete the row at order 1 from `[0,1,2]`, add a new
  one, and `count=2` produces `order: 2`, hitting the same
  `(workflowId, order)` / `(sequenceId, order)` unique constraint as the
  surviving row. Fixed to compute `max(order)+1` instead, before `DELETE`
  routes were added. Live-verified: created three actions, deleted the
  middle one, added a fourth, confirmed no collision and that the surviving
  actions still ran in their original relative order (gaps in the sequence
  are fine - the engine already iterates by `orderBy: { order: "asc" }`).
- **A second real bug found during verification**: `enrollRecord` threw a
  plain `Error` for "sequence is inactive" / "sequence has no steps" -
  since `apps/api/src/server.ts`'s error handler doesn't special-case
  generic `Error`, this surfaced as an opaque 500 instead of the clear
  validation message, right on the path the new "Enroll" button exercises
  constantly. Fixed with a dedicated `SequenceEnrollmentError` mapped to
  400, same convention as every other domain error in this codebase
  (`CalendarNotConnectedError`, `BillingNotConfiguredError`, ...).

## Workflow conditional actions (if/then)

Closes a real gap against HubSpot's workflows (if/then branches): before
this, every `WorkflowAction` ran unconditionally whenever its workflow
fired - the only filtering was at the *trigger* level
(`triggerConfig.propertyName`/`toValue` for `property_changed`), never
per-action. `WorkflowAction.condition` is an optional `{property,
operator, value?}` - the exact same shape `lib/conditionMatching.ts`
already defined for Lists/lead-scoring/SLA rules, not a fourth copy of
"does this record match" logic. `null`/omitted runs unconditionally,
byte-for-byte the previous behavior - zero change for every existing
workflow.

`actionConditionMatches()` in `workflowEngine.ts` fetches the triggering
record's properties **fresh from the DB** to evaluate the condition,
rather than reusing `ctx.after` - `ctx.after` is the full property set
for `record_created`/`property_changed` but only `{label, toRecordId}`
for `association_created`, so a fresh fetch is the one approach that's
correct for all three trigger types and also reflects anything an
earlier action in the same run already wrote. A skipped action logs
`workflow.action.skipped` to the audit log (not silence, and not an
error) so "why didn't this run" is always answerable from the audit
trail.

Live-verified with a real two-contact test: a workflow on
`contact.record_created` with an `update_property` action gated by
`{property: "lead_source", operator: "equals", value: "referral"}` -
a contact created with `lead_source: "referral"` came out with
`tier: "gold"` set; a contact created with `lead_source: "ads"` had no
`tier` property at all, proving the action was genuinely skipped, not
run with an empty value.

## Manual engagement logging (added 2026-12-05)

Every HubSpot object page has a row of Note/Call/Task/Email/Meeting buttons
above its activity timeline, letting a rep log what actually happened - a
call that took place outside the app, a thought worth recording, a quick
task or meeting - directly from the record they're looking at. Nothing like
this existed anywhere in this app: `RecordTimeline.tsx`
(`getRecordTimeline()` in `trackingService.ts`) was entirely read-only,
assembled only from automatic sources (website tracking, sent emails, real
Twilio calls, the generic audit trail). There was no way for a human to put
anything into it.

`EngagementComposer.tsx`, rendered above `RecordTimeline` in
`ObjectWorkspace.tsx`'s `RecordDetail`, closes that gap with a Note / Call /
Task / Meeting button row (Email was deliberately left out of this pass - a
one-off "send one email to this record" composer needed real send
infrastructure beyond what `emailSender.ts` offered at the time, which only
sent as part of an `EmailSequence` step; that fast-follow shipped
2026-12-07, see "One-off email composer" below).
Genuinely new, and entirely generic (zero `objectType.name === ...`
branching anywhere in this feature - it works identically whether you're on
a contact, a deal, or a custom object):

- **Note** is the one engagement type with nothing to reuse - a new `Note`
  model (`recordId` is a plain string, not a `CrmRecord` relation, same
  reasoning as `AuditLog.recordId`/`CallActivity.recordId`: a note must
  outlive the record it was written about). `getRecordTimeline()` now
  queries it directly alongside its other sources.
- **Call** reuses the existing `CallActivity` model outright - the real
  Twilio-backed calling feature (`callingService.ts`) already writes one row
  per call; a manually logged call just writes the same row directly
  (`status: "COMPLETED"`, placeholder `fromNumber`/`toNumber` since a call
  that happened on someone's cell phone has no real caller-id to record) via
  a new `notes` column, so "what was discussed" has somewhere to live that a
  Twilio-tracked call never needed.
- **Task** and **Meeting** aren't new models at all - `task` and `meeting`
  are already full object types. Quick-logging one is just the existing
  `createRecord` + the existing `createAssociation` linking it back to the
  record you're on - it even still fires any workflow a tenant has wired to
  that object type's `record_created` trigger, exactly as if the task/meeting
  had been created the long way through its own object page.

All four live behind one new endpoint,
`POST /records/:objectTypeName/:id/engagements`
(`engagementsService.ts`/`engagementsRoutes.ts`), gated the same way as
every other record route (`requireObjectAction` + the record's own
visibility rules via `resolveRecordViewer`/`getRecord`, not just tenant
membership).

The one piece that needed new wiring: quick-logging a task/meeting creates a
*different* CrmRecord, so none of its own rows are scoped to the record you
were actually viewing - without something extra, it would stay invisible in
that record's own Activity timeline until you went and found it under
Associations. The fix is a `recordAudit` call scoped to the *originating*
record's id with `action: "engagement.logged"` and a rich `after.summary`;
`getRecordTimeline()` recognizes that one action specially and renders it
with its own `"task"`/`"meeting"` kind and icon instead of the generic
one-line audit entry every other action gets reduced to there.

### Manual meeting sync to Google Calendar (added 2026-12-09)

The public meeting-booking page (earlier in this doc) already creates a real Google
Calendar event when a visitor books a slot; quick-logging a meeting the
way above only ever created the CRM record, with no calendar involvement -
a real asymmetry between the two ways a Meeting can come into existence.
Closed it the same way the rest of this app closes a gap: reuse, not a
parallel integration. `logEngagement`'s meeting branch now calls the same
`calendarService.createEvent` the booking flow uses, through a small
`trySyncMeetingToCalendar` helper that:

- Is skipped entirely for non-`USER` actors (`reason: "not_applicable"`) -
  the AI assistant can log a meeting too, but has no personal Google
  Calendar to sync to (it has its own separate `create_calendar_event`
  tool for when a *person* asks it to put something on calendar).
- Never throws and never blocks the CRM record from being created - a user
  with no calendar connected (`CalendarNotConnectedError`, same class the
  booking flow and the AI assistant tools already surface) or a transient
  Google API failure just means the meeting stays CRM-only, exactly as it
  did before this existed.
- When the origin record is a contact, invites their `email` property as
  an attendee - same as the booking flow invites the visitor who booked.
- On success, stores the Google event's `htmlLink` in the meeting record's
  existing `location_url` property (already part of the `meeting` object
  type's schema, unused by the quick-log path until now) so there's a way
  back to the real event from the CRM record.

The quick-log form gained a duration selector (15/30/45/60 min, default
30) - needed to compute an `end_time`/event end, which a calendar event
requires but the original quick-log form never asked for. The API returns
a `calendarSync` result (`{ synced: true }` or `{ synced: false, reason }`)
alongside the created record; `EngagementComposer.tsx` shows a one-line
notice when it didn't sync, naming why, rather than silently dropping it.

## Two-way SMS (added 2026-12-05)

HubSpot's own SMS is widely considered weak: it's bolted onto Conversations
rather than built as a first-class channel, has no real opt-out
enforcement beyond a UI checkbox, and surfaces almost nothing about *why*
a text failed to deliver. This reuses the exact same per-tenant Twilio
number `TwilioConnection` already provisions for calling
(`callingService.ts`'s `connectTwilio`), so there's no second onboarding
step - a tenant with calling connected can text immediately.

- New `SmsMessage` model (reuses the existing `CallDirection` enum rather
  than a duplicate one; `recordId` is a plain nullable string, same
  "must outlive the record" reasoning as `CallActivity.recordId`) and
  `SmsOptOut` (`optedInAt` null = currently opted out; the row is never
  deleted on a STOP -> START cycle, so opt-out history stays auditable).
- `smsService.ts`'s `sendSms` mirrors `placeCall`'s exact contract:
  `TwilioNotConnectedError`/`SmsOptedOutError` are precondition failures
  that throw before anything is persisted, but once a row exists, a
  Twilio-side send failure is caught and recorded as a `FAILED` row
  (with Twilio's own error code attached) rather than thrown - the direct
  UI caller always gets back a real message, never a thrown error.
- The actual differentiator vs. HubSpot: `recordInboundSms` automates the
  standard carrier-compliance keywords. STOP/STOPALL/UNSUBSCRIBE/CANCEL/
  END/QUIT opt a number out and **block** every future send via
  `SmsOptedOutError` - not merely a UI warning a rep can ignore.
  START/UNSTOP/YES clears the opt-out. HELP sends a support contact
  auto-reply. All three send a real TwiML auto-reply back to the carrier,
  same as a real SMS provider's own compliance handling.
- `connectTwilio` now also sets `SmsUrl` on the purchased number
  (alongside the existing `VoiceUrl`/`StatusCallback`) so inbound texts to
  a newly-provisioned number land at `/public/sms/inbound/:tenantId`.
  Documented limitation: a tenant who connected calling *before* this
  shipped won't have `SmsUrl` set on their already-purchased number -
  they'd need to disconnect/reconnect Twilio under Calling settings to
  pick it up; this intentionally does not bulk-update existing Twilio
  numbers.
- New `SmsThread.tsx`, a dedicated chat-bubble conversation thread on every
  record's detail page - deliberately its own component, not another
  `EngagementComposer` tab, since sending a text is a live action (hits
  Twilio) and an inbound reply can arrive asynchronously while the rep is
  looking at the page. It's the one section on the page that polls (every
  10s) for exactly that reason. The phone number field prefills from the
  record's own `phone` property when one exists, but stays editable - not
  every object type has one. A live character/segment counter approximates
  GSM-7 segmentation (160 chars for one segment, 153 per segment once
  concatenated).
- New `send_sms` workflow action (`workflowEngine.ts`), modeled directly on
  the existing `send_email` action: same `{{property}}` templating via
  `renderTemplate`, same "no usable destination on this record" error. Since
  `sendSms` itself never throws on a Twilio-side failure (see above), the
  action explicitly checks the returned status and throws when it's
  `FAILED`, so a workflow run still reports that step as failed.
- `getRecordTimeline()` now also surfaces SMS messages (both directions)
  alongside calls/emails/notes, truncated the same way a long Note is.

## Communications analytics (added 2026-12-05)

HubSpot shows open/click rate analytics for email; this extends the same
idea to Calls and SMS, as a new "Communications" section on the Reports
page (`reportsService.ts`'s `getCommunicationsAnalytics`, `Reports.tsx`'s
`CommunicationsAnalyticsSection`).

- Purpose-built, not routed through `CustomReport`'s generic
  groupByProperty model (`getPropertyBreakdown` just above in
  `reportsService.ts`) - that model groups `CrmRecord` by a property value,
  and `EmailSendLog`/`CallActivity`/`SmsMessage` aren't `CrmRecord`s at all,
  so it has no way to aggregate them.
- Live-computed on every request, no caching/materialization - same
  philosophy as every other report in this app (`getOverview` above,
  `pagesService.ts`'s `getPageAnalytics`). Fetches each table's rows once
  per request (no per-week query), buckets in a JS `Map` - identical
  technique to `getPageAnalytics`'s `byDay` bucketing, just keyed by
  epoch-week instead of day.
- Metrics: Email - open rate (opened ÷ sent, not ÷ all attempts - can't
  open something that failed to send), click rate, failed/suppressed rate.
  Calls - connect rate (`COMPLETED` ÷ outbound calls only, since
  `createdBy` is `"system:inbound_call"` for inbound and isn't a
  meaningful "did we reach them" signal), no-answer rate, average
  duration. SMS - delivered rate, failed/undelivered rate, replies
  received (inbound count - a stat HubSpot doesn't surface well), and
  currently-opted-out count (`SmsOptOut` rows with `optedInAt IS NULL`
  right now, not ever-opted-out historically).
- Trend charts are bucketed by WEEK (last 12), not day: `Charts.tsx`'s
  hand-rolled `LineChart` renders a text label under every single point
  with no collision handling, so a 30-point daily series would be
  unreadable overlapping text - 12 points is exactly what it already
  handles cleanly elsewhere in this app. No new charting library or
  component; reuses `BreakdownChart` exactly as-is.
- Not visibility-gated by team (no `viewer` param, unlike `getOverview`) -
  these are activity logs, not `CrmRecord`s, matching the same posture
  `trackingService.ts`'s `getRecordTimeline` already takes.
- New `@@index([tenantId, createdAt])` on `CallActivity` and `SmsMessage`
  (`EmailSendLog` already had one) - this report is the first thing in
  this app to aggregate either table by tenant + date range.

## Workflow execution transparency (added 2026-12-04)

The single most common complaint from teams switching off HubSpot: a
workflow's history view tells you an enrollment happened, but not *why* a
given action did or didn't run - you're left guessing from the record's
current state. This closes that gap without any new infrastructure, by
surfacing the engine's own existing decisions rather than reconstructing
them after the fact.

`evaluateTriggers()` in `workflowEngine.ts` already wrote an `AuditLog` row
for every action outcome (`workflow.action.skipped` / `workflow.action.<type>`
/ `workflow.action.failed`) - that was always the source of truth, but it
was generic (shared with every other kind of audit entry) and never grouped
by "this one time the workflow fired." Two new models, `WorkflowRun` and
`WorkflowRunStep`, are written **additively** alongside those same audit
rows (not instead of them) - one `WorkflowRun` per matched enrollment, with
one ordered `WorkflowRunStep` per action attempted. `WorkflowRunStep`
intentionally has no FK to `WorkflowAction` (just a plain, nullable
`actionId`) - an action can later be edited or removed
(`updateWorkflowAction`/`removeWorkflowAction` in `workflowsService.ts`)
while a past run's trace must stay exactly as it was; `actionType` and a
plain-language `summary` are captured as values at run time, not looked up
live.

A run's `status` is derived once its whole step list is known: `SUCCESS` if
every step `RAN`, `FAILED` if every non-skipped step `FAILED`,
`PARTIAL_FAILURE` for a mix of `RAN` and `FAILED`, `SKIPPED` if every step's
own if/then condition didn't match (or the workflow has no actions at all).
`WorkflowBuilder.tsx` gained a "Builder" / "History" tab - History lists
runs newest-first (record, status pill, step count, time), and expanding one
lazily fetches its full step trace (`GET
/workflows/:workflowId/runs/:runId`), each step showing its plain-language
summary and, for a failure, the exact error message that was caught.

`recordId` on `WorkflowRun` is deliberately a plain string, not a
`CrmRecord` relation - the record a workflow ran against can be deleted
later, and history must survive that (same reasoning `AuditLog.recordId`
already uses). The run list/detail endpoints look the record up by id to
show a clickable label, falling back to "Deleted record" when it's gone.

## Workflow webhook actions (Operations Hub parity)

A fifth action type, `call_webhook` (added 2026-12-01), closing a real
HubSpot Ops Hub gap: a workflow step that POSTs
`{objectType, recordId, properties, ...extraPayload}` as JSON to a
tenant-chosen URL. **Deliberately does NOT offer "run custom code"** -
HubSpot's own custom-coded actions execute in HubSpot's own managed
sandbox; this app has no code-execution sandbox, and adding one (or
worse, using `new Function()`/`vm` directly) would be a genuine remote-
code-execution hole letting any tenant run arbitrary code on the shared
API process. The webhook action covers the large majority of real
"custom code" use cases (call an external API, trigger a Zapier/Make
scenario) without that risk - a deliberate scope boundary, not an
oversight.

The target URL is checked with `lib/urlSafety.ts`'s `assertPublicHttpUrl`
(same SSRF guard webhook subscriptions already use) **on every
execution**, not just once at creation time - stricter than the
subscription path, and free: the config is an opaque JSON blob a tenant
could edit outside the UI, so there's no single safe "creation time" to
check once. No HMAC signing (unlike the real outgoing-webhook
subscription system) - deliberately: the URL and payload are entirely
tenant-configured, so this is "the tenant making an HTTP call through
Nova," not "Nova asserting its own identity to the tenant's receiver";
putting a shared secret in the action's own `config` would also re-leak
through `GET /workflows` exactly the kind of secret-in-a-list-response
bug the real webhook subscriptions fixed (see "Integration platform"
above).

**A real, serious bug found live while verifying this**: the action's
outbound `fetch()` ran inside the *same database transaction* as the
record mutation that triggered it (`withTenant` wraps the whole
transition - see `packages/db/src/client.ts`), which has its own ~5
second default timeout. A slow (not even failing - just slow) external
endpoint blew that timeout and failed the **entire transaction**,
including the contact creation that triggered the workflow in the first
place - a one-off external request latency spike could silently prevent
real CRM writes from happening at all. Fixed with a shared
`lib/fetchWithTimeout.ts` (an `AbortController`-based 3-second timeout,
safely under Prisma's 5s default) applied not just to this new action but
audited and applied everywhere else in the app with the same exposure:
`sendEmail()`'s SMTP connection (via nodemailer's own
`connectionTimeout`/`socketTimeout`), the ad/social OAuth token exchange
(`lib/externalOAuth.ts`), the Twilio call API (`callingService.ts`), and
all five of `googleCalendarClient.ts`'s pre-existing Google Calendar API
calls - every one of those already shared the identical latent risk,
just less likely to trigger it in practice.

Live-verified the fix directly: a workflow with a `call_webhook` action
pointed at a real external endpoint (httpbin.org) fired successfully and
the triggering contact was created normally; a second action on the same
workflow pointed at the cloud-metadata address
`169.254.169.254` was rejected cleanly (logged `workflow.action.failed`
with the SSRF guard's message) while the *first* action still succeeded
and the contact was still created - a bad action never takes down the
whole trigger, same isolation every other action type already has.

## Custom report builder (with charting)

`SavedReport` is deliberately COUNT-only (a plain property breakdown) -
`CustomReport` (added 2026-12-01) is the flexible report type that isn't:
group one object type's records by `groupByProperty`'s value and
aggregate `valueProperty` with any `RollupAggregate` (`COUNT` needs no
`valueProperty`; `SUM`/`AVG`/`MIN`/`MAX` do, rejected with a clear
`ValidationError` otherwise), rendered as a `chartType`
(`BAR`/`LINE`/`PIE`/`NUMBER`). The aggregate-reduction logic itself
(`lib/aggregate.ts`) is extracted and shared with `rollupsService.ts`
rather than a second copy, same "second real caller -> extract"
discipline as `lib/conditionMatching.ts`. Still live-computed, never
cached/materialized, same philosophy as every report in this app.

The frontend chart (`Charts.tsx`) is plain inline SVG, no charting
library - built per the project's dataviz method: a single hue for
BAR/LINE (one measure; the category axis already carries identity, so a
second hue per bar would encode nothing extra), the validated 8-hue
fixed-order categorical palette for PIE (where each slice genuinely needs
hue-based identity, with direct value+percentage labels beside the
legend so identity is never color-alone), and a plain two-column table
for NUMBER. The categorical palette was run through the skill's own
validator script before shipping (passes every hard gate; the one WARN -
four slots under 3:1 contrast on a white surface - is mitigated exactly
as the skill requires, with visible direct labels rather than relying on
the fill color).

Live-verified the actual math: a `SUM` report grouped deal `amount` by
`stage` correctly totaled two deals into their respective (and one
unset-stage) buckets; `SUM` without a `valueProperty` was cleanly
rejected (400) rather than silently defaulting to something wrong.

**Cross-object joins (added 2026-12-01)**: closes a real HubSpot
reporting gap - this builder originally only grouped by a property on the
SAME object type being aggregated. Setting `joinObjectTypeId` +
`joinAssociationLabel` instead reads `groupByProperty` from each base
record's ASSOCIATED record(s) under that label (e.g. "deals grouped by
the associated company's industry") - traversed the same way
`rollupsService.ts`/`getMultiTouchAttribution` already traverse
associations, not a new join mechanism. `aggregate`/`valueProperty`
always stay on the BASE record either way - the real pattern is
"aggregate what I have many of, grouped by an attribute of what it's
related to," not the reverse, a deliberate scope limit rather than full
arbitrary multi-object joins. A base record associated with more than one
joined record contributes to each of their groups (same "every touch
counts" choice as `getMultiTouchAttribution`'s linear model); one with no
matching association falls into the same `"(empty)"` bucket as a
joined-but-blank property, rather than a second distinct label for "no
join found."

Live-verified: deals summed by amount, grouped by their associated
company's `industry` (via a real `primary_company` association) -
"Software" and "Food" buckets totaled their respective deals' amounts
correctly, and a deal with no company association landed in `"(empty)"`
rather than being silently dropped from the report.

## Multi-touch attribution

`getCampaignAttribution` (existing) answers "which deals touched this
campaign" - raw association counts, where any number of campaigns can
each separately claim 100% of the same deal's associations. This instead
**splits** each deal's `amount` across the campaign(s) that touched it,
under one of three standard models: `first_touch` (100% to the earliest-
associated campaign), `last_touch` (100% to the latest), `linear` (split
evenly across every distinct campaign touched). "Touch order" is simply
the `Association` row's own `createdAt` - the real order campaigns and
deals were actually linked in this app, not a separate timestamp to keep
in sync. A deal with no `amount`, or no campaign association at all,
contributes nothing (excluded, not zero-valued noise in the results).

Live-verified with a real two-campaign, one-deal ($1000) setup, touched
in sequence: `first_touch` attributed the full $1000 to the first
campaign only; `last_touch` attributed it to the second only; `linear`
split it exactly $500/$500 across both - proving the model actually
changes the math, not just a label on the same number.

## Dashboards

Closes a real HubSpot Reports/Dashboards gap: before this, a tenant could
only view one report at a time, never several together. `Dashboard.tiles`
is an ordered array of `{type: "saved"|"custom", id}` references - a
dashboard owns no report definitions of its own, it only pins references
to ones that already exist (either a `SavedReport` or, since
2026-12-01, a `CustomReport`). `getDashboardResult()` resolves each
reference and recomputes its breakdown live through the exact same
`getPropertyBreakdown()`/`getCustomReportResult()` every other report
path uses (and the same `viewer` team-visibility enforcement) - one
dashboard read is just N report reads done together, not a second
computation path. A tile whose underlying report was since deleted is
silently skipped, not an error. `setDashboardTiles` replaces the entire
pinned list in one call (send everything you want kept), same convention
as `update_page_blocks`/`set_survey_questions`.

(`Dashboard.tiles` was `reportIds: SavedReport.id[]` before `CustomReport`
existed - renamed/reshaped in the same migration that added
`CustomReport`, a one-time breaking change absorbed with zero real
tenants on it yet.)

Live-verified: pinned both a `SavedReport` and a `CustomReport` tile to
one dashboard, confirmed the live result returned both tile types
correctly typed and computed; a deliberately-nonexistent pinned report id
was silently skipped rather than erroring the whole result.

## Playbooks

HubSpot Sales/Service Hub "Playbooks" - a content library of scripts/call
guides reps reference on a record, not a second document-management
system. Deliberately the simplest possible shape: `title` +
plain-text `body` + an optional `objectTypeName` scope (e.g. every
playbook relevant when looking at a `deal`). Internal-only - no public
route, unlike every other content type in this app (Pages, Blog,
Knowledge Base), since a playbook is for reps, never a site visitor.
Live-verified: created one scoped to `deal` and one unscoped, confirmed
`GET /playbooks?objectTypeName=deal` returned exactly the scoped one, and
that update/delete worked as a normal CRUD round trip.

### Playbooks embedded on records (added 2026-12-10)

The shape above turned out closer to a tagged scripts library than
HubSpot's actual Playbooks - reachable only from a standalone nav
destination, reference-only (no fillable fields), no usage tracking.
Closed each of those, reusing existing machinery rather than building a
parallel system:

- **Record-embedding**: `PlaybookPanel.tsx`, rendered inside
  `ObjectWorkspace.tsx`'s `RecordDetail` right after the properties
  form. Calls the *existing* `GET /playbooks?objectTypeName=<type>`
  unchanged on the frontend - the behavior change is server-side:
  `listPlaybooks` now matches a general playbook (`objectTypeName: null`)
  OR the record's own type, instead of a strict equality filter, so a
  record sees both its type-specific and general playbooks together, the
  same mix HubSpot shows. Each playbook is a collapsed `<details>` - no
  extra JS state needed for expand/collapse, same convention as
  `RecordDetail`'s own "All properties" disclosure.
- **Fillable fields that write to the record**: `Playbook.fields` (new
  `Json`, default `[]`) is an ordered `string[]` of the target object
  type's property names - not a parallel field-value store. Set via a
  checkbox list of that type's properties in `Playbooks.tsx`'s create
  form (only shown once an object type is picked - a general playbook has
  no implied schema to draw fields from). `PlaybookPanel.tsx` renders
  those fields as a small form, pre-filled from the open record's current
  property values, and "Save to record" calls the exact same
  `PATCH /records/:objectTypeName/:id` every other save in this app uses
  (`coerceProperties` to get the right JS types) - no new write path.
- **Usage tracking**: `recordPlaybookUsage` writes a `playbook.used`
  `AuditLog` entry (`objectType`, `recordId`, `after.playbookId`) the
  first time a rep expands a given playbook on a given record view
  (`PlaybookPanel.tsx` guards this with its own `opened` state, so
  re-rendering the same expanded panel doesn't re-log). This feeds two
  things for free: the record's own timeline shows a plain "playbook
  used" line like any other unspecialized audit action (no new
  `TimelineEntry` kind needed), and `listPlaybooks`'s new `usageCount` per
  playbook (one `count()` per id scoped by `after: {path: ["playbookId"],
  equals: id}` - Prisma can't `groupBy` inside a Json column, and a
  tenant's playbook list is small enough that N cheap counts beats raw
  SQL) shown on `Playbooks.tsx`'s own list ("used N times").
- **Shared with no other dependency**: `PropertyInput`/`coerceProperties`/
  `useUsersIfNeeded` moved out of `ObjectWorkspace.tsx` into a new
  `propertyFields.tsx` (both files now import from there) rather than
  having `PlaybookPanel.tsx` and `ObjectWorkspace.tsx` import each other,
  which would've been a circular import between the two components.

Not attempted: a rich-text editor for `body` (still plain text - a
script read during a call doesn't need headers/bold/etc. the way a public
page does) and pipeline-stage-level targeting beyond the existing
object-type scope (no evidence yet that a tenant needs finer targeting
than "every deal" vs "every ticket").

Live-verified end-to-end: a deal-scoped playbook with an `amount` field
and a general playbook both appear on a deal record; expanding the
deal-scoped one shows its body and a pre-filled Amount input; typing a
new value and clicking "Save to record" updates the deal's own Amount
property (visible immediately in the Key properties panel above) and
adds a "playbook used" line to the record's timeline; the standalone
Playbooks page shows a "used 1 time" count that increments by exactly one
per real toggle-open (confirmed by clicking the actual `<summary>`
element - an earlier check that both set `.open` *and* dispatched a
synthetic "toggle" event double-counted, which turned out to be the test
script's own double-firing, not an app bug).

## Sales documents (tracked sharing)

HubSpot Sales Hub "Documents" (added 2026-12-01) - share a deck/PDF via a
trackable link and see who opened it, when. `SalesDocument.fileUrl` is
either a real uploaded file (see "Real file uploads" below) or wherever
the tenant already hosts one (Google Drive, Dropbox, ...) -
`assertPublicHttpUrl` (the same SSRF guard webhook URLs use) rejects an
internal/private URL at creation time either way, same reasoning as
every other tenant-supplied URL this server will later serve back to a
visitor.

`GET /public/documents/:tenantSlug/:documentId` is a real interstitial
page (title + an `<iframe>` of the file + an "open in new tab" link), not
an instant 302 - the whole point of "tracked" sharing is a page that logs
the view AND gives the visitor something to look at, not a silent
redirect that skips Nova entirely. `DocumentView` is one row per view,
live-aggregated on read - same "never a rolling counter" philosophy as
`PageView`.

Live-verified: visited the public link twice (once with a `Referer`
header), confirmed the analytics endpoint reported exactly 2 views with
the referrer correctly attached to the one that had it; an internal URL
(`http://127.0.0.1/...`) was cleanly rejected at creation (400), not
silently accepted and only failing when a visitor tried to load it.

## Real file uploads (object storage)

Closes the gap the two sections above and below used to document as a
"deliberately not built" boundary - a tenant can now genuinely upload a
file instead of only linking to one hosted elsewhere, via one generic
endpoint (`POST /uploads`, `lib/objectStorage.ts`), not a feature-specific
upload path. The platform holds **one shared bucket** (`S3_BUCKET` +
credentials, operator-configured once, same tier as `STRIPE_SECRET_KEY`/
`TWILIO_MASTER_ACCOUNT_SID`) - every tenant's files land in it, isolated
internally by a `tenantId/` key prefix, never a per-tenant bucket; this is
the same model HubSpot itself uses (every customer's files live on
HubSpot's own infrastructure, not the customer's AWS account), and it's
the opposite of the OAuth "tenant connects their own account" pattern the
ad/social/calendar integrations use - there's no sane "bring your own S3
bucket" flow for a CRM's own file attachments.

Built on `@aws-sdk/client-s3` - works with real AWS S3 (leave `S3_ENDPOINT`
blank) or any S3-compatible provider (Cloudflare R2, Backblaze B2,
DigitalOcean Spaces, MinIO) by setting `S3_ENDPOINT` to that provider's
API endpoint. A conservative content-type allowlist (PDF/Office docs/
common images/common video formats) and a 200MB size cap are enforced at
the storage layer, not just the multipart-parsing layer (`@fastify/
multipart`'s own `fileSize` limit catches an oversized upload even
earlier, before it's fully buffered). The uploaded key is a random UUID,
never the tenant-supplied filename - a crafted filename never reaches the
bucket layout, only a sanitized suffix for human readability.

**Zero changes needed in `salesDocumentsService.ts`/`videosService.ts`**:
both already accepted any public http(s) URL via `assertPublicHttpUrl`,
whether it points at a tenant's own externally-hosted file or at this
app's own storage - "upload a file" in the UI is just a second way to
produce that same URL, not a parallel feature. Live-verified: `POST
/uploads` with no storage configured returns a clean 412 naming the
exact missing env vars; pasting an external URL still works unchanged
either way.

## Video (embed + view tracking)

`Video` embeds a video - uploaded directly (see "Real file uploads"
above) or hosted elsewhere (a platform's own `/embed/...` player URL, or
a direct file link) - with the same `DocumentView`-style tracking as
sales documents above (`VideoView`, live-aggregated).

`videoRenderer.ts` picks the player element based on the URL, not a
separate "type" field the tenant has to get right: a URL ending in
`.mp4`/`.webm`/`.ogg`/`.ogv` renders a native `<video controls>`; anything
else renders an `<iframe>` (YouTube/Vimeo/Wistia's own embed-player URL -
**deliberately not their regular watch/share page URL**, which refuses to
be framed; the admin UI's own hint text calls this out, since pasting the
wrong URL is the one way this feature can silently fail to play while
still looking "created successfully").

Live-verified: a YouTube `/embed/...` URL rendered as an `<iframe>`; a
`.mp4` URL for a second video rendered as a native `<video>` tag instead
- confirming the format is actually detected, not hardcoded to one path;
a view was correctly logged and reflected in that video's analytics.

## Blog (CMS Hub)

Distinct from `LandingPage` on purpose: HubSpot (and most CMSes) treat a
blog as a chronological, listable, syndicated content type (author, tags,
RSS feed), not a one-off page - modeling it as a second `LandingPage` would
have meant bolting all of that onto a type that was never designed for it.
`BlogPost` reuses `LandingPageStatus` (not a second identical enum, same
reuse `KnowledgeBaseArticle` already established) and the *exact* `PageBlock`
shape/renderer - `pageRenderer.ts`'s `renderBlock` is now exported as
`renderBlocksToHtml()` specifically so BlogPost shares the one
escaping/rendering path instead of a second copy with its own XSS surface
to keep in sync.

Three public routes, same tenant-by-slug/draft-invisible convention as
Pages: `GET /public/blog/:tenantSlug` (listing, newest-first, published
only), `GET /public/blog/:tenantSlug/:postSlug` (detail), and
`GET /public/blog/:tenantSlug/rss` (an RSS 2.0 feed) - deliberately
`.../rss`, not `...rss.xml`, same find-my-way param-capture reasoning as
`/public/sitemap/:tenantSlug`. One accepted, documented edge case: a blog
post slugged literally "rss" would be shadowed by the feed route and
become unreachable at its own slug - find-my-way prioritizes the static
match, same tradeoff a reserved path name creates in any router.

First publish stamps `publishedAt`; a later unpublish/republish cycle
keeps the original timestamp (the date a post first went live, not the
date it was last touched) - same reasoning `BookingPage`/`Survey` apply
to their own "don't let a later action quietly rewrite history" fields.

Live-verified the full real path: a draft was invisible on both the
listing and a direct slug fetch (clean 404); after publishing, the
listing showed it, the detail page rendered the body/author/tags
correctly, and the RSS feed contained a well-formed `<item>` with the
exact live post URL; a duplicate slug was rejected with a clean 409.

## Custom tables (HubDB-equivalent)

Added 2026-12-01 as the scoped alternative to "a full drag-and-drop CMS
builder + theme marketplace" (explicitly too large to meaningfully build
in one pass - this is multi-week work for a real product team, not a
shortcut to fake). What HubDB actually gives a HubSpot customer day to
day is structured data they define once (a pricing table, an FAQ list, a
team directory, a product catalog) and pull into a page or an external
site - that's exactly what `CustomTable`/`CustomTableRow` provide,
without requiring deep integration into the existing block-based page
builder to be genuinely useful.

- `CustomTable.columns` is just display metadata (`{name, label}[]`) - a
  row's actual values (`CustomTableRow.data`, a JSON blob) aren't
  validated against the column list, same "trust what's there, don't
  over-engineer a schema-enforcement layer for an admin-only feature"
  calculus as `CrmRecord.properties`.
- **Two public, unauthenticated read formats, same underlying data** -
  `GET /public/tables/:tenantSlug/:tableName` (JSON, for a tenant who
  renders it themselves) and `GET /public/tables/:tenantSlug/:tableName/embed`
  (a plain styled HTML `<table>`, meant to be dropped into an `<iframe>`
  the same way the booking page/chat widget already are - zero JavaScript
  required on the tenant's side). Deliberately unauthenticated: a HubDB-
  equivalent table's whole point is to be pulled into a page or an
  external site without a login, same as any public data feed.
- `name` is auto-slugified from the table's `label` at creation
  (`CustomTableNameConflictError` on a collision, mapped to the existing
  409 bucket) - it's what appears in the public URL, so it has to be
  unique per tenant and URL-safe, unlike the free-form `label` shown in
  the admin UI.

Live-verified: created a table with two columns, added two rows through
the real UI, confirmed the public JSON endpoint returned exactly those
rows and the public embed endpoint rendered a correct, well-formed HTML
table - both via real HTTP and through the actual browser UI.

## Traffic-source attribution on page views

`PageView` gained `referrer`/`utmSource`/`utmMedium`/`utmCampaign`,
captured once at view time from the request itself (the `Referer`
header, `?utm_source=` etc.) and never updated afterward - a later
property change can't retroactively rewrite how a view counted at the
time it actually happened. `getPageAnalytics()`'s new `bySource`
breakdown uses a three-tier precedence common to most web analytics
tools: an explicit `utm_source` wins when present, otherwise the
referrer's hostname, otherwise `"direct"` (neither was sent). Live-
verified with four real requests to one published page - two with no
referrer/utm (`direct`), one with `?utm_source=twitter`, one with a
`Referer: https://news.ycombinator.com/...` header - and the analytics
endpoint returned exactly `{direct: 2, twitter: 1,
"news.ycombinator.com": 1}`.

## Website visitor tracking (real, cross-session, de-anonymizing)

Added 2026-12-02 to close the single biggest gap from a honest HubSpot
comparison: everything above this section ("Traffic-source attribution on
page views", Video/SalesDocument view tracking) only ever covered views of
content *hosted by Nova itself* (a published LandingPage, an embedded
video/document link). None of it could see what a visitor did on the
*tenant's own external website* before this - this section is that
mechanic, the one HubSpot's own product is actually built around.

**The pieces** (`packages/db/prisma/schema.prisma`'s `TrackingVisitor`/
`TrackingEvent`, `apps/api/src/modules/tracking/`):

- `lib/trackingScript.ts` renders a small, defensive embeddable `<script>`
  (served at `GET /public/tracking/:tenantSlug/t.js`) a tenant pastes onto
  their own site. It generates a random id and persists it in that
  visitor's browser **localStorage**, not a cookie - scoped to the
  **tenant's own site** (the script executes first-party there), so it's a
  genuinely stable cross-session identity without depending on third-party
  cookies at all (increasingly blocked by browsers - Safari ITP, Chrome's
  phase-out). Every page load posts a `TrackingEvent` (page_view, with
  referrer/UTM) tagged with that visitor id to `POST
  /public/tracking/:tenantSlug/event`.
- **De-anonymization** (`trackingService.ts`'s `identifyVisitor`): the
  moment a visitor is identified - submitting an embedded lead form, or the
  tenant's own JS calling `nova.identify(email, name)` - every event that
  visitor id EVER generated becomes attributable to a real Contact (found
  or created via the same `PropertyUniqueValue` email lookup
  `bookingPagesService.ts` already used - extracted to
  `records/contactLookup.ts`), going forward too. Never re-derives a second
  Contact once a visitor is identified once.
- A plain-HTML lead form embed (`publicLeadFormRoutes.ts`, no JS, works
  inside an `<iframe>`) can't read the tracking script's localStorage
  itself (different origin: the iframe is served from Nova's own domain).
  The tracking script works around this by stamping its visitor id onto any
  `<iframe src="…/public/forms/…">` on the same page as a query param
  before it loads; `formRenderer.ts` round-trips that id through as a
  hidden form field so submission can still identify the right visitor.
- `trackingService.ts`'s `getRecordTimeline` is the first real, unified
  activity feed in this app - merges website tracking events, sent emails
  (with open/click state - see "Email open/click tracking" below),
  CallActivity, and AuditLog for one record into one chronological list.
  Rendered by `RecordTimeline.tsx`, directly below Associations on every
  record's detail page - `CallActivity`/`EmailSendLog` both already had a
  `recordId` column before this; nothing had ever rendered them anywhere.

**CORS, the hard part**: the ingest routes must accept calls from an
arbitrary, unknown-in-advance origin (the tenant's own external site -
wherever that is), the opposite of the strict, allowlist-based policy
`server.ts` otherwise enforces everywhere (see "Security model"). Discovered
live-testing this: `@fastify/cors` **cannot** simply be registered a second
time scoped to a child plugin for a more permissive policy there - Fastify
hooks are encapsulated per plugin context, but Fastify *decorators* (what
every plugin registration call like `@fastify/cors`'s adds to the request/
reply objects) are not; registering the same plugin twice anywhere in the
whole app throws `FST_ERR_DEC_ALREADY_PRESENT`, regardless of nesting.
The fix: `server.ts`'s entire existing route tree (strict CORS, rate limit,
auth, every other route) now lives inside one nested `app.register(async
(app) => {...})` block; `publicTrackingRoutes` is registered as a true
*sibling* of that whole block, with its own manual `onRequest` hook setting
`Access-Control-Allow-Origin: *` (safe here specifically because every route
in this module is write-only and returns nothing sensitive - an event/
identify call can only attach a page view or email to a visitor, never read
tenant data back - the same trust model Google Analytics'/Segment's own
collector endpoints rely on) and its own separately-registered
`@fastify/rate-limit` instance (that plugin, unlike cors, supports multiple
scoped registrations without the decorator conflict).

**Email open/click tracking** (`emailSender.ts`): sends were plain-text
only before this (`nodemailer`'s `text:` field, no `html:` at all) - a real
gap, since a tracking pixel/rewritten links need an HTML part to exist in.
Marketing sends (never transactional - an invite/magic-link email gets no
pixel or rewritten links) now also send an HTML body: a 1x1 pixel pointing
at `GET /public/email/open/:logId`, and every bare URL in the body rewritten
through `GET /public/email/click/:logId?url=...` (redirects to the real
target after recording the click). `logId` is generated *before* sending
(`randomUUID()`, not left to `EmailSendLog`'s own `@default`) specifically
so the tracked URLs embedded in the email body can name the exact row
they'll later update. `EmailSendLog` gained `openedAt`/`firstClickedAt`
(first-hit-only, via an `updateMany` + `WHERE ... IS NULL` guard - never a
read-then-write race) and `clickCount` (keeps incrementing on every click,
unlike the two timestamps).

**Known limitation, not fixed**: `identifyVisitor` never re-resolves a
visitor who was already identified via a *different* browser/device - this
tracks one browser's local storage, not a person across devices, same
single-device boundary HubSpot's own free tier has before deeper
fingerprinting. Click-tracking's redirect endpoint validates the target URL
is `http`/`https` only (never `javascript:`/`data:`) but does not re-verify
it's one of THIS email's own links - same open-redirect shape every
commercial ESP's click-tracking wrapper has by necessity (a valid `logId` is
a high-entropy uuid, not practically guessable at scale).

## Email open/click tracking - the RLS bug found live-testing it

Added 2026-12-02, same day as the feature itself: verifying the pixel/
click endpoints actually worked (not just that they returned the right
HTTP status) surfaced a real bug. Both routes originally queried
`EmailSendLog` through the plain, no-tenant-context `prisma` client
directly - with row-level security FORCEd on that table (see "Security
model"), a query with no `app.tenant_id` set matches **zero rows**, not an
error. The pixel still rendered, the click still redirected (neither
depends on the write succeeding), so the bug was invisible from the HTTP
response alone - `openedAt`/`firstClickedAt`/`clickCount` were just quietly
never written, for every single open/click, the entire time the feature
existed. Caught only by checking the database row state directly after
hitting the endpoints.

Fixed the same way `apiTokensService.ts`'s `findActiveTokenByPlaintext` and
`incomingWebhooksService.ts`'s `findActiveIncomingWebhookByToken` already
solve the identical chicken-and-egg problem (an unguessable public token in
the URL, no tenant slug, no session - RLS can't be set before the tenant is
known, and the tenant can't be looked up without RLS already set): a third
SECURITY DEFINER function, `lookup_email_send_log`
(`packages/db/sql/bearer-lookup-functions.sql`), resolves the tenant first;
`emailSender.ts`'s new `resolveEmailSendLogTenant` wraps it, and both tracking
routes now do every actual write inside `withTenant(tenantId, ...)`.

## Inbound call tracking

Added 2026-12-02, found checking calling tracking specifically (not part of
the original calling build): outbound click-to-call (`placeCall`) was real
and already logged a `CallActivity` row per call, but **an inbound call -
someone dialing the tenant's own provisioned Twilio number directly -
created nothing at all**. `connectTwilio`'s purchased number had its
`VoiceUrl` pointed at `http://demo.twilio.com/docs/voice.xml` - Twilio's own
demo response - never at this app, so a real inbound call would have played
Twilio's canned demo message and vanished with zero record anywhere.

Fixed by:
- Pointing `VoiceUrl` at a new `POST /public/calling/inbound/:tenantId`
  webhook instead (`callingRoutes.ts`), verified with the same
  `X-Twilio-Signature` scheme (`verifyTwilioSignature`) every other calling
  webhook in this app already uses.
- `recordInboundCall` (`callingService.ts`) logs a `CallActivity` with
  `direction: "INBOUND"` the moment the call comes in, and tries to
  attribute it to a Contact via `findContactByPhone` - a plain in-
  application scan over that tenant's contacts, normalizing both sides to
  digits-only before comparing. Deliberately NOT a `PropertyUniqueValue`
  lookup like email's `findOrCreateContactByEmail`: `phone` isn't a unique
  property (`seedDefaults.ts`), and forcibly marking it unique here could
  throw `PropertyConflictError` for any tenant with existing duplicate/null
  phone values - that's an explicit, tenant-initiated action
  (`PropertyDefinition.isUnique`'s "retrofittable uniqueness"), never
  something this code should do silently on a tenant's behalf. Fine at
  this app's current contact-list scale, same "fetch and filter in
  application code" tradeoff `listsService.ts`'s dynamic Lists already make.
- `renderInboundTwiml` greets the caller with the tenant's brand name, then
  bridges to `findDefaultForwardingNumber`'s pick (the first owner's, else
  admin's, else anyone's `callForwardingNumber` - there's no per-tenant
  "team phone tree" concept to choose from instead) or, if nobody has set
  one, says so and ends the call cleanly rather than ringing into nothing.
- Live-verified end-to-end with a real HMAC-SHA1 signature computed the
  same way Twilio's own webhook signing works: a correctly-signed request
  to the new route created an `INBOUND` `CallActivity` row, correctly
  attributed to a Contact by phone number, and returned valid TwiML.

**Known limitation, not fixed**: `findDefaultForwardingNumber` always picks
the SAME person tenant-wide (no ring-group, no round-robin, no business-
hours routing) - a real "team phone tree" is a meaningfully bigger feature,
out of scope for closing this specific tracking gap.

## Form view/conversion tracking

Added 2026-12-02 alongside UTM/source attribution below - lead forms had
zero view or submission tracking before this (`LeadForm` only ever counted
nothing). `LeadFormView` is the exact same shape and philosophy as
`PageView` (`pagesService.ts`): one row per view (`isConversion: false`,
written on the public form's `GET`) and one per successful submission
(`isConversion: true`, written after `submitLeadForm` succeeds) - never a
rolling counter, live-aggregated at read time by `getFormAnalytics()`,
whose `byDay`/`bySource` use the identical three-tier source precedence
(`utmSource` wins, else the referrer's hostname, else `"direct"`) as
`getPageAnalytics`. Rendered inline on the Forms page (`FormAnalytics` in
`Forms.tsx`), same placement pattern as `PageAnalytics` on the Pages page.

## UTM/source attribution on Contacts

Also added 2026-12-02. Before this, UTM data existed only on anonymous
`PageView` rows (Nova-hosted pages) and the new `TrackingEvent` rows
(external-site visits) - never attached to the Contact record itself, so
there was no way to answer "where did this lead actually come from" by
looking at the record. `seedDefaults.ts`'s `contact` entry gained two
properties: `original_utm_source` (first touch, set once and never
overwritten again) and `latest_utm_source` (most recent touch, refreshed
every time). Both are computed, not user-edited - same posture as
`Quote.total_amount`.

**Two independent paths set them, deliberately coexisting rather than one
replacing the other**:

1. **Visitor-history-based** (`trackingService.ts`'s `stampSourceAttribution`,
   called from `identifyVisitor` the moment a visitor is first identified,
   never again after): walks that visitor's own `PAGE_VIEW` history,
   computes original/latest from the first and last event using the same
   three-tier precedence as `getPageAnalytics`. Richer when a full tracking
   session exists, but requires the tracking script to have been present.
2. **Form-level fallback** (`leadFormsService.ts`'s `submitLeadForm`): a
   direct `utmSource` value threaded through from the form's own iframe src
   query param, so a Contact created via a lead form gets SOME source value
   even when no tracking-script visitor history exists at all (e.g. the
   form's embedding page has no tracking script on it, or was shared as a
   bare link). Guarded to `original_utm_source` only being set if not
   already present - a later form submission never clobbers the first
   touch.

**Plumbing a page's UTM params onto an embedded form iframe required
extending `lib/trackingScript.ts`**: a cross-origin `<iframe>` (the
public-form embed is served from Nova's own domain, a different origin
than the tenant's page) has its `Referer` header truncated to just the
parent's ORIGIN by default (`Referrer-Policy: strict-origin-when-cross-origin`),
never the full path/query - so the form's own `GET` request can't recover
the embedding page's UTM params from `Referer` alone. The tracking script
(already stamping a `visitorToken` onto the same iframe's `src` - see
"Website visitor tracking" above) now also copies `utm_source` from
`window.location.search` onto it.

**A real, unrelated bug found live-testing this**: `submitLeadForm` had
always called `createRecord()` unconditionally, which throws
`UniqueConstraintError` the moment a returning visitor submits the SAME
form again with an email that already belongs to an existing Contact -
there was no "or update the match" path, only "reject". Fixed by checking
every unique property this specific form submits against
`PropertyUniqueValue` first (the same index `createRecord`/
`findOrCreateContactByEmail` already maintain) and calling `updateRecord()`
on a match instead of `createRecord()` - generic across any unique
property on any object type, not hardcoded to "email" on "contact". This
also happens to be exactly what makes `latest_utm_source` meaningful: a
repeat submission now refreshes the existing Contact's latest-touch source
instead of erroring.

**Also required extending the object-type backfill** (`backfillObjectTypes.ts`):
the existing mechanism only ever created a whole missing
`ObjectTypeDefinition` for a pre-existing tenant, never diffed properties
within a type that already existed - so adding `original_utm_source` to
`contact`'s seed list would otherwise never reach any tenant that signed up
before this change. The per-tenant logic was extracted into
`backfillObjectTypesForTenant` (both for direct testability - the full
`backfillObjectTypes()` sweep over every tenant in the database is racy to
test alongside other concurrently-running test files sharing the same dev
database - and because the original loop had no per-tenant error boundary:
one tenant's row failing would have silently aborted the backfill for every
tenant after it in query order).

## Look-and-feel pass: a real home dashboard, status pills, empty states

Added 2026-12-02, in response to direct feedback that the app didn't feel
"professional" despite every individual feature working. Bounded to shared
primitives that touch the whole app at once, not a page-by-page redesign:

- **A real "Home" landing page** (`Home.tsx`/`homeService.ts`) - the index
  route previously just redirected straight to the Contacts list (`App.tsx`),
  so the very first thing anyone saw was a raw record table with zero
  account overview. Now: a greeting, five live stat cards (Contacts/
  Companies/Deals/Tickets counts + total open deal value, all live-computed,
  never cached), a tenant-wide recent-activity feed (last 10 `AuditLog`
  entries with actor names resolved), and quick links. Deliberately does
  NOT attempt "tasks due today" or open-vs-closed pipeline filtering - see
  `homeService.ts`'s doc comment for why those are real complexity, not a
  quick addition, and were cut rather than half-built. The tenant name in
  the header is now a link back here (`Layout.tsx`) - the standard
  click-the-logo-to-go-home convention this app had no equivalent of.
- **Status pills for ENUM properties** (`ObjectWorkspace.tsx`'s
  `displayValue`) - a value like `in_progress` used to render as that exact
  raw string in every list view; now a colored pill with spaces and title
  case ("In Progress"). This is the single highest-leverage style change
  in this pass: `displayValue` is the one shared function every object
  type's list view renders through, so it upgraded every ENUM column in
  the entire app (task status/priority, ticket priority, quote status, ...)
  in one place. Colors rotate through a small fixed palette by a stable
  hash of the value, not by meaning - there's no reliable way to know a
  tenant-defined choice like "declined" is bad without guessing, so the
  goal is telling values apart at a glance, not traffic-lighting good/bad.
- **A shared empty state** (`.empty-state` in styles.css) - replaces the
  bare "No contacts yet." table-row text with a small icon + friendlier
  copy, used in `ObjectWorkspace.tsx`'s list view (same shared-component
  leverage as the status pills - every object type's empty list gets this
  for free).

## CMS page builder depth

Added 2026-12-02 - the original Pages editor had five flat block types
(heading/paragraph/image/button/divider), reordered only via up/down
buttons, one block deep. This is the real upgrade, not a cosmetic one:

- **Five new block types** (`pagesService.ts`'s `BLOCK_TYPES`): `spacer`
  (adjustable vertical gap), `html` (raw custom HTML - the one deliberate
  exception to `pageRenderer.ts`'s "everything is escaped" rule, same trust
  boundary as every other block since it's still tenant-authored, same
  thing HubSpot's own "Custom HTML module" does for paying customers),
  `columns` (the one layout block - 2 or 3 columns, each an ordinary
  ordered list of the other, simpler block types), `form` and `video`
  (embed an existing LeadForm/Video inline via an iframe to its own public
  page - reuses that page's own view tracking rather than inventing a
  second one).
- **`columns` cannot nest another `columns`** - enforced server-side
  (`validateBlocks`'s `depth` guard throws `ValidationError` past depth 1)
  and client-side (`BlockList.tsx`'s `allowColumns` prop hides "columns"
  from the add-block picker one level down) - unbounded nesting would
  meaningfully complicate both the editor and the renderer for no real
  benefit a flat columns-of-simple-blocks shape doesn't already cover.
- **Real drag-and-drop** (`BlockList.tsx`) - native HTML5 `draggable`/
  `ondragstart`/`ondragover`/`ondrop`, no new dependency - replacing
  up/down-arrow-only reordering (kept alongside drag, not removed: drag
  alone is awkward on touch/keyboard, and losing keyboard reorder here
  would be a real regression). `BlockList` is recursive - a `columns`
  block's own columns each get their own nested `BlockList` instance,
  which is what makes reordering/adding/removing blocks WITHIN a column
  work via the exact same component, not a second copy of the logic.
- `pageRenderer.ts`'s `renderBlocksToHtml`/`renderPageHtml` gained a
  required `tenantSlug` parameter (previously none) - needed to build the
  `form`/`video` blocks' embed URLs. Threaded through every call site:
  `publicPagesRoutes.ts`, `publicAbTestRoutes.ts`, `pagesRoutes.ts`'s
  preview endpoint (fetches the tenant's own slug fresh, since preview
  only had `session.tenantId`), and `blogRenderer.ts`/`publicBlogRoutes.ts`
  (BlogPost shares the exact same `PageBlock` shape and rendering path, so
  it gets every new block type for free - also upgraded to the same
  `BlockList` component, replacing its own duplicate copy of the old
  fixed-block-list UI).
- Live-verified end-to-end: built a page with all five new block types
  through the real UI (not just the API), saved, published, and confirmed
  the live page's actual rendered HTML and computed CSS grid
  (`grid-template-columns: 344px 344px` for a 2-column block) - not just
  that the editor accepted the blocks.

## Visual workflow builder

Added 2026-12-02, prompted by a user bug report (a screenshot of the old
Workflows page: clicking "Add action" with scope set to "associated" and
no label threw a bare 500 `internal_server_error`) plus a direct request
to make Workflows "professional... like GHL, like HubSpot" instead of the
one-big-form-per-row inline editor it had before.

**Root cause of the crash**: `addWorkflowAction` already validated that an
"associated" scope needs a label, but it threw a bare `Error`, which
`server.ts`'s `setErrorHandler` has no `instanceof` mapping for - it fell
through to the generic 500 branch. Fixed by a dedicated
`WorkflowActionValidationError extends Error` (`workflowsService.ts`),
registered in `server.ts`'s 400-mapping branch alongside the app's other
validation error classes. The new builder also enforces this client-side
(the submit button is simply `disabled` until an associated scope has a
label) so a user hits a clear, immediate "can't submit yet" instead of a
server round-trip either way.

**New backend surface**, all in `workflowsService.ts`/`workflowsRoutes.ts`:
- `getWorkflow` - a single workflow with its ordered actions, for the
  builder page (previously only a full `listWorkflows` existed).
- `updateWorkflowAction` - edits an action's type/config/scope/condition
  in place without touching its `order`. Previously the only way to
  change an action was delete + re-add, which also silently moved it to
  the end of the list.
- `reorderWorkflowActions` - reassigns `order` 0..n-1 from a given id
  list, rejecting (as `WorkflowActionValidationError`) any list that isn't
  exactly the workflow's current action set (no smuggling an add/remove/
  cross-workflow move through this narrow operation). **Two-phase write,
  not a single pass**: `WorkflowAction` has a `(workflowId, order)` unique
  constraint, so writing final order values one id at a time can collide
  with another row's still-current order mid-sequence (e.g. reordering
  `[a,b,c]` to `[c,a,b]` tries to set `c`'s order to 0 while `a` still
  holds 0) - caught by a real `PrismaClientKnownRequestError` live-testing
  this, not anticipated up front. Fixed the standard way: move every row
  to a distinct negative range first, then assign the real final values.
  Sequential `await`s, not a transaction - `TenantDb` (the RLS-scoped
  wrapper every service function receives) doesn't expose `$transaction`,
  same constraint every other multi-step write in this codebase already
  works within.
- `renameWorkflow` - a plain name update, for the builder's inline-rename
  title.

**The builder itself** (`WorkflowBuilder.tsx`, new page at
`/automation/workflows/:workflowId`) replaces the old inline
expand-under-the-table-row editor (`Workflows.tsx` is now just the
creation form + list; creating a workflow navigates straight into its
builder, same "name it, then build it" flow as HubSpot/GHL). It's a
connected vertical canvas: a trigger card, a line, each action as its own
numbered card with an icon, a plain-English description of its config, a
condition badge if one is set, and Edit/Remove buttons - a line, repeat,
then an "+ Add step" button. Adding or editing a step is two stages: pick
the action type from an icon grid (skipped when editing, since the type
is already fixed), then a form scoped to just that type - reusing the
same per-action-type field logic (update_property / create_record /
create_association / send_email / call_webhook / run_code), scope picker
(self/associated + label), and "only if" condition builder
(`LIST_OPERATORS`) that used to live inline in the old per-row editor.
Reordering is native HTML5 drag-and-drop (same pattern as `BlockList.tsx`'s
CMS builder, no new dependency) - optimistic on drop (reorders local state
immediately, calls `api.reorderWorkflowActions`, rolls back to the
server's real order only if that call fails), since a reorder specifically
needs to feel instant.

**CSS note found live-testing**: the generic `button { color:
var(--color-primary-contrast) }` / `button:hover:not(:disabled) {
background: var(--color-primary-hover) }` rules (every plain `<button>`
in the app defaults to a filled accent button) out-specificity a bare
single-class override, since `button:hover:not(:disabled)` has two
pseudo-classes plus the element type. The new action-type picker tiles
are `<button>`s meant to look like plain cards, not accent buttons - fixed
by qualifying the override as `button.workflow-action-tile` (and its
`:hover` variant) to match or beat that specificity. Before the fix, every
tile's label was invisible (white text on white background) in its
unhovered state, and painted solid orange on hover.

Live-verified: created a workflow, reproduced the exact originally-reported
crash scenario (associated scope, no label) and confirmed it now shows a
disabled submit button instead of a 500, added two actions of different
types, edited one in place (position preserved), renamed the workflow
inline, and activated it - via the real UI with Puppeteer screenshots, not
just the API.

## Workflow creation wizard

Added 2026-12-04, closing a HubSpot-parity gap: the builder above already
handled *adding actions* to an existing workflow step-by-step, but
*creating* a new workflow in the first place was still one cramped inline
form on the Workflows list page - name, trigger object, trigger event, and
a free-text property-name filter, all filled in at once before a single
submit.

`Workflows.tsx`'s "New workflow" form is now a 3-step wizard (name ->
trigger -> review/create) behind a "+ Create workflow" button, mirroring
`WorkflowBuilder.tsx`'s own "icon-tile-grid, then a focused follow-up"
feel for picking the trigger event (reusing its `workflow-action-tile`/
`workflow-action-picker` classes) so creating a workflow and adding its
steps feel like the same system rather than two different ones. The
property-changed trigger's filter is now a real `<select>` of the chosen
object type's actual properties instead of a guessable free-text input.

No backend changes: the wizard only stages the name/trigger choices in
local component state across its three steps and still makes exactly one
`api.createWorkflow(...)` call at the end, on the existing endpoint -
same request shape the old single form already sent.

## Per-recipient document/video tracking

Added 2026-12-02, closing the one gap left as "would need a redesign, not
blocked on you" from the earlier tracking work: `SalesDocument`/`Video`
each had exactly one public link (`publicUrl`), handed to anyone -
structurally anonymous, since a single shared URL has no way to say WHO
opened it. `DocumentView`/`VideoView` had `referrer` but no `recordId`.

A `DocumentShare`/`VideoShare` is the same document/video behind a
SEPARATE, unguessable token, bound to exactly one Contact at creation time
(`createDocumentShare`/`createVideoShare` - `apps/web/src/ShareWithContact.tsx`
is the one UI component both SalesDocuments.tsx and Videos.tsx use, since
the two features are structurally identical). Served at a THIRD path
segment - `/public/documents/:tenantSlug/share/:token` - which never
collides with the existing two-segment `:tenantSlug/:documentId` route
(Fastify's router matches by segment shape, not prefix), so the original
generic link keeps working exactly as before, side by side with
per-recipient ones. A view through a share sets `DocumentView.shareId`/
`VideoView.shareId`; a view through the original generic link leaves it
null, staying anonymous exactly like it always has.

`trackingService.ts`'s `getRecordTimeline` gained two more sources -
`document_view`/`video_view` - queried via the relation filter
`share: { recordId }` (same `findMany({ where: { ..., relation: {
recordId } } })` shape `TrackingEvent`'s `visitor: { recordId }` filter
already established), so only a view through a per-recipient share ever
appears on a Contact's activity feed, never a generic-link view. Live-
verified end-to-end: creating a share, resolving it by token, recording a
view through it, and confirming it appears on exactly that Contact's
timeline (and nobody else's) and increments exactly that share's own view
count in `listDocumentShares`/`listVideoShares` (used to render the
"Share with a contact" table - contact name/view count/last-viewed time).

## Marketing depth: Lists & campaign attribution

Two independent pieces, both following the codebase's established
"live-computed, not cached" report philosophy (the same one rollups and
`getPropertyBreakdown` already use) - fetch-and-filter/aggregate in
application code, no background jobs or materialized views.

**Lists** (`apps/api/src/modules/lists/`) - HubSpot's segmentation
primitive. STATIC lists are a manually-curated `ListMembership` join table;
DYNAMIC lists store only a `filterConfig` (`{match: "all"|"any",
conditions: [{property, operator, value?}]}`) and their membership is
computed live at read time by fetching every record of the list's object
type and filtering in application code - **never cached**, so a list never
needs re-indexing as records change. Live-verified: a `deal` with
`amount: 50` was excluded from an `amount greater_than 1000` list; after
updating that same deal's `amount` to `2000` with no re-add, the list
picked it up on the very next read. `greater_than`/`less_than` compare
numerically when both sides parse as numbers, string comparison otherwise.
Calling the static-only member endpoints on a DYNAMIC list throws a
dedicated `ListTypeError` (400) rather than silently doing nothing.

**List view column customization** (added 2026-12-03) - `ObjectWorkspace.tsx`'s
record table used to render every property of an object type as a column,
unconditionally. A `List` row now has an optional `columns` (ordered
`string[]` of property names, `null` = show every property). The one list
view that isn't backed by a `List` row - the default "All `<objects>`" tab -
gets its own tiny model, `ObjectListPreference`, keyed on `(tenant, user,
objectType)`: a personal display preference, not a tenant-wide setting, so
it's deliberately left out of the audit log (unlike `list.create`/
`list.member.add`, which are). The frontend's "Edit columns" panel is a
plain checkbox list with up/down reorder buttons - no drag-and-drop
library, matching this codebase's existing no-fancy-UI-dependency
convention (same reasoning as `FilterBar`'s plain `<select>` rows). Saving a
brand-new view captures whatever columns were visible at save time, so a
saved view remembers both its filter and its layout from creation.

**Campaign attribution** (`reportsService.ts`'s `getCampaignAttribution`) -
no new data model at all; purely an aggregation over Campaign records,
Associations, and `deal.amount` that already existed. Checks both
association directions (a campaign<->deal link can be created from either
side via the Object Workspace's generic associate picker) and groups by
the association's own `label` rather than assuming a fixed vocabulary like
"influenced" - labels are tenant-chosen free text, so the report surfaces
whatever is actually in use instead of requiring a new configuration step.

## Target accounts (ABM)

Added 2026-12-04, closing a HubSpot-parity gap with no new object type:
a "target account" is a `company` record with `is_target_account: true`
(plus an optional `target_account_tier` ENUM) - both plain properties
seeded on `company` and backfilled to existing tenants the same way every
other new property reaches existing tenants (see "Object Workspace" ->
`backfillObjectTypesForTenant`).

The buying committee is the existing free-text-labeled Association
between the company and its `contact` records - the association's
`label` (e.g. "Decision Maker", "Economic Buyer") *is* the buying-
committee role. This is deliberately not a new enum: associations in
this app have never had a fixed label vocabulary (see "Marketing depth"
above, campaign attribution grouping by whatever label is actually in
use), so adding one just for this feature would be inconsistent with how
every other association already works. The frontend offers a `<datalist>`
of common roles (Decision Maker/Economic Buyer/Champion/Influencer/
Blocker/End User) as suggestions, but still accepts free text.

`targetAccountsService.ts` computes open-deal-count/value and buying-
committee size **live** from associations - same "never a stale cached
counter" philosophy as `rollupsService.ts`'s `computeRollupsForRecord`,
but deliberately not built on the tenant-configured `RollupDefinition`
system: that requires a tenant to have already set up a rollup with a
specific `associationLabel`, and there's no fixed label convention for
"this deal belongs to this company" in this app. Instead it reads every
association from the company to `deal`/`contact` records regardless of
label. "Open" means the deal's `stage_id` doesn't point at a
`PipelineStage` with `isClosedWon`/`isClosedLost` set (or has no stage at
all yet, e.g. a deal added before any pipeline existed) - deals with no
stage are therefore counted as open rather than silently excluded.

`lastActivityAt` is a pragmatic proxy - the company record's own
`updatedAt` - not a real cross-object activity-log aggregation across
its contacts/deals/tickets. Building genuine last-activity rollups would
mean touching the audit log / timeline infrastructure for every related
object type; out of scope for this pass and noted here as a known
simplification rather than a silent gap.

`GET /target-accounts` and `GET /target-accounts/:companyId` both take a
`RecordViewer` and respect team-based visibility, same as every other
record read in this app - a team-restricted company or contact simply
doesn't appear in the rollup for a viewer who can't see it, same
reasoning as `getRecord`'s `RecordNotVisibleError` -> 404 (this endpoint
reuses that exact error class for a company that exists but isn't
visible, and relies on Prisma's own `P2025` -> 404 mapping for a company
that doesn't exist or isn't actually a target account - both already
wired into `server.ts`'s global error handler, no new error class
needed).

## The AI assistant's safety boundary

`apps/api/src/ai/tools.ts` defines the assistant's entire write surface. Every tool is
a thin wrapper around the identical service function (`createRecord`, `createProperty`,
`createAssociation`, ...) that the REST routes call - same validation, same uniqueness
enforcement, same cardinality checks, same audit trail (tagged `actorType: "AI"`
instead of `"USER"`). There is intentionally no code path where the AI assistant can
write to the database through anything other than this shared service layer.

**Memory.** `/ai/act` keeps real multi-turn conversation state per user
(`AssistantMessage`, `apps/api/src/ai/conversationService.ts`) - the last 20 turns are
replayed into every call, so "that contact" or "the workflow we just made" resolves
correctly across separate HTTP requests instead of each message being a context-free
call. Only each turn's final text is kept, not the intermediate tool_use/tool_result
blocks from that turn's tool-calling loop - those aren't needed to continue the
conversation and would grow the stored history unboundedly. `POST /ai/clear` resets a
user's history.

**Confirmation gate - decided, not built.** The open question was whether higher-stakes
AI actions (workflow activation, bulk updates, deletes, sequence activation) should
require explicit human approval before executing, the way FoxReach's assistant does.
Decision: **not yet, because the capability that would make this matter doesn't exist.**
There is no delete tool and no bulk-update tool anywhere in `apps/api/src/ai/tools.ts` -
every tool acts on exactly one record, one property, one workflow, or one sequence at a
time, and workflow/sequence *activation* only takes effect on future events, never on
existing data retroactively. Building an approval-queue mechanism now would be gating
nothing. Revisit this the moment a delete or bulk-update tool is actually proposed - that
is the point at which a hard confirmation gate (not just the system prompt instructing
the model to describe-then-ask, which is what exists today) becomes a real safety
requirement, not a speculative one.

## HubSpot-parity pass: quotes, CMS depth, surveys

Added 2026-12-03, an 8-item gap list drawn up after an explicit audit
against HubSpot's current feature set (Marketing/Sales/Service/Content/
Operations Hubs). The first three gaps landed without any schema
migration, since the generic object model and the CMS blocks' flexible
JSON shape already had room for everything there. Round-robin meeting
assignment (below) needed one - the only migration in this entire pass.
The remaining four (TikTok Ads connector, custom theme packaging, real
marketplace installs, a proper help-desk agent workflow) are still
pending - see `docs/CHANGELOG.md`'s matching entries and
`docs/ROADMAP.md`.

**Quote e-signature capture.** `setQuoteStatus` (quotesService.ts) now
requires `signedByName` + `signatureDataUrl` when the status being set is
"accepted" - enforced with the same `ValidationError` every other
400-mapped validation error in this app already uses, not a new error
class. `signed_at` is stamped server-side, never client-supplied.
`signatureDataUrl` is visitor-submitted through a public, unauthenticated
form (`quotePageRenderer.ts`'s accept flow), so it's validated as an actual
`data:image/...` URL before being stored or rendered back into an `<img
src>` - rejecting a `javascript:`/external-URL value masquerading as a
"signature," the same trust-boundary reasoning `lib/html.ts`'s `safeUrl`
applies elsewhere (deliberately not reused here - `safeUrl` exists to
*reject* `data:` URLs for ordinary tenant content, the opposite of what a
drawn signature needs). The signature pad itself is a plain `<canvas>`
with hand-rolled pointer/touch listeners - no new npm dependency, same
"inline dependency-free script" choice as the booking page's own
client-side JS. New properties (`signed_by_name`, `signed_at`,
`signature_image`) were added to the `quote` object type's seed
definition and reach existing tenants through the established
`backfillObjectTypes` mechanism, same as every other "add a default
property" change this project has made.

**Product catalog, wired up.** A `product` object type already existed in
`seedDefaults.ts` - fully seeded, completely unreferenced anywhere in the
app (no nav link, no UI, confirmed by grep before building anything).
`Quotes.tsx`'s "add line item" form now offers a picker over the real
catalog (`api.listRecords("product")`) that pre-fills the existing
free-text name/price inputs; ad hoc, non-catalog line items still work
exactly as before. No backend changes were needed - `addLineItem` already
took plain name/quantity/price values.

**In-editor SEO recommendations.** A pure, dependency-free
`computeSeoRecommendations({title, metaDescription, blocks})`
(`apps/web/src/seoRecommendations.ts`) checks title/meta-description
length, a missing H1-equivalent heading block, images missing alt text,
and buttons with an empty href - recursing into `columns` and `dynamic`
blocks' `fallbackBlocks` (never `matchBlocks`, since the fallback is what
a crawler or first-time visitor actually sees). Surfaced live in
`Pages.tsx`/`Blog.tsx` as the editor state changes, no save round-trip -
same "live-computed" posture as every report in this app. `BlogPost` has
no `metaDescription` column at all (confirmed in schema.prisma) - that
check is simply skipped for blog posts rather than papering over a column
that doesn't exist; a real, separately-scoped gap if it's ever worth a
migration.

**Smart/dynamic content blocks.** The real constraint worth stating
plainly: visitor identity in this app lives in browser `localStorage`
(`trackingScript.ts`, key `"nova_visitor_" + tenantSlug`), not a
server-readable cookie - so a public page's *first* server render can
never know who the visitor is. The honest implementation is therefore
two-phase: a new `"dynamic"` block type (`{condition, matchBlocks,
fallbackBlocks}`, validated with the same one-level nesting guard
`columns` already established) renders its `fallbackBlocks` visibly by
default (correct and complete before any JS runs - fine for SEO/first
paint/JS-disabled visitors) and its `matchBlocks` into an inert
`<template>`. Only when a page actually has a dynamic block does
`renderPageHtml` append the tracking script tag plus one small inline
script that reads `window.nova.visitorId` (now exposed by
`trackingScript.ts` for exactly this reuse) and POSTs once - batched
across every dynamic block on the page, not one request each - to a new
`/public/pages/:tenantSlug/dynamic-content` endpoint. That endpoint looks
up the visitor's linked Contact (if identified) via the existing
`TrackingVisitor.recordId`, evaluates each condition with the same
`matchesCondition` function Lists/lead scoring/SLA rules already share,
and returns *only* booleans - never the contact's actual property values
- so a tenant can't fish out a visitor's data through this endpoint.
`</script>`-escaping on the embedded condition payload stops a
tenant-authored condition value from breaking out of the inline script.
Blog posts render a dynamic block's fallback content but never get the
swap script - an explicitly scoped-out limitation, not an oversight.

**NPS/CSAT survey preset.** NPS is its own question type (`"nps"`, a 0-10
scale), not a relabeled 1-5 rating - the bucketing (detractors 0-6/
passives 7-8/promoters 9-10) and score formula (`(%promoters -
%detractors) * 100`) are genuinely different math from a plain average,
so `getSurveyResults` gained a dedicated branch rather than overloading
the existing one; the score is `null` at zero responses, not a
divide-by-zero. CSAT, by contrast, is built directly on the *existing*
`rating` (1-5) type - the standard CSAT formula (`% of answers >= 4`) was
simply added alongside the plain `average` that type already computed,
since any rating question can be read as a CSAT score, not just ones
created through the new "New CSAT survey" quick-start button.

**Round-robin meeting assignment.** `BookingPage` gained one nullable
column, `rotationUserIds Json?` (the only migration in this pass) - a
list of User ids to rotate across, with `null`/empty meaning "single
host," today's unchanged behavior. The existing `userId` column stays the
page's owner/creator; it's not necessarily a booking host once rotation
is on. Picking a host is two-stage, split for testability:
`pickRotationHost` (pure, no I/O) takes a candidate list plus two maps -
who's actually available at this exact slot, and how many meetings each
candidate already has *from this specific booking page* - and returns the
available candidate with the lowest load, ties broken by original array
order. Load is counted via a Prisma JSON-path filter on the `meeting`
object type's `host_user_id`/`booking_page_id` properties (the same
`properties: {path: [...], equals: ...}` pattern `pipelinesService.ts`
already uses for stage-scoped counts), not a dedicated counter column -
one query per candidate is cheap at realistic team sizes and needs no new
write path to keep in sync. This is deliberately NOT strict alternation:
a strict "whoever's turn it is" scheme either books an unavailable host's
turn to nobody or silently skips them with no record of why - "lowest
load among who's actually free right now" self-corrects for exactly that
case without extra bookkeeping. A candidate with no connected Google
Calendar is excluded from both the availability check and the
public-facing slot list (`getAvailableSlots` now unions per-host free
slots rather than querying one calendar) - one host's broken calendar
connection doesn't take the whole page down; the page's public slot list
only 503s if every rotation host is unconnected, matching the single-host
page's existing behavior.

**Custom theme packaging.** `PageTheme`'s fixed enum (`DEFAULT`/`DARK`/
`BOLD`/`MINIMAL`) stays exactly as-is - `LandingPage` just gained one
nullable column, `customThemeId String?`, that takes precedence over it
when set. A custom theme is an ordinary `page_theme` CrmRecord (name plus
four colors and a font), the same generic-object-model pattern `product`
already uses - no new CRUD routes, it rides the existing generic
`/records/page_theme/:id` endpoints. That reuse is also exactly the
reason this needed real security work: `pageRenderer.ts`'s own comment has
always said tenant content reaching a public page is escaped/scheme-
checked and theme CSS is "never tenant-authored... so it can't widen that
trust boundary" - a free-text color or font field is precisely tenant-
authored CSS, and a tenant can edit that CrmRecord's properties directly
through the generic PATCH route at any time, so no amount of validation
in the builder UI can be the actual safety net. The real boundary is
`resolveThemeVars` (`pagesService.ts`), which runs fresh on *every*
render (never cached, never trusted from a prior check): each of the four
colors must match `/^#[0-9a-fA-F]{6}$/` exactly or that one field alone
falls back to `THEME_VARS.DEFAULT`'s value for it - one bad field doesn't
invalidate the whole theme, and nothing resembling `;`, `}`, or `url(...)`
can ever reach the `<style>` block; `font_family` must exactly match a
small hardcoded safelist (the same four fonts the built-in `THEME_VARS`
already use) or it falls back to `system-ui, sans-serif`. A
`customThemeId` pointing at a deleted/missing record falls back to
`THEME_VARS.DEFAULT` entirely, silently - a page must never 500 because
its theme reference went stale. The builder UI never even offers a path
that would need this fallback in practice: colors come from
`<input type="color">` (which cannot produce anything but a valid
`#rrggbb` value) and the font is a closed `<select>` over that same
safelist, so a tenant using the UI as intended always produces output
that already passes server-side validation - the validation exists for
the direct-API-call case, not because the UI is expected to fail it.
Because `pageRenderer.ts`'s `renderPageHtml` is deliberately synchronous
and DB-free, the async custom-theme lookup happens in the route handler
(`publicPagesRoutes.ts`, `publicAbTestRoutes.ts`, and the authenticated
preview route) *before* calling it, passed in as an already-resolved CSS
string - every existing call site that doesn't pass one keeps computing
`THEME_VARS[theme]` exactly as before, so this is purely additive.

## Marketing landing page

`apps/web/src/LandingPage.tsx` (added 2026-12-04) is what an unauthenticated
visitor sees first - `App.tsx`'s unauthenticated branch used to render
`AuthScreen` directly (a bare signup/login form with no explanation of what
Nova is); it now renders `LandingPage` by default and only shows
`AuthScreen` after "Get started free"/"Log in" is clicked (`AuthScreen`
gained optional `initialMode`/`onBack` props for this, still safe for its
one caller). `/accept-invite`'s special-case branch runs before either and
is unaffected.

Structurally modeled on real SaaS homepages (hero -> AI spotlight -> feature
grid -> differentiator -> final CTA), but deliberately honest about what
this app actually is at this stage: **no fabricated social proof** - no
invented customer counts, logos, testimonials, or review-site badges. Every
feature claim on the page corresponds to something genuinely shipped in this
codebase (checked against `docs/CHANGELOG.md`'s own history while writing
it), and where a typical SaaS homepage would put a trust strip, this page
instead has a "built differently" section describing a real, true
architectural fact - the generic object/property model has no custom-object
upsell or enterprise-tier gate, unlike a fixed-schema CRM. Same honesty
posture this app already applies to its scaffolded integrations (ad
platforms, QuickBooks): don't claim something that isn't real.

Visually, it's built entirely from the existing design-token system in
`styles.css`'s `:root` block (the real growlyze.com-derived palette) - no
new colors, no new font, no new npm dependency. New classes are prefixed
`landing-` so they can't collide with any in-app page's styles.

## Property groups, pinned properties, and change history

Two small additions to `PropertyDefinition` (added 2026-12-04) close a
real HubSpot-parity gap: `group` (nullable string, null = "Other") and
`isPinned` (boolean). Both are purely record-detail display metadata -
never read by validation, workflow triggers, filters, or anything else -
so there is no per-object-type branching anywhere in application code;
every object type (built-in or tenant-created) gets the same generic
layout purely from its own properties' `group`/`isPinned` values.

`ObjectWorkspace.tsx`'s `RecordDetail` reads this to render a HubSpot-style
layout instead of one flat property list: a "Key properties" panel always
visible at the top (every `isPinned` property), then an "All properties"
disclosure (collapsed by default only when there's at least one pinned
property, otherwise expanded) grouping the rest under their `group`
heading, ungrouped ones under "Other". It's the same `edited` state, the
same `PropertyInput`, and the same single Save button as before - a visual
reorganization of the existing form, not a new editing model.

Seed defaults (`seedDefaults.ts`) assign sensible groups/pins per built-in
object type (e.g. contact: "Contact information", email/phone pinned).
`backfillObjectTypesForTenant` only sets `group`/`isPinned` on a *newly
created* property, same create-once posture as every other field it
backfills - an already-existing property's metadata is never resynced on
server boot, since a tenant may have since customized it via Settings'
`ObjectTypeCard` (new inline "Edit" affordance per property, calling the
new narrow `PATCH /object-types/:name/properties/:propertyName` ->
`updateProperty`, which only ever touches `label`/`group`/`isPinned` -
`fieldType`/`name`/`isUnique`/`isRequired` stay create-time-only, same
reasoning as `enablePropertyUniqueness` needing its own careful retrofit
path instead of a bare update).

**Property change history** reuses the existing `AuditLog` trail - no new
storage. `propertyHistoryService.ts`'s `getPropertyHistory` walks every
`record.create`/`record.update` entry for a record in order and emits one
change each time a single property's value actually differs from what it
was last seen as (the create entry's value counts as the first change,
*if* the property was set at creation - a property that's never been
touched correctly produces zero history, not a false "created with null"
entry). Returned most-recent-first via `GET
/records/:objectType/:id/property-history/:propertyName`, and surfaced as
a small "History" disclosure under each property field in `RecordDetail`,
fetched only when expanded (not eagerly for every property on load).
Actor labels resolve `ActorType.USER` to the user's current name (or
"Unknown user" if since deleted), `AI`/an `ai:`-prefixed actor id to "AI
Assistant", and `SYSTEM`/`"system"` to "System".

## Cross-record "My Tasks" queue (added 2026-12-07)

The single highest-value item requiring a new top-level surface found in
this session's HubSpot engagement-channels audit. `logEngagement`
(`engagementsService.ts`) already creates tasks as ordinary generic
`task` records, associated back to whatever record they were logged
from, exactly like every other object type associates - but before this
there was no page listing every open task across every record. A rep
could only discover a task by going to the specific record it was logged
from and checking Associations, which breaks the "what do I need to do
today" workflow HubSpot's Tasks home provides.

This needed no new backend endpoint and no schema change - `task` is
already a fully generic object type (`subject`, `task_type`, `status`,
`priority`, `due_date`, and `assigned_to_user_id` - a `FieldType.USER`
property, the first and only "assignee" concept in the app), so
`MyTasks.tsx` is purely a saved view/filter over the existing generic
`GET /records/task` list endpoint, passing a property-condition filter
(`assigned_to_user_id equals <current user id>`) exactly the way the
object workspace's own ad-hoc filter bar or a tenant-defined List already
does. No per-object-type branching anywhere in this feature.

**"My Tasks" semantic chosen**: `assigned_to_user_id === me.userId`, not
`createdBy`. The core-CRM-objects audit this session confirmed there is
no generic per-record "owner" concept yet (`CrmRecord` has
`visibleTeamId` and `createdBy`/`updatedBy`, nothing else) - but `task`
already has a real, purpose-built assignee field, so this uses that
directly rather than a weaker proxy. `createdBy` would be wrong here
anyway: a task you logged and assigned to a teammate shouldn't appear in
*your* queue, and a task a teammate assigned to you should, regardless of
who created it. A task nobody has assigned yet correctly appears in
nobody's "My Tasks" - matching HubSpot's own behavior for unassigned
tasks.

Buckets (Overdue / Due today / Upcoming / Completed / All) are computed
client-side from each task's `due_date`/`status` after a single fetch -
not five separate queries. For each task, the record it's "about" is
resolved via the existing `GET /records/task/:id/associations` endpoint
(the same one `ObjectWorkspace.tsx`'s Associations panel already uses),
picking whichever association side isn't the task itself; this is an
N+1 lookup, the same acceptable tradeoff `DataQuality.tsx`'s per-property
proactive duplicate scan already makes, since a personal task queue is
small (tens, not thousands of rows). Resolving the origin record's object
type (for the link's URL) is done inside the row-rendering memo rather
than at fetch time, specifically so it re-resolves correctly once the
shared `ObjectTypesProvider` context finishes its own async load, rather
than being permanently stuck on a stale empty lookup captured at the
moment the fetch effect first ran.

"Mark complete" is a plain `PATCH` of the task's own `status` property
via the existing generic update endpoint - no new mutation path.

## One-off email composer (added 2026-12-07)

The biggest engagement-channel gap found in this session's HubSpot audit:
HubSpot's record pages have "send an email" as a first-class action next
to Notes/Calls/Tasks/Meetings; before this, `emailSender.ts`'s
`sendEmail()` was only ever reached through an `EmailSequence` step (see
the note on `EngagementComposer.tsx` above, which left Email out of its
pass for exactly this reason).

Turned out `sendEmail()` already accepted an optional `recordId` with no
`sequenceId` required - it was written generically enough from the start
to support a sequence-less, record-scoped send. The only thing missing
was a route to reach it that way: `POST /records/:objectTypeName/:id/emails`
in `emailRoutes.ts`, same nested auth/visibility shape (object-level
`edit` permission, then `getRecord`'s own visibility check) as
`smsRoutes.ts`'s record-scoped POST. No send-path code was duplicated -
this calls the exact same function a sequence step calls, just with
different arguments, so a one-off send gets the identical suppression
check, unsubscribe footer, and open/click tracking a sequence email gets.

`EmailComposer.tsx` (new) renders beside `EngagementComposer.tsx` in
`ObjectWorkspace.tsx`'s `RecordDetail` - same collapsed-until-clicked
shape as that component, not `SmsThread.tsx`'s live-polling thread shape,
since this is a one-way send with no reply-threading (inbound email/a
Conversations-style inbox is a separate, larger, deliberately
out-of-scope item - flagged "large - new top-level surface" in this
session's audit). Deliberately does NOT re-list past sends inside the
composer itself: a one-off send and a sequence send both just write an
`EmailSendLog` row with the same `recordId`, and `RecordTimeline.tsx`'s
"Emails" filter tab (shipped earlier this session) already shows exactly
that, generically, for every object type - duplicating a list here would
mean two places showing the same data. `defaultToAddress` prefills from
the record's own `email` property when it has one (not every object type
does, e.g. Company/Deal), always editable. Reuses the existing generic
`canned_reply` object type (the same one `HelpDesk.tsx`'s ticket-reply
composer already prefills from) as an "Insert snippet" dropdown - a
small, already-paid-for win, not new infrastructure.

New integration test (`emailRecordSend.integration.test.ts`): sends with
`recordId` set and no `sequenceId`, confirms the resulting
`EmailSendLog` row has `sequenceId: null`, and confirms it surfaces in
that record's `getRecordTimeline()` output with `kind: "email"` -
verifying explicitly, not just by assumption, that one-off and
sequence-driven sends share the same timeline path.

## Inbound email threading (added 2026-12-10)

The item flagged above as "a separate, larger, deliberately out-of-scope
item" - now built. HubSpot's Conversations inbox handles both live chat
and email in one threaded view; Nova's `Conversation`/`ConversationMessage`
models (built for the chat widget - see "Live chat / Conversations inbox"
earlier in this doc) already had exactly the right shape for that -
threading, polling, assignment, status, an inbox UI - just wired to one
channel. Rather than a parallel `EmailThread`/`Message` pair, both models
grew a `channel` column (`CHAT_WIDGET` default | `EMAIL`) plus, email-only,
`Conversation.subject` and `ConversationMessage.messageId`/`inReplyTo`.

**Inbound side** (`inboundEmailRoutes.ts`, `POST /inbound/email/:token`):
same unauthenticated, token-as-identity pattern as the generic
`/inbound/:token` webhook (`inboundWebhookRoutes.ts`) - the unguessable
per-tenant token IS the identity, looked up via
`resolveTenantByInboundEmailToken` directly against the plain `prisma`
client (no SECURITY DEFINER lookup function needed here, unlike
`lookup_api_token`/`lookup_incoming_webhook`: `Tenant` carries no RLS at
all - `resolvePublicTenant`'s slug lookup already relies on the same
fact). This app doesn't run its own mail server, so there's no live
SMTP/IMAP ingestion - a tenant points their inbound-email provider's
webhook (SendGrid Inbound Parse, Postmark, Mailgun Routes, ...) at this
URL, configured to POST `{from, subject, text, messageId?, inReplyTo?}`;
wiring a specific real provider is on the tenant and wasn't exercised
live here, same credential-blocked caveat as outbound SMTP, Twilio, and
every other scaffolded integration in this app.

`conversationsService.ts`'s `findOrCreateEmailConversation` threads a
message in order of reliability: an `inReplyTo` that matches a
`messageId` this app itself generated or received wins outright;
otherwise same sender + same normalized subject (`normalizeSubject`
strips a leading "Re:"/"Fwd:", case- and repeat-insensitive, and the
subject match itself is case-insensitive too - a reply's subject casing
isn't guaranteed to survive a mail client's round-trip) groups into the
most recently active match; otherwise it starts a new thread.
`visitorToken` (the widget channel's own correlation id) has no email
equivalent - a fresh random value satisfies the column's constraints
without being used for anything on this channel.

**Outbound side**: `addAgentMessage` (the same function both channels'
replies go through) branches on `conversation.channel`. For `EMAIL` it
calls the existing `sendEmail()` - category `"transactional"`, since a
support reply isn't a bulk marketing send: no suppression check, no
unsubscribe footer, same reasoning as a team invite - with a freshly
generated `Message-ID` and, when the thread has a prior inbound message,
its `messageId` as `In-Reply-To`/`References`, so the recipient's mail
client threads it and *their* next reply can be matched straight back.
`emailSender.ts`'s `sendEmail()` gained optional `messageId`/`inReplyTo`
params purely to pass through to nodemailer's `sendMail()` - unused by
every other existing caller (sequences, the one-off composer, blasts,
the workflow action).

Reused almost everywhere else: `conversationsRoutes.ts`'s existing
list/get/messages/reply/status/assign routes and `Conversations.tsx`'s
list-plus-thread UI work unchanged for both channels; the list view now
shows a channel badge and, for `EMAIL`, the subject instead of a visitor
name. One new authenticated route,
`GET /conversations/inbound-email-address` (gated on `manage_integrations`,
same capability as the generic incoming-webhooks settings), lazily
creates the tenant's token (`ensureInboundEmailToken`) and returns the
full `/api/inbound/email/:token` URL - surfaced behind a "Connect an
inbox" toggle next to the existing chat-widget embed snippet in
`Conversations.tsx`, rather than a separate Settings page.

New integration tests (`conversationsService.integration.test.ts`):
first inbound email creates a new `EMAIL` conversation with the right
subject/sender; a second inbound email whose `inReplyTo` matches the
first's `messageId` lands in the same conversation; a reply with no
threading header at all still lands in the same conversation via the
normalized-subject-plus-sender fallback (including a same-subject,
different-casing reply, the case that first caught a real bug in that
fallback's match - it was doing an exact-string compare); an agent
reply on an `EMAIL` conversation calls the (mocked) `sendEmail` with the
right `toAddress`/subject/`inReplyTo` and stores its own generated
`messageId`; an agent reply on a `CHAT_WIDGET` conversation never calls
`sendEmail` at all; `ensureInboundEmailToken` is idempotent.

## Ticket SLA countdown (added 2026-12-07)

The biggest functional gap found in a HubSpot core-CRM-objects audit this
session: HubSpot's Service Hub shows a live first-response/time-to-close
SLA clock on tickets (`hs_time_to_close_sla_status` /
`hs_time_to_first_response_sla_status`); Nova had SLA *escalation*
(`SlaRule`, `slaService.ts`'s `processSlaRules()` poller - a tenant
configures a condition + a threshold in hours + a property to set once
breached) but nothing visible counting down toward that breach.

`slaService.ts`'s new `getSlaStatusForRecord(db, tenantId, objectTypeId,
record)` is read-only and computed, not stored - no schema change. It
finds every currently-`isActive` `SlaRule` on the record's object type
whose condition (`matchesCondition`, the same condition-matching helper
`processSlaRules` already uses) matches the record's current properties,
and for each one computes:

- `dueAt = record.createdAt + rule.thresholdHours` - deliberately the
  exact same arithmetic `processSlaRules` uses to decide a rule has
  breached, so the live countdown shown to a user and the poller's
  escalation action can never disagree about when "overdue" starts.
- `status`: `"overdue"` if the action has already been applied (checked
  via the same `actionProperty`/`actionValue` pair the poller writes) or
  the deadline has passed; `"at_risk"` if inside the last 25% of the
  window (HubSpot's own three-state SLA coloring); `"on_track"`
  otherwise.

Exposed via `GET /records/:objectTypeName/:id/sla-status` (same nested
auth/visibility shape as the existing per-record SMS route - object-level
`view` permission, then the record's own visibility rules). Rendered by
`SlaCountdown.tsx`, mounted unconditionally in `ObjectWorkspace.tsx`'s
`RecordDetail` right under the record title for every object type: it
fetches the status list once, renders one colored pill per entry
(green/amber/red - `.sla-pill-on_track/at_risk/overdue`, a deliberate,
documented exception to the non-semantic `.status-pill` convention used
elsewhere, since an SLA clock's whole point is "good or bad right now"),
and recomputes the displayed remaining/overdue duration every 30 seconds
client-side from the already-fetched `dueAt` rather than re-fetching. A
record whose object type has no active SLA rules renders nothing -
exactly like every other HubSpot-parity object this session, there is no
per-object-type branching anywhere in this feature; a tenant who
configures an `SlaRule` against `deal` or `company` gets the identical
countdown UI for free.

Not done this pass: a bulk SLA-status column on the generic object-list
view (`ObjectWorkspace.tsx`'s list mode) - doing that without an N+1
request per row needs a batch status endpoint, a larger and separately
riskier change than this pass; noted here as a follow-up rather than
rushed.

## HubSpot-parity default properties, timeline filters, proactive dedup (added 2026-12-07)

A small batch closing a few "missing X vs HubSpot" gaps, none of which
needed new infrastructure - the generic PropertyDefinition/record model and
the existing timeline/dedup machinery already covered all three.

- **Default properties** (`seedDefaults.ts`'s `OBJECT_TYPE_DEFS`): added
  Contact `lifecycle_stage` (ENUM, HubSpot's `lifecyclestage` choice list),
  `lead_status` (ENUM, HubSpot's `hs_lead_status` choice list), and
  `job_title` (TEXT); Company `industry`/`city`/`country` (TEXT),
  `number_of_employees` (NUMBER), `annual_revenue` (NUMBER), `website`
  (URL); Deal `deal_type`/`priority` (ENUM) and `forecast_amount` (NUMBER).
  Plain seeded `PropertyDefinition` rows, same shape and same
  `createObjectTypeFromDef`/`backfillObjectTypesForTenant` path as every
  earlier addition here (UTM attribution, target accounts) - no schema
  migration, no per-object-type branching anywhere. `annual_revenue` and
  `forecast_amount` are NUMBER, not a dedicated currency type, because
  there is no `FieldType.CURRENCY` in this model (see `FieldType` in
  `schema.prisma`) - same NUMBER type `Deal.amount`/`Campaign.budget`
  already use. Checked first whether a generic per-record "owner" concept
  already existed before adding anything like it: it doesn't (`CrmRecord`
  has `visibleTeamId` for team-based visibility and `createdBy`/`updatedBy`,
  but no owner field), and it wasn't in this batch's scope, so nothing was
  added for it here - left for a future pass.
- **Activity-type filter chips** (`RecordTimeline.tsx`): a row of chips -
  All / Notes / Emails / Calls / SMS / Tasks / Meetings / Property changes
  / Website activity - above the timeline list. Pure client-side filtering
  of the already-fetched `getRecordTimeline()` entries by `kind`, no API
  change. Every `TimelineEntryDto["kind"]` maps to exactly one chip; the
  four website-tracking kinds (`page_view`/`identify`/`document_view`/
  `video_view`) are grouped under one "Website activity" chip rather than
  each getting its own, and `audit` (the property-change history entries)
  is "Property changes".
- **Proactive duplicate surfacing** (`DataQuality.tsx`): previously this
  page only ever scanned for duplicates after a user manually picked one
  object type + one property and clicked "Scan for duplicates" - nothing
  surfaced a count anywhere. It now runs that same `findDuplicateRecords`
  call (→ `dedupService.ts`'s `findPotentialDuplicates`, unchanged) eagerly
  on page load, for every `isUnique` property of every object type -
  `isUnique` is the one generic, already-tenant-configured signal that a
  property is supposed to be one-per-record, so checking it for duplicates
  needs no per-object-type branching and automatically covers whatever a
  tenant has marked unique (the seeded `contact.email`/`company.domain`/
  `product.sku` and anything a tenant adds later). Renders a banner with
  the total group count and a per-property breakdown, each with a "Review"
  button that prefills the existing manual-scan selects and runs the same
  scan - no new API route, no new merge path.

## Workflow delay action (added 2026-12-07)

The single biggest automation gap found in this session's HubSpot audit:
every other workflow builder (HubSpot's included) has a first-class
"Delay" action to wait N hours/days (or until a specific day/time) between
steps, and Nova's `workflowEngine.ts` had no way to pause a run and resume
it later - every action in a workflow ran synchronously, in order, within
one execution.

`WorkflowAction.actionType` gained a `"delay"` value with config
`{ durationHours: number }`. The run loop that used to live inline inside
`evaluateTriggers` was extracted into a new exported
`executeActionsFrom(db, workflow, ctx, depth, fromOrderExclusive)` so it
can be entered twice: once from the start (`fromOrderExclusive = -1`,
called by `evaluateTriggers` exactly as the old inline loop was) and once
resumed partway through (called by the new poller below). When it hits a
`"delay"` action it validates `durationHours > 0`, records the action as
`RAN`, computes `resumeAt = now + durationHours`, and returns immediately
without running anything after it in that same call - the `WorkflowRun`
is persisted with `status: "WAITING"` (a new, non-terminal
`WorkflowRunStatus` value; `finishedAt` stays null) and three new nullable
columns: `resumeAt`, `resumeActionOrder` (the paused delay action's own
`order` - resume means "run actions with `order` greater than this'') and
`resumeDepth` (the trigger-cascade recursion depth from
`MAX_TRIGGER_DEPTH`, carried across the pause/resume boundary so a delayed
workflow can't silently escape that safety net).

A new background poller, `workflowDelayProcessor.ts`'s
`processAllDueWorkflowDelays()` (registered in `apps/api/src/index.ts` on
the same 5-minute `setInterval` cadence as the SLA poller - a delay
measured in hours doesn't need faster polling), claims due `WorkflowRun`
rows per-tenant via the same `SELECT ... FOR UPDATE SKIP LOCKED` pattern
`sequencesService.ts` already uses for email sequence enrollments (so a
second API instance's concurrent poller tick safely skips a row this
instance already claimed, with no separate job queue), then calls
`executeActionsFrom` again with `fromOrderExclusive = resumeActionOrder`
and `depth = resumeDepth` to run everything after the delay. If the
object type or record was deleted while a run sat WAITING, the poller
force-closes it as `FAILED` instead of leaving it stuck re-claimed (and
re-failing to resume) on every tick forever.

This is a new mechanism on `WorkflowRun` itself, not a reuse of
`EmailSequenceEnrollment`'s existing pause/resume fields
(`currentStepIndex`/`status`/`nextSendAt`) - `WorkflowRun` was originally
one row per *completed* run (written after the fact), structurally
different from the enrollment model's one row per enrollment that
advances incrementally, so it needed its own resume fields rather than a
direct reuse. The claim-then-process poller *shape* is deliberately
copied, not reinvented.

Frontend: `WorkflowBuilder.tsx`'s action-type picker gained a "Delay"
entry (its own config form - an hours input - and no "Applies to" scope
selector, since a delay ignores `scopeConfig`); the run-history table
shows a `WAITING` pill with a "resumes in ..." hint computed from
`resumeAt`.

Not done this pass: delaying "until a specific day/time" (HubSpot also
offers this alongside a plain duration) - noted here as a followup, since
`durationHours` alone already closes the main gap this audit flagged.

## Deal-rot staleness badge (added 2026-12-07)

A genuinely differentiating, cheap feature flagged in this session's
HubSpot core-CRM-objects audit: flag deal cards with no real activity in
N days directly on the Pipeline Board - something HubSpot doesn't surface
well natively. `getRecordTimeline` already existed but is too expensive
to call once per card (it aggregates 7 sources per record) for a board
with many cards at once.

`trackingService.ts`'s new `getLastActivityTimestamps(db, tenantId,
recordIds)` is the bulk counterpart: one `groupBy({by: ["recordId"], _max:
{createdAt: true}})` query per source table (AuditLog, Note, CallActivity,
SmsMessage, EmailSendLog - everything with a direct `recordId` column),
run in parallel, then the max across all five is taken per record
client-side. Deliberately narrower than `getRecordTimeline`'s full feed:
omits TrackingEvent/DocumentView/VideoView, which are keyed indirectly
through a visitor/share relation rather than a direct `recordId` column
(a `groupBy` can't join), and are a weak staleness signal for a Deal
anyway (a contact's own page views, not the deal's). Exposed via `POST
/records/last-activity` (not nested under an object type - the lookup has
no notion of one, so the same endpoint and function work for Ticket's own
pipeline or any other pipelined object type with zero per-object-type
branching, even though Deal's Pipeline Board is the only caller today).

`PipelineBoard.tsx` fetches this in bulk right after loading the board's
deals, then renders a `StalenessBadge` ("⚠ Nd inactive") on any card past
7 days with zero activity (amber), or 14+ days (red) - skipped entirely
on cards in a closed-won/closed-lost stage, since a deal that's already
done isn't "rotting". Falls back to the record's own `createdAt` when
there's no logged activity at all yet, rather than treating "no data" as
infinitely stale.

## Campaign lifecycle + unified assets view (added 2026-12-07)

Flagged in this session's HubSpot marketing-surfaces audit as the single
biggest gap in the Campaigns tool: Nova's `campaign` object was a bare
custom CRM object linked to deals only, via generic `Association` rows
(first/last/linear-touch attribution math - see `reportsService.ts`'s
`getCampaignAttribution`/`getMultiTouchAttribution`), with none of
HubSpot's lifecycle fields and no "what's actually on this campaign" view.

Lifecycle properties (seeded onto `campaign`, `seedDefaults.ts`): `status`
widened from `draft/active/completed` to HubSpot's own
`planned/in_progress/active/paused/completed`, plus new `end_date`,
`goal`, `audience` properties alongside the existing `start_date`/`budget`.
New tenants get these at signup; existing seeded tenants keep whatever
they already had, same as every other default-property addition this
session - there's no backfill mechanism for already-created tenants'
`PropertyDefinition` rows, by established convention.

Unified assets view: investigated whether marketing assets (email blasts,
landing pages, blog posts, lead forms, social posts) could already be
linked to a campaign via the generic `Association` model, the way every
other record type is. They can't - none of
`EmailBlast`/`LandingPage`/`BlogPost`/`LeadForm`/`SocialPost` are
`CrmRecord`-backed (they're their own standalone Prisma models), and
`Association` only links two `CrmRecord` rows. So this was a genuine data
gap, not just a missing UI. Each of those five models gained a plain
`campaignId String?` column (not a Prisma relation - same "no typed FK
target" convention as `LandingPage.customThemeId`), plus a
`@@index([tenantId, campaignId])`.

`campaignAssetsService.ts` is the one place that knows about all five
asset kinds - `getCampaignAssets(db, tenantId, campaignId)` aggregates
them into one `{assetType, id, label, status, createdAt}[]` list, same
shape/justification as `trackingService.ts`'s `getRecordTimeline`
aggregating known activity kinds: a dedicated, explicitly-scoped
aggregator, not per-object-type branching in any generic CRUD path.
`setAssetCampaign`/`listAssetsOfKind` back an "attach an existing asset"
picker on the campaign's own page (`CampaignAssets.tsx`) - HubSpot lets
you attach assets to a campaign the same direction, from the campaign's
own page, rather than from each asset's own editor, which is why this
pass didn't add a campaign picker to every one of the five separate
asset-authoring UIs.

Routes: `GET/POST /records/:objectTypeName/:id/campaign-assets`, `DELETE
/records/:objectTypeName/:id/campaign-assets/:assetType/:assetId` (same
visibility-gated nesting as `slaRoutes.ts`), and `GET
/campaign-assets/available?assetType=X` for the picker (plain
`requireSession`-only auth, matching every other read in
`pagesRoutes.ts`/`blogRoutes.ts`/`leadFormsRoutes.ts`/`socialRoutes.ts`/
`emailBlastsRoutes.ts`).

`CampaignAssets.tsx` mounts unconditionally on every record's detail page
in `ObjectWorkspace.tsx`, same pattern as `SlaCountdown.tsx`/
`SmsThread.tsx`, and self-hides for every object type except `campaign`.

Not done this pass: session/contact-volume analytics (HubSpot's Campaigns
tool also surfaces visits/submissions per campaign, not just $
attribution) - noted here as a followup, since the asset-association gap
was the one explicitly flagged as biggest.

## A/B subject-line testing for Email Blasts (added 2026-12-07)

HubSpot-parity gap flagged in this session's audit: Email Blasts had no
variant concept at all - every blast was a single subject/body sent to
100% of the list in one shot. HubSpot's own "A/B test email" sends a test
sample immediately, waits out a duration, then auto-sends the winning
variant to the rest of the list - this pass builds the subject-line-only
version of that (the common case; body-variant testing is not built).

`EmailBlast` gained `subjectB String?` - its presence is what marks a
blast as an A/B test, `null` meaning "not a test", same "optional plain
field, no separate boolean" convention as `LandingPage.customThemeId`.
Alongside it: `testPercent Int?` (1-100, % of the list in the test
sample), `winnerMetric String?` (`"open_rate"` | `"click_rate"`, plain
String like `EmailBlast.status` already is), `testDurationHours Int?`,
`testSentAt DateTime?` (when the test-sample sends went out),
`finalizeAt DateTime?` (`testSentAt + testDurationHours`, computed at
test-send time - the poller watches this), `winningVariant String?`
(`"A"` | `"B"`, set once finalized). `status` keeps its existing
plain-String shape but gains a new value in practice, `"testing"`
(test sample sent, remainder pending), between `"draft"` and `"sent"`.
`EmailSendLog` gained `blastId String?` and `variant String?`
(`"A"`/`"B"`) plus `@@index([tenantId, blastId])`, so every send can be
attributed back to which blast/variant it belongs to - needed to compute
open/click rate per variant. `sendEmail` (`emailSender.ts`) now accepts
optional `blastId`/`variant` and passes them through on every
`EmailSendLog.create` call site (sent, failed, and suppressed), with no
other change to its control flow.

`emailBlastsService.ts`: `createEmailBlast` validates that if `subjectB`
is set, `testPercent`/`winnerMetric`/`testDurationHours` are all also
provided (new `EmailBlastTestConfigError`, mapped to a 400 in
`server.ts`) - there's no sane partial-test configuration. `sendEmailBlast`
dispatches to a new `sendEmailBlastTest` when `subjectB` is set, leaving
its own non-test behavior (subjectB null) unchanged. `sendEmailBlastTest`
resolves the list's CURRENT membership via `getListRecords` (same
always-live, never-cached read as the rest of this service),
deterministically takes the first `testPercent`% of that list as the test
sample (no shuffle needed - list membership is already dynamic/live, so
there's no "sample must match on resend" requirement), and splits it
~50/50 by alternating index parity into variant A (`subject`) / variant B
(`subjectB`) - same body for both. Only the sample is sent to here; sets
`status: "testing"`, `testSentAt`, `finalizeAt`, `recipientCount` (sample
sends only).

New `finalizeEmailBlastTest(db, {tenantId, blastId})` throws
`EmailBlastNotTestingError` unless the blast is currently `"testing"`
(idempotency guard - can't finalize twice, or a blast never tested).
Computes each variant's open/click rate from `EmailSendLog` rows grouped
by `variant` for this `blastId`, same `sent`-rows-only definition as
`reportsService.ts`'s `getCommunicationsAnalytics`, picks the winner by
`winnerMetric` (ties go to A), re-resolves the list's CURRENT membership
again, excludes everyone who already has an `EmailSendLog` row for this
`blastId` (matched by `recordId` OR `toAddress`, so a same-email
recipient who left and rejoined the list under a new record still isn't
double-sent to), and sends the winning subject to everyone remaining.
Updates the blast to `status: "sent"`, `sentAt`, `winningVariant`, and
adds the remainder's successful-send count onto `recipientCount`. New
`listEmailBlastVariantStats` returns per-variant `{variant, sent, opened,
openRatePct, clicked, clickRatePct}` for the UI's live/final standings.

New `emailBlastTestProcessor.ts` (`resumeDueEmailBlastTestsForTenant`/
`processAllDueEmailBlastTests`) is the background finalizer - same `FOR
UPDATE SKIP LOCKED` claim-then-process shape as
`workflowDelayProcessor.ts`, same per-tenant iteration as
`processAllDueWorkflowDelays`/`processAllDueEmailSequences` (no job queue
yet, see `docs/ROADMAP.md`). Registered in `apps/api/src/index.ts` on its
own 5-minute `setInterval` (`EMAIL_BLAST_TEST_POLL_INTERVAL_MS`, same
precedent as `WORKFLOW_DELAY_POLL_INTERVAL_MS`). A manual "pick winner
now" route (`POST /email-blasts/:blastId/finalize-test`) calls
`finalizeEmailBlastTest` directly, bypassing the timer entirely - matches
HubSpot's own manual-finalize button, so the UI isn't solely at the
mercy of the 5-minute poll. New `GET /email-blasts/:blastId/variant-stats`
backs the UI's live standings.

`EmailBlasts.tsx`: the create form gains an "Enable A/B subject line
test" checkbox that reveals Subject B / test-percent / winner-metric /
test-duration-hours inputs only when checked - unchecked, behavior is
pixel-identical to before this feature. A `"testing"`-status blast shows
live per-variant stats (fetched on a manual refresh, not polled on an
interval - kept simple) and a "Pick winner now" button; a finished A/B
test blast (`status: "sent"` and `subjectB` not null) shows which variant
won.

## Record detail sidebar (added 2026-12-08)

Flagged against a live screenshot of `crm.growlyze.com`'s own Contact
record page: `RecordDetail` (`ObjectWorkspace.tsx`) rendered a single flat
column - properties, then a plain `<ul className="association-list">` of
every association with no grouping, then a global "Associate with..."
form - inside `.app-content`'s 1100px cap, leaving a large dead strip of
background on any reasonably wide screen. HubSpot's own record pages use
that space for a right-hand sidebar of per-associated-type cards
(Companies, Deals, Tickets, etc.), each showing a few associated records
with quick links and its own "+ Add", with the card set/order
user-customizable.

New `RecordSidebar.tsx` groups the record's existing `associations` (no
extra fetch - same array `RecordDetail` already loads via `load()`) by the
OTHER record's object type, same `a.fromRecordId === recordId ?
a.toRecord : a.fromRecord` direction logic the old flat list already used
- data-driven, not per-object-type branching. Each card shows up to 5
linked records with a "View all N" toggle (local state only), and a
scoped "+ Add" inline form (the type is already known, so no need to
re-pick it - just `api.listRecords(type)` for the picker, a label input,
and the same `createAssociation` call/direction the old global form used).

Card set and order are a new per-user preference,
`RecordSidebarPreference` (schema.prisma, next to `ObjectListPreference`
- same "personal display preference, no audit log" precedent), backed by
`recordSidebarPreferencesService.ts`/`recordSidebarPreferencesRoutes.ts`
(`GET/PUT /record-sidebar-preferences/:objectTypeName`, plain
`requireSession`-only auth - an exact mirror of
`objectListPreferencesService.ts`/`objectListPreferencesRoutes.ts`'s
pair). `cardOrder: null` (no row yet) means "no explicit order saved" -
the frontend defaults to every object type with >=1 current association,
alphabetical by label; once a preference exists, it's that saved
`cardOrder` minus `hiddenCards`, plus any brand-new association type the
user has never explicitly seen (not in `cardOrder` or `hiddenCards`)
appended alphabetically, so a new kind of association is never silently
hidden. The "Customize sidebar" panel (`ColumnEditor`'s exact
checkbox-plus-▲/▼-reorder interaction, adapted from property names to
object type names) lists every other object type in the tenant, not just
currently-associated ones, so a tenant can pin an empty card to make
adding easy later.

`ObjectWorkspace.tsx`'s `RecordDetail` now renders
`.record-detail-layout` (CSS grid: a flexible `.record-detail-main`
column plus a fixed ~300px `.record-detail-sidebar`), replacing the old
flat `<h3>Associations</h3>` block and global associate `<form>` entirely
- that functionality now lives in the sidebar's own per-card "+ Add".
Collapses to a single stacked column at the same 800px breakpoint as
every other two-column layout in `styles.css` (`.home-columns`).

`RecordSidebarPreference` was added to `packages/db/sql/enable-rls.sql`'s
tenant-isolation table list and to `rlsCoverage.integration.test.ts`'s
`EXPECTED_TENANT_SCOPED_TABLES` in the same change that added the table -
see that file's own doc comment for why skipping either is a real
security gap, not a stylistic one.

## Hide empty fields toggle on the record properties panel (added 2026-12-15)

Phase 1 (Core CRM), Part 4 (Record UI/UX) of the phased upgrade roadmap -
a real HubSpot community complaint ("Managing Blank Property Fields"):
there's no clean way to hide blank properties from the record view short
of manually removing each one from the layout, which doesn't scale as a
tenant's property count grows.

A per-user, per-object-type checkbox ("Hide empty fields") inside
`ObjectWorkspace.tsx`'s existing "All properties" `<details>` accordion
- filters the grouped property list (and drops any group left with zero
properties) to only those with a non-empty value in the record being
edited. Deliberately does NOT touch the "Key properties" panel above it -
those are the curated, pinned fields a rep is expected to notice and fill
in, not clutter to hide.

Pure client-side preference, stored in `localStorage` keyed by object
type name (`nova.hideEmptyProperties.<objectTypeName>`) - no new
endpoint, no schema change, no shared/audited state. This is a cosmetic
display preference, the same category as `RecordSidebarPreference`'s
card ordering above, just local rather than synced across devices.

## Scheduled blog publishing (added 2026-12-09)

`BlogPost` already had tags end-to-end (model/service/UI) - the real gap
was publishing being manual-only. Added `scheduledAt DateTime?` to
`BlogPost` directly, rather than a third value on the shared
`LandingPageStatus` enum (`DRAFT`/`PUBLISHED`) that `LandingPage` and
another model also reuse - a `SCHEDULED` enum value would have reached
both of those, which was never asked for. "Scheduled" is purely a
DRAFT post with a future `scheduledAt`; `blogService.ts`'s
`scheduleBlogPost` validates the time is in the future and the post
isn't already published, and `setBlogPostStatus` (manual publish/
unpublish) always clears `scheduledAt` - a manual override wins over any
pending schedule. New `blogScheduleProcessor.ts` mirrors
`socialPostsService.ts`'s `processDueSocialPostsForTenant` (same `FOR
UPDATE SKIP LOCKED` claim), polled every 60s like the social-post
scheduler - a closer precedent than the workflow-delay/email-A/B-test
pollers' 5-minute interval, since a post scheduled for a specific time
should go out close to on time. `publishedAt` is stamped to the
*intended* `scheduledAt` time, not whenever the poller happened to
notice. `PATCH /blog/posts/:postId/schedule` (`scheduledAt: string |
null`) both schedules and cancels.

## Scheduled page publishing (added 2026-12-15)

First item from the seventh HubSpot-gap audit - `LandingPage` had every
other piece of this already (goal templates, custom themes, SEO,
analytics) but, unlike `BlogPost`, no way to schedule a future-dated
publish. Ports `scheduledAt`'s pattern from "Scheduled blog publishing"
above 1:1 onto `LandingPage`: new `scheduledAt DateTime?` column, same
"DRAFT with a future `scheduledAt`" semantics, same manual-publish-always-
clears-it rule in `setPageStatus`. `pagesService.ts`'s new `schedulePage`
deliberately reuses `blogService.ts`'s `InvalidScheduleError` rather than
declaring a second, identical validation-error class - already globally
mapped to 400 in `server.ts`'s error handler, so no new wiring needed
there. New `pageScheduleProcessor.ts` mirrors `blogScheduleProcessor.ts`'s
`FOR UPDATE SKIP LOCKED` claim shape exactly, polled every 60s - but
since `LandingPage` has no `publishedAt` column to stamp (unlike
`BlogPost`), it only flips `status` and clears `scheduledAt`.
`PATCH /pages/:pageId/schedule` (`scheduledAt: string | null`) both
schedules and cancels, same shape as the blog route.

## Per-user email signature (added 2026-12-15)

Second item from the seventh HubSpot-gap audit (completed as in-flight
work ahead of the new phased roadmap below). New nullable
`User.emailSignature` column - same self-service "every rep sets their
own, no admin capability needed" posture as `User.callForwardingNumber`
(the calling mini-app). `usersService.ts`'s `updateOwnProfile` gained an
optional `emailSignature` param, left untouched (Prisma skips an
`undefined` key) when not passed, so a plain name-only save never
clobbers a previously-set signature; `/auth/me` now returns it so
`Profile.tsx` can prefill without a second endpoint.

Only the **one-off email composer** routes (`POST /email/send` and
`POST /records/:objectTypeName/:id/emails` in `emailRoutes.ts`) auto-
append it - sequences, blasts, and the workflow `send_email` action
aren't sent "as" a specific logged-in actor the way a 1:1 compose action
is, so they intentionally don't pass the new `sendEmail` param,
`appendSignatureForUserId`. `emailSender.ts`'s new pure `appendSignature`
helper (unit-tested like `renderTemplate`) appends the signature right
after the message body, BEFORE the unsubscribe/preferences footer a
"marketing"-category send adds - the signature is part of the message,
the footer is boilerplate.

## Landing page goal-tagged starter templates (added 2026-12-09)

Every new landing page started as a blank canvas - HubSpot instead lets
you pick a goal ("Collect leads", "Promote content", "Coming soon", ...)
and starts you from a template matching it. `LandingPage` gained `goal`
(one of `PAGE_GOALS` in `pageGoals.ts`: `lead_generation`/
`click_through`/`event_registration`/`coming_soon`/`thank_you` - a plain
string column, not a Postgres enum, same "small fixed option set,
validated at the API layer" posture as `EmailBlast.winnerMetric`).
`pageGoals.ts`'s `STARTER_BLOCKS_BY_GOAL` defines each goal's starting
layout using only this app's own existing block types (`pagesService.ts`'s
`BLOCK_TYPES`) - no new rendering path in `pageRenderer.ts`. `createPage`
seeds `blocks` from the chosen goal's template at creation time only;
after that, the goal is just a label - nothing else about the page
behaves differently. A `form`/`button` block is seeded with an empty id/
href, the same "wire it up after" posture as adding one by hand -
`BlockList.tsx`'s existing per-type editor is how a tenant then picks a
real form. Leaving the goal blank keeps the exact pre-existing behavior
(empty `blocks: []`). The page list shows the goal as a tag per page.

## Workflow goal criteria + re-enrollment (added 2026-12-09)

Two related HubSpot-parity gaps, closed together.

**Goal criteria**: `WorkflowDefinition.goalCondition` stores a
`FilterConfig` (conditionMatching.ts - the same match/conditions[] shape
Lists and lead scoring already use, not a bespoke single-condition
shape). `workflowEngine.ts`'s new `recordMatchesGoal` checks it in
`evaluateTriggers` BEFORE running any actions - if already met, the run
is recorded with the new `WorkflowRunStatus.GOAL_MET` and zero steps,
skipping execution entirely (matches HubSpot's own "already met the
goal" enrollment behavior). It's checked again in
`workflowDelayProcessor.ts`'s resume path, reusing the record it already
fetches fresh for its own purposes rather than a second query - this is
the case that actually matters in practice, since real time passes while
a run sits `WAITING` and the record may reach the goal independently of
this workflow (e.g. a deal closes while a nurture sequence is mid-delay).
Deliberately NOT checked before every synchronous action within a single
uninterrupted run (no delay reached) - nothing external can change the
record between two actions in the same transaction tick, so the only
place elapsed real time creates a meaningfully different record is
around a delay, which is exactly where both checks live.

**Re-enrollment**: `evaluateTriggers` had never deduplicated enrollments
at all - every matching trigger event always created a new
`WorkflowRun`, with no way to prevent a frequently-changing property from
re-running a workflow on every single change. `allowReenrollment`
defaults `true` specifically because that's the literal pre-existing
behavior for every workflow created before this field existed - flipping
the default to HubSpot's own "once per record" would have silently
changed what every existing automation does. Setting it `false` makes
`evaluateTriggers` check for any prior `WorkflowRun` for that
`(workflowId, recordId)` pair before enrolling again.

Both are editable from a new "Settings" tab on the workflow builder
(`WorkflowSettingsTab` in `WorkflowBuilder.tsx`), reusing the exact
checkbox-toggle-reveals-a-condition-row UI `ActionEditorPanel`'s own
if/then gate already uses - the goal condition UI only ever
reads/writes a single condition today even though the backend stores a
full multi-condition `FilterConfig`; a richer AND/OR builder is a
reasonable future enhancement, not required for this to work. New `PATCH
/workflows/:workflowId/goal` (`goalCondition: FilterConfig | null`) and
`PATCH /workflows/:workflowId/reenrollment` (`allowReenrollment:
boolean`).

## Company parent/child hierarchy (added 2026-12-09)

Built on the existing generic `Association` model with a fixed, reserved
label (`"company_parent"`) rather than a new schema column -
`companyHierarchyService.ts` is a dedicated, explicitly-scoped module for
one object type's business rule, same precedent as
`campaignAssetsService.ts`'s `getCampaignAssets` (not the forbidden kind
of per-object-type branching, which specifically means scattering
`if (objectType === "x")` through `ObjectWorkspace.tsx`/
`recordsService.ts`'s generic CRUD/rendering paths). Direction
convention: `fromRecordId` is the CHILD, `toRecordId` is the PARENT -
read forward, "the fromRecord's parent company is the toRecord."

Deliberately does NOT use the generic `AssociationDefinition.cardinality`
mechanism (`ONE_TO_ONE`/`ONE_TO_MANY`/`MANY_TO_MANY`) for "one parent,
many children" - that mechanism's `ONE_TO_MANY` restricts whichever side
is `toRecordId` to a single association, which would have meant the
*parent* could only ever have one incoming link (one child total) unless
the child/parent roles were assigned to `from`/`to` in the specific,
easy-to-get-backwards direction that makes the enforcement correct. More
explicit and more testable to enforce "one parent per company" (setting
a new parent replaces, not adds to, any existing one - `setCompanyParent`
deletes the old `company_parent` association before creating the new
one) and "no cycles" (walks the proposed parent's own ancestor chain,
via the same association-label query `getCompanyHierarchy` itself uses,
before allowing it) directly in application code instead.

`getCompanyHierarchy` returns the full root-first ancestor chain (not
just the immediate parent) plus one level of direct children - a full
multi-level descendant tree was considered and skipped for the default
view: HubSpot's own card shows the parent breadcrumb + direct children,
not an infinitely expandable org chart, and a deeply nested tree is
unwieldy in a sidebar-card-sized UI anyway. New `CompanyHierarchy.tsx`
(self-hides for every object type except "company", same pattern as
`SlaCountdown`/`CampaignAssets`) shows the breadcrumb and children, with
a picker (reusing `api.listRecords("company")`) to set or clear the
parent. New `GET /records/company/:id/hierarchy` and `PUT
/records/company/:id/hierarchy/parent` (`parentCompanyId: string |
null`) - nested under the literal `/company/` path rather than a generic
`:objectTypeName` param, since this feature only ever applies to that one
object type.

## Call-outcome picklist (added 2026-12-09)

`CallActivity.status` is a technical delivery status from Twilio's own
perspective (`QUEUED`/`RINGING`/`IN_PROGRESS`/`COMPLETED`/`FAILED`/
`NO_ANSWER`, or always `COMPLETED` for a manually logged call) - there
was no business-level "what actually happened on the call" field, the
gap HubSpot's own call-outcome dropdown closes. Added `CallActivity.
outcome` (plain string, validated against a fixed `CALL_OUTCOMES` list
in `callingService.ts` at the API layer - `connected`/`left_voicemail`/
`left_live_message`/`no_answer`/`busy`/`wrong_number` - same "small fixed
option set, validated server-side, not a Postgres enum" convention as
`EmailBlast.winnerMetric`/`BlogPost.goal`).

Two write paths, both reusing the exact same `CALL_OUTCOMES` list:
- `logEngagement`'s existing "call" input (`engagementsService.ts`)
  gained an optional `outcome`, for setting it at manual-log time -
  `EngagementComposer.tsx`'s Call form grew the matching picker.
- New `setCallOutcome` (`callingService.ts`), reachable via `PATCH
  /calling/calls/:callId/outcome`, for setting or changing it
  AFTERWARD on any call, real (Twilio-tracked, created by `placeCall`/
  `recordInboundCall`) or manually logged - this is the common case, not
  an afterthought, since a real call's outcome genuinely isn't known
  until after it ends. `Calling.tsx`'s own call-log table gained an
  inline-editable "Outcome" column backing this directly, so a rep can
  set it right from the list without opening each call individually.

## Record-association type-ahead search (added 2026-12-09)

`RecordSidebar.tsx`'s per-card "+ Add" (see "Record detail sidebar"
above) loaded every record of a type via a plain `api.listRecords(type)`
call into one `<select>` - fine with a handful of records, unusable once
a tenant has hundreds. `listRecords` (`recordsService.ts`) gained an
optional `search` param: a DB-level, case-insensitive `primaryLabel`
match (`{ contains: search, mode: "insensitive" }`). Deliberately
`primaryLabel`, not the existing `filter`/`FilterConfig` mechanism
lists/scoring already use - `filter` needs an explicit property name per
condition, which varies per object type (`name` for Company, `first_name`
for Contact, ...), while `primaryLabel` is a real column every `CrmRecord`
has regardless of type, so this is the one thing a GENERIC type-ahead can
search on without per-object-type branching. The sidebar's picker now
debounces the query (300ms, same pattern as every other search box in
this app) and shows a small results list to click from, rather than
pre-loading anything.

## Primary company / structured association labels (added 2026-12-11)

HubSpot requires exactly one "primary company" per contact (auto-set
with one association, reassignable with several) and lets admins
pre-define a reusable picklist of association labels per object-type
pair instead of free-typing one each time. Third item from the second
HubSpot-gap audit this session ran (alongside "Rotate record to owner"
and recurring revenue on Deals).

**`isPrimary`** - a new `Boolean @default(false)` column on `Association`
(small migration - the one genuine schema change among this session's
three second-audit items). Scoped to `(fromRecordId, toRecord's object
type)`, **not** `label` - a record can have several differently-labeled
associations to the same other object type (e.g. a contact's "employer"
and "subsidiary" company links), but only one of them is ever primary at
a time, generalizing HubSpot's contact/company-specific rule to any
object-type pair rather than hardcoding it. `createAssociation`
(`associationsService.ts`) auto-marks a brand-new association primary
the moment it's the only one of that pair that exists; `setAssociationPrimary`
reassigns it later - unsets any other primary for the same pair first
(two sequential statements, not a `$transaction` - `TenantDb` doesn't
expose one), then marks the new one, mirroring HubSpot's
auto-set-then-reassignable behavior.

**Structured labels** - `AssociationDefinition` already modeled per-pair
labels server-side (used today only implicitly, via
`getOrCreateAssociationDefinition`'s silent create-on-first-use inside
`createAssociation`). New `createAssociationDefinition`/
`listAssociationDefinitions`/`deleteAssociationDefinition` expose it
explicitly - pre-defining a label no longer requires actually creating an
association first. Settings' Objects tab gained an "Association labels"
manager (`AssociationLabelsSection` in `Settings.tsx`): pick a from/to
object-type pair, add/remove reusable labels.

**Sidebar** (`RecordSidebar.tsx`'s `SidebarCard`): the "+ Add" form's
label field fetches `AssociationDefinition` rows for the exact
`(currentObjectType, objectType)` pair when opened - any found, it's a
`<select>` of those labels (with a "+ New label" escape hatch back to
free text); none found, the field is the same free-text input as before,
unchanged. Each associated record in the list shows a "★ Primary" badge
or a "Make primary" button (shown only once there's more than one in
that card, since a single association is trivially already primary) -
clicking it calls `setAssociationPrimary` and refreshes.

## Marketing Events / webinar registration tracking (added 2026-12-12)

HubSpot's CRM object for webinars/in-person events: create an event,
register contacts, track per-registrant status, report attendance. The
fourth and last item from the second HubSpot-gap audit this session ran
(alongside "Rotate record to owner", recurring revenue on Deals, and
primary company/structured association labels).

Built entirely on the generic object model, same as Quotes/deal splits -
`marketing_event` and `event_registration` are ordinary seeded object
types (`seedDefaults.ts`), no new Prisma model/migration. A registration
is its own record (not a list-valued field on the event, since the
generic model has no list-valued property), associated to its event via
label `"registration_of"` - the exact same "join object + label"
pattern `quotesService.ts`'s `LINE_ITEM_LABEL` uses for quote line
items. Which contact registered is a plain `contact_id` property on the
registration (same "a single other record reference" shape as
`meeting.host_user_id`), not a second association - there's only ever
one registrant per registration row, so a full `Association` round trip
for that side buys nothing.

`marketingEventsService.ts`: `registerContact` is idempotent - the same
"re-registering an already-registered record is a no-op, not a failure"
posture `enroll_in_sequence`'s workflow action already applies, since the
new `register_for_marketing_event` workflow action (`workflowEngine.ts`,
a twelfth action type, same shape as the rest - no migration) calls it
directly and a re-triggered workflow re-running it for an
already-registered contact is an expected case. `setRegistrationStatus`
validates against the four seeded statuses (`registered`/`attended`/
`no_show`/`cancelled`).

New dedicated page `MarketingEvents.tsx` (`/marketing-events`, under
Marketing in the nav) - list events, create one, and a per-event detail
view (registrant list + status dropdown + a "register a contact" form),
same list+detail-with-join-records shape `Quotes.tsx` already uses for
quotes/line items rather than the generic `ObjectWorkspace`.
`event_registration` itself is never browsed directly (added to
`KNOWN_OBJECT_TYPES` with no nav entry, same as `quote_line_item`).

## Pre-built report/dashboard templates (added 2026-12-09)

`CustomReports.tsx`'s manual builder (object type + group-by property +
aggregate + chart type, `customReportsService.ts`) is flexible but asks a
brand-new tenant to already know which of their properties are worth
reporting on. New `reportTemplates.ts`: a fixed `REPORT_TEMPLATES` array
of 9 hand-picked report recipes spanning contact/company/deal/ticket/task,
each referencing only properties seeded by default
(`objectTypes/seedDefaults.ts`) - e.g. "Contacts by lifecycle stage"
(COUNT, PIE), "Pipeline value by deal type" (SUM of `amount`, BAR). Same
code-constant-not-DB-row pattern already established for the landing-page
starter templates (`pageGoals.ts`) - these are a fixed recipe list, not
tenant-customizable, so they need no migration and no per-tenant storage.
`GET /report-templates` lists them (`getReportTemplate` lookup helper);
`POST /report-templates/:key/create` creates a real `CustomReport` by
calling `createCustomReport` with the template's canned config and an
optional name override, defaulting to the template's own label.
`CustomReports.tsx` renders them as a "Start from a template" picker of
cards above the existing manual builder, each a single "Use this
template" button away from a working report.

## Settings visual overhaul (added 2026-12-09, part 1)

Settings.tsx had accumulated into a functional-but-plain prototype:
every `<button>` shared the same global filled-primary style regardless
of what it did (Save and Remove looked equally prominent), create
flows were always-open inline forms, and `ObjectsTab` stacked every
object type's full property list vertically in one long page - the
exact comparison point a live HubSpot screenshot flagged. This pass
adds a small set of reusable primitives, all additive (nothing existing
changes behavior):

- `.btn-secondary`/`.btn-danger-link` (styles.css) - opt-in button
  variants layered on top of the existing global `<button>` default
  (still the filled primary), used for neutral ("Cancel") and
  destructive ("Remove"/"Delete") row actions respectively, matching
  HubSpot's own one-filled-CTA-per-section convention instead of every
  button being equally loud.
- `.settings-section`/`.settings-section-header` - a titled card with
  its one primary action pinned top-right (People + "+ Invite",
  Objects & properties + "+ Create object type", ...).
- `SlideOver.tsx` (new) - a shared right-hand slide-over panel
  (backdrop + panel + header with a close button), replacing an
  always-open inline form for anything with more than 2-3 fields
  (inviting a user, creating a permission set, creating a property).
- `RoleBadge` (Settings.tsx) - owner/admin/member pills colored by
  role instead of the one flat gray `.role-badge` every badge used to
  share.
- `.object-type-picker` - a row of pill tabs for picking which object
  type's properties to view, replacing "every object type's card,
  stacked forever."

`ObjectsTab` restructured around this: a pill picker selects one
object type, `ObjectTypeCard` now renders that type's properties as a
real `<table>` (Label/Internal name/Field type/Group/pinned/Edit)
instead of a `<ul>`, and "+ Create property" opens a `SlideOver` scoped
to the selected type. `PropertyRow`'s inline edit-in-place behavior is
unchanged - only its container moved from `<li>` to `<tr>`/`<td>`.

Pure visual/structural change: no new routes, no schema change, no
behavior change to any save/invite/permission call - verified via
Puppeteer that invite (incl. the email-fallback copy-link path),
permission-set creation, object-type switching, property creation and
inline property editing all still work. `IntegrationsSettings.tsx` and
`ConnectedApps.tsx` are deliberately NOT touched in this pass - same
treatment, as a part 2, so this ships as one coherent, testable unit
rather than one giant diff across three files.

## Settings visual overhaul, part 2 (added 2026-12-09)

Finishes the pass started above: `IntegrationsSettings.tsx`'s three
panels (API tokens, outgoing webhooks, incoming webhooks) and
`ConnectedApps.tsx` now use the same `.settings-section` card +
`SlideOver` + button-variant primitives as the rest of Settings. No
backend change; verified via Puppeteer that token create/revoke still
works end to end (secret-reveal banner, table row, revoke).

## Account dropdown + self-service profile (added 2026-12-09)

HubSpot has two separate header menus: a gear icon (Settings/Billing
navigation - Nova's existing `AdminMenu.tsx`) and a distinct avatar
dropdown for the signed-in person's own account. Added `AccountMenu.tsx`
for the latter, replacing the old inline `{name} {role} [Log out]` block
in `Layout.tsx`: avatar (initials) + name/email header, "Profile &
Preferences" (`/profile`), tenant name/ID, a `manage_team`-gated "Create a
user" link, "Account & Billing", "Sign out". HubSpot's marketing-only
entries (Academy, Checklists, Product Updates, "Share navigation
feedback", Pricing & Features, Training & Services, Privacy policy) have
no real Nova destination and are deliberately omitted rather than linking
somewhere fake.

"Create a user" deep-links into Settings' Users & Teams invite flow via
`/settings?tab=team&invite=1` - `TeamTab` reads an `invite` query param on
mount and auto-opens the invite `SlideOver` when it's `"1"`.

Scoping the "Profile & Preferences" destination surfaced a real,
previously-undiscovered gap: Nova had `updateUserRole` (admin changing
*another* user's role) but no path for a user to change their own name or
password. Closed it: `usersService.ts` gained `updateOwnProfile(db,
{tenantId, userId, name})` and `changeOwnPassword(db, {tenantId, userId,
currentPassword, newPassword})` - the latter re-verifies the current
password with the existing `verifyPassword` bcrypt helper (same one
signup/login/accept-invite use) before hashing and saving the new one,
throwing a new `InvalidCurrentPasswordError` (mapped to 400 in
`server.ts`, alongside the other validation-style errors) on a mismatch.
Exposed as `PATCH /users/me` and `PATCH /users/me/password`, registered
right after `GET /users` - Fastify's router matches the static `me`
segment before the `:userId` param segment regardless of registration
order, so no route-ordering risk versus the existing `/users/:userId`
routes. New `Profile.tsx` page (reuses the `.settings-section`/
`inline-form` primitives from the Settings redesign) has a name-edit form
and a change-password form (current/new/confirm, client-side confirm-
match check plus the server's `min(8)` length requirement mirrored in the
input's `minLength`).

## Left icon-rail nav (added 2026-12-09)

Replaced the top hub-tab row (`HubNav.tsx`, deleted) with a HubSpot-style
left icon rail (`SideNav.tsx`): a narrow vertical column of hub icons
(Home, CRM, Marketing, Sales, Service, Automation, Reporting, Tools, and
Custom objects when any custom object types exist), each opening a flyout
panel of that hub's links to the right on click. Same data source
(`navGroups.ts`'s `BASE_GROUPS` - untouched) and the same open/close
interaction model as the old `HubNav` (one panel open at a time; outside
click, Escape, or picking a link closes it) - only the layout changed, not
the nav's data or behavior contract. Icons are small inline SVGs defined
directly in `SideNav.tsx` (house, person, megaphone, $-in-circle,
headset, bolt, bar chart, 2x2 grid, cube) rather than an icon library
dependency - simple enough to hand-write and keeps the bundle free of a
new package.

`.app-shell` changed from a column (header, then content) to a row: the
rail on the left, a new `.app-main` column (the existing `.app-header` +
`.app-content`) on the right. The gear (`AdminMenu` - Settings/Billing)
and avatar (`AccountMenu` - profile/billing/sign out) dropdowns stay in
`.app-header`'s top-right, unchanged - the rail is navigation-only,
matching HubSpot's own split between the left rail and the top-right
account-level menus. The flyout panel reuses the existing
`.hub-nav-dropdown-link` link style (kept in `styles.css` under its old
name since both the rail and `AdminMenu`/`AccountMenu` still reference
it), just anchored to the right of an icon (`left: 100%`) instead of
below a tab (`top: 100%`).

## Workflow branching (added 2026-12-10)

Closes the last real HubSpot workflow-builder gap: before this, a
workflow's `WorkflowAction[]` was a flat, strictly sequential list (see
"Workflow conditional actions (if/then)" above) - every action either ran
or was individually skipped by its own condition, but there was no way to
fork into multiple paths and have only one of them run.

**Data model**: a new `actionType: "branch"` whose `config` holds `{arms:
{id, label, condition: FilterCondition | null}[]}` - the exact same
`FilterCondition` shape (`{property, operator, value?}`) every other
per-action condition already uses, so no new condition-building UI or
matching logic was needed. Arms are evaluated in array order, first match
wins - a normal if/elseif/.../else chain; `condition: null` is the
else/default arm (always matches). A new `WorkflowAction.branchArmId`
(nullable string) tags an action as living "inside" one specific arm -
set to that arm's own `id` from some `branch` action's `config.arms`,
NOT the branch action's own id. An action with no `branchArmId` always
runs (subject to its own ordinary `condition`, unchanged) - this is
deliberately how every arm "rejoins": there's no explicit join-point
marker, an untagged action simply runs regardless of which arm won,
because by the time execution reaches it every candidate arm has already
been decided.

**Engine**: `executeActionsFrom` (workflowEngine.ts) now carries an
`executingArmIds: Set<string>` alongside its existing per-action loop.
Reaching a `branch` action fetches the record fresh (same "fetch fresh,
not ctx.after" reasoning `actionConditionMatches`/`recordMatchesGoal`
already use), resolves the first matching arm via the existing
`matchesCondition` helper, and adds its id to the set; a non-branch
action is skipped outright - before its own `condition` is even checked -
when it has a `branchArmId` that isn't in the set yet. This needed no new
"scope end" bookkeeping: the set only ever grows, and an untagged action
simply isn't gated by it at all.

**Delay interaction**: a `branch` action only ever resolves once per run,
but a `delay` action inside one of its arms can pause the run for hours,
so which arm "won" has to survive that pause. `WorkflowRun` gained
`resolvedBranchArmIds: Json` (a `string[]`), written by
`executeActionsFrom`'s return value (`resolvedArmIds`) every time
`recordWorkflowRun`/`appendWorkflowRunSteps` persists the run - on
resume, `workflowDelayProcessor.ts` seeds `executeActionsFrom`'s new
6th parameter from this column instead of starting the set empty, so a
resumed run re-enters the same arm rather than re-evaluating (or losing)
the branch.

**Builder UI**: `WorkflowBuilder.tsx` gained a "Branch" step type with a
repeatable path editor (label + condition per path, one path markable
"Always (default path)" to clear its condition). Every OTHER step's
editor panel gained an optional "Branch path" dropdown - populated from
every arm declared by every branch step currently in the workflow
(`collectBranchArms`), labeled by that branch step's position so two
branch steps' paths are never ambiguous - picking one sets that action's
`branchArmId`. The canvas shows a branch step's own paths inline (label +
plain-language condition), and any other step assigned to a path shows a
small "Path: step N → label" badge, mirroring the existing condition
badge's visual treatment.

**Validation**: `workflowsService.ts`'s `assertValidBranchConfig` rejects
a branch step with zero arms or duplicate arm ids; `
assertValidBranchArmReference` rejects a `branchArmId` that doesn't match
any arm declared by any branch step in the same workflow - both surface
as the existing `WorkflowActionValidationError` -> 400 mapping, not a
bare 500.

**Scope, deliberately not covered**: one level of branching only - the
builder UI has no way to nest a branch inside another branch's arm
(though the data model doesn't forbid it, since `branchArmId` is just a
plain nullable column with no tree structure enforced). Also not covered:
deleting a branch step, or editing one to drop an arm, silently orphans
any action still tagged with that arm's id - it just never runs again
rather than erroring or cascading the deletion. Both are reasonable
future enhancements, not required for this to close the actual gap
(a single level of if/then/else is what HubSpot's own builder is used
for in the overwhelming majority of real workflows).

## Notification center (added 2026-12-10)

HubSpot's header bell had no equivalent anywhere in this app before this -
record assignments, SLA breaches, and conversation assignments all
happened silently. Closed with a new `Notification` model: `tenantId`,
`userId` (the recipient, real FK to `User` with `onDelete: Cascade`),
`type` (plain string - same no-enum convention as `AuditLog.action`/
`WorkflowAction.actionType`, so a future source needs no migration),
`message`, `linkUrl`, `read`. Purely an inbox row - NOT an email/push
channel, just what the bell itself shows; nothing here sends anything
externally.

**Generic trigger, not per-object-type**: `notificationsService.ts`'s
`notifyUserPropertyAssignments` is the main trigger, called from both
`createRecord` and `updateRecord` (recordsService.ts) right after the
write. It scans the object type's `PropertyDefinition[]` for any
`fieldType === "USER"` whose value in the merged properties differs from
before AND isn't the acting user themselves (no self-assignment spam),
and notifies that user - `before: {}` on create, so a USER property set
at creation time notifies exactly like a later re-assignment would. This
is deliberately the same "zero per-object-type branching" discipline
every other generic-property feature in this app already follows (SLA
rule conditions, lead scoring, rollups): a tenant's task `assigned_to_
user_id`, a deal's `owner_id`, a custom object's own USER property - all
notify through this one code path, no special-casing anywhere.

**Two narrower trigger points, each wired at its own source** (not
through the generic helper, since neither is a `FieldType.USER` property
on a `CrmRecord`):
- `slaService.ts`'s `processSlaRules` notifies the breaching record's
  owner (its object type's first `USER`-typed `PropertyDefinition`,
  looked up once per rule) when it applies the rule's escalation action.
- `conversationsService.ts`'s `updateConversation` notifies the newly
  `assignedToUserId` (a real column on `Conversation`, not a JSON
  property) when it changes to someone other than the actor making the
  change.

**Best-effort, never blocking**: every call site wraps its
`createNotification`/`notifyUserPropertyAssignments` call in
`.catch(() => {})` - same posture as playbook usage tracking and Slack
notifications elsewhere. A notification is a side effect of the thing
that actually matters (the record write, the SLA escalation, the
conversation assignment); it must never be able to fail that primary
action.

**Frontend**: `NotificationBell.tsx`, next to `AccountMenu` in
`Layout.tsx`'s header. No websocket/SSE layer exists in this app (see
docs/ROADMAP.md), so the unread badge polls `GET
/notifications/unread-count` every 20s - the same poll-not-push
mechanism every other "live-ish" feature here uses (Conversations.tsx's
5s message poll, SlaCountdown's 30s recompute). Opening the dropdown
lazily fetches the last 25 notifications (`GET /notifications`);
clicking one marks it read and navigates to its `linkUrl` (always an
existing route - `/objects/:objectTypeName/:id` for record-backed
notifications, `/conversations` for conversation ones, since
Conversations.tsx has no deep-linkable per-thread route today).

**Operational note - new tenant-scoped tables need an extra manual
step**: `packages/db/sql/enable-rls.sql` is a hand-maintained table list,
re-run manually after each schema change that adds a tenant-scoped
table - a Prisma migration alone does NOT enable row-level security on a
new table. `Notification` was added to that list and the script re-run
(`npx prisma db execute --file packages/db/sql/enable-rls.sql --url
$DATABASE_URL`) as part of shipping this feature; skipping that step
would have left the table readable/writable across tenants by the `nova_
app` role (grants cover new tables automatically via `ALTER DEFAULT
PRIVILEGES` in `create-app-role.sql`, but RLS policies do not auto-apply
to new tables - they're two separate, independently-maintained scripts).

**Scope, deliberately not covered**: @mentions inside note text (would
need parsing `@Name` out of free text, not just watching a typed
property) - a reasonable future enhancement, not required to close the
"silent assignment" gap this change targets.

## "Enroll in a sequence" workflow action (added 2026-12-10)

A new `actionType: "enroll_in_sequence"` (`workflowEngine.ts`'s `runAction`
switch) - the one action HubSpot's own workflow action picker has that
Nova's didn't, directly reusing the existing email-sequences module
(`modules/email/sequencesService.ts`) rather than adding any new
enrollment machinery. `config` is `{sequenceId, sequenceName}` -
`sequenceName` is a denormalized display copy, same "embed a
human-facing string directly in config rather than re-resolving an id at
summarize time" convention `create_association`'s `toObjectType`/`label`
already uses - needed here because `summarizeStepAction`/`describeConfig`
have no DB access to look a sequence's name up by id.

**Not idempotent at the DB layer, made idempotent at the call site**:
`EmailSequenceEnrollment` has a `[sequenceId, recordId]` unique
constraint, and `enrollRecord` doesn't catch it - re-enrolling an
already-enrolled record throws a raw Prisma unique-constraint error. A
re-enrolling workflow (`allowReenrollment`) re-running this action for a
record still mid-sequence is an expected case, so the action checks
`emailSequenceEnrollment.findUnique` first and skips (no-op, not a
failure) if a row already exists - checked-before, not caught-after,
because the whole trigger evaluation runs inside one DB transaction
(`withTenant`): letting the unique-violation reach Postgres would abort
that transaction outright, failing every later statement in the same run
(the audit row, the step/run bookkeeping itself) with "current
transaction is aborted", not just this one action - found live while
writing this feature's own integration test.

## Workflow trigger: list membership changes (added 2026-12-11)

Closes the "Memberships" tab gap from HubSpot's own trigger picker: a new
`triggerEvent: "list_membership_changed"` (joining `record_created` /
`property_changed` / `association_created`) lets a workflow fire when a
record enters or exits a List (`modules/lists/listsService.ts`'s existing
STATIC/DYNAMIC model - see "Lists" elsewhere in this doc). `triggerConfig`
is `{listId, direction: "entered" | "exited"}`; an empty `direction` in
`triggerConfig` matches either direction (same "no filter configured"
convention `property_changed`'s `propertyName` already uses).

**Two different firing paths, matching how each list type's membership
already works**:

- **STATIC** list membership is an explicit write
  (`addToStaticList`/`removeFromStaticList`), so each of those now calls
  `evaluateTriggers(db, "list_membership_changed", ...)` directly right
  after its own `recordAudit` call, with `ctx.after` carrying the
  synthetic `{listId, direction}` payload (not record properties - `after`
  is reused loosely here rather than widening `TriggerContext` with a new
  field, matching its existing `Record<string, unknown>` typing).
- **DYNAMIC** list membership is never stored - it's computed live from
  `filterConfig` on every read (same "never a stale cached counter"
  philosophy as rollups) - so there's nothing to write to and nothing to
  hook. Instead, a new `detectDynamicListTransitions` helper runs as a
  side effect at the END of every `record_created`/`property_changed`
  `evaluateTriggers` call: for every DYNAMIC list on that record's object
  type, it diffs `matchesFilter(ctx.before, filter)` against
  `matchesFilter(ctx.after, filter)`, and for each list whose membership
  actually flipped, recurses into `evaluateTriggers` with the synthetic
  `list_membership_changed` event (incrementing `depth`, so this still
  counts against the existing `MAX_TRIGGER_DEPTH` cascade guard rather
  than being a second, unbounded recursion path).

`WEBHOOK_EVENT_MAP` (bridges internal trigger names to public webhook
event names) is now a `Partial<Record<...>>` instead of a full `Record` -
`list_membership_changed` is a synthetic, internally-derived event with
no corresponding `PublicWebhookEvent`; adding one is a separate,
orthogonal feature (the outbound webhook subscription surface), not
needed to close this gap.

## Workflow triggers: the "Events" tab - email opened/clicked, call logged, SMS received (added 2026-12-11)

Closes the other half of HubSpot's trigger picker gap (the "Events" tab,
alongside "Memberships" above): four new `TriggerEvent` variants -
`email_opened`, `email_clicked`, `call_logged`, `sms_received`.

**The shared problem these all have, and its one fix**: `evaluateTriggers`
needs a resolved `objectTypeId`, but the models behind these events -
`EmailSendLog`, `CallActivity`, `SmsMessage` - only carry an optional
`recordId`, never an `objectTypeId` of their own (unlike
`record_created`/`property_changed`/`association_created`, fired from
`recordsService.ts`/`associationsService.ts`, which already have the
object type resolved in hand). A new exported helper,
`evaluateTriggersForRecord` (`workflowEngine.ts`), takes just `recordId`,
looks its `objectTypeId` up via `crmRecord.findUnique`, and no-ops when
`recordId` is null/undefined or doesn't resolve - the same "skip, don't
guess" rule every other trigger already applies implicitly by requiring a
real record. This is also why an unattributed inbound call/text (no
contact matched by phone number - see `findContactByPhone`'s documented
limitations) or an email sent with no linked record silently doesn't fire
these triggers at all, same as HubSpot's own behavior for an event with no
associated contact.

**Where each one fires**, right after its row is created/updated, inside
the same transaction as that write:

- `email_opened` / `email_clicked` - `publicEmailTrackingRoutes.ts`'s pixel
  and click-redirect handlers, each ONLY on the first open/click (the same
  `updateMany` + null-guard `openedAt`/`firstClickedAt` already used to
  track "time of first" - see "Email open/click tracking" above) -
  otherwise an email client prefetching the same pixel, or a recipient
  clicking the same link twice, would re-enroll a workflow every time.
- `call_logged` - fires once, at `CallActivity` creation, from all three
  places one gets created: `placeCall` (real outbound), `recordInboundCall`
  (real inbound, Twilio's VoiceUrl webhook), and `logEngagement`'s "call"
  branch (manual log). Matches HubSpot's own "Call" event firing on
  logging, not on a later status transition (completed/failed) - no
  separate trigger for that in this pass.
- `sms_received` - fires once, at `SmsMessage` creation, from
  `recordInboundSms` (Twilio's SmsUrl webhook) - for every inbound text,
  including a STOP/START/HELP compliance keyword (it IS a received
  message), before smsService.ts's keyword-specific opt-out/opt-in
  handling runs.

**A real circular import, left in place deliberately**: `smsService.ts`
and `callingService.ts` now both import `evaluateTriggersForRecord` from
`workflowEngine.ts`, which already imports `sendSms` from `smsService.ts`
(for the `send_sms` workflow action) - so the module graph is cyclic
(`workflowEngine.ts` -> `smsService.ts` -> `callingService.ts` ->
`workflowEngine.ts`, plus a direct `workflowEngine.ts` -> `smsService.ts`
edge). This resolves cleanly under Node's native ESM: every symbol
involved is an `export async function` declaration (hoisted, and ESM
bindings are live references resolved at call time, not import time), and
none of these functions are invoked at module top-level - only later,
during request handling, by which point the whole module graph has
finished loading. Verified live via this feature's own integration tests
(`workflowEventsTriggers.integration.test.ts`), not just by reasoning
about it.

No `triggerConfig` filtering for these four (e.g. "only this specific
email template," which HubSpot's own email-event trigger offers) - out of
scope for this pass, same "no filter configured -> matches anything"
default `property_changed`'s optional `propertyName` already uses when
unset.

## Sequences: task steps (added 2026-12-11)

HubSpot's sequences aren't email-only - a step can be a "Call"/"Manual
email"/"To-do" reminder task instead, and the sequence can optionally
pause until a rep marks that task done before continuing. `EmailSequenceStep`
gained `stepType` (`EMAIL` | `TASK`, default `EMAIL`), with `subject`/`body`
now nullable (EMAIL-only) alongside new TASK-only `taskType` (reuses the
`task` object type's own `task_type` choices - `call`/`email`/`todo` -
directly rather than inventing a parallel vocabulary), `taskSubject`
(same `{{property}}` templating as an email subject), and
`pauseUntilDone`.

**No new infrastructure** - `sequencesService.ts`'s processor
(`processTaskStep`) creates a real `task` CrmRecord exactly the way
`engagementsService.ts`'s manual call/task logging already does
(`createRecord` + `createAssociation` under the same "Task" label), then
either advances immediately (same `advanceOrComplete` call the EMAIL
path's success case uses) or, if `pauseUntilDone`, sets the enrollment to
`PAUSED` (an enum value that already existed but was never actually set
by anything until now) with a new `pendingTaskRecordId` pointing at the
created task. No assignee is set on the task - same as a manually-logged
task via `logEngagement` - this app has no universal "owner" property to
pull one from across arbitrary object types.

**Resuming a paused enrollment**: a new `resumePausedEnrollments`, called
on every processor tick right after the normal due-ACTIVE-enrollments
loop, claims PAUSED enrollments with a `pendingTaskRecordId` (same
`FOR UPDATE SKIP LOCKED` row-lock concurrency pattern as the main claim
query) and checks whether that task's `status` property now reads
"completed" - if so, advances past the TASK step and clears
`pendingTaskRecordId`. **Bug found and fixed while testing this**: the
main claim query's `if (claimed.length === 0) return;` early-exit, needed
when there's nothing due, was ALSO skipping the `resumePausedEnrollments`
call placed after the main loop - a tenant with zero due ACTIVE
enrollments but a real PAUSED one waiting on a just-completed task would
never resume. Fixed by only skipping the `findMany`/loop when nothing's
claimed, not the whole function.

New integration tests (`sequenceTaskSteps.integration.test.ts`) cover
both the immediate-advance and pause/resume paths, including a tick while
the task is still open confirming it does NOT resume early.

## Sequence performance dashboard (added 2026-12-16)

First item under the "Phased upgrade roadmap" (Phase 2 / Sales Hub -
Sequences & 1:1 Email). A quick parity check found the raw tracking data
HubSpot's per-sequence analytics view is built from already existed
(`EmailSendLog.sequenceId`, `openedAt`/`clickCount` from the 2026-12-02
open/click tracking work) - nothing anywhere rolled it up. Closed as a
parity fix before moving to the feedback-grounded research pass for this
part.

`EmailSendLog` gained `sequenceStepId` (migration
`20261216134720_add_sequence_step_id_to_email_send_log`, purely additive -
one nullable column + a `(tenantId, sequenceId)` index that was also
missing) so a send can be attributed to a specific step, not just a
sequence. `emailSender.ts`'s `sendEmail` takes an optional
`sequenceStepId` param, threaded through all three `EmailSendLog.create`
call sites (sent/failed/suppressed); `sequencesService.ts`'s due-step
processor passes `step.id` on every EMAIL-step send. TASK steps never
call `sendEmail`, so their sends (there are none) are naturally absent
rather than zeroed out.

New `getSequenceAnalytics(db, { tenantId, sequenceId })` in
`sequencesService.ts`: an enrollment-status breakdown (`active`/`paused`/
`completed`/`total`, via one `groupBy` on `EmailSequenceEnrollment.status`
- same `_count: { _all: true }` pattern as `workflowRunsService.ts`'s
`getWorkflowRunStats`) plus per-step open/click rates, computed in Node
from a single `EmailSendLog.findMany` scoped to the sequence (sequence
send volume is low enough - unlike a busy workflow's run count - that
this doesn't need database-side aggregation). **TASK steps are filtered
out of the per-step list entirely** rather than shown with all-zero
stats, since they never generate `EmailSendLog` rows. Same open/click
rate definition as `emailBlastsService.ts`'s `statsForVariant` and
`reportsService.ts`'s `getCommunicationsAnalytics`: rates are a fraction
of "sent" rows only - "failed"/"suppressed" rows count toward neither the
numerator nor the denominator.

New route `GET /sequences/:sequenceId/analytics`. Web: `Sequences.tsx`'s
`SequenceDetail` fetches it on mount (and again right after a new
enrollment, so the funnel counts update immediately) and renders an
enrollment-funnel summary line plus a per-step table (subject / sent /
open rate / click rate) between the step list and the "Add step" form.

New tests (`sequencesService.analytics.integration.test.ts`, 2 tests):
the main rollup test seeds 3 enrollments across all 3 statuses and
EmailSendLog rows across 2 EMAIL steps + 1 TASK step with a mix of
sent/failed/opened/clicked, asserting per-step and overall rates land
exactly where hand-computed; a second test confirms a brand-new sequence
with no enrollments or sends returns zeroed-out stats rather than
dividing by zero.

## Smart reply detection for sequences (added 2026-12-16)

Second item under Phase 2 / Sequences & 1:1 Email, from a feedback-
grounded research pass (HubSpot's own community forum: multi-year,
recurring complaints that an out-of-office/auto-reply wrongly force-
unenrolls a contact, with HubSpot's only fix a plan-gated, tenant-wide
on/off toggle for the whole "unenroll on reply" rule - not a way to tell
a real reply apart from an auto-reply). Nova had no reply-driven
unenrollment at all before this, so rather than copying HubSpot's binary
toggle, this goes straight to the distinction HubSpot still doesn't make.

`EmailEnrollmentStatus` gained `REPLIED` (migration
`20261216142312_add_replied_enrollment_status`, a plain `ALTER TYPE ...
ADD VALUE` - additive, no backfill), kept apart from `COMPLETED` so the
performance dashboard (and any future UI) can tell "finished the
sequence" apart from "the contact replied partway through".
`getSequenceAnalytics`'s enrollment breakdown gained a matching `replied`
count; `Sequences.tsx`'s summary line shows it alongside active/paused/
completed.

New `isLikelyAutoReply(subject, text)` in `sequencesService.ts`: a
keyword match (not a classifier) against the overwhelmingly common real-
world phrasing of out-of-office/automatic-reply messages ("out of
office", "automatic reply", "vacation responder", "away from my desk",
...), checked against the subject plus only the first 500 characters of
the body - a long reply that quotes an old auto-reply further down
shouldn't get diluted by it.

New `handleInboundReplyForSequences(db, { tenantId, fromAddress,
subject, text })`: looks up the sender via the same
`PropertyUniqueValue` hash index `contactLookup.ts`'s
`findOrCreateContactByEmail` uses (find-only here - an unrecognized
sender is just a no-op, nothing is created), then every ACTIVE
`EmailSequenceEnrollment` for that contact **across every sequence they're
in** - a contact who replies to one rep's outreach isn't still fair game
for a different sequence either. An auto-reply match leaves those
enrollments untouched (the sequence keeps running - the exact case
HubSpot's own toggle can't distinguish); anything else moves them all to
`REPLIED` in one `updateMany`, with one `recordAudit` per enrollment
(`sequence.enrollment.replied`).

Wired into the one place every inbound email reply already lands
regardless of channel: `conversationsService.ts`'s `receiveInboundEmail`
(see "Inbound email threading" above) calls it right after threading the
message, passing the same `from`/`subject`/`text` the inbound-email
webhook received. A no-op for the common case (ordinary support/
conversations email from a sender with no active enrollment) adds one
indexed lookup and returns immediately.

New tests: `sequencesService.replyHandling.integration.test.ts` -
`isLikelyAutoReply` unit tests (matches real OOO/auto-reply phrasing,
doesn't flag an ordinary reply, ignores a quoted auto-reply past the
500-character window) plus integration tests through
`handleInboundReplyForSequences` covering an unknown sender, a contact
with no active enrollment, an auto-reply keeping an enrollment ACTIVE,
and a genuine reply moving enrollments in two different sequences to
REPLIED in one call.

## Meeting-link merge tag (added 2026-12-16)

Feedback-grounded upgrade #3 for Phase 2 / Sequences & 1:1 Email (see
`docs/ROADMAP.md` -> "Phased upgrade roadmap"), grounded in real multi-year
complaints about HubSpot's own meeting-link personalization token: it
isn't auto-hyperlinked (shows up as a bare URL the recipient has to
copy-paste), supports only one default link per owner (no way to
reference a second page without hardcoding a URL), and in a shared/team
sequence resolves to whoever created the template rather than whoever is
actually sending the email that day.

A bare `{{meeting_link}}` or a specific `{{meeting_link:<bookingPageId>}}`
merge tag, matched by `MEETING_LINK_TAG_PATTERN` in
`bookingPagesService.ts`, is resolved by `renderMeetingLinks(db, body,
{tenantId, senderUserId})`:

- **Bare tag** - resolves to `senderUserId`'s own oldest `BookingPage`
  (there's no "primary page" concept yet, so "oldest" is the one
  deterministic choice). `senderUserId` is always the actual sender, not
  the sequence's creator - the one-off composer passes the session
  user, and a sequence enrollment passes its own `enrolledByUserId` (see
  below) - which is exactly what fixes HubSpot's "resolves to the wrong
  person" complaint.
- **Specific tag** (`{{meeting_link:<id>}}`) - resolves to that exact
  page anywhere in the tenant, not restricted to the sender's own pages,
  so a rep can deliberately reference a colleague's page. This is what
  fixes the "only one default link" complaint.
- **Unresolved tag** (sender has no booking pages, or an unknown id) is
  left exactly as-is in the body - same graceful-degradation convention
  as `renderTemplate`'s unknown `{{property}}` placeholder.
- **Auto-hyperlinking** needed no new code at all: `emailSender.ts`'s
  `buildTrackedHtml` already auto-linkifies every bare URL it finds in
  the plain-text body, so the resolved booking URL is clickable for
  free. This is what fixes the "not clickable" complaint.

`EmailSequenceEnrollment` gained `enrolledByUserId` (nullable - null for
a non-human enroll, e.g. a workflow action) to carry forward *who* is
actually running a given enrollment, set once at `enrollRecord` time:
`params.actorType === "USER" ? params.actorId : null`.
`processDueEnrollmentsForTenant`'s EMAIL-step send path runs both the
rendered subject and body through `renderMeetingLinks` with
`enrollment.enrolledByUserId` as `senderUserId`, right after
`renderTemplate`. The two one-off composer routes (`POST /email/send`
and `POST /records/:objectTypeName/:id/emails` in `emailRoutes.ts`) do
the same with `session.userId`.

Web UI: `Sequences.tsx`'s EMAIL-step editor and `EmailComposer.tsx` both
gained an "Insert meeting link..." picker (loaded via
`api.listBookingPages()`) next to the existing template/snippet pickers
- "My default link"/"Sender's default link" inserts the bare tag, any
named page inserts the specific-id tag, appended to the body field.

New tests: `bookingPagesService.meetingLink.integration.test.ts` - no-op
when the body has no tag, bare-tag resolution to the sender's own oldest
page, specific-id resolution to a colleague's page, and the two
unresolved-tag fallback cases (sender has no pages; unknown id).

## Conditional open/click branching (added 2026-12-16)

Feedback-grounded upgrade #4 for Phase 2 / Sequences & 1:1 Email (see
`docs/ROADMAP.md` -> "Phased upgrade roadmap") - a deliberately
tightly-scoped single binary condition per step: *"if this email wasn't
opened within N hours, skip straight to a different step instead of the
normal next one."* Not a general branching/condition engine (no AND/OR,
no click-based condition yet, no visual flow builder) - just the one
rule real sequences actually need, so it stays simple to reason about and
to build on later.

`EmailSequenceStep` gained two nullable columns, EMAIL steps only:
`branchAfterHours` and `branchIfNotOpenedStepId`. Both null (the default)
is the original linear behavior, unchanged. `setSequenceStepBranch` sets
or clears both together, with one deliberate restriction: the target must
be a strictly later step in the same sequence (checked by `order`) - this
is the entire safety net against a cycle, so there's no need for general
cycle detection. `removeSequenceStep` proactively clears any other step's
branch that pointed at the step being removed, so there's never a
dangling reference left behind for the processor to trip over.

Processing: `EmailSequenceEnrollment` gained `pendingBranchCheckStepId`.
When a branching step sends successfully, the enrollment doesn't advance
immediately - it's parked with `pendingBranchCheckStepId` set to that
step and `nextSendAt` pushed out to `branchAfterHours` later.
`processDueEnrollmentsForTenant` routes any due enrollment with
`pendingBranchCheckStepId` set to `resolveBranchCheck` *before* looking at
`currentStepIndex` at all, so the step is never re-sent on this tick.
`resolveBranchCheck` looks up the most recent `sent` `EmailSendLog` row
for that step/record: not opened -> jump `currentStepIndex` straight to
the branch target, due immediately (`sequence.step.branch_taken` audit
entry); opened, or the branch target has since been removed -> continue
to the normal next step after the checked one, same as if no branch had
been configured. `stepAfter(steps, fromIndex, now)` is `advanceOrComplete`
refactored to take an explicit index, so both the normal path and the
branch-check path share the same "what comes after step N" logic.

Web UI: `Sequences.tsx`'s step list gained a `StepBranchControl` under
each EMAIL step - a dropdown of later steps plus an hours input ("If not
opened, branch to..."), or, once set, a one-line summary with a "Clear
branch" button. Only offers later steps as targets (the API enforces it
too; this just keeps the dropdown from offering an invalid choice in the
first place).

New tests: `sequencesService.branching.integration.test.ts` -
`setSequenceStepBranch` validation (sets and clears a branch, rejects a
target that isn't a later step, rejects branching a TASK step, clears a
dangling reference when the target step is removed), plus the actual tick
behavior (jumps to the branch target when not opened in time, continues
normally when opened in time, and a defensive fallback when the checked
step itself no longer exists). The "just sent, awaiting its branch check"
enrollment state is set up directly in these tests rather than driven
through a real `sendEmail` call, since this test environment has no SMTP
configured (same constraint noted in `emailRecordSend.integration.test.ts`
and others).

## Lightweight sequence step A/B testing (added 2026-12-16)

Feedback-grounded upgrade #5 (the last queued item) for Phase 2 /
Sequences & 1:1 Email (see `docs/ROADMAP.md` -> "Phased upgrade
roadmap") - split enrollment 50/50 between two email variants on one
step. Deliberately "lightweight": no statistical-significance engine, no
auto-winner-selection, no test-duration/finalize machinery - unlike
`EmailBlast`'s `subjectB` A/B test (see "A/B subject-line testing for
Email Blasts" above), which does have all of that. Here the per-variant
sent/open/click numbers (`getSequenceAnalytics`) are the whole feature;
the user reads them and decides, same "simple building block, no
engine" philosophy as the branching feature right above.

`EmailSequenceStep` gained two nullable columns, EMAIL steps only:
`variantBSubject` and `variantBBody`. Both null (the default) is
unchanged behavior - the step just sends its own subject/body.
`setSequenceStepVariant` sets or clears both together (never just one -
a half-configured variant B isn't a valid state), restricted to EMAIL
steps the same way `setSequenceStepBranch` is restricted.

Processing: in `processDueEnrollmentsForTenant`, once a step is resolved
as the one to send, a single `Math.random() < 0.5` coin flip picks "A"
(the step's own subject/body - unchanged) or "B" (`variantBSubject`/
`variantBBody`) *only when both variant-B fields are set*; otherwise the
variant is `undefined`; exactly as before this feature existed. The
chosen variant is passed straight through to `sendEmail`'s existing
`variant` param - the same field `EmailBlast` A/B tests already use on
`EmailSendLog` - so no new attribution column was needed, just reuse.

Analytics: `getSequenceAnalytics`'s per-step stats gained `variantTest`,
null unless the step has both variant-B fields set. When present, it
splits the step's `sent`/`EmailSendLog` rows by `variant` ("A" vs "B")
and reports the same sent/opened/openRatePct/clicked/clickRatePct shape
per variant that the step-level rollup already reports overall - letting
a user compare A vs B at a glance without any new rate-calculation
logic (reuses the existing `pct` helper).

Web UI: `Sequences.tsx`'s step list gained a `StepVariantControl` under
each EMAIL step (below `StepBranchControl`) - a collapsed `<details>`
with a variant-B subject/body input and a "Set variant test" button, or,
once configured, a one-line summary with a "Clear test" button. The
performance table gained a second row per step (only when a test is
configured) showing the A vs B sent/open-rate split inline.

New tests: `sequencesService.abTesting.integration.test.ts` -
`setSequenceStepVariant` validation (sets and clears variant B, rejects
a variant B missing either subject or body, rejects on a TASK step),
`getSequenceAnalytics`'s `variantTest` rollup (null with no test
configured; correct per-variant sent/opened/clicked numbers against
manually-inserted `EmailSendLog` rows, same "simulate the state directly"
workaround as the branching tests, since this environment has no SMTP
configured), and a real-processing test that enrolls 20 records in a
sequence with a variant-B test configured, runs the step processor once,
and asserts both "A" and "B" appear across the resulting (failed, since
SMTP isn't configured here) `EmailSendLog` rows with the subject matching
whichever variant was recorded.

## Clone a quote (added 2026-12-17)

First feedback-grounded upgrade item for Phase 2 / Quotes-CPQ (see
`docs/ROADMAP.md` -> "Phased upgrade roadmap") - HubSpot's own community
ideas forum has a long-running, still-open request for this ("Clone
Quotes"). `quotesService.ts`'s `cloneQuote` copies a quote's reusable
setup (name with a " (copy)" suffix, `price_book_id`, `currency`) and its
line items into a brand-new `quote` record, but deliberately starts the
clone fresh rather than a literal duplicate: `status` resets to `draft`,
and `approver_id`/`approval_note`/`signed_by_name`/`signed_at`/
`signature_image` are all simply absent on the new record (nothing
carries them over) - a clone is a new deal's worth of paperwork, not a
copy of someone else's acceptance or an in-flight approval.

Each line item is copied by calling the existing `addLineItem` with no
`productId` - the same "manual, non-catalog line item" path that keeps
`unitPrice` exactly as typed (see `addLineItem`'s own doc comment) -
rather than re-resolving the price from the catalog/price book. This is
deliberate: a clone should start from exactly what was quoted before,
even if the catalog price has since moved on; the user can always re-pick
from the catalog if they want the current price. The original quote is
untouched by cloning - these are new rows, not a reparent of the old
line items.

Route: `POST /quotes/:quoteId/clone`. Web UI: `Quotes.tsx`'s quote list
table gained a "Clone" button next to "Manage" that calls it and jumps
straight into the new quote.

New tests in `quotesService.integration.test.ts`: cloning copies name/
currency/line-items while resetting status and dropping approval/
signature state (verified against a quote that was actually taken through
the full approval flow first, and that the original is left untouched),
and a clone's line item keeps its original unit price unchanged.

## Auto-expiring quotes (added 2026-12-17)

Second feedback-grounded upgrade item for Phase 2 / Quotes-CPQ (see
`docs/ROADMAP.md` -> "Phased upgrade roadmap"), closing a gap found in
this part's own parity check: `expiration_date` was cosmetic only, shown
on the public quote page but never acted on - real HubSpot auto-flips an
un-acted-on quote to "expired" once its date passes. New quote status:
`"expired"`, added to the `quote.status` ENUM choices (same "service-only,
never free-form" treatment as `pending_approval`/`approved`/`rejected`
above it).

`quotesService.ts`'s `processAllDueQuoteExpirations` (registered in
`apps/api/src/index.ts`, daily interval - same day-granularity reasoning
as the recycle bin purge and date-trigger pollers, since
`expiration_date` is a calendar date, not a timestamp) sweeps every
tenant's quotes and flips any `sent`/`approved`/`pending_approval` quote
past its `expiration_date` to `expired`. A `draft` never expires (it was
never sent to a customer); `accepted`/`declined`/`rejected`/`expired` are
already terminal, so nothing to flip.

Belt-and-suspenders against the daily poller's own latency window:
`setQuoteStatus` (the public accept/decline path) independently checks
the expiration date itself before recording an accept/decline, not just
the stored `status` - a visitor can't slip in a response during the gap
before the next tick. `quotePageRenderer.ts`'s `renderQuotePageHtml` does
the same live check for display: it computes an "effectively expired"
status on the fly (stored `status === "expired"`, or a still-open status
whose `expiration_date` has already passed) rather than trusting the
stored value to always be current, and swaps the accept/decline panel for
an "this quote expired on ... and can no longer be accepted or declined"
message once that's true.

Web UI: `Quotes.tsx`'s `STATUSES` list gained `"expired"` so it shows up
in the internal status dropdown like every other status.

New tests: `quotesService.integration.test.ts` - the processor flips a
`sent` quote past its expiration date (and leaves one not yet expired, a
`draft`, and an already-`accepted` quote alone), and `setQuoteStatus`
rejects accepting/declining both an already-`expired` quote and a `sent`
one whose expiration date has passed but hasn't been ticked yet.
`quotePageRenderer.test.ts` (new file, no DB) - the renderer's live
expired check across the same scenarios (not yet expired, past-date
while still `sent`, already `expired`, `draft` with a past date, and an
already-`accepted` quote).

## Quote PDF export (added 2026-12-17)

Third feedback-grounded upgrade item for Phase 2 / Quotes-CPQ (see
`docs/ROADMAP.md` -> "Phased upgrade roadmap"), closing another gap found
in this part's own audit: real HubSpot auto-generates a downloadable PDF
alongside the hosted web page; this app only ever had the web page.

New `quotePdf.ts` (`generateQuotePdf`) renders a quote's name, status,
expiration date, line-item table (with the same discount/tax columns the
web page and internal quote editor already show), total, and - for an
accepted quote - the signer's name/date and the signature image itself.
Built with `pdfkit`, a pure-JS PDF generator with no headless-browser/
Chromium dependency - deliberately the lighter choice over puppeteer/
playwright for a one-page document like this, same "no new heavy
dependency when a light one will do" instinct as the signature pad's
dependency-free canvas script. Renders to an in-memory `Buffer`, not a
streamed response - simpler route handlers, fine at this document's size.
A corrupt/unexpected signature image is caught and skipped rather than
failing the whole PDF - the signer's name/date line still renders either
way.

Two routes, same auth split every other quote route already has: an
authenticated `GET /quotes/:quoteId/pdf` (used by `Quotes.tsx`'s new
"Download PDF" button, via the same client-side blob -> `URL.
createObjectURL` -> anchor-click trick `ObjectWorkspace.tsx`'s CSV export
already uses - new `requestBlob` helper in `api.ts`, the Blob-flavored
twin of the existing `requestText`), and an unauthenticated `GET
/public/quotes/:tenantSlug/:quoteId/pdf` (same no-ownership-check trust
model as the quote view itself - the quote id is the secret), linked from
the public quote page next to the status/expiration line.

New tests: `quotePdf.test.ts` (new file, no DB) - generates a well-formed
PDF (checked via the `%PDF-` header, not full text extraction) for a
quote with line items, with no line items at all, for an accepted quote
with a real signature image, and confirms a corrupt signature image never
throws.

## Customer-selectable optional line items (added 2026-12-17)

Fourth and final feedback-grounded upgrade item for Phase 2 / Quotes-CPQ
(see `docs/ROADMAP.md` -> "Phased upgrade roadmap"), from the same
feedback-grounded research pass as the other three Quotes items: HubSpot's
community ideas forum has a real, still-open request for this ("Quote
options for customers to select and agree to") - a buyer-facing add-on/
upsell item they can check or uncheck before accepting, which HubSpot
itself doesn't fully support today.

`quote_line_item` gained `is_optional` (BOOLEAN, default unset/false -
unchanged behavior, a required item the customer can't remove). Settable
at creation time via `addLineItem`'s new `isOptional` param (a new
checkbox in `Quotes.tsx`'s add-line-item form) and carried over by
`cloneQuote`.

Public quote page (`quotePageRenderer.ts`): while a quote is still `sent`
and has at least one optional item, the line-item table gains an
"Include" column - a checkbox per optional row (none for a required row,
which can't be unchecked), each using the HTML `form="accept-form"`
attribute to associate with the accept form despite living in the table
above it, rather than restructuring the page to nest the table inside the
form. A dependency-free inline script (`liveTotalScript`, same "no new
npm dependency" instinct as the signature pad) recomputes the displayed
total as checkboxes toggle - purely cosmetic; the server never trusts it.

Enforcement (`quotesService.ts`'s `setQuoteStatus`, new
`keptOptionalLineItemIds` param): when accepting, any optional line item
NOT in that list is removed from the quote (recalculating the total) -
reusing the existing `removeLineItem`; a required item is never touched
regardless of what's passed. Undefined (the internal app's generic
status-update path, and every decline) means "don't touch any line item"
- unchanged behavior. `publicQuoteRoutes.ts`'s respond handler builds the
list from the posted `keepItem_<lineItemId>` checkbox fields, checked
against each line item's own `is_optional` flag (never from a line item
the request didn't actually have, since it's built by filtering the
quote's own already-fetched line items, not by trusting arbitrary posted
ids).

New tests: `quotesService.integration.test.ts` - `addLineItem`'s
`isOptional` only sets the flag when asked, accepting removes a
deselected optional item and recalculates the total, accepting keeps a
selected optional item and never touches a required one, an undefined
`keptOptionalLineItemIds` leaves every item untouched, and `cloneQuote`
carries `is_optional` over. `quotePageRenderer.test.ts` - the checkbox
markup and `form="accept-form"` association appear only for an optional
item on a still-open quote, the whole "Include" column is omitted when
no item is optional, and it never appears once a quote is no longer open
to a response.

## Flexible buffer time & minimum notice on booking pages (added 2026-12-18)

First feedback-grounded upgrade item for Phase 2 / Meetings & Calling (see
`docs/ROADMAP.md` -> "Phased upgrade roadmap"). HubSpot's own community
ideas forum has real, still-open complaints about this exact area: buffer
time before/after a meeting can't be set to different values and is
capped at 1 hour ("incredibly frustrating" per a sales manager's
complaint), and the minimum-notice dropdown only offers a coarse preset
list rather than an arbitrary number.

`BookingPage` gained three new columns, all defaulting to `0` (no buffer,
no notice beyond "not already in the past" - unchanged behavior for every
page created before this feature existed): `bufferBeforeMinutes`,
`bufferAfterMinutes` (independently configurable, capped at 1440 minutes/
24 hours - both well past HubSpot's 1-hour cap), and `minimumNoticeHours`
(capped at 720 hours/30 days, an arbitrary hour count rather than a
preset list).

`computeAvailableSlots` (the pure, unit-tested half of slot generation in
`bookingPagesService.ts`) now takes all three as optional params. The
buffers pad the *slot's own window* being checked against each busy
interval (`slotStart - bufferBeforeMs` .. `slotEnd + bufferAfterMs`) -
equivalent to padding the busy intervals themselves, but phrased this way
it reads as "this slot, plus the room it needs around it." Minimum notice
replaces the old literal `now.getTime()` cutoff with
`now.getTime() + minimumNoticeHours * 3600_000`.

Because slot listing and actual booking are two separate code paths
(`getAvailableSlots` builds the list a visitor sees; `bookSlot` ->
`assignHost` re-checks availability right before committing, since the
page may have been open a while or two visitors raced for the same
slot), both buffer and minimum notice had to be enforced in both places,
not just the first:

- `getAvailableSlots` now reads `bufferBeforeMinutes`/`bufferAfterMinutes`/
  `minimumNoticeHours` off the `BookingPage` record and passes them into
  `computeAvailableSlots`.
- `assignHost`'s final `checkAvailability` re-check pads its queried
  window the same way (`startISO - bufferBeforeMinutes` ..
  `endISO + bufferAfterMinutes`) before asking the calendar if the host
  is free.
- `bookSlot` re-asserts minimum notice at commit time too (a fresh
  `now.getTime() + minimumNoticeHours * 3600_000` comparison against the
  posted `startISO`), throwing `SlotUnavailableError` if a listed slot
  has gone stale by the time the visitor actually submits.

`createBookingPage` accepts the three fields at creation time (all
optional, defaulting to `0`); a new `updateBookingPageScheduling` lets an
existing page's settings be edited later, parallel to the existing
`updateBookingPageTimezone`. New `PATCH /booking-pages/:id/scheduling`
route and matching `BookingPages.tsx` inputs (both in the create form and
per-page, editable on blur).

New tests: `bookingPagesService.test.ts` - `computeAvailableSlots`'s
buffer/notice behavior (default-unchanged, buffer excludes slots too
close to a busy interval, minimum notice pushes the earliest offered slot
forward), plus two `bookSlot` integration tests (rejects a booking that
no longer meets minimum notice before even checking the calendar; pads
the final `checkAvailability` call by the page's configured buffer).

## Call recording playback & analytics (added 2026-12-18)

Second item under Phase 2 / Meetings & Calling (see `docs/ROADMAP.md` ->
"Phased upgrade roadmap"). G2 reviews of HubSpot's own calling tool
specifically call out call recording/dial pad as valuable where present,
while also noting call analytics often ends up living outside the CRM in
a third-party tool. The parity-check pass for this part found the
groundwork for recordings was already half-built - `CallActivity.
recordingUrl`/`durationSeconds` were captured off Twilio's status
webhook, and `recordCallStatusWebhook` already knew how to read
`RecordingUrl` - but recording was never actually turned on, so that
field could never have a value, and nothing displayed it or the
`outcome` picklist in aggregate.

**Turning recording on**: `renderBridgeTwiml` (the TwiML Twilio fetches
once the rep's own phone answers, bridging to the record's number) now
sets `record="record-from-answer-dual"` on the `<Dial>`. Twilio only adds
`RecordingUrl`/`RecordingSid`/`RecordingDuration` to a call's status
callback when recording was actually enabled for that call - this one
attribute is what makes the already-built webhook plumbing ever receive
a value.

**Playback**: a Twilio recording's stored URL is a bare, unauthenticated
Recording resource reference - fetching the actual audio needs a `.mp3`
suffix and HTTP Basic auth with the tenant's own Twilio (sub)account
credentials, which must never reach the browser directly. New
`getCallRecordingTarget` (DB-only: looks up the call's `recordingUrl` and
decrypts that tenant's stored Twilio credentials) and `fetchRecordingAudio`
(the actual download) are deliberately two separate functions - the DB
half runs inside `withTenant`, the external Twilio fetch runs outside it,
same "never run an external fetch inside a `withTenant` transaction"
rule documented in `fetchWithTimeout.ts`. New authenticated `GET
/calling/calls/:callId/recording` streams the audio back as
`audio/mpeg`. `Calling.tsx` fetches it on click via the same
`requestBlob` + `createObjectURL` pattern the quote PDF download already
uses, rendering a native `<audio controls>` element in place of the
"Play recording" button.

**Analytics**: new `getCallOutcomeAnalytics` - a breakdown by the
business-level `outcome` picklist (`CALL_OUTCOMES`), total talk time, and
a recorded-call count. Deliberately NOT folded into
`reportsService.ts`'s existing cross-channel `getCommunicationsAnalytics`
(which already aggregates connect/no-answer rate off `CallActivity.
status`, a technical delivery status, not the outcome a rep sets by
hand) - this is surfaced directly on the Calling page itself via a new
`GET /calling/analytics`, on the theory that keeping it a click away
from where calls are actually made and logged is exactly the gap G2
reviewers were describing.

New tests: `callingService.integration.test.ts` - `renderBridgeTwiml`
now emits the `record` attribute; `getCallRecordingTarget` rejects a call
with no stored recording and resolves the URL/decrypted credentials for
one that has it; `fetchRecordingAudio` appends `.mp3`/sends Basic auth
and surfaces a clean `RecordingNotAvailableError` when Twilio refuses;
`getCallOutcomeAnalytics` counts outcomes, total talk time, and recorded
calls across a small fixture set.

## Inbound call record-pop notification (added 2026-12-18)

Third item under Phase 2 / Meetings & Calling (see `docs/ROADMAP.md` ->
"Phased upgrade roadmap"). HubSpot's own Ideas Forum has a real, open
request for inbound calls to automatically surface the matched contact
record rather than making the rep go find it themselves - a genuine
"screen pop" like a real call center tool, not just a logged row the rep
notices later.

No websocket/SSE layer exists in this app (see "Notification center"
below), so this is built entirely on existing poll-based infrastructure
rather than inventing a push mechanism: `recordInboundCall`
(callingService.ts) now calls a new `notifyIncomingCall` right after
logging the `CallActivity` row (best-effort, wrapped in
`.catch(() => {})` - a notification must never be able to fail the call
being logged). It targets whoever `findDefaultForwardingUser` (a
sibling of the existing `findDefaultForwardingNumber`, now also
returning the user's id, not just their phone number) would actually
ring - the same owner -> admin -> anyone priority `renderInboundTwiml`'s
forwarding number already uses. The notification's message includes the
matched contact's `primaryLabel` and a `linkUrl` to their record when
`findContactByPhone` found one; otherwise it's just the raw phone
number with no link.

Reuses the existing `Notification` model/`createNotification` 100% -
no new table, no parallel delivery mechanism. The only new piece is the
web side: `IncomingCallBanner.tsx`, mounted once in `Layout.tsx`
(alongside `NotificationBell`) so it keeps working no matter what page
the rep is looking at, polls `GET /notifications` at a 5s interval - the
fastest existing poll precedent in this app (`Conversations.tsx`'s
own message poll), fast enough to catch a call while it's still
ringing - filtered client-side to `type === "inbound_call"` and a 25s
recency window (so a stale notification from an hour ago never "pops"
after the fact if the rep logs in late). Each toast offers "View
contact" (navigates and marks read) or "Dismiss" (marks read without
navigating); dismissed ids are tracked locally so neither the same
poll cycle nor repeated polls can re-pop one already shown.

New tests: `callingService.integration.test.ts` - `recordInboundCall`
notifies the forwarding user with the matched contact's name and record
link, falls back to the raw phone number with no link for an unmatched
caller, and never throws when nobody has a forwarding number set.

## Group meeting links (added 2026-12-18)

Fourth and final item under Phase 2 / Meetings & Calling (see
`docs/ROADMAP.md` -> "Phased upgrade roadmap"). HubSpot's "team event"
booking pages let a visitor book a slot where every selected host
attends the SAME meeting - distinct from rotation, which hands the
visitor to whichever one host happens to be free. Nova's booking pages
only had rotation before this; a real "all of us need to be in this
call together" link had no equivalent.

`BookingPage` gains `isGroupMeeting Boolean @default(false)`.
`createBookingPage` validates that a group page names at least 2 hosts
in `rotationUserIds` (throws `ValidationError` otherwise - a "group" of
one host isn't a group meeting). `rotationUserIds` is reused as-is for
group pages; it's read as the full required host set instead of a
rotation pool, not a new field.

`getAvailableSlots` gained `requireAllHostsFree?: boolean`. Rotation
pages keep the original union logic (a slot qualifies if ANY host is
free, computed via a Set); group pages switch to intersection logic (a
per-slot count that must reach `hostUserIds.length` to qualify, via a
`Map<startISO, count>`). The disconnected-calendar handling also
diverges deliberately: rotation tolerates a disconnected host (just
excluded, only failing if ALL hosts are disconnected) because any ONE
available host is enough to serve the visitor; a group page can't
"vouch" that everyone is free when one host's calendar was never even
checked, so `requireAllHostsFree` rethrows `CalendarNotConnectedError`
the moment the first host fails, rather than silently excluding them.

Host assignment gets a new sibling function, `assignGroupHosts`,
alongside the existing `assignHost` (rotation/single-host). It pads the
re-check window by the page's buffer exactly like `assignHost` (shared
via a new `padBookingWindow` helper), checks EVERY host in
`rotationUserIds` is free, and wraps any `CalendarNotConnectedError`
into a `SlotUnavailableError` with a visitor-facing message - the raw
"connect your calendar" error is never shown on the public booking
page. `bookSlot` branches on `page.isGroupMeeting` to call
`assignGroupHosts` instead of `assignHost`; the first/organizing host
still populates the `meeting` record's existing `host_user_id` property
(so `countMeetingsForHost`'s load-balancing stays unaffected), and a new
`attendee_user_ids` TEXT property (JSON-stringified array, internal
bookkeeping like `host_user_id`/`booking_page_id` - not meant for the
generic record-properties UI) records the full host set, set only on
group pages. The calendar event is created on the organizing host's
calendar with the other hosts' emails (looked up via `db.user`) added to
`attendeeEmails` alongside the visitor's.

Web side: `BookingPages.tsx`'s host-selection fieldset gained a "Group
meeting" checkbox (client-side mirrors the same <2-host validation
before submitting) and the page list shows "Group meeting with: ..."
instead of "Rotates between: ..." for pages with `isGroupMeeting` set.

New tests: `bookingPagesService.test.ts` - `getAvailableSlots` only
offers a slot when every host is free under `requireAllHostsFree`
(vs. rotation's any-one-free), immediately throws
`CalendarNotConnectedError` on the first disconnected host in that
mode, `createBookingPage` rejects a group page with fewer than 2 hosts,
and `bookSlot`'s group path sets `host_user_id`/`attendee_user_ids`
correctly, invites every other host on the calendar event, and fails
the whole booking if even one host is busy.

## Forecast roll-up by owner (added 2026-12-18)

First item under Phase 2 / Forecasting (see `docs/ROADMAP.md` ->
"Phased upgrade roadmap"). Grounded in a real HubSpot community-ideas
complaint ("Include Zeros in Forecast Reports"): a rep with zero open
pipeline simply doesn't appear in HubSpot's forecast report at all, so a
manager looking at the roll-up can't tell "this rep genuinely has
nothing in pipeline right now" apart from "this rep's data hasn't
loaded" - both look like silence.

New `getForecastByOwnerReport` (pipelinesService.ts), a third sibling to
the existing `getForecastReport` (by month) and `getForecastByCategoryReport`
(by forecast_category): same weighted-value math (stageValue *
stage.probability, closed-won at full weight) as `getForecastReport`,
grouped by `owner_id` instead, and scoped to one `Team` via
`TeamMembership`. Every team member is listed explicitly - even one
with zero weighted value, flagged with `hasPipeline: false` rather than
simply not appearing - which is the entire point: a manager sees
"nothing in pipeline" as a real, visible status, not an absence. A deal
owned by someone NOT on the given team never appears in this report;
this is a team roll-up view, not a tenant-wide one.

New route: `GET /pipelines/:pipelineId/forecast-by-owner?teamId=...`
(400 if `teamId` is omitted - there's no sensible default team to roll
up). Web: `Reports.tsx`'s `ForecastSection` gained a team picker and a
"Forecast roll-up by rep" table (rep, deal count, total value, weighted
forecast, status) with a team-total row, reusing the existing
`listTeams()` call.

New tests: `pipelinesService.forecastByOwner.integration.test.ts` -
lists every team member even with zero pipeline and excludes a deal
owned by a non-member, and returns an empty owners list for a team with
no members.

## Configurable forecast date field (added 2026-12-18)

Second item under Phase 2 / Forecasting (see `docs/ROADMAP.md` ->
"Phased upgrade roadmap"). Grounded in a confirmed-impossible-today
HubSpot limitation: a HubSpot staff member confirmed on their own
community forum that the real forecast report can only bucket by
`close_date`, with no way to pick a different date property - e.g. a
tenant that tracks "contract start date" or "expected go-live date"
separately from when the deal record itself closes has no way to
forecast against that date instead.

`getForecastReport` gained `dateProperty?: string` (defaults to
`close_date`, unchanged behavior for every existing caller). Every
place the function previously read `props.close_date` now reads
`props[dateProperty]` instead; the resolved `dateProperty` is echoed
back in the response so callers (and tests) can confirm what was
actually used. A deal missing the requested date property is skipped
entirely, same "skip, don't guess" posture as the rest of this file -
even if it has a `close_date` set, that's not what was asked for.

New route query param: `GET /pipelines/:pipelineId/forecast?dateProperty=...`.
Web: `Reports.tsx`'s `ForecastSection` fetches the Deal object type's
properties, filters to `DATE`/`DATETIME` fieldTypes, and shows a
"Bucket by" dropdown (only rendered once a tenant actually has more
than one DATE property on Deal - `close_date` alone stays exactly as
before, no extra UI for the common case).

New tests: `pipelinesService.forecastDateProperty.integration.test.ts`
- defaults to `close_date` (regression), buckets by a different DATE
property while ignoring `close_date` entirely when one is given, and
skips a deal missing the requested property even though it has a
`close_date`.

## Forecast reconciliation (added 2026-12-18)

Third item under Phase 2 / Forecasting (see `docs/ROADMAP.md` ->
"Phased upgrade roadmap"). Grounded in a real HubSpot community-ideas
complaint: HubSpot's stage-probability-weighted forecast and its deal-
stage/category-based forecast can show two different, disconnected
totals for the same pipeline, with no way to see why they differ -
confusing reps and managers about which number is "real".

Rather than hiding that gap, `getForecastReconciliationReport` puts
both numbers side by side with the delta between them made explicit:
`stageWeightedTotal` (the same `stageValue * stage.probability` math
`getForecastReport`/`getPipelineReport` already use, closed-won at
full weight) vs `repCommittedTotal` (the sum of deals a rep has
actually marked "Commit" or "Best case" via `forecast_category` - a
new `REP_COMMITTED_CATEGORIES` constant - their own subjective call,
independent of what the stage model says). A large positive `delta`
means the model is more optimistic than what reps have actually
committed to; a large negative delta means reps have committed to
deals the stage model doesn't yet weight that highly. Same open-deals
(non-closed-lost) scope as the two sibling reports, and deliberately
NOT bucketed by month/date - this is a right-now snapshot comparison,
not a trend, so it's unaffected by the `dateProperty` feature above.

New route: `GET /pipelines/:pipelineId/forecast-reconciliation`. Web:
`Reports.tsx`'s `ForecastSection` gained a "Forecast reconciliation"
card (stage-probability model, rep-committed total, delta, open deal
count) right under the forecast-category breakdown.

New tests:
`pipelinesService.forecastReconciliation.integration.test.ts` -
computes both totals and their delta independently (verified against
hand-computed numbers), excludes closed-lost deals entirely, and
reports an all-zero reconciliation for a pipeline with no open deals.

## Reusable email templates (added 2026-12-11)

A new `email_template` object type (`name`, `subject`, `body`, `category`)
- the same generic-object-type/seed-only trick `canned_reply` ("Canned
replies"/Snippets) above already uses, and deliberately distinct from
it: a Snippet is a short text blob pasted into a reply body being
composed, with no subject of its own; a template carries its own subject
and is meant to be picked wholesale into a brand-new email (one-off
send, blast, or sequence step), not edited into an existing one.

Like `canned_reply`, it's added to `KNOWN_OBJECT_TYPES` (`navGroups.ts`)
so it doesn't also show up in the generic "Custom objects" nav group -
instead it gets its own small dedicated management page
(`EmailTemplates.tsx`, `/email-templates`, under Marketing next to Email
blasts), following the exact same list/create/delete shape as
`HelpDesk.tsx`'s `CannedReplies` component, just against
`/records/email_template` instead of `/records/canned_reply`.

A "Use template..." picker (same shape as the existing snippet picker)
was added to three existing subject+body UIs: the one-off record email
composer (`EmailComposer.tsx`), Email blasts (`EmailBlasts.tsx`), and
Sequences' EMAIL step editor (`Sequences.tsx`) - each fills both
`subject` and `body` from the chosen template (overwriting subject,
unlike a snippet, which only fills subject if empty - the template's own
subject is the whole point of picking it). No new merge-field code was
needed: a template's `{{property}}` placeholders render through the
exact same `renderTemplate()` (`emailSender.ts`) every one of those three
send paths already calls.

No new Prisma model, no migration (seed-only, backfilled to existing
tenants by `backfillObjectTypesForTenant` at boot like every other
seeded property), and no new frontend dependency - the template body
stays a plain `<textarea>`, consistent with every other email body field
in this app (there is no rich-text editor anywhere in it today).

## Chatflows (added 2026-12-11)

A rule-based, if/then branching bot ("chatflow") for the public chat
widget - the last of the items from the HubSpot-gap audit that produced
the forecast-categories and email-template entries above. Deliberately a
THIRD, separate surface from the other two chat-shaped features already
in this app: not the AI assistant (`apps/api/src/ai/`, session-gated,
LLM-driven, reachable only inside the authenticated app) and not a human
agent's reply in Conversations (`conversationsService.ts`'s
`addAgentMessage`) - a chatflow is a fixed decision tree a tenant
authors ahead of time, with no model call anywhere in its path.

**Data model** (`schema.prisma`): `Chatflow` (name, `isActive`,
`startNodeId`), `ChatflowNode` (`body` - what the bot says), `ChatflowOption`
(`label`, `nextNodeId`). This is the one HubSpot-gap feature in this
session's run that genuinely needed a real migration rather than the
usual seed-only `PropertyDefinition` trick - a chatflow is runtime
conversation-flow state, not CRM record data, so the generic object-type
model doesn't fit it. `startNodeId`/`nextNodeId` are plain ids, not
Prisma relations - both are self-referential through a model that
already has an FK back the other way (node -> chatflow, option -> node),
and application code already validates them belonging to the right flow
before trusting them, same posture as `WorkflowAction.branchArmId`
elsewhere in this app. Only one chatflow can be `isActive` per tenant at
a time (`chatflowsService.ts`'s `setChatflowActive` deactivates whichever
one was active in the same call) - the widget isn't page-targeted, so
there's no "which flow for which page" concept to pick between, unlike
real HubSpot chatflows.

**Engine** (`conversationsService.ts`, kept separate from the admin CRUD
in `chatflowsService.ts` on purpose - one-directional import, so the
admin builder module never needs to import back from the engine module):
- `findOrCreateConversation` now starts the tenant's active chatflow the
  moment a brand-new CHAT_WIDGET conversation is created (never on an
  existing one - a returning visitor resumes exactly where they left
  off) - stamping `chatflowId`/`currentChatflowNodeId`, flipping
  `botActive` on, and inserting the start node's message as a `BOT`
  `ConversationMessage` so it's already in `/start`'s first response.
- `selectChatflowOption` (new public route,
  `POST /public/chat/:tenantSlug/:conversationId/options`) - a visitor
  clicking a button. Records the option's own label as a VISITOR message
  first (so the transcript reads exactly as if they'd typed it - the
  agent inbox needs no special rendering for a chatflow-driven reply),
  then advances to `nextNodeId`. A node with **zero options** is itself a
  flow-ender, the same as an option whose `nextNodeId` is null - there's
  nothing left to click, so the visitor should be free to type rather
  than stuck waiting on a bot with nothing further to say.
- `addVisitorMessage` gained one hook: a visitor typing free text while
  `botActive` is true immediately flips it false. Typing instead of
  clicking is read as "I want a human" (or "the flow didn't offer a
  button for what I need") - same outcome as reaching a flow-ender, just
  triggered by the visitor's own choice instead of the flow's shape.

**Widget** (`chatWidgetRenderer.ts`): previously free-text-only. Now
renders clickable option buttons (a new `#options` block, cleared and
re-rendered after every `/start`/`/options` response) alongside the
existing composer - the free-text input is never disabled, so a visitor
can always bypass the buttons and ask for a human instead, which is
exactly the hand-off path above. A `BOT` message renders with the same
styling as an `AGENT` one in the widget (the visitor doesn't need to
visually distinguish them); the agent-side inbox (`Conversations.tsx`)
does distinguish them, with a small "Bot:" prefix, since a human agent
cares whether a given line in the transcript was automated.

**Builder** (`Chatflows.tsx`, `/chatflows`): a flat list of nodes, each
with its own list of option buttons and a next-node dropdown (listing
every node in the flow, including itself - a self-loop is a valid "try
again" pattern) or "End flow (hand off)" - the same structural shape as
Sequences' step list, not a free node-graph canvas. Deleting a node
clears (not cascades) any option elsewhere in the flow that pointed at
it, via `chatflowsService.ts`'s `deleteChatflowNode`, since `nextNodeId`
isn't a real foreign key Postgres would cascade on its own.

## Record owner property + "Rotate record to owner" workflow action (added 2026-12-11)

HubSpot gives every default object (Contact, Company, Deal) a standard
"owner" property, and a Sales Hub workflow action that assigns it via
round robin, random, or load-balanced distribution across a team or a
hand-picked list of people, with a required fallback owner. Nova had
`owner_id` only on Ticket (helpdesk) and the meeting-booking-page
round-robin concept (`bookingPagesService.ts`'s `assignHost`) - general
CRM records had no owner property at all, let alone an automated
rotation path.

**Owner property**: seeded `owner_id` (label "Contact/Company/Deal
owner") as an ordinary `USER`-typed `PropertyDefinition` on `contact`,
`company`, and `deal` in `seedDefaults.ts` - `propertyFields.tsx` already
renders any `USER` property as a user picker, so this needed no new UI
concept, just the property existing. Ticket's own pre-existing `owner_id`
(`TEXT`-typed, set manually) is left untouched to avoid disturbing
existing ticket data/UI.

**`rotate_owner` workflow action** (`workflowEngine.ts`): a twelfth
action type alongside `update_property`/`enroll_in_sequence`/etc., same
shape as the rest - no new model or migration. `config`: `teamId` OR
`userIds` (the candidate pool - resolved from `TeamMembership` rows when
`teamId` is set), `strategy` (`round_robin` | `random` | `load_balanced`,
default `round_robin`), `fallbackUserId` (used when the pool resolves
empty, e.g. a team with no members - throws if also unset, same
clear-error posture as every other misconfigured action here).
- `round_robin` persists `lastAssignedIndex` back onto the action's own
  `config` JSON after each run (via `db.workflowAction.update` -
  `TenantDb` has no `$transaction`, so this is a second, separate
  statement, same constraint every other multi-step write in this
  codebase already works within) so the next trigger continues from
  where the last one left off, rather than always restarting at the
  first candidate.
- `load_balanced` counts each candidate's current `crmRecord` count for
  the triggering object type (`properties: {path: ["owner_id"], equals:
  candidateId}`) and picks the least-loaded one - tenant-wide load, not
  just this run's targets, so a single workflow run still spreads evenly
  against whatever a candidate was already carrying.
- `random` picks uniformly from the pool each time, no persisted state.

**Builder UI** (`WorkflowBuilder.tsx`): "Rotate record to owner" joins
the action-type picker - choose a team or check off specific people,
pick a distribution strategy, and a required fallback owner. Follows the
same `sequenceName`/`teamName`/`userNames` convention `enroll_in_sequence`
already uses for its human-readable step summary - the display name is
captured in `config` at save time rather than looked up again later.

## Territory-based record routing (added 2026-12-14)

Fourth item from the sixth HubSpot-gap audit - HubSpot's real territory
management: route a record to a specific team/person based on matching
ITS OWN property values (e.g. "if state = Texas, assign to the Texas
team"), rather than `rotate_owner`'s original single fixed pool shared
by every record a run touches. No new action type, no new Prisma model -
an additive, backward-compatible extension of `rotate_owner`'s existing
`config` shape (`workflowEngine.ts`): an optional `rules` array.

- `rules: {id, label, condition: FilterCondition | null, teamId?,
  userIds?}[]` - same shape as a `branch` action's arms (see "Workflow
  branching" above): evaluated in array order, first rule whose
  `condition` matches the target record's own properties wins (`null` =
  always matches, the catch-all - put it last). Reuses `matchesCondition`
  (`lib/conditionMatching.ts`), the same primitive `branch`/the `delay`
  and plain action `condition` gate already use - no new
  criteria-matching code.
- When `rules` is present and non-empty, `rotate_owner` fetches EACH
  target record (not just the triggering one - matters when `scopeConfig`
  targets associated records, since different associated records can
  land in different territories) and resolves that one target's own pool
  from its matched rule's `teamId`/`userIds`, same `TeamMembership`
  resolution as the original single-pool path. A record matching no
  rule, or whose matched rule's pool is empty (e.g. an empty team),
  falls back to the action's `fallbackUserId` - required whenever `rules`
  is used, same "pool unavailable" posture as the original shape.
- `strategy` (round_robin/random/load_balanced) and `ruleLastAssignedIndex`
  (round_robin position, keyed by rule id so each territory rotates
  independently of the others - same "persist onto the action's own JSON
  config" convention as the original `lastAssignedIndex`) are shared
  across every rule; only the candidate pool varies per rule. The
  strategy-picking logic itself is factored into a shared
  `pickRotationOwner` helper so the original single-pool path and the new
  per-rule path call the exact same round_robin/random/load_balanced
  code, rather than duplicating it.
- Config-save-time validation (`workflowsService.ts`'s new
  `assertValidTerritoryRulesConfig`, called from `addWorkflowAction`/
  `updateWorkflowAction`): a non-empty `rules` list needs at least one
  rule, with unique ids - same two checks `assertValidBranchConfig`
  already makes for branch arms, since a territory rule is the same
  "condition picks a path" shape just reused for picking a pool. Whether
  an individual rule has a pool (`teamId` or non-empty `userIds`) is left
  to runtime, same as the original single-pool shape has always done.

**Builder UI** (`WorkflowBuilder.tsx`): the `rotate_owner` panel gains a
"One pool for every record" vs "Route by territory" toggle. Territory
mode clones `branch`'s repeatable-arm editor (label + condition per row,
a "catch-all" checkbox in place of branch's "default path" one) with
`rotate_owner`'s own team/people pool picker nested inside each row;
distribution strategy and fallback owner stay as one shared control
below the rule list, not per-rule.

## Parent-record timeline roll-up (added 2026-12-14)

Fifth and final item from the sixth HubSpot-gap audit - HubSpot's real
Company record shows a merged activity timeline: the Company's own
events plus the activity of every Contact associated with it, so a rep
viewing a Company doesn't have to click into each Contact separately.
This is specific to Company in HubSpot - there's no general "parent/child
object type" concept, and Nova's schema has none either - so it's
implemented as a minimal, hardcoded `objectTypeName === "company"`
special case rather than inventing a new generic parent/child mechanic
nothing else needs.

- `trackingService.ts`'s original `getRecordTimeline` body (the 8-source
  fan-out: TrackingEvent, EmailSendLog, CallActivity, SmsMessage,
  AuditLog, DocumentView, VideoView, Note) was factored unchanged into a
  private `getOwnTimelineEntries(db, tenantId, recordId, take)`.
- The new public `getRecordTimeline(db, tenantId, recordId, take = 100,
  objectTypeName?)` always computes the record's own entries via
  `getOwnTimelineEntries`. When `objectTypeName !== "company"` (every
  object type except Company - unchanged behavior, including every
  existing caller that doesn't pass `objectTypeName` at all), it returns
  those entries exactly as before.
- For a Company, it additionally looks up associated Contacts via a new
  private `getAssociatedContactIds` - the same "walk `Association` rows
  from either side, filter `CrmRecord` by the other object type's id"
  query shape already used by `targetAccountsService.ts`'s
  `getAssociatedRecordsByType` for the ABM "buying committee" feature,
  capped at `ROLLUP_CONTACT_CAP = 20` contacts. The 8-source fan-out is
  the same cost `getLastActivityTimestamps`'s own doc comment already
  flags as "too expensive to call once per record for more than a
  handful" - the cap keeps a Company with a large contact base bounded.
  Each capped contact's own `getOwnTimelineEntries` result is merged in,
  re-sorted newest-first, and re-sliced to `take`.
- `TimelineEntry` (and the web's `TimelineEntryDto`) gained two optional
  fields: `sourceRecordId`/`sourceLabel`, set only on an entry rolled up
  from an associated Contact (unset for the Company's own entries, and
  unset for every other object type, which never roll up anything).
- Route (`trackingRoutes.ts`'s `GET /records/:objectTypeName/:id/
  timeline`) now threads the already-captured `objectTypeName` path param
  through to `getRecordTimeline` instead of discarding it.
- Web (`RecordTimeline.tsx`): each entry's summary is prefixed with
  `{sourceLabel}: ` when `sourceLabel` is present, styled via a new
  `.record-timeline-source` CSS rule, so it's visually clear which
  Contact an entry on a Company's timeline actually belongs to.
- No visibility/permission filter was added for the rolled-up Contacts -
  the existing single-record timeline view has no per-contact visibility
  gate today, so none was introduced here either (scope decision, not an
  oversight).

## Bulk actions on list/table views (added 2026-12-12)

HubSpot's object list view lets you checkbox-select multiple records and
run one action across all of them at once: bulk-edit a property,
bulk-delete, bulk-add/remove a static list, or bulk-enroll in a
sequence/workflow. Nova's `ObjectWorkspace.tsx` table had no row
selection at all before this - its only checkboxes were `ColumnEditor`'s
column-visibility toggles.

**`POST /records/:objectTypeName/bulk`** (`recordsRoutes.ts`): a single
discriminated-union endpoint rather than one route per action -
`{action: "update", recordIds, properties}` |
`{action: "delete", recordIds}` |
`{action: "add_to_list" | "remove_from_list", recordIds, listId}` |
`{action: "enroll_in_sequence", recordIds, sequenceId}` (`recordIds` capped
at 500). Each id is processed independently in a loop, calling the exact
same single-record service function the existing single-record routes
already use (`updateRecord`/`deleteRecord`/`addToStaticList`/
`removeFromStaticList`/`enrollRecord`) - so a batch gets identical
validation, authorization, and audit trail to doing each one by hand, and
a bad row's error doesn't roll back the rest (`TenantDb` has no
`$transaction` anyway, and partial success is also the better UX for a
500-row batch). Returns `{results: {recordId, ok, error?}[]}` so the UI
can report "N succeeded, M failed" rather than an opaque all-or-nothing
failure. `update`/`delete` carry the same `requireObjectAction`/
`assertFieldsEditable` guard as their single-record routes; the other
three actions defer entirely to their own single-record service
functions' existing authorization (just `requireSession`), for parity
with those functions' existing single-record routes.

**UI** (`ObjectWorkspace.tsx`): a checkbox column (header checkbox selects
every currently-loaded row; per-row checkboxes stop click propagation so
checking a box doesn't also navigate into the record). Once any row is
selected, a `BulkActionBar` appears above the table with an action
`<select>` and that action's inline inputs (a property picker + value
input for "update"; a STATIC-list picker for the two list actions; a
sequence picker, filtered to sequences whose `objectType` matches the
current object type, for enrollment). Selection resets whenever the
object type or active view changes, since the two "same rows" conditions
no longer hold.

## Workflow date-based/recurring triggers (added 2026-12-12)

HubSpot's workflow trigger picker includes "a date property is X days
before/on/after" - heavily used for renewal/anniversary/follow-up
reminders. Every other trigger in `workflowEngine.ts`
(`record_created`/`property_changed`/`list_membership_changed`/the
Events-tab triggers) fires synchronously from a mutation; this is the
first trigger with no mutation to hang off of at all, so it needed its
own background poller rather than a new `evaluateTriggers` call site.

**`triggerConfig`**: `{propertyName, offsetDays}` - `offsetDays` is
negative for "before," positive for "after," `0` for "on the day."
`propertyName` must name a `DATE`/`DATETIME` property on the workflow's
`triggerObjectType`. No new Prisma model - `WorkflowDefinition.triggerEvent`
is a plain `String`, so `"date_reached"` is just a new value alongside
the existing ones in `TriggerEvent` (`workflowEngine.ts`).

**`dateTriggerProcessor.ts`**: an hourly poller (`apps/api/src/index.ts`,
`DATE_TRIGGER_POLL_INTERVAL_MS`) - hourly rather than minute-granularity
like the other pollers, since a date trigger only cares about calendar
days, not exact times. For every active `date_reached` workflow, scans
every record of its `triggerObjectType`, computes `targetDate +
offsetDays` from the configured property, and fires any record where
that equals today (UTC day boundary). Calls `executeActionsFrom`/
`recordWorkflowRun` directly (same as `workflowDelayProcessor.ts`'s
resumer) rather than going through `evaluateTriggers`' own workflow
lookup, since that would re-scan every matching workflow on every
iteration of a loop that's already iterating one workflow at a time.

**Dedup**: a day-granularity match stays true for the whole day, so an
hourly poller would otherwise re-fire up to 24 times for the same
anniversary. `allowReenrollment: false` keeps the existing "only once,
ever" check (`workflowRun` exists for this `workflowId`/`recordId` at
all); the new case is `allowReenrollment: true` (the default), which
instead checks for a `workflowRun` with `startedAt` on or after today's
UTC midnight - exactly one run per record per workflow per day, while
still firing again on a later year's recurrence once "today" has moved
on.

**UI**: `NewWorkflow.tsx`'s trigger-type picker gained "A date property
is reached," with its own step-2 inputs (date-property `<select>`
filtered to `DATE`/`DATETIME` fields, plus a day-count input + before/
on/after `<select>`) in place of the generic property picker.
`WorkflowBuilder.tsx`'s trigger-node summary renders the same
`{propertyName, offsetDays}` config back as "N day(s) before/after/on
the day of `<property>`."

## Conversations inbox routing/assignment rules (added 2026-12-12)

HubSpot's shared conversations inbox auto-routes a brand-new conversation
to a rep via round-robin/availability rules, rather than leaving it
unassigned for someone to manually claim. Nova's `assignedToUserId` was
previously only ever set by a human via `PATCH /conversations/:id` -
there was no auto-routing at all.

**`ConversationRoutingRule`** (new model, small migration) - one row per
tenant (`@@unique([tenantId])`), MVP scope: a single shared inbox, no
per-queue routing yet (unlike Tickets' pipeline-scoped
`TicketAssignmentRule`s). `{isActive, teamId?, userIds[], strategy,
lastAssignedIndex?}` - the exact same three strategies as the
`rotate_owner` workflow action (`round_robin`/`random`/`load_balanced`),
reusing that distribution logic rather than inventing a second scheme.
`round_robin`'s position persists on the rule row itself (no workflow
action involved here to hold it).

**`conversationRoutingService.ts`**: `pickRoutedAssignee(db, tenantId)`
returns a candidate id or `null` (no active rule, or an empty candidate
pool - unlike `rotate_owner`'s required `fallbackUserId`, a conversation
just stays unassigned, since that's already this app's normal starting
state and needs no fallback to be sane). `load_balanced` counts each
candidate's all-time assigned-conversation count, same "tenant-wide load,
not just this batch" reasoning as `rotate_owner`'s own `load_balanced`.

**Wired into `conversationsService.ts`** at both points a conversation
can be born - `findOrCreateConversation` (chat widget, only on its
`created`-not-`existing` branch - a resumed conversation is never
re-routed) and `findOrCreateEmailConversation` (inbound email) - via a
shared `applyRoutingRule` helper. The assignee gets the same
`conversation_assigned` notification a manual assignment already sends
(`notifyConversationAssigned`, extracted out of `updateConversation` so
both call sites share it instead of duplicating the notification body).

**UI**: `Conversations.tsx` gained a collapsible "Set up auto-assignment"
panel (same pattern as the existing "Connect an inbox" panel) - a
strategy picker, then either a team picker or a checklist of specific
people. `PUT /conversation-routing-rule` upserts the tenant's one rule;
`GET` reads it back.

## @mentions in notes (added 2026-12-12)

Fourth item from the third HubSpot-gap audit. HubSpot lets you `@Name` a
teammate in a note to notify them directly, rather than relying on them
to stumble across it or being added as a record collaborator. Nova's
notes (`logEngagement`'s `"note"` branch) had no parsing of the body at
all.

There's no rich-text editor or mention-autocomplete widget in this
codebase, so there's no structured mention token to parse - matching is
done against plain text instead. `extractMentionedUserIds` (in
`notificationsService.ts`) builds a per-tenant-user regex
(`` @EscapedFullName\b ``, case-insensitive) and tests the note body
against every user, sorted longest-name-first so a multi-word match
(`@Jane Doe`) isn't stolen by a shorter coincidental one (`@Jane`). This
is `O(numUsers)` fixed-string regex tests, not a single alternation, so
there's no ReDoS concern.

`notifyMentionedUsers(db, {tenantId, objectType, recordId, body, actorId})`
resolves the mentioned ids, drops the author's own id (consistent with
every other self-exclusion check in this codebase -
`notifyUserPropertyAssignments`, `updateConversation`'s assignment
check), and fires the existing best-effort notification path
(`note_mention` type, linking back to the record) - same
`.catch(() => {})` posture as every other notification call site: a
notification is a side effect of the real write, never allowed to fail
it. No new model - reuses `Note` and `Notification` as-is.

Wired into `engagementsService.ts`'s `logEngagement` right after the
`Note` row is created. `EngagementComposer.tsx`'s note textarea gained a
placeholder/hint (`type @Full Name to notify a teammate`) since there's
no autocomplete to discover the syntax otherwise.

## Recycle bin / restore deleted records (added 2026-12-12)

First item from a fourth fresh HubSpot-gap audit. HubSpot keeps a
deleted record in a Recycle Bin for ~90 days with one-click restore,
rather than destroying it outright. `deleteRecord` previously did a real
`db.crmRecord.delete()` - confirmed via the original comment it replaced
("no route, no service function" before it existed) - there was never an
undo path.

**`CrmRecord.deletedAt`** (new nullable column, small migration) - null
(the default) means live, same as every existing record; a timestamp
means "moved to the recycle bin at this time." The row is deliberately
NOT hard-deleted when trashed - associations and audit history stay
intact, and a restore is just clearing this field back to `null`.

**`deleteRecord`** now sets `deletedAt` instead of deleting the row.
**`restoreRecord`** clears it (requires the record currently have
`deletedAt` set - can't "restore" something that was never trashed).
**`purgeRecord`** ("Delete forever") does the real `db.crmRecord.delete()`
- only reachable from the bin itself (requires `deletedAt` already set),
so a record can never be hard-deleted in one step from the normal record
view. **`listDeletedRecords`** is the bin's own listing - the one place
that deliberately reads `deletedAt: { not: null }` instead of excluding
it.

**Exclusion boundary** - same documented-boundary pattern as
`visibleTeamId` above: `listRecords`/`getRecord` (the main record views),
global search (`searchService.ts`), and dedup duplicate-matching
(`dedupService.ts`'s `findPotentialDuplicates`) all exclude trashed
records, since those are the primary user-facing read paths where seeing
a just-deleted record would be a real bug. Reports/rollups/dynamic
lists/workflow triggers are NOT filtered - they stay tenant-wide, same
boundary already documented for team visibility, for the same reason
(not every internal query path is worth touching for an opt-in edge
case).

**Background purge** (`recycleBinProcessor.ts`) - a new daily poller
(`RECYCLE_BIN_PURGE_INTERVAL_MS`, see `apps/api/src/index.ts`), same
single-instance interval pattern as every other background processor in
this app. `RECYCLE_BIN_RETENTION_DAYS = 90` matches HubSpot's real
retention window. A bulk `deleteMany`, not a loop over `purgeRecord` -
this is an automatic retention sweep, not a user action, so it
deliberately skips writing a per-record audit entry (the original
`record.delete` audit entry already explains where the record went).

**UI**: a small `DeletedRecordsPanel` per object type (not the full
`ObjectList` table - the bin is a short-lived "undo a mistake" view, not
something anyone filters/sorts at length), toggled via a "Recently
deleted" button, with Restore and "Delete forever" per row.

## Quote line-item discounts & tax (added 2026-12-12)

Second item from the fourth HubSpot-gap audit. `quote_line_item`'s total
only ever computed `quantity * unit_price` - real CPQ tools let a rep
apply a per-line discount (as a % of the subtotal, or a flat amount) and
a tax rate before the quote's grand total is struck.

No new Prisma model - three new optional properties on the existing
`quote_line_item` object type (`discount_type` ENUM `percent`/`amount`,
`discount_value`, `tax_rate`), picked up by every existing tenant through
the already-existing `backfillObjectTypesForTenant` boot-time sweep (see
`backfillObjectTypes.ts`) - the same mechanism that's handled every prior
new-property-on-an-existing-type addition in this app, so no migration
or manual backfill script was needed here either.

`quotesService.ts`'s new `computeLineTotal` applies the discount BEFORE
the tax, same order real CPQ tools use: `subtotal = quantity * unitPrice`,
discount is either `discountValue` (flat) or `subtotal * discountValue/100`
(percent, the default when a `discountValue` is given with no explicit
`discountType`), the discounted subtotal is clamped to a minimum of 0 (a
flat discount larger than the subtotal can't make a line negative), then
tax is `discounted * taxRate/100` added back on top. `addLineItem` builds
its properties object conditionally (omitting `discount_type`/
`discount_value`/`tax_rate` entirely when unused) rather than writing
explicit `undefined` values - Prisma's `Json` field rejects an object
containing one, same convention `setQuoteStatus` already uses for its
conditional signature fields.

Line items still have no separate "edit" path, same as before this
feature (`quantity`/`unit_price` were never editable in place either) -
changing a line item's discount/tax means removing and re-adding it,
consistent with the existing add/remove-only flow in `Quotes.tsx`. Both
the internal `Quotes.tsx` table and the public `quotePageRenderer.ts`
page show a Discount/Tax column per line, rendered as "-" when unused.

## Granular email subscription types / preference center (added 2026-12-12)

Third item from the fourth HubSpot-gap audit. `EmailSuppression` was a
single global per-tenant-per-email opt-out (unsubscribe from everything,
or nothing) - real HubSpot lets a contact opt out of one category (e.g.
"Promotions") while staying subscribed to another (e.g. "Product
updates"), via a self-service preference center.

Two new models: `SubscriptionType` (a named category a tenant defines -
`name` + a derived `key` slug, `@@unique([tenantId, key])`) and
`SubscriptionTypeOptOut` (one row per `(subscriptionTypeId, email)` that
has opted OUT of that specific category - absence of a row means
subscribed, the same opt-out-not-opt-in model `EmailSuppression` already
uses). `EmailBlast` gained a nullable `subscriptionTypeId` FK
(`onDelete: SetNull`) so a blast can optionally be tagged with a
category.

This is a FINER-grained layer on top of the existing global
`EmailSuppression` check, not a replacement for it: `emailSender.ts`'s
`sendEmail` now takes an optional `subscriptionTypeId` and, for a
"marketing" send, checks `SubscriptionTypeOptOut` for that specific type
IN ADDITION TO the pre-existing global suppression check - either one
being true logs `status: "suppressed"` and skips the send, same as
before. A send with no `subscriptionTypeId` behaves exactly as it did
before this feature (only the global check applies).

The public preference-center page (`publicPreferencesRoutes.ts`, routed
at `/public/preferences?token=...`) reuses the EXACT SAME signed
capability token as the existing global unsubscribe link
(`lib/unsubscribeToken.ts`'s `createUnsubscribeToken`/
`verifyUnsubscribeToken`) rather than inventing a second token type - it
already proves tenant+email ownership. GET renders one checkbox per
subscription type the tenant has (checked = still subscribed) plus an
always-available "unsubscribe from everything" link to the existing
page; POST diffs the submitted checked set against the FULL type list
(not just what changed), so a type added after the page was last loaded
defaults to "still subscribed" rather than being silently opted out by
an unrelated save, and un-checking every box on this page only opts out
of each known type - it deliberately does NOT trigger a global
`EmailSuppression` unsubscribe (that still requires the separate,
explicit link). Every marketing send's footer now has a "Manage
preferences" link alongside the existing "Unsubscribe from all" link,
regardless of whether that particular send is tagged with a
`subscriptionTypeId`, since the page lists every type the tenant has, not
just the one (if any) the sending blast belongs to.

A plain HTML `<form method="POST">` (no JS, works embedded or with
scripts disabled) with several same-named `type` checkboxes needed its
own `application/x-www-form-urlencoded` content-type parser
(`publicPreferencesRoutes.ts` registers one scoped to its own module,
same pattern as `publicLeadFormRoutes.ts`) - but unlike that route's
`Object.fromEntries(new URLSearchParams(...))`, which silently keeps
only the LAST value for a repeated key, this one collects every value
per key via `URLSearchParams.getAll` so multiple checked boxes aren't
collapsed down to one.

Tenant-side: a simple "Email subscription types" section in Settings ->
Email (create/list/delete), and a picker in the email-blast creation form
to tag a new blast with one (optional, defaults to no category).

## Real-time duplicate warning at record creation (added 2026-12-12)

Fourth and final item from the fourth HubSpot-gap audit.
`findPotentialDuplicates` (`dedupService.ts`) was always pull-based - a
manual, whole-tenant "scan for duplicates" button on the Data Quality
page. Nothing surfaced a warning at the moment a user was actually
creating or editing a record with a colliding value - the only feedback
was either nothing (for a non-`isUnique` property) or a hard
`UniqueConstraintError` thrown on save (for an `isUnique` one, and only
once the form was submitted).

New `checkDuplicateValue(db, {tenantId, objectTypeName, propertyName,
value, excludeRecordId?})` - the synchronous, single-value counterpart to
`findPotentialDuplicates`, same trimmed/lowercased normalization, same
"empty values are never duplicates of each other" rule. Returns every
OTHER live record whose value for that property matches;
`excludeRecordId` (the record being edited) keeps a record from ever
flagging itself. New `GET /records/:objectTypeName/duplicate-check`
route.

Web: a new `DuplicateWarning` component in `propertyFields.tsx`, wired
into both `ObjectWorkspace.tsx`'s create-record form and its `RecordDetail`
edit form, next to every `isUnique` property's input (the same "meaningful
dedup signal" convention `DataQuality.tsx`'s auto-scan already uses).
Debounced 500ms after the user stops typing; a failed check never blocks
typing or saving - it just shows nothing. Renders a non-blocking inline
banner ("Possible duplicate - Email already used by Jane Doe") linking to
the matching record(s) in a new tab, rather than a modal or a blocking
validation error - the save can still go through if the user decides it's
a genuinely different record, or they can navigate to Data Quality's merge
tool afterward.

## Exclude list support for email blasts (added 2026-12-12)

First item from a fifth HubSpot-gap audit. `EmailBlast` had only a single
`listId` audience field - no way to send to one list while excluding
members of another (e.g. send to "Newsletter" but exclude "Already
converted"), a common real-world marketing-email need.

New nullable `EmailBlast.excludeListId` FK to `List` (small migration -
Prisma requires named relations, `"EmailBlastAudienceList"` and
`"EmailBlastExcludeList"`, since `EmailBlast` now has two separate FKs to
the same `List` model). `createEmailBlast` validates the exclude list
exists for the tenant, same as it already does for the audience list and
subscription type.

New `resolveBlastRecipients` in `emailBlastsService.ts`, shared by
`sendEmailBlast`/`sendEmailBlastTest`/`finalizeEmailBlastTest` (replacing
their three separate direct `getListRecords` calls) - resolves the
audience list's current membership, then drops any record that's ALSO a
member of the exclude list (if one is set), matched by record id. A
STATIC or DYNAMIC list works as either the audience or the exclude list
(both are already supported, generically, by `getListRecords`) - sending
to a dynamic "all contacts" list while excluding a static "do not
contact" list works exactly the same way as any other combination.

Web: an optional "Exclude: [list name]" dropdown next to the existing
audience-list picker in the blast composer, and the blast list table
shows "(excl. [name])" next to the audience list name when one is set.

## Required properties per pipeline stage (stage-gating) (added 2026-12-14)

Second item from the fifth HubSpot-gap audit. `moveRecordToStage` did a bare
property update with zero validation - any deal could move into "Closed
Won" with no amount set, no close date, nothing. HubSpot's own pipeline
stage-gating blocks a stage move until specific properties are filled in.

New nullable `PipelineStage.requiredProperties: Json?` (a `string[]` of
property names, null/empty = no gating, unchanged prior behavior).
`moveRecordToStage` checks every required property is non-empty on the
record - using the exact same "empty" definition (`undefined`/`null`/
`""`/empty array) `recordsService.ts`'s own `isRequired` validation already
uses - and throws `StageRequiredPropertiesError` (mapped to a 400) with the
missing properties' labels if anything is missing. The move does not
happen; the record is left exactly as it was.

The check merges the record's CURRENT properties with an optional new
`properties` param on the same `moveRecordToStage` call, so a UI can
collect the missing fields and submit them together with the stage move
in one request - matching how HubSpot's own stage-gating modal works -
instead of forcing a separate edit-then-retry round trip.

New `updateStageRequiredProperties` lets an existing stage's gate be set
or cleared after creation (the only mutable field on a stage today -
name/order/probability/isClosedWon/isClosedLost have no update path
either, unchanged scope). Routed via `PATCH
/pipeline-stages/:stageId/required-properties`.

Web: `PipelineBoard.tsx`'s stage column header gained a "⚙" toggle that
opens a checkbox multi-select of the deal object type's own properties
(since a gate can only reference fields that already exist on the
record) and saves via `updateStageRequiredProperties`. A blocked drag-and-
drop move surfaces `StageRequiredPropertiesError`'s message through the
board's existing inline `error` state - no separate error-handling path
needed, since `request()`'s thrown `Error` already carries the server's
message.

## Stage-entry restriction for pipelines (added 2026-12-15)

Phase 1 (Core CRM), Part 2 (Pipelines & Deal Management) of the phased
upgrade roadmap. A real HubSpot community request - "let me choose what
stage a Deal can be created into" (e.g. forbid creating a deal directly
into "Negotiation" or "Closed Won", so every deal is forced through the
earlier stages first) - that HubSpot itself still doesn't offer natively.

New `PipelineStage.isCreateStage: Boolean @default(true)` (unrestricted
for every existing/new stage, same as before this field existed). New
`updateStageIsCreateStage` setter, routed via `PATCH
/pipeline-stages/:stageId/is-create-stage` - same narrow single-field
shape as `updateStageRequiredProperties` above.

New `assertStageAllowsCreate`, called from `recordsRoutes.ts`'s `POST
/records/:objectTypeName` right before `createRecord`, but only when the
payload sets a `stage_id` (a no-op for the common case: most object
types have no pipeline, and most creates don't set `stage_id` at all).
Throws `StageNotAllowedForCreateError` (mapped to a 400) when the target
stage has `isCreateStage: false` - the same "dedicated route enforces the
guard, generic create path stays open" split the stage-gating check above
already uses. The restriction only applies to direct creation -
`moveRecordToStage` is unaffected, so a record can still move into a
create-restricted stage normally.

Web: `PipelineBoard.tsx`'s existing stage-settings editor (the same "⚙"
panel as the required-properties checkboxes) gained a "Deals can be
created directly into this stage" checkbox, saved alongside the required-
properties list in one Save click.

## Line items directly on Deals (added 2026-12-14)

Third item from the fifth HubSpot-gap audit. `addLineItem`
(`quotesService.ts`) was hardcoded to require an existing `quoteId` - a
rep couldn't attach a `quote_line_item` to a Deal without first creating
a Quote, even though real HubSpot lets a rep add products straight onto a
Deal. No new Prisma model needed - built entirely on the existing
`quote_line_item` object type + `Association`, same as Quotes/CPQ itself.

`addLineItem`/`removeLineItem` now take either `quoteId` or `dealId`
(never both, never neither - a `ValidationError` otherwise). A deal-owned
line item resolves catalog pricing against the tenant's default price
book (a deal has no `price_book_id` override the way a quote does).
Recalculating the owner's total writes `total_amount` for a quote,
`amount` for a deal - matching real HubSpot, where a deal's amount
becomes driven by its line items once any exist. New `getDealLineItems`
mirrors `getQuoteWithLineItems` for the deal case. New `GET`/`POST`/
`DELETE /deals/:dealId/line-items(/:lineItemId)` routes
(`dealLineItemsRoutes.ts`), registered alongside the existing deal-splits
routes.

Fixed in the same change: `getLineItems` didn't filter out soft-deleted
line items (recycle bin, see `recordsService.ts`'s `deleteRecord`) - its
Association row survives a soft delete, so a "removed" line item kept
counting toward the owner's recalculated total/amount. This was a
pre-existing, untested bug in the quote path too (no prior test exercised
`removeLineItem` with items remaining), caught here by a new deal
line-item-removal test; fixed by filtering out `deletedAt !== null`
records before summing.

Web: `DealLineItems.tsx` - a card on the deal detail page, mounted
unconditionally (self-hides for every object type but "deal") right
above `DealSplits.tsx`, same catalog-pick/discount/tax form as
`Quotes.tsx`'s line-item editor, pointed at `/deals/:dealId/line-items`
instead of `/quotes/:quoteId/line-items`.

## Calls-to-action (CTA) tool (added 2026-12-14)

Fourth item from the fifth HubSpot-gap audit. No standalone, reusable,
trackable CTA object existed - only the on-page A/B-testing feature's
hardcoded conversion button, which isn't reusable across pages. Built
with the same embeddable-iframe + view/click-tracking shape as Lead
Forms (`leadFormsService.ts`), two new small Prisma models:

- `CallToAction` - `name`, `buttonText`, `targetUrl`, `createdBy`.
  `createCta` rejects a non-http(s) `targetUrl` at creation time via
  `lib/html.ts`'s existing `safeUrl` (no new URL-validation code).
- `CtaEvent` - one row per view/click, `isClick: Boolean` playing the
  same role `LeadFormView.isConversion` does; `getCtaAnalytics` is
  live-computed, same as `getFormAnalytics`.

Both get RLS via `packages/db/sql/enable-rls.sql`'s existing table-array
loop (no join-based policy needed - both carry a direct `tenantId`).

Public flow (`publicCtaRoutes.ts`): `GET /public/cta/:tenantSlug/:ctaId`
renders a plain `<a>` button (`ctaRenderer.ts`, iframe-embeddable, no JS
needed) and records a view; the button's href is
`/public/cta/:tenantSlug/:ctaId/click`, NOT `targetUrl` directly - that
route records a click, re-checks `safeUrl` defensively (a redirect route
is exactly the kind of place a stored value should never be trusted
blind), and then 302-redirects to the real destination. This two-hop
path is the only way clicks get measured at all. Rate-limited
(60/minute) like every other unauthenticated write-capable route.

Deliberately NOT wired into the generic campaign-asset-attribution
system (`campaignAssetsService.ts`, which EmailBlast/LandingPage/
BlogPost/LeadForm/SocialPost all plug into) in this first pass - adding a
6th asset type there was out of scope for the audit item this closes.

Web: `CallsToAction.tsx`, patterned directly on `Forms.tsx` - a
create-form, a list of CTAs each showing live view/click analytics and
an embed snippet, and a delete button. Routed at `/ctas`, nav entry under
the "Marketing" group next to "Forms" in `navGroups.ts`.

## Pop-up/slide-in lead-capture forms with display rules (added 2026-12-14)

Fifth and final item from the fifth HubSpot-gap audit. `LeadForm` only
supported a static `<iframe>` embed (now `displayType: "inline"`, the
unchanged default/prior behavior) - no way to show a form as a pop-up,
slide-in, or banner, or to gate it behind a trigger (time delay, scroll
%, exit intent) the way HubSpot's own pop-up forms do. No new Prisma
model - two new columns on the existing `LeadForm`:

- `displayType: String @default("inline")` - `"inline" | "popup" |
  "slide_in" | "banner"`.
- `triggerConfig: Json?` - only meaningful when `displayType !==
  "inline"`; null means "show immediately". Shape is one of
  `{ trigger: "time_delay", delaySeconds }`, `{ trigger:
  "scroll_percent", percent }`, or `{ trigger: "exit_intent" }`, shared
  as a `LeadFormTriggerConfig` type between `leadFormsService.ts` (runtime
  validation) and `leadFormsRoutes.ts` (a matching zod union).

`createLeadForm` validates both fields; new `updateLeadFormDisplay` edits
them on an existing form (the only mutable fields on a `LeadForm` today,
same scope-boundary reasoning as `pipelinesService.ts`'s
`updateStageRequiredProperties`) - routed via `PATCH
/lead-forms/:id/display`.

New public widget: `GET /public/forms/:tenantSlug/:formId/widget.js`
(`publicLeadFormRoutes.ts`) 404s for an `"inline"` form (the plain
`<iframe>` snippet already covers that case) and otherwise serves a
self-contained script (`lib/popupFormScript.ts`, same "served as a real
.js file, every browser API call defensively wrapped" posture as
`lib/trackingScript.ts`, since this also runs on a tenant's own external
site). The script waits for the configured trigger, then builds the
pop-up/slide-in/banner chrome (overlay + centered box / bottom-corner box
/ bottom bar, each with a close button) and injects the form's existing
plain `<iframe>` endpoint inside it - the trigger/display logic is new,
the form-serving endpoint itself is unchanged. A visitor who closes it
gets a `localStorage` flag so it doesn't reappear on later page loads in
that browser. Reads `window.nova.visitorId` (set by `trackingScript.ts`
if that script is also on the page) to stamp the iframe's `visitorToken`
query param, rather than duplicating that script's own visitor-id logic.

Web: `Forms.tsx` gained a shared `DisplayRulesFields` control (display
type + trigger type/value), used both in "New form" and in a per-form
inline "Display: ... [Change]" editor that calls
`updateLeadFormDisplay`. The embed section switches between the iframe
snippet (inline) and a `<script src="...widget.js">` snippet (everything
else).

## Workflow performance/enrollment analytics (added 2026-12-14)

First item from a sixth fresh HubSpot-gap audit. The run-by-run history
(`listWorkflowRuns`/`getWorkflowRun`, see "Workflow execution
transparency" above) already had everything needed for an aggregate
"Performance" view - it just had no aggregate endpoint. No new Prisma
model: new `getWorkflowRunStats(db, {tenantId, workflowId})`
(`workflowRunsService.ts`) does a `db.workflowRun.groupBy({by:
["status"]})` count over the existing `WorkflowRun` rows (counts in the
database rather than pulling every run into Node, since a busy workflow's
run count can be in the thousands) and derives:

- `totalEnrolled` - every run ever created for this workflow, terminal or
  still `WAITING`.
- `currentlyActive` - `WAITING` count.
- `succeeded` / `failed` - `SUCCESS`, and `FAILED` + `PARTIAL_FAILURE`
  combined.
- `goalMet` / `goalMetRate` - `GOAL_MET` count, as a fraction of
  `totalEnrolled` (not just finished runs - matches how HubSpot frames
  "goal met" as a fraction of everyone enrolled, ever).
- `byStatus` - the raw per-status counts, for anything the UI wants to
  break out itself.

Routed as `GET /workflows/:id/stats` (`workflowsRoutes.ts`). Web: a new
`WorkflowStats` component (`WorkflowBuilder.tsx`) renders a single
summary line above the existing `WorkflowHistory` run table on the
workflow's "History" tab - hidden entirely until the workflow has at
least one run.

## Scheduled report/dashboard email digest (added 2026-12-14)

Second item from a sixth fresh HubSpot-gap audit - "subscribe to this
dashboard" as a recurring email snapshot. No new Prisma model: three new
nullable columns on the existing `Dashboard`:

- `digestFrequency: String?` - `"daily" | "weekly" | null`; null (the
  default) means off, unchanged prior behavior.
- `digestRecipientUserIds: String[]` - Nova users (not raw email
  addresses), same "pick from the tenant's own users" convention as
  `ConversationRoutingRule.userIds`.
- `lastDigestSentAt: DateTime?` - when the digest last actually sent;
  drives the due-check below.

`setDashboardDigest` (`dashboardsService.ts`) replaces the whole digest
config at once (same "send everything you want kept" convention as
`setDashboardTiles`) - rejects a `frequency` with zero recipients, and
rejects any recipient who isn't a user in this tenant. Setting
`frequency: null` also clears `digestRecipientUserIds` back to `[]`.
Routed as `PATCH /dashboards/:id/digest`.

New hourly poller (`dashboardDigestProcessor.ts`, registered in
`index.ts` alongside the other single-instance pollers - no job queue
yet, see `docs/ROADMAP.md`) - same per-tenant iteration shape as
`processAllDueScheduledBlogPosts`/`processAllDueDateTriggers`. A digest
is due when `lastDigestSentAt` is null or older than its frequency's
interval (24h / 7d). Due dashboards get their live `getDashboardResult`
rendered into a plain-text summary (top 5 rows per tile) and emailed via
the existing `sendEmail(..., category: "transactional")` to each
recipient's address - transactional, not marketing, since this is an
internal team notification, not a subscriber send (no suppression check,
no unsubscribe footer). One recipient's send failing doesn't block the
rest, same `try/catch`-per-recipient posture as `sendEmailBlast`.

Web: a `DashboardDigestEditor` (`Dashboards.tsx`), same collapsed-line-
until-edited shape as `Forms.tsx`'s `FormDisplayEditor` - a frequency
`<select>` plus a recipient checkbox list drawn from `listUsers()`.

## Sign in/up with Google (added 2026-12-14)

An ad-hoc user request, not a HubSpot-gap audit item - adds "Sign in with
Google"/"Sign up with Google" buttons next to the existing password
form. A separate Google Cloud OAuth client from the Calendar mini-app's
(`GOOGLE_AUTH_CLIENT_ID`/`SECRET`, different scopes/redirect URI) - see
`.env.example`.

`User.passwordHash` is now `String?` - null means "this account only
ever signed in via Google, it has no password". `verifyPassword` returns
`false` immediately for a null hash instead of throwing; `changeOwnPassword`
(`usersService.ts`) skips the current-password check entirely when the
stored hash is null, letting a Google-only user set their first password
without a misleading "incorrect password" error.

Flow, built on Google's OAuth2 Authorization Code grant with identity
verified via Google's own `tokeninfo` endpoint (`lib/googleAuthClient.ts`,
same "trust the provider's official endpoint" posture as
`googleCalendarClient.ts`):

- `GET /auth/google/start?intent=login|signup` - a plain `<a href>`
  navigation (not a fetch), 302s straight to Google with a signed,
  short-lived `state` carrying the intent (`createGoogleAuthState`,
  `lib/auth.ts`).
- `GET /auth/google/callback` - verifies `state`, exchanges the code for
  a verified `{email, name}`, then resolves the account via the same
  `lookup_user_by_email` SQL function `/auth/login` already uses (oldest
  tenant wins on an email shared across tenants - an existing
  simplification, not new here). Found -> signs a session and redirects
  to the web app with `?token=`. Not found + `intent=login` -> redirects
  with `?error=no_account`. Not found + `intent=signup` -> Google never
  provides a company name, so a Nova tenant can't be created yet; issues
  a signed 15-minute "pending signup" token instead and redirects to
  `/auth/google/continue?pendingToken=...`.
- `POST /auth/google/complete-signup` - takes the pending token plus a
  company name, re-checks for a race, then creates the tenant/owner via
  the same `createTenantWithOwner` helper `/auth/signup` uses (shared
  code, extracted this change), with `passwordHash: null`.

All three routes are unauthenticated and listed in `plugins/auth.ts`'s
`PUBLIC_ROUTES`, same as `/auth/login`/`/auth/signup`. Not configured
(no real Google credentials) fails loudly but cleanly - every failure
path redirects to `/auth/google/continue?error=google_auth_failed`
rather than a bare 500, same "scaffolded to the credential boundary"
convention as every other OAuth integration (ad platforms, QuickBooks).

Web: `/auth/google/continue` is a new pre-auth-reachable path handled in
`App.tsx` the same way as `/accept-invite` - plain `window.location`
inspection before `BrowserRouter` mounts. `GoogleAuthContinue.tsx` reads
`token`/`pendingToken`/`error` from the query string: a `token` logs the
user in immediately; a `pendingToken` shows a one-field "company name"
form that completes the signup; an `error` shows a plain message with a
link back to the login form.

## Quote/CPQ approval process (added 2026-12-14)

Third item from the sixth HubSpot-gap audit - HubSpot's real "quote
approvals": before sending a quote, a rep can route it to a manager for
sign-off instead of sending it straight away. No new Prisma model - built
entirely on the existing generic `quote` object type (`seedDefaults.ts`):

- `status`'s ENUM choices gain three new values -
  `pending_approval`/`approved`/`rejected`, alongside the existing
  `draft`/`sent`/`accepted`/`declined`. A quote only ever enters these
  three via the new service functions below, never free-form.
- `approver_id: USER` - same `fieldType: "USER"` convention as every
  other "assignee" property (`owner_id`, `assigned_to_user_id`, ...).
  Setting it fires the existing generic `notifyUserPropertyAssignments`
  hook for free - the approver gets notified with no new notification
  plumbing.
- `approval_note: TEXT` - the reason shown to the rep when rejected.

Three new functions in `quotesService.ts`:

- `requestQuoteApproval` - only a `draft` or previously `rejected` quote
  can (re)enter the queue; validates the approver is a user in this
  tenant; sets `status: "pending_approval"` and `approver_id`, clearing
  any stale `approval_note` from a prior round.
- `approveQuote` / `rejectQuote` - both require `status ===
  "pending_approval"`, and both are gated to only the quote's assigned
  approver, or an owner/admin - same owner/admin-bypass tier
  (`lib/roles.ts`) used by every other capability check in this app,
  reused here rather than inventing a new one, since there's no
  permission-set capability granular enough for "approve this one quote"
  and real HubSpot's own feature works the same way (the named approver,
  or an account admin, can act on it). A mismatch throws the existing
  `ForbiddenError` (already mapped to 403 app-wide).

Routed as `POST /quotes/:id/request-approval`, `POST /quotes/:id/approve`,
`POST /quotes/:id/reject`. Same "dedicated route enforces the guard, the
generic property-update path stays open" posture as stage-gating
(`moveRecordToStage`) - this doesn't lock down `PATCH` on a quote's raw
`status` property, consistent with the rest of this app's permission
model (an edit-capable user can already set `status` directly, e.g. to
record a verbal/offline agreement - see `setQuoteStatus`'s own doc
comment).

Web: a new `QuoteApproval` component (`Quotes.tsx`) above the line-item
table - a "Request approval from..." picker on `draft`/`rejected`, an
"Approve"/"Reject" pair (shown only to the assigned approver or an
owner/admin) on `pending_approval`, and the rejection note on `rejected`.

## Bounce/complaint suppression webhook (added 2026-12-18)

Nova's email blast suppression (`EmailSuppression`, checked before every
send) previously only ever filled from the public unsubscribe link - a
hard bounce or spam complaint never auto-suppressed, which is exactly the
gap real HubSpot users complain about (HubSpot's own bounce handling is
widely criticized as opaque: a transient bounce gets treated as a
permanent, account-wide block with no remediation path, and there's no
way to see which list is driving a high bounce rate). This adds two ways
to close that gap without requiring a specific ESP credential:

- **Manual add** - `POST /email-suppressions` (body `{email, reason?}`,
  ungated like the existing `GET`/`DELETE /email-suppressions`, 201
  response) for an address a tenant already knows bounced/complained
  (e.g. seen in their ESP's own dashboard) before any webhook is wired up.
  `suppressionService.ts`'s `suppressEmail` now returns the upserted row
  (was `Promise<void>`) so this route can hand it straight back.
- **Generic inbound webhook** - same "unguessable per-tenant token IS the
  identity" pattern as `inboundEmailToken`
  (`modules/conversations/inboundEmailRoutes.ts`): a new
  `Tenant.emailBounceWebhookToken`, lazily created via
  `ensureEmailBounceWebhookToken` the first time a tenant opens the
  "Bounce & complaint webhook" panel (`Settings.tsx`'s
  `EmailSuppressionsSection`, `GET /email-bounce-webhook`). A tenant
  points their ESP's bounce/complaint webhook (SES/SNS, SendGrid Event
  Webhook, Mailgun, Postmark, etc.) at
  `POST /inbound/email-bounce/:token` (unauthenticated, under the same
  `/inbound/` prefix `plugins/auth.ts` already exempts, rate-limited to
  30/min same as the other generic inbound webhooks) with body
  `{email, event: "bounce" | "complaint"}`. `receiveEmailBounceEvent` maps
  the event to a suppression reason (`"bounced"` / `"complained"`) and
  calls `suppressEmail`. Same "scaffolded, can't be exercised live
  without a real ESP account" caveat as every other inbound integration
  in this app (inbound email, Twilio, Calendar) - the endpoint is fully
  wired and tested, just inert until a tenant has a real provider to
  point at it.

## Per-contact send-time personalization (added 2026-12-18)

Phase 3 ("Marketing Hub (+ CMS)" -> "Email/Blasts") second item, grounded
in a real HubSpot Community/feedback complaint: HubSpot's own send-time
personalization ("Smart Send"/Send Time Optimization) has long sat behind
an Enterprise-tier gate, with no equivalent for lower tiers. This adds an
opt-in `sendTimeOptimized` flag on `createEmailBlast` (mutually exclusive
with the A/B-test path - ignored/forced false whenever `subjectB` is set)
available to every tenant, no tier gating.

When set, `sendEmailBlast` no longer sends immediately - it calls the new
`queueSendTimeOptimizedBlast`, which for each recipient:

- Calls `computeBestSendHourUTC` - scans every past `EmailSendLog` row for
  that address with a non-null `openedAt` (across sequences, other
  blasts, the one-off composer - any send, not just this blast's own
  history) and returns whichever UTC hour-of-day shows up most often, or
  `null` if the address has no open history yet. This is "the hour they
  usually open mail", not literal local time - Nova doesn't collect a
  contact's timezone, so UTC hour-of-day is the honest granularity
  available without guessing one.
- `nextOccurrenceOfHourUTC` (pure, unit-tested) turns that hour into the
  next UTC instant it occurs - today if it hasn't happened yet, tomorrow
  otherwise. A recipient with no history is scheduled for right now
  instead of being held back waiting for data that doesn't exist.
- Writes one new `EmailBlastQueuedSend` row per recipient (subject/body
  rendered against that recipient's own properties up front, same as the
  immediate-send path) and flips the blast to a new `"sending"` status
  (`draft | testing | sending | sent`) with `recipientCount` set to the
  queued count.

`emailBlastQueuedSendProcessor.ts`'s `processAllDueEmailBlastQueuedSends`
is a new 60-second poller (`apps/api/src/index.ts`, same minute-
granularity reasoning as the blog/page schedule pollers) that claims due
rows with the same `FOR UPDATE SKIP LOCKED` pattern as
`blogScheduleProcessor.ts`/`socialPostsService.ts` (see "Background
processor concurrency safety") - a second concurrent poller tick claiming
the same row would otherwise double-send it. Each due row still goes
through the exact same `sendEmail()`/`EmailSendLog` as every other email
path in this app, so suppression/opt-out is checked at actual send time,
not back when the row was queued - an unsubscribe that happens hours
after a blast is "sent" (queued) but before a given recipient's
scheduled hour arrives is still honored. Once a blast's queue has no
`"pending"` rows left, the blast flips to `"sent"` with `sentAt` stamped
to when the queue actually drained, not when "Send now" was clicked.

Web: `EmailBlasts.tsx`'s create form gained a "Send each recipient at
their best time" checkbox (hidden/disabled alongside the A/B-test
checkbox - mutually exclusive), and the blast list shows "(drip-sending
at each recipient's best time)" next to a `"sending"` status row.

## Bounce/complaint-rate health dashboard (added 2026-12-18)

Phase 3 ("Marketing Hub (+ CMS)" -> "Email/Blasts") third and final item,
grounded in a real HubSpot Community complaint: HubSpot only ever
surfaces an account-wide 5%/0.1% hard-bounce/spam-complaint suspension
threshold, with no way to see WHICH list or blast is actually driving a
high rate - a tenant finds out the whole account is at risk with no
breakdown to diagnose it from.

New `getEmailHealthReport` (`reportsService.ts`) reads "unhealthy" the
exact same way the suppression feature itself defines it - no separate
tracked metric: a recipient a blast/list actually sent to (`EmailSendLog`
rows with `status: "sent"`) is "bounced"/"complained" if that address is
now in `EmailSuppression` with that reason (set by the manual-add route
or the bounce webhook - see "Bounce/complaint suppression webhook"
above). A tenant who wires up a real ESP webhook sees this dashboard
update automatically, no further plumbing needed. Returns both a
per-blast breakdown and a per-list roll-up (aggregated across every
blast sent to that list) - `{ blasts: [...], byList: [...] }`, each row
carrying `recipientCount`/`bouncedCount`/`complainedCount`/
`bounceRatePct`/`complaintRatePct`. Routed as `GET /reports/email-health`
(same not-visibility-gated posture as `/reports/communications` - these
are activity logs, not CrmRecords).

**Prerequisite fix**: this only works if `EmailSendLog.blastId` is
actually set. `sendEmailBlastTest`/`finalizeEmailBlastTest` (the A/B
path) already did this, but `sendEmailBlast`'s plain immediate-send loop
- the common, non-A/B case - never did, an existing gap this surfaced
rather than something newly introduced. Fixed alongside this feature
(and the queued-send processor's own `sendEmail()` call, added the day
before for send-time personalization) so a per-blast report has
something to join on for every send path, not just A/B tests. A blast
sent before 2026-12-18 won't have attributed rows - same "no backfill for
history before the field existed" posture as every other added-later
attribution field in this app (`sequenceStepId`, `variant`, etc.).

Web: a new "Email health" section on the Reports page (right after
"Communications"), with "By list" and "By blast" tables.

## Conditional/dependent form fields (added 2026-12-19)

Phase 3 ("Marketing Hub (+ CMS)" -> "Forms & Pages") first item,
grounded in HubSpot's own long-running Community Ideas threads
("Enable multiple layers of dependent fields logic", idc-p/368864;
"Forms: Conditional Logic", idi-p/219065): HubSpot caps conditional
logic at one rule per property and gates the whole feature behind a
Marketing/Content Hub Pro or Enterprise plan.

`LeadForm.fieldRules` (JSONB, nullable) holds an array of
`{ fieldName, showWhen: { property, operator, value? } }` -
`fieldName` is the field a rule shows/hides, `showWhen.property` is
the OTHER field whose answer controls it. Deliberately no per-property
cap and no plan-gating: a trigger property can drive any number of
dependent fields, and a dependent field can itself be a trigger for a
further field, so multi-layer chains fall out for free rather than
needing special-casing - the exact shape the HubSpot threads above ask
for. `operator` is one of `equals` / `not_equals` / `is_not_empty` /
`is_empty` (`FIELD_RULE_OPERATORS` in `leadFormsService.ts`).

`validateFieldRules` (called from `createLeadForm` and the new
`updateLeadFormFieldRules`) rejects: a rule referencing a field not on
the form, a field gating its own visibility, more than one rule per
field (matching HubSpot's cap would be the regression here, so this
check is about "well-formed," not "one rule per property"), a missing
`value` for `equals`/`not_equals`, and any cycle (walked via each
rule's chain of `showWhen.property` back-references).

`evaluateFieldVisibility` resolves a field's visibility by recursively
resolving its trigger's visibility first - a dependent field is
treated as hidden whenever its own trigger is hidden, so hiding the
top of a chain hides everything beneath it. Used in two places that
must agree: `submitLeadForm` (server-side, authoritative - drops a
hidden field's submitted value even if a direct POST tried to set
one, so a visitor can't bypass a hidden required field or write
garbage into a property they were never shown a control for) and a
small vanilla-JS block `formRenderer.ts` injects into the rendered
form HTML (`fieldRulesScript` - a client-side mirror of the exact same
switch statement, since there's no round-trip to the server while a
visitor is filling the form out). Each rendered field is now wrapped
in `<div data-field="name">` so that script has something to toggle
`display: none` on.

Routes: `POST /lead-forms` accepts an optional `fieldRules` array;
`PATCH /lead-forms/:id/field-rules` (mirrors the existing
`PATCH /lead-forms/:id/display` shape) replaces them wholesale -
`fieldRules: null` or `[]` clears every rule back to "every field
always visible." Web: a shared `FieldRulesBuilder` (add/remove
dependent-field/trigger-field/operator/value rows) used by both the
"New form" creation flow and each existing form's "Field rules"
inline editor on the Forms page.

## Honeypot spam protection for lead forms (added 2026-12-19)

Phase 3 ("Marketing Hub (+ CMS)" -> "Forms & Pages") second item,
grounded in HubSpot Community complaints that its form spam/bot
filtering is "super lax" even with the CAPTCHA toggle on, with users
resorting to honeypot fields themselves as a workaround. Free - no
CAPTCHA vendor, no extra click for a real visitor.

`honeypotFieldNameFor(formId)` (`leadFormsService.ts`) derives a
per-form field name (`hp_<sha256(formId).slice(0,12)>`) rather than a
single fixed name like "website" - a bot can't hardcode one honeypot
name across every Nova-hosted form. `formRenderer.ts` renders that
field as a visually-hidden input (`.nova-form-hp`, off-screen via
`position: absolute` rather than `display: none`/`hidden`, since some
bots specifically skip those two) that a real browser never shows or
lets a human fill in, but a bot that blindly fills every input in a
form will.

`publicLeadFormRoutes.ts`'s submit handler recomputes the same field
name and checks it first, before `submitLeadForm` runs: a non-empty
value means a bot, and the submission is silently dropped - the
response looks identical to a real success (same success message, same
status code) so the bot has no signal to learn from and adjust around.
The drop is still recorded as a `LeadFormView` row with the new
`isSpam: true` flag (not a `CrmRecord` - nothing about a bot's fake
values is worth keeping) purely so `getFormAnalytics`'s new
`spamBlockedCount` can show the tenant the protection is actually
doing something, surfaced on the Forms page's per-form analytics line
("N blocked as spam").

## Landing page click tracking (added 2026-12-19)

Phase 3 ("Marketing Hub (+ CMS)" -> "Forms & Pages") third and final
item, grounded in HubSpot's own Community Ideas forum explicitly
requesting click tracking on landing pages, something HubSpot doesn't
offer today (cited: "Track clicks on landing pages," idi-p/618267).

Scoped to "button" blocks (the structured CTA element - not arbitrary
links inside a tenant-authored "html" block, which would be too
fragile to safely rewrite). `pageRenderer.ts`'s `clickTrackingUrl`
routes a button's real href through a new server-side redirect first
(`GET /public/pages/:tenantSlug/:pageId/click?to=<url>` in
`publicPagesRoutes.ts`), the same "record then redirect" shape
`ctaService.ts`'s existing CTA click tracking already uses - records a
`PageView` row with the new `isClick: true`/`clickTarget` fields, then
redirects on to the real destination (re-validated server-side via
`safeUrl`, never trusting the round-tripped query param blind, same
posture as the CTA click route). `renderBlock`'s `pageId` param is
optional and threads through `renderBlocksToHtml`/
`renderBlocksToHtmlWithDynamic`/`renderPageHtml` - omitted by
`blogRenderer.ts` (click tracking is a landing-page-only feature, so a
blog post's button renders its raw href unchanged) and passed by every
landing-page caller (the public render route, the A/B test render
route using the variant's own page id, and the authenticated preview
route, which already promises byte-for-byte WYSIWYG with the public
render). The A/B test's own auto-appended CTA button is deliberately
NOT wrapped a second time - its href is already a server-built
`/convert` redirect that records the A/B conversion itself
(`publicAbTestRoutes.ts`); wrapping it again would just add an extra
hop with no new information.

Click rows share the `PageView` table with ordinary views/conversions
(same model `CtaEvent` already uses for CTA views vs. clicks) but are
a distinct event type - every `getPageAnalytics` query now explicitly
excludes `isClick: true` rows from `totalViews`/`totalConversions`/the
by-day trend, the same fix pattern as the honeypot feature's
`isSpam` exclusion above. New `totalClicks`/`clickThroughRate` plus a
`byClickTarget` breakdown (grouped by destination URL, mirroring
`bySource`'s shape) surfaced on the Pages analytics card.

## Deployment target

Hostinger VPS, via Docker. The stack (Fastify API, Postgres+pgvector, static Vite
build behind nginx) is container-friendly and doesn't depend on any AWS-specific
service, so it isn't locked to a particular host - Hostinger now, anywhere-with-
Docker later. `apps/api/Dockerfile`, `apps/web/Dockerfile`, and
`docker-compose.prod.yml` exist; see `docs/DEPLOY.md` for the runbook. None of it
has been build-verified yet (no Docker in the environment it was written in) -
see `docs/ROADMAP.md`.
