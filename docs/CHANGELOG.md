# Changelog

Dated log of what changed, for sharing with reviewers. Newest first.

## 2026-12-19 - Landing page click tracking

Phase 3 ("Marketing Hub (+ CMS)" -> "Forms & Pages") third and final
item, grounded in a HubSpot Community Ideas thread explicitly asking
for click tracking on landing pages, which HubSpot doesn't offer
today. Every "button" block's link now routes through a server-side
click-tracking redirect (same "record then redirect" shape as the
existing CTA click tracking) before reaching its real destination, so
clicks on a landing page's buttons are counted. Pages analytics gained
total clicks, click-through rate, and a per-destination breakdown.
This completes Phase 3's Forms & Pages part.

## 2026-12-19 - Honeypot spam protection for lead forms

Phase 3 ("Marketing Hub (+ CMS)" -> "Forms & Pages") second item,
grounded in HubSpot Community complaints that its own form spam
filtering is "super lax" even with CAPTCHA on, with users resorting to
honeypot fields themselves. New per-form hidden honeypot field (free,
no CAPTCHA vendor) - a real visitor never fills it in, but a bot that
fills every field blindly will, and the submission is silently dropped
with a response that looks like a real success so the bot can't learn
to route around it. Dropped submissions are tracked (`LeadFormView.isSpam`)
and surfaced as a "blocked as spam" count on the Forms page so the
protection isn't invisible to the tenant.

## 2026-12-19 - Conditional/dependent form fields

Phase 3 ("Marketing Hub (+ CMS)" -> "Forms & Pages") first item,
grounded in HubSpot's own Community Ideas threads asking for "multiple
layers of dependent fields logic" - HubSpot caps conditional logic at
one rule per property and gates it behind Marketing/Content Hub Pro or
Enterprise. New `LeadForm.fieldRules` lets any field show/hide based on
another field's value, with no per-property cap and no plan-gating -
a trigger field can drive multiple dependents, and a dependent can
itself trigger a further field, so multi-layer chains work out of the
box. Enforced both server-side (`submitLeadForm` drops a hidden
field's value even on a direct POST) and client-side (a small injected
script toggles field visibility live as a visitor fills the form in).
Web gained a shared rule-builder UI on the Forms page, used by both the
"New form" flow and a per-form "Field rules" editor.

## 2026-12-18 - Bounce/complaint-rate health dashboard

Phase 3 ("Marketing Hub (+ CMS)" -> "Email/Blasts") third and final item,
grounded in a real complaint that HubSpot only ever shows an
account-wide bounce/complaint suspension risk, never a per-list/per-blast
breakdown to diagnose it from. New `getEmailHealthReport` computes bounce
and complaint rate per blast and rolled up per list, reading the exact
same `EmailSuppression` state the bounce webhook/manual-add route
already write - no separate tracked metric, so it updates automatically
once a tenant wires up a real ESP webhook. Also fixes a real pre-existing
gap this surfaced: `sendEmailBlast`'s plain (non-A/B) immediate-send path
never attributed its `EmailSendLog` rows to the blast via `blastId`,
which this report depends on. Web gained an "Email health" section on
Reports with "By list"/"By blast" tables. This completes Phase 3's
Email/Blasts part.

## 2026-12-18 - Per-contact send-time personalization

Phase 3 ("Marketing Hub (+ CMS)" -> "Email/Blasts") second item, grounded
in a real complaint about HubSpot's own send-time personalization being
locked behind an Enterprise-tier gate. New opt-in `sendTimeOptimized`
flag on email blasts: instead of sending to everyone at once, each
recipient is queued (`EmailBlastQueuedSend`) for their own historical
best-open-hour (computed from past `EmailSendLog` opens), with a new
60-second poller (`emailBlastQueuedSendProcessor.ts`, same `FOR UPDATE
SKIP LOCKED` multi-instance-safe claim pattern as the blog/social
schedulers) sending each row once due. A recipient with no open history
sends immediately. Available to every tenant, no tier gating. Web gained
a "Send each recipient at their best time" checkbox and a "sending"
status indicator on the blast list.

## 2026-12-18 - Bounce/complaint suppression webhook

Phase 3 ("Marketing Hub (+ CMS)" -> "Email/Blasts") first item, grounded
in a real HubSpot Ideas/Community complaint: bounce handling is opaque
and bounces/complaints never auto-suppress an address unless it goes
through HubSpot's own (also-criticized) global bounce logic. Nova's
`EmailSuppression` previously only ever filled via the unsubscribe link.
Added a manual-add route (`POST /email-suppressions`) for an address a
tenant already knows is bad, plus a generic per-tenant bounce/complaint
webhook (`POST /inbound/email-bounce/:token`, same lazily-created
unguessable-token pattern as the existing inbound-email address) that
any ESP's bounce webhook can be pointed at to auto-suppress. Web gained
a suppression-add form and a "Bounce & complaint webhook" URL panel on
Settings.

## 2026-12-18 - Forecast reconciliation

Phase 2 ("Sales Hub" -> "Forecasting") third and final item, grounded
in a real HubSpot community-ideas complaint: HubSpot's stage-
probability forecast and its category-based forecast can show two
disconnected totals for the same pipeline with no way to see why they
differ. New `getForecastReconciliationReport` puts both numbers side
by side - the stage-probability model vs. what reps have actually
marked "Commit"/"Best case" - with the delta between them made
explicit instead of hidden across two separate reports. Web gained a
"Forecast reconciliation" card on the Reports page. This completes
Phase 2's Forecasting part and Phase 2 (Sales Hub) overall.

## 2026-12-18 - Configurable forecast date field

Phase 2 ("Sales Hub" -> "Forecasting") second item, fixing a limitation
HubSpot's own support staff confirmed is impossible today: the forecast
report can only bucket by close date, with no option to pick a
different date property. `getForecastReport` gained `dateProperty?`
(defaults to `close_date`, unchanged for every existing caller) so a
tenant can forecast against any DATE property on Deal - a "contract
start date" or "expected go-live date", for example. Web gained a
"Bucket by" dropdown on the Reports page's forecast section, shown only
when a tenant actually has more than one DATE property to choose from.

## 2026-12-18 - Forecast roll-up by owner

Phase 2 ("Sales Hub" -> "Forecasting") first item, grounded in a real
HubSpot community-ideas complaint: a rep with zero open pipeline simply
vanishes from HubSpot's forecast report instead of appearing with a
visible "nothing in pipeline" status. New `getForecastByOwnerReport`
groups the existing weighted-forecast math by `owner_id`, scoped to one
Team via `TeamMembership`, and lists every team member explicitly -
even ones with zero pipeline (`hasPipeline: false`) - rather than
letting them disappear. Web gained a team picker and roll-up table on
the Reports page's forecast section.

## 2026-12-18 - Group meeting links

Phase 2 ("Sales Hub" -> "Meetings & Calling") fourth and final item:
HubSpot's "team event" booking pages let a visitor book a slot where
every selected host joins the SAME meeting, requiring all of them to be
free - distinct from rotation, which hands the visitor to just one
available host. `BookingPage.isGroupMeeting` plus a new
`assignGroupHosts`/intersection-based `getAvailableSlots` mode
(`requireAllHostsFree`) implement this; the organizing host's calendar
event now invites every other host alongside the visitor. Web gained a
"Group meeting" checkbox on booking page creation. Meetings & Calling is
now fully shipped (all 4 items); next up is Forecasting.

## 2026-12-18 - Inbound call record-pop notification

Phase 2 ("Sales Hub" -> "Meetings & Calling") third item, grounded in a
real, open request on HubSpot's own Ideas Forum: automatically surface
the matched contact record when an inbound call comes in. Built entirely
on the existing poll-based Notification center (no websocket/SSE layer
exists in this app) - `recordInboundCall` now notifies whoever
`findDefaultForwardingUser` would ring, with the matched contact's name
and a link when found. New `IncomingCallBanner.tsx`, mounted app-wide in
`Layout.tsx`, polls every 5s (this app's fastest existing poll interval)
and pops a dismissible toast for any inbound-call notification from the
last 25 seconds.

## 2026-12-18 - Call recording playback & analytics

Phase 2 ("Sales Hub" -> "Meetings & Calling") second item: G2 reviews of
HubSpot's calling tool call out recording as valuable where present and
note call analytics often lives outside the CRM. Recording was
previously never actually turned on (`renderBridgeTwiml` now sets
`record="record-from-answer-dual"` on the bridge `<Dial>`), so the
existing `recordingUrl` webhook plumbing could never have a value. New
authenticated `GET /calling/calls/:callId/recording` proxies the audio
from Twilio (Basic-auth credentials never reach the browser) for an
on-page `<audio>` player, and a new `GET /calling/analytics` surfaces an
outcome-picklist breakdown, total talk time, and recorded-call count
directly on the Calling page.

## 2026-12-18 - Flexible buffer time & minimum notice on booking pages

Phase 2 ("Sales Hub" -> "Meetings & Calling") first item, grounded in
real, still-open complaints on HubSpot's own community ideas forum:
buffer time before/after a meeting can't be set independently and is
capped at 1 hour, and minimum notice is limited to a coarse preset list.
New `BookingPage.bufferBeforeMinutes`/`bufferAfterMinutes` (independent,
capped at 24 hours) and `minimumNoticeHours` (an arbitrary hour count up
to 30 days), enforced both when listing available slots
(`computeAvailableSlots`) and again at the final booking re-check
(`assignHost`/`bookSlot`) so a slot can't slip through a stale listing.
New `PATCH /booking-pages/:id/scheduling` route and web UI inputs.

## 2026-12-17 - Customer-selectable optional line items

Phase 2 ("Sales Hub" -> "Quotes/CPQ") fourth and final queued item, from
HubSpot's own community ideas forum: a real, still-open request for
buyer-facing optional add-on items. New `quote_line_item.is_optional`,
an "Include" checkbox column on the public quote page (`sent` quotes
with at least one optional item), a dependency-free live-total script,
and server-side enforcement in `setQuoteStatus` - an unchecked optional
item is actually removed (and the total recalculated) on accept; a
required item is never touched. This completes Phase 2's Quotes/CPQ
part.

## 2026-12-17 - Quote PDF export

Phase 2 ("Sales Hub" -> "Quotes/CPQ") third item, closing another parity
gap found in this part's own audit: no downloadable PDF, only the hosted
web page. New `pdfkit`-based `generateQuotePdf` (name, status,
expiration, line items, total, signature for an accepted quote), an
authenticated `GET /quotes/:quoteId/pdf` with a "Download PDF" button in
`Quotes.tsx`, and an unauthenticated `GET /public/quotes/:tenantSlug/
:quoteId/pdf` linked from the public quote page.

## 2026-12-17 - Auto-expiring quotes

Phase 2 ("Sales Hub" -> "Quotes/CPQ") second item, closing a parity gap
found in this part's own audit: `expiration_date` was cosmetic only. New
`"expired"` quote status, a daily `processAllDueQuoteExpirations`
background sweep that flips a `sent`/`approved`/`pending_approval` quote
past its expiration date, and a live (not just daily-ticked) expiration
check in both `setQuoteStatus` (the public accept/decline path) and the
public quote page's renderer.

## 2026-12-17 - Clone a quote

Phase 2 ("Sales Hub" -> "Quotes/CPQ") first item, grounded in HubSpot's
own community ideas forum's long-running "Clone Quotes" request. New
`cloneQuote` copies a quote's name/price book/currency and line items
(keeping each line item's exact quoted price, not re-resolved from the
catalog) into a new `draft` quote with no carried-over approval or
signature state. New "Clone" button in `Quotes.tsx`'s quote list.

## 2026-12-16 - Lightweight A/B testing for sequence steps

Phase 2 ("Sales Hub" -> "Sequences & 1:1 Email") fifth and final queued
item: split enrollment 50/50 between two email variants on one EMAIL
step, no statistical-significance engine. New
`EmailSequenceStep.variantBSubject`/`variantBBody`, `setSequenceStepVariant`,
a 50/50 coin flip in the sequence processor (reusing `sendEmail`'s
existing `variant` attribution param), and a `variantTest` per-variant
rollup in `getSequenceAnalytics`. New `StepVariantControl` under each
EMAIL step in `Sequences.tsx`, plus an A/B row in the performance table.
This completes Phase 2's Sequences & 1:1 Email part.

## 2026-12-16 - Conditional open/click branching for sequences

Phase 2 ("Sales Hub" -> "Sequences & 1:1 Email") fourth item: a single,
tightly-scoped branch condition per EMAIL step - "if not opened within N
hours, skip straight to a different step" - rather than a general
condition/flow-builder engine. New `EmailSequenceStep.branchAfterHours` /
`branchIfNotOpenedStepId`, `EmailSequenceEnrollment.pendingBranchCheckStepId`,
`setSequenceStepBranch`, and a `resolveBranchCheck` resolution pass in the
sequence processor. New "If not opened, branch to..." control under each
EMAIL step in `Sequences.tsx`.

## 2026-12-16 - Meeting-link merge tag

Phase 2 ("Sales Hub" -> "Sequences & 1:1 Email") third item, from live
research into real complaints about HubSpot's meeting-link
personalization token: not auto-hyperlinked, only one default link per
owner, and resolves to the template's creator rather than the actual
sender in a shared/team sequence. New `{{meeting_link}}` /
`{{meeting_link:<bookingPageId>}}` merge tags, resolved per-send by
`renderMeetingLinks` using the real sender (`enrolledByUserId` for a
sequence step, the session user for a one-off send) - auto-hyperlinking
comes free from the existing tracked-HTML builder. New "Insert meeting
link" picker in the sequence step editor and the one-off composer.

## 2026-12-16 - Smart reply detection for sequences

Phase 2 ("Sales Hub" -> "Sequences & 1:1 Email") second item, from live
research into HubSpot's own community forum: years of complaints that an
out-of-office/auto-reply wrongly force-unenrolls a contact, with no fix
beyond a plan-gated on/off toggle for the whole "unenroll on reply" rule.
New `EmailEnrollmentStatus.REPLIED`, a keyword-based `isLikelyAutoReply`
check, and `handleInboundReplyForSequences` - wired into the existing
inbound-email path so a genuine reply unenrolls every active sequence
for that contact, while an auto-reply/OOO leaves them running.

## 2026-12-16 - Sequence performance dashboard

Phase 2 ("Sales Hub" -> "Sequences & 1:1 Email") first item - a quick
parity check found the per-send open/click tracking data already existed
(`EmailSendLog`) but nothing rolled it up per sequence or per step the
way HubSpot's sequence analytics view does. New `sequenceStepId` column
on `EmailSendLog`, new `getSequenceAnalytics` rollup (enrollment-status
funnel + per-step open/click rates), new `GET /sequences/:sequenceId/
analytics` route, and a "Performance" panel in `Sequences.tsx`.

## 2026-12-15 - Hide empty fields toggle on the record properties panel

Phase 1 ("Core CRM" -> "Record UI/UX") first item under the phased
upgrade roadmap, closing out Phase 1 - a real HubSpot community
complaint: no clean way to hide blank properties from the record view
short of removing each one from the layout by hand. New per-user,
per-object-type "Hide empty fields" checkbox in `ObjectWorkspace.tsx`'s
"All properties" accordion, stored in `localStorage` - pure frontend,
no schema change.

## 2026-12-15 - Action-level scope for object permissions

Phase 1 ("Core CRM" -> "Permissions & Data Visibility") first item under
the phased upgrade roadmap - a real HubSpot community request ("let a
rep edit/delete their own records but not a teammate's") HubSpot itself
still doesn't offer at the action level (only at view). Replaces
`ObjectPermission.canEdit`/`canDelete` booleans with `editScope`/
`deleteScope` (`NONE`/`OWN`/`TEAM`/`ALL`); `ALL`/`NONE` preserve the old
`true`/`false` behavior exactly. New `recordMatchesScope` checks a
record's `owner_id` property and `visibleTeamId` team membership. Bulk
actions resolve scope per-record now (partial success), since a batch can
mix owned and not-owned records. Web gained a scope `<select>` in place
of the old Edit/Delete checkboxes.

## 2026-12-15 - Stage-entry restriction for pipelines

Phase 1 ("Core CRM" -> "Pipelines & Deal Management") first item under
the phased upgrade roadmap - a real HubSpot community request ("let me
choose what stage a deal can be created into") HubSpot itself still
doesn't offer. New `PipelineStage.isCreateStage` flag (default true,
unrestricted); `assertStageAllowsCreate` blocks direct record creation
into a restricted stage with a 400, but `moveRecordToStage` is
unaffected. Web stage-settings editor gained a matching checkbox.

## 2026-12-15 - FILE custom property type

Phase 1 ("Core CRM" -> "Objects & Properties") second item under the
phased upgrade roadmap - closes a long-standing HubSpot parity gap
(custom objects have had a File property type for years; Nova's
`FieldType` enum had none). A `FILE` property's value is just the
already-existing generic upload endpoint's public URL, stored as a
plain string exactly like `URL` - no new model. Web side reuses
`api.uploadFile` (same helper `SalesDocuments.tsx`/`Videos.tsx` already
use) via a new `FileInput` component in `propertyFields.tsx`.

## 2026-12-15 - Calculation-property date arithmetic

Phase 1 ("Core CRM" -> "Objects & Properties") upgrade - first item
built under the new phased upgrade roadmap (see `docs/ROADMAP.md`).
`CALCULATION` properties can now do date math: `DATE`/`DATETIME`
properties convert to epoch-day counts instead of being dropped from a
formula's available values, and a synthetic `today` identifier is
always available, so `renewal_date - today` ("days until renewal") or
`end_date - start_date` ("days elapsed") now work. Grounded in a real,
recurring HubSpot community complaint that HubSpot's own calculated
properties have no date-math support at all - this makes Nova's
version strictly more capable than HubSpot's here, not just at parity.
No grammar change (`lib/formulaEval.ts` untouched); only
`calculatedProperties.ts`'s value-building step changed.

## 2026-12-15 - Per-user email signature

Second item from the seventh HubSpot-gap audit, completed as in-flight
work ahead of a new phased upgrade roadmap (see `docs/ROADMAP.md` ->
"Phased upgrade roadmap"). New `User.emailSignature` column, same
self-service posture as `User.callForwardingNumber`. `updateOwnProfile`
gained an optional `emailSignature` param; `/auth/me` returns it.
`emailSender.ts`'s new `appendSignature` helper auto-appends it on the
one-off email composer's sends only (`POST /email/send`,
`POST /records/:objectTypeName/:id/emails`) - not sequences, blasts, or
the workflow `send_email` action. `Profile.tsx` gained an "Email
signature" section. New tests in `usersService.integration.test.ts`,
`emailSender.test.ts`, and `emailRecordSend.integration.test.ts`.

## 2026-12-15 - Scheduled page publishing

First item from the seventh HubSpot-gap audit. Ports Blog's
`scheduledAt` + poller pattern onto `LandingPage` - new `scheduledAt`
column, new `schedulePage` (reuses `blogService.ts`'s
`InvalidScheduleError`, no new error class), new
`pageScheduleProcessor.ts` mirroring `blogScheduleProcessor.ts`'s `FOR
UPDATE SKIP LOCKED` claim shape, polled every 60s. `setPageStatus` now
clears `scheduledAt` on a manual publish/unpublish. `PATCH
/pages/:pageId/schedule` schedules and cancels. `Pages.tsx` gained the
same schedule/cancel UI as `Blog.tsx`. New integration tests in
`pagesService.integration.test.ts`.

## 2026-12-14 - Parent-record timeline roll-up

Fifth and final item from the sixth HubSpot-gap audit. A Company's
timeline now rolls up the activity of every associated Contact
(capped at 20), matching HubSpot's real Company-specific behavior - no
general parent/child mechanic was introduced. `trackingService.ts`'s
`getRecordTimeline` gained an optional `objectTypeName` param; its
original body was factored into a private `getOwnTimelineEntries`, with
a new `getAssociatedContactIds` helper (same query shape as
`targetAccountsService.ts`'s `getAssociatedRecordsByType`) fetching the
Company's contacts for the roll-up. `TimelineEntry`/`TimelineEntryDto`
gained `sourceRecordId`/`sourceLabel`, set only on a rolled-up entry.
`trackingRoutes.ts` now threads `objectTypeName` through instead of
discarding it. `RecordTimeline.tsx` prefixes a rolled-up entry's summary
with its source Contact's name. New integration tests in
`trackingService.integration.test.ts`.

## 2026-12-14 - Territory-based record routing

Fourth item from the sixth HubSpot-gap audit. No new action type, no new
Prisma model - an additive extension of the existing `rotate_owner`
workflow action's `config`: an optional `rules` array (same shape as a
`branch` action's arms - a condition picking a path, reused here to pick
a pool). When present, each target record's pool is resolved from the
first rule whose condition matches ITS OWN properties, instead of every
target sharing one fixed pool; falls back to `fallbackUserId` when no
rule matches or the matched pool is empty. Strategy-picking logic
(`round_robin`/`random`/`load_balanced`) is now a shared
`pickRotationOwner` helper used by both the original single-pool path and
the new per-rule path. New `assertValidTerritoryRulesConfig` validation
in `workflowsService.ts`. `WorkflowBuilder.tsx` gained a "Route by
territory" mode cloning the branch-arm editor. New integration tests.

## 2026-12-14 - Quote/CPQ approval process

Third item from the sixth HubSpot-gap audit. No new Prisma model -
`quote`'s `status` ENUM gains `pending_approval`/`approved`/`rejected`,
plus new `approver_id` (`USER` fieldType) and `approval_note` properties.
New `requestQuoteApproval`/`approveQuote`/`rejectQuote`
(`quotesService.ts`), routed as `POST /quotes/:id/request-approval`,
`POST /quotes/:id/approve`, `POST /quotes/:id/reject`. Approve/reject are
gated to the quote's assigned approver or an owner/admin (`ForbiddenError`
otherwise). `Quotes.tsx` gained a `QuoteApproval` component. New
integration tests.

## 2026-12-14 - Sign in/up with Google

Ad-hoc request, not a HubSpot-gap audit item. Adds "Sign in with
Google"/"Sign up with Google" buttons to the auth screen. New separate
OAuth client config (`GOOGLE_AUTH_CLIENT_ID`/`SECRET`, distinct from the
Calendar mini-app's). `User.passwordHash` is now nullable - a
Google-only account has none; `verifyPassword`/`changeOwnPassword`
handle that cleanly. New routes `GET /auth/google/start`,
`GET /auth/google/callback`, `POST /auth/google/complete-signup`
(two-step signup since Google never provides a company name). New web
route `/auth/google/continue` (`GoogleAuthContinue.tsx`), handled the
same way as `/accept-invite`. Not configured in this environment yet -
scaffolded to the credential boundary like every other OAuth
integration; fails loudly but cleanly until real Google Cloud
credentials are supplied. Full test coverage (`auth.test.ts`,
`googleAuthClient.test.ts`, new cases in
`authRoutes.integration.test.ts`).

## 2026-12-14 - Scheduled report/dashboard email digest

Second item from a sixth HubSpot-gap audit. No new Prisma model - three
new nullable columns on `Dashboard`: `digestFrequency`
(`"daily"|"weekly"|null`), `digestRecipientUserIds: String[]` (Nova
users, same convention as `ConversationRoutingRule.userIds`), and
`lastDigestSentAt`. New `setDashboardDigest` (`PATCH
/dashboards/:id/digest`) replaces the whole config at once, rejecting a
frequency with no recipients or a recipient outside the tenant. New
hourly poller (`dashboardDigestProcessor.ts`) emails each due
dashboard's live result (top 5 rows per tile, plain text) to its
recipients via the existing `sendEmail(..., category: "transactional")`.
`Dashboards.tsx` gained a `DashboardDigestEditor`. New integration tests.

## 2026-12-14 - Workflow performance/enrollment analytics

First item from a sixth fresh HubSpot-gap audit. No new Prisma model -
new `getWorkflowRunStats` (`workflowRunsService.ts`) aggregates the
existing `WorkflowRun` rows via `db.workflowRun.groupBy({by: ["status"]})`
into `totalEnrolled`/`currentlyActive`/`succeeded`/`failed`/`goalMet`/
`goalMetRate`/`byStatus`. Routed as `GET /workflows/:id/stats`. Web: a new
`WorkflowStats` summary line above the existing run-history table on a
workflow's "History" tab. New integration tests.

## 2026-12-14 - Pop-up/slide-in lead-capture forms with display rules

Fifth and final item from the fifth HubSpot-gap audit - closes it out. No
new Prisma model - `LeadForm` gains `displayType` (`inline`/`popup`/
`slide_in`/`banner`, default `inline`, unchanged prior behavior) and
`triggerConfig: Json?` (`time_delay`/`scroll_percent`/`exit_intent`,
validated in `leadFormsService.ts`). New `updateLeadFormDisplay` edits an
existing form's display rules via `PATCH /lead-forms/:id/display`. New
`GET /public/forms/:tenantSlug/:formId/widget.js` serves a self-contained
script (`lib/popupFormScript.ts`) that waits for the trigger, then shows
the form inside pop-up/slide-in/banner chrome with a close button
(remembered via `localStorage` so it doesn't reappear); 404s for inline
forms. `Forms.tsx` gained display-rules controls on create and a
per-form inline editor, plus a widget-script snippet alongside the
existing iframe snippet. New integration tests.

## 2026-12-14 - Calls-to-action (CTA) tool

Fourth item from the fifth HubSpot-gap audit. Two new small Prisma models:
`CallToAction` (name/buttonText/targetUrl) and `CtaEvent` (one row per
view/click, same `isClick` flag shape as `LeadFormView.isConversion`).
`createCta` rejects a non-http(s) `targetUrl` via the existing `safeUrl`
helper. New public embed/click-tracking flow
(`GET /public/cta/:tenantSlug/:ctaId` renders a button, its href points at
`/public/cta/:tenantSlug/:ctaId/click`, which records the click and
302-redirects to the real destination - the only way clicks get
measured). New `CallsToAction.tsx` admin page (patterned on `Forms.tsx`),
routed at `/ctas`. New integration tests. RLS added for both new tables.

## 2026-12-14 - Line items directly on Deals

Third item from the fifth HubSpot-gap audit. `addLineItem`/`removeLineItem`
(`quotesService.ts`) now take either `quoteId` or `dealId` - no new Prisma
model, reuses the existing `quote_line_item` object type and `Association`.
Recalculating the owner's total writes `amount` for a deal, `total_amount`
for a quote unchanged. New `GET`/`POST`/`DELETE /deals/:dealId/line-items`
routes. New `DealLineItems.tsx` card on the deal detail page. Also fixes a
pre-existing bug: `getLineItems` wasn't filtering out soft-deleted line
items, so a "removed" line item kept counting toward the recalculated
total - caught by a new test, fixed for both quotes and deals.

## 2026-12-14 - Required properties per pipeline stage (stage-gating)

Second item from the fifth HubSpot-gap audit. New nullable
`PipelineStage.requiredProperties: Json?` (list of property names).
`moveRecordToStage` now rejects a stage move with `StageRequiredPropertiesError`
(400) when any required property is still empty on the record, reusing
the same "empty" definition `recordsService.ts`'s required-field check
already uses. The move can supply the missing fields in the same call via
a new `properties` param, so a UI can collect-and-submit in one request.
New `updateStageRequiredProperties` to set/clear a stage's gate after
creation, routed via `PATCH /pipeline-stages/:stageId/required-properties`.
Web: a "⚙" toggle on each `PipelineBoard` column opens a checkbox picker
of the deal object type's properties; a blocked drag-and-drop move
surfaces the server's error message inline via the board's existing error
state. New integration tests covering the blocked case, the allowed
case, the merged-properties case, an ungated-stage regression check, and
setting/clearing the gate.

## 2026-12-12 - Exclude list support for email blasts

First item from a fifth HubSpot-gap audit. New nullable
`EmailBlast.excludeListId` FK to `List` (named relations since there are
now two separate FKs to `List`). New shared `resolveBlastRecipients`
helper drops any record that's a member of both the audience list and
the exclude list before sending, used by all three send paths
(`sendEmailBlast`/`sendEmailBlastTest`/`finalizeEmailBlastTest`). New
"Exclude list" dropdown in the blast composer. New integration tests
covering a plain send and an A/B test send, both respecting the
exclusion.

## 2026-12-12 - Real-time duplicate warning at record creation

Fourth and final item from a fourth HubSpot-gap audit. New
`checkDuplicateValue` in `dedupService.ts` - the synchronous,
single-value counterpart to the existing pull-based
`findPotentialDuplicates` scan - and a `GET
/records/:objectTypeName/duplicate-check` route. New `DuplicateWarning`
web component, debounced 500ms, wired into both the record create form
and the record edit form next to every `isUnique` property, showing a
non-blocking inline "possible duplicate" banner linking to the matching
record(s) instead of a blocking validation error. New integration tests
covering a matching value, the `excludeRecordId` self-exclusion, and the
empty-value no-op case. This closes out every item from the fourth
HubSpot-gap audit (recycle bin, quote discounts/tax, subscription types,
real-time duplicate warning).

## 2026-12-12 - Granular email subscription types / preference center

Third item from a fourth HubSpot-gap audit. `EmailSuppression` was a
single global per-tenant-per-email opt-out; new `SubscriptionType` +
`SubscriptionTypeOptOut` models let a contact opt out of one category
(e.g. "Promotions") while staying subscribed to another (e.g. "Product
updates"), via a public preference-center page
(`/public/preferences?token=...`) that reuses the existing unsubscribe
token scheme. `sendEmail` gained an optional `subscriptionTypeId` param -
a per-type opt-out check layered on top of (not replacing) the existing
global suppression check. Email blasts can optionally be tagged with a
subscription type. Every marketing email's footer now has a "Manage
preferences" link alongside the existing "Unsubscribe from all" link.
New Settings -> Email section to create/list/delete subscription types.
New integration tests covering per-type opt-out while staying subscribed
elsewhere, global unsubscribe still overriding per-type state, and the
preference-center GET/POST round-trip.

## 2026-12-12 - Quote line-item discounts & tax

Second item from a fourth HubSpot-gap audit. `quote_line_item` only ever
computed `quantity * unit_price`. New optional `discount_type`
(percent/amount), `discount_value`, and `tax_rate` properties on the
existing object type - no new model, picked up by existing tenants
automatically via the boot-time property backfill. `computeLineTotal`
applies the discount before the tax (subtotal -> discount -> clamp to
>= 0 -> + tax), matching real CPQ ordering. New Discount/Tax columns in
both the internal quote editor and the public quote page. New
integration tests covering no-discount (unchanged behavior), percent
discount + tax, flat-amount discount, and the negative-total clamp.

## 2026-12-12 - Recycle bin / restore deleted records

First item from a fourth HubSpot-gap audit. `deleteRecord` used to be a
real `db.crmRecord.delete()` with no undo. New nullable
`CrmRecord.deletedAt` (small migration) - deleting now means "move to
the recycle bin"; the row stays intact so associations/audit history
survive and a restore is just clearing the field. `listRecords`/
`getRecord`/global search/dedup-matching all exclude trashed records
(reports/rollups/dynamic lists stay tenant-wide, same documented
boundary as `visibleTeamId`). New `restoreRecord`/`purgeRecord`
("Delete forever")/`listDeletedRecords`, a "Recently deleted" panel per
object type, and a new daily background processor that permanently
purges records past a 90-day retention window. New integration tests
covering soft-delete/restore/purge and the retention-window purge.

## 2026-12-12 - @mentions in notes

Fourth item from the third HubSpot-gap audit. Notes logged via
`logEngagement` now parse `@Full Name` mentions in the body against the
tenant's real user list (no rich-text/autocomplete widget exists, so
matching is plain-text: a per-user escaped-name regex, longest-name-first
so a multi-word name isn't stolen by a shorter match) and notify each
mentioned teammate through the existing best-effort notification path
(`note_mention` type), excluding the note's own author. No new model -
reuses `Note`/`Notification`. New hint text in `EngagementComposer.tsx`'s
note composer. New integration tests covering mention-notifies,
self-mention-excluded, and no-mention-no-notification.

## 2026-12-12 - Conversations inbox routing/assignment rules

Third item from the third HubSpot-gap audit. New `ConversationRoutingRule`
model (small migration, one row per tenant) - auto-assigns every
brand-new conversation (chat or email) via the same round_robin/random/
load_balanced strategies as the "Rotate record to owner" workflow
action, instead of leaving it unassigned. Wired into both places a
conversation is created (`findOrCreateConversation`/
`findOrCreateEmailConversation`), never on resuming an existing one. New
"Set up auto-assignment" panel in `Conversations.tsx`. New integration
tests covering round-robin order, load-balanced assignment, no-rule
no-op, resume-not-reroute, and rejecting an active rule with an empty
pool.

## 2026-12-12 - Workflow date-based/recurring triggers

Second item from the third HubSpot-gap audit. New `date_reached` workflow
trigger - "N days before/on/after a date property" - config
`{propertyName, offsetDays}`, no new model (triggerEvent is a plain
String column). New hourly background poller
(`dateTriggerProcessor.ts`) since this is the first trigger with no
mutation to fire synchronously from; it dedupes to exactly one run per
record/workflow/day so an hourly tick doesn't re-fire all day on the
matching date, while still firing again on a later year's recurrence.
New trigger-picker UI in `NewWorkflow.tsx` (date-property + day-count +
before/on/after) and summary rendering in `WorkflowBuilder.tsx`. New
integration tests covering the before/on-the-day offsets and same-day
poller-tick dedup.

## 2026-12-12 - Bulk actions on list/table views

First item from the third HubSpot-gap audit. New `POST
/records/:objectTypeName/bulk` endpoint - checkbox-select many records in
the object list and edit a property, delete, add/remove a static list
membership, or enroll in a sequence across all of them at once. One
discriminated-union route that loops each id through the existing
single-record service functions (so identical validation/auth/audit per
row), returning a per-row `{ok, error?}` result so a batch reports
partial success instead of an opaque all-or-nothing failure. New checkbox
column + `BulkActionBar` in `ObjectWorkspace.tsx`. New integration tests
covering bulk update, bulk delete, bulk add-to-list, and partial-success
behavior with one bad id in the batch.

## 2026-12-12 - Marketing Events / webinar registration tracking

Last item from the second HubSpot-gap audit. New seed-only
`marketing_event`/`event_registration` object types, no migration -
same generic-object-type + join-record pattern already used for quote
line items and deal splits. A registration is associated to its event
via label "registration_of"; which contact registered is a plain
`contact_id` property. New `register_for_marketing_event` workflow
action (idempotent, same no-op-on-repeat posture as
`enroll_in_sequence`). New dedicated `/marketing-events` page
(list + per-event registrant management), new builder UI in
WorkflowBuilder.tsx. New integration tests covering registration,
idempotent re-registration, status updates, invalid-status rejection,
and the workflow action's success/failure paths.

## 2026-12-11 - Primary company + structured association labels

Third item from the second HubSpot-gap audit. New `Association.isPrimary`
boolean (small migration) - scoped to (fromRecordId, the other record's
object type), not label, so only one association to a given object type
is ever primary at a time. `createAssociation` auto-marks a brand-new
association primary when it's the only one of that pair; a new
`setAssociationPrimary` reassigns it later. `AssociationDefinition`
(per-pair reusable labels) is now exposed explicitly via
create/list/delete routes and a new Settings "Association labels"
manager, instead of only being created implicitly on first use. The
record sidebar's "+ Add" form now offers a label picklist (with a
"+ New label" fallback) once any definitions exist for that exact pair,
and shows a "★ Primary" / "Make primary" affordance per associated
record. New integration tests covering auto-primary-on-first-association,
reassignment, and definition CRUD.

## 2026-12-11 - Recurring revenue on Deals (MRR/ARR tracking)

Second item from the fresh HubSpot-gap audit (after "Rotate record to
owner"). Three new seed-only Deal properties: `recurring_revenue_amount`,
`recurring_revenue_type` (new business/expansion/renewal),
`recurring_revenue_inactive_date`. New `getMrrByMonthReport` /
`GET /pipelines/:pipelineId/mrr-by-month` - only closed-won deals count,
contributing their recurring amount to every month from close date
through either now or (one month before) their inactive date, capped at
36 months per deal. Surfaced on the Reports page as "MRR / ARR by month"
next to the existing forecast sections. New integration tests covering
the active-range, inactive-cutoff, and exclusion (open/closed-lost/
no-recurring-revenue) cases.

## 2026-12-11 - Record owner property + "Rotate record to owner" workflow action

Contact/Company/Deal now have a standard `owner_id` ("Owner") property -
a seed-only `USER`-typed `PropertyDefinition`, same pattern as every
other default property, rendered as a user picker by the existing
`propertyFields.tsx` logic. Ticket's own pre-existing owner property is
unchanged. New `rotate_owner` workflow action assigns that owner from a
team or a hand-picked list of people, distributed round robin (persists
its position onto the action's own config between runs), randomly, or
to whoever currently has the fewest records of that type - with a
required fallback owner for when the pool is empty. New builder UI in
WorkflowBuilder.tsx; new integration tests covering all three
strategies, the team-membership pool, and the fallback/error paths.

## 2026-12-11 - Chatflows: a rule-based branching bot for the chat widget

New `Chatflow`/`ChatflowNode`/`ChatflowOption` models (real schema, with a
migration - this is runtime conversation state, not CRM record data, so
the usual seed-only PropertyDefinition trick didn't fit) power a fixed
decision-tree bot on the public chat widget: a node's message, with
buttons leading to other nodes. Deliberately distinct from both the
session-gated AI assistant and a human agent's reply in Conversations -
no model call involved anywhere in it. Only one chatflow can be active
per tenant at a time (the widget isn't page-targeted). A brand-new
widget conversation auto-starts the active flow; clicking a button
echoes its label as a VISITOR message then advances to the next node (or
hands off to a human/free-text if the option has no next node, or the
landed-on node has no buttons of its own); typing free text instead of
clicking always hands off immediately, same idea. New `BOT` sender type
on `ConversationMessage`, styled like an agent message to the visitor but
flagged "Bot:" in the agent inbox. Builder at `/chatflows`
(`Chatflows.tsx`), same flat list-of-steps editing shape as Sequences,
not a node-graph canvas. New integration tests covering start, both ways
a flow can end, the free-text handoff, option/node validation, and node
deletion cleanup (an option pointing at a deleted node is cleared to
null, not left dangling, since `nextNodeId` is a plain id rather than an
enforced foreign key).

## 2026-12-11 - Reusable email template library

New `email_template` object type (seed-only, same generic-object-type
trick as `canned_reply`/Snippets) - distinct from Snippets in that a
template carries its own subject, not just a body blob to paste into a
reply. Manageable through a small dedicated page (`/email-templates`,
under Marketing) rather than the generic "Custom objects" nav, same
reasoning as `canned_reply`. A "Use template..." picker now appears in
the one-off email composer, Email blasts, and Sequences' EMAIL step
editor, each filling both subject and body - reusing `renderTemplate`'s
existing `{{property}}` merge-field engine with zero new code there. No
new Prisma model, no migration, no new rich-text editor dependency
(stays a plain textarea, consistent with every other email body field in
this app).

## 2026-12-11 - Deal forecast categories (Pipeline/Best case/Most likely/Commit)

A new rep-set `forecast_category` picklist on Deal (seed-only, no
migration), deliberately independent of stage `probability` - a rep can
mark a deal "Commit" regardless of what its stage's weighted probability
says. New `GET /pipelines/:pipelineId/forecast-by-category` groups open
(non-closed-lost) deals by this property, with an "not_set" bucket for
deals that predate the feature or never get categorized, shown alongside
the existing month x stage-probability forecast report on the Reports
page. No auto-set-on-stage-change hook yet - nothing in `workflowEngine.ts`
has a stage-transition trigger to hang it off of, so for now this is a
manually-set property, same as `priority`/`deal_type`.

## 2026-12-11 - Sequences: task steps (Call/Manual email/To-do)

A sequence step can now be a task reminder instead of an automatic email -
HubSpot's own "Call"/"Manual email"/"To-do" step types, with an optional
"pause until done" toggle. Creates a real `task` CrmRecord (same pattern
manual engagement logging already uses) and, when paused, resumes once
that task's status reads "completed," checked on every processor tick.
Fixed a bug found while testing this: the processor's early-exit for "no
due enrollments" was also skipping the new resume check for paused ones.

## 2026-12-11 - Workflow triggers: email opened/clicked, call logged, SMS received

Closes the "Events" tab gap from HubSpot's trigger picker (the other half
of the previous entry's "Memberships" gap, from the same screenshot
review). Four new triggers - `email_opened`, `email_clicked`,
`call_logged`, `sms_received` - firing from the email open/click tracking
routes, all three call-logging paths, and inbound SMS, via a new
`evaluateTriggersForRecord` helper that resolves a trigger's object type
from just a `recordId` (these models don't store one directly). No-ops
for an unattributed inbound call/text, same as HubSpot's own behavior.

## 2026-12-11 - Workflow trigger: list membership changes

New `list_membership_changed` workflow trigger - closes the
"Memberships" tab gap from HubSpot's trigger picker. Fires when a record
enters or exits a List: directly from the explicit write for STATIC
lists, and detected as a side effect of `record_created`/
`property_changed` (diffing filter-match before vs. after) for DYNAMIC
lists, whose membership is never stored. Wired into the "Create
workflow" wizard with a list + enter/exit picker.

## 2026-12-10 - "Enroll in a sequence" workflow action

New `enroll_in_sequence` workflow action type, directly reusing the
existing email-sequences module - the one action in HubSpot's own
workflow builder that Nova's didn't have. Re-enrolling an
already-enrolled record (an expected case under `allowReenrollment`) is a
no-op, not a failure - checked before attempting the enrollment rather
than caught after, since catching the DB-level conflict after the fact
would otherwise abort the whole triggering transaction.

## 2026-12-10 - Deal splits

Credits one deal's amount across multiple reps (percent-based, each split
is its own `deal_split` record associated to the deal), a frequently
requested feature HubSpot users run into limits with in its own custom
report builder. `amount` is server-computed from `percent * deal.amount`
and recalculated whenever a split is added/edited/removed, or on demand
via a "Recalculate" button - deliberately not re-derived live on every
read, since no property can reach across records. Over-100%-allocated
splits are rejected with a clear error. New "Revenue by rep (deal
splits)" report groups credited amount by rep across every deal,
currency-converted the same way campaign/multi-touch attribution already
are.

## 2026-12-10 - Multi-select and calculation property types

Prompted by a side-by-side look at HubSpot's own property-creation UI,
which offers both and Nova didn't. `MULTI_SELECT` stores a checkbox-list
of chosen values (same `options.choices` shape `ENUM` already used,
reused end to end); `CALCULATION` is a formula-derived number
(`quantity * unit_price`-style arithmetic over other `NUMBER`
properties), never stored and always recomputed on read, evaluated by a
small hand-written parser - no `eval()`/`new Function()` anywhere, so
there's no code-execution surface to sandbox. Along the way: fixed two
adjacent pre-existing gaps found while building this - a missing
`options.choices` editor in the Settings property-creation form (now
shared by `ENUM`/`MULTI_SELECT`), and `USER` properties being rejected
by the backend's field-type validator despite the frontend offering
them. New unit tests for the formula parser, the calculate/strip helpers,
and multi-select empty-value handling.

## 2026-12-10 - List-page layout, saved views, workflow creation page

Direct production feedback, not from the audit pass. Three fixes: (1)
table/kanban pages (Contacts, Deals, Quotes, ...) now use the available
screen width instead of sitting in a narrow centered column with a big
empty gutter on wide screens; (2) saved views on object list pages gained
an explicit "+ New view" creation panel (name + column picker + optional
filter) replacing the old flow that required building a filter first and
then answering a native browser prompt to name it; (3) creating a workflow
moved off the list page into its own dedicated page
(`/automation/workflows/new`), matching how editing a workflow's steps
already has its own full page. Verified via a Puppeteer UI pass (measured
widths, full view-creation + workflow-creation flows, zero console errors).

## 2026-12-10 - Goals (KPI/quota tracking)

Next item off the HubSpot-parity audit pass, picked by an explicit
codebase sweep confirming it was the clearest fully-absent Sales/
Marketing Hub feature left with no credential blocker. A new Goals page:
set a target (deals closed, revenue, new contacts, calls logged, tasks
completed) for a rep or the whole team over a date range, see live
progress computed straight from real records - never a stale cached
counter, same philosophy as rollups/forecast/lead scoring. Revenue goals
convert each deal through the tenant's base currency first, reusing this
session's own multi-currency work. 4 new integration tests (closed-won
filtering by period and by assignee, company-wide goals, cross-currency
revenue conversion, new-contacts counting), live-verified via curl and a
Puppeteer UI pass.

## 2026-12-10 - Multi-currency on deals/quotes

Fourth item off the HubSpot-parity audit pass. Opt-in multi-currency
support (HubSpot's "multiple currencies" setting): a new Currencies page
to define currency codes with a manually-entered exchange rate and mark
one as the base currency, a currency selector on the deal-create form and
on quotes, and currency-aware money formatting throughout the app
(`apps/web/src/money.ts`). Deal/pipeline reporting, the home dashboard's
open-deal-value stat, target account rollups, and campaign/multi-touch
attribution totals now convert each record's amount into the tenant's
base currency before summing, instead of naively adding raw numbers
across currencies. A tenant that never sets up a currency sees no change
in behavior at all. Known, deliberate limitation: the generic rollups
engine and Custom Reports' numeric aggregates remain currency-blind -
flagged in `docs/ARCHITECTURE.md` rather than silently wrong. 9 new
integration tests (conversion math, the base-currency invariant, and the
pipeline/forecast report conversion itself).

## 2026-12-10 - Global header search bar

Third item off the HubSpot-parity audit pass. A header search box
(next to the tenant name, HubSpot's own top-nav search) that fans one
query out across every core object type - contacts, companies, deals,
tickets, meetings, campaigns, tasks, products, price books, quotes -
grouped by type in a dropdown, click a result to jump straight to its
record. New `/search?q=` endpoint, debounced 300ms client-side (same as
the existing record-association picker's own type-ahead). Deliberately
NOT built on the existing per-object-type `search` param (that one
matches `CrmRecord.primaryLabel`, which the UI never actually sets, so
in practice it matches almost nothing) - this searches each type's real
display property/properties inside `properties` instead, bounded to
each type's 200 most recent records rather than an unbounded table
scan. Excludes line-item/child object types the same way HubSpot's own
global search does. 7 new integration tests, including one confirming
team-based record visibility is still respected (a restricted record
never surfaces to a viewer outside its team). Live-verified via curl
and a Puppeteer UI pass.

## 2026-12-10 - Price books for Quotes/CPQ

Second item off a fresh HubSpot-parity audit pass - the first,
a product catalog for Quotes, turned out to already be built and wired
in (confirmed by grepping before writing anything). What HubSpot calls
"price books" was genuinely missing: reusable price lists over that
catalog so different customer segments/channels can see a different
price for the same product. Added `price_book`/`price_book_entry` as
ordinary seeded object types (no new tables, no migration, same approach
Quotes/CPQ itself already used) plus a `price_book_id` property on
`quote`. A quote's line-item price now resolves server-side - the
quote's own price book, else the tenant's one default book, else the
product's base price - and ignores whatever `unitPrice` the client sent
for a catalog pick, closing a latent soft spot where a client could
otherwise submit any price it wanted for a cataloged product. New
"Price books" nav entry/page (list books, manage one book's per-product
overrides, set the default) and a price-book picker on the quote
builder whose catalog-price preview reflects the selected book. 11 new
integration tests; live-verified the full path via curl, including a
deliberately wrong client-sent price being silently overridden.

## 2026-12-10 - Fixed: `/auth/login` rejected every correct password

Found live-testing the notification center (logging in through the actual
UI as a returning user, rather than reusing a signup/invite-issued
token): `POST /auth/login` returned 401 for every correct email/password
pair, unconditionally. Cause: its user lookup ran through the plain,
RLS-protected `prisma` client with no tenant context set - there's no
tenant to scope to before the `User` row an email belongs to has even
been found, so the RLS policy silently matched zero rows no matter how
correct the credentials were. The exact same chicken-and-egg problem
`packages/db/sql/bearer-lookup-functions.sql` already solves for API
tokens and incoming webhooks; never caught here because nothing had
previously exercised a *returning* user logging back in end-to-end.
Fixed the same way: a new SECURITY DEFINER `lookup_user_by_email` SQL
function (added to that same file) resolves the tenant first, then
`authRoutes.ts` calls it via `$queryRaw` instead of `user.findFirst`.
Added `authRoutes.integration.test.ts` as regression coverage (correct
login, wrong password, unknown email).

## 2026-12-10 - In-app notification center (header bell)

No notification layer existed anywhere in the app - record assignments,
SLA breaches, and conversation assignments all happened silently unless
someone went looking. Added a new `Notification` model (per-tenant,
per-user inbox row: type, message, linkUrl, read) and a header bell
(`NotificationBell.tsx`, next to the account avatar) with an unread-count
badge polled every 20s, a dropdown of recent notifications, and
mark-read/mark-all-read. Deliberately generic, not per-object-type:
`notifyUserPropertyAssignments` (called from both `createRecord` and
`updateRecord` in `recordsService.ts`) fires for ANY property of
`FieldType.USER` on ANY object type whose value changes to a new,
non-self user - so a task assignee, a deal owner, or a ticket owner all
notify for free, no per-type branching. Also wired into `slaService.ts`'s
breach poller (notifies the record's owner - its first `USER`-typed
property) and `conversationsService.ts`'s `updateConversation` (notifies
the newly-assigned agent). Every notification write is best-effort
(`.catch(() => {})`) - it can never fail the record/conversation write
it's riding along with. New table required adding to
`packages/db/sql/enable-rls.sql`'s RLS policy list (not automatic from
the migration alone) and regenerating the Prisma client. Does not yet
cover @mentions inside notes - noted as a follow-up, not built.

## 2026-12-10 - Workflow branching (multi-path IF/THEN/ELSE)

Workflows could previously only run one straight-line list of actions -
no "if X do this, else do that" split, the last real gap against
HubSpot's own workflow builder. Added a new `"branch"` action type whose
config holds an ordered list of paths ("arms"), each with its own
condition (reusing the exact same `{property, operator, value}` shape
every other per-action condition already uses) - evaluated in order,
first match wins; a path with `condition: null` is the else/default,
always matches. Any later action can be tagged with a new
`WorkflowAction.branchArmId` to mark it as living inside one specific
path - it only runs if that path won when the branch action was
evaluated for this run; an untagged action (including the branch action
itself and anything after the last tagged action) runs unconditionally,
which is how all the paths "rejoin" without any extra join-point
bookkeeping. `workflowEngine.ts`'s `executeActionsFrom` tracks the
growing set of winning arm ids as it walks the action list; a run that
pauses on a `delay` action inside a path persists that set
(`WorkflowRun.resolvedBranchArmIds`) so a later resume via
`workflowDelayProcessor.ts` re-enters the same path rather than
re-evaluating the branch. `WorkflowBuilder.tsx` gained a branch step
type with a repeatable path editor (label + condition, one path
markable "always/default"), and every other step's editor gained an
optional "Branch path" dropdown listing every path declared by any
branch step in the workflow - the canvas shows a path's steps with a
"Path: step N → label" badge. Deliberately one level deep (no nested
branches in the builder UI, though the data model doesn't forbid it) -
the smallest version that actually closes the gap; see
`docs/ARCHITECTURE.md` -> "Workflow branching" for the full design,
including the known limitation around deleting/editing a path out from
under actions still tagged with it.

## 2026-12-10 - Playbooks embedded on records, with fillable fields and usage tracking

Playbooks (shipped 2026-11-30) was reachable only from a standalone nav
page and was reference-only text - closer to a tagged scripts library
than HubSpot's actual in-record guided tool. Now: a new "Playbooks" panel
on every record detail page (`PlaybookPanel.tsx`) shows every playbook
relevant to that record (its own object type's playbooks, plus general
ones); a playbook can define fillable fields (a checkbox-picked subset of
its target type's properties) that render as a small pre-filled form and
save straight to the open record through the existing record-update
endpoint; and every time a rep expands a playbook on a record, it's
logged (`playbook.used` audit entry) - feeding both that record's own
timeline and a "used N times" count on the standalone Playbooks page.
No parallel subsystem: reuses the existing record-update endpoint for
field saves, the existing audit-log pattern for usage, and a newly
extracted `propertyFields.tsx` (previously private helpers inside
`ObjectWorkspace.tsx`) for rendering fields by type.

## 2026-12-10 - Inbound email threading in Conversations

Conversations (the live-chat inbox) now also handles email: a new
`channel` field (`CHAT_WIDGET`/`EMAIL`) on the same `Conversation`/
`ConversationMessage` models, rather than a parallel inbox. A tenant
gets a per-tenant inbound email URL (`GET
/conversations/inbound-email-address`, surfaced behind a "Connect an
inbox" toggle in `Conversations.tsx`) to hand to an inbound-email
provider (SendGrid Inbound Parse, Postmark, Mailgun Routes); each
received email lands as a new or threaded conversation
(`inboundEmailRoutes.ts`'s `POST /inbound/email/:token`, same
unguessable-token-as-identity pattern as the existing generic inbound
webhook). Threading tries, in order: a matching `Message-ID`/
`In-Reply-To`, then same sender + same normalized subject
(case-insensitive, "Re:"/"Fwd:" stripped), then a new thread. An agent's
reply on an email-channel conversation now sends a real email
(`sendEmail()`, reused as-is) in addition to the usual conversation
row, correctly threaded via `In-Reply-To`/`References`. Wiring a real
inbound-email provider needs the tenant's own account/DNS setup and
wasn't exercised live here - same caveat as outbound SMTP and every
other scaffolded integration in this app.

## 2026-12-09 - Power dialer

Added a power dialer (`PowerDialer.tsx`, linked from a new "Power dial"
action on any list whose object type has a phone-type property, and from
a `Sales` nav entry at `/power-dialer`): pick a list, then step through
its records one at a time - call, log an outcome (`CALL_OUTCOMES`), and
the queue advances automatically to the next contact with a phone number,
ending on a "Dialed N of M" summary. Built entirely by recomposing
existing machinery - `placeCall`, `setCallOutcome`, `listCallActivities`,
and `getListRecords` - no new backend routes, no new persisted state; the
queue and progress live only in the component's own state, so refreshing
or leaving the page simply ends the session. The phone property is found
generically (first property on the object type with `fieldType ===
"PHONE"`), not hardcoded to `contact`, so it works for any dialable
object type.

Documented limitation, not a bug: Nova's calling integration is a
two-leg click-to-call model (Twilio rings the rep's own phone first, then
bridges to the contact once they pick up) with no browser Voice SDK. That
means the power dialer re-rings the rep's phone for every contact in the
queue, rather than connecting seamlessly in-browser the way HubSpot's
(WebRTC-based) power dialer does. Building real browser calling would
mean adding Twilio Voice SDK support, which is a much larger, separate
piece of work and wasn't asked for here.

## 2026-12-09 - Manual meeting logs now sync to Google Calendar

The public booking page already creates a real Google Calendar event when
a visitor books a slot, but quick-logging a Meeting manually from a
record's detail page (`EngagementComposer.tsx`) only ever created the CRM
record - no calendar involvement at all. Closed that gap:
`engagementsService.ts`'s `logEngagement` now attempts the same sync
(`calendarService.createEvent`) for a logged meeting, best-effort - it's
skipped for non-USER actors (the AI assistant logs meetings too, but has
no personal calendar), and a user with no Google Calendar connected (or a
transient API failure) still gets the CRM record, just without the sync;
the response carries a `calendarSync` result so the composer can show a
soft notice ("Meeting logged, but not synced..."), matching the existing
"logged, soft-failed the side effect" pattern already used for invite
emails. Added an optional duration selector (15/30/45/60 min, default 30)
to the meeting quick-log form - needed to compute an end time, which
Google Calendar events require. When it syncs, the Google event link is
stored in the meeting record's existing `location_url` property (same
field the real calendaring flow would use) and, when the origin record is
a contact, their email is invited as an attendee.

## 2026-12-09 - Left icon-rail nav, replacing the top hub-tab row

Nova's main nav was a horizontal row of hub tabs under the header
(`HubNav.tsx`), each opening a dropdown below it. HubSpot's current nav is
a narrow left-hand icon rail instead - clicking a hub's icon opens a
flyout panel of its links to the right. Replaced `HubNav.tsx` with
`SideNav.tsx`: same hub data (`navGroups.ts`'s `BASE_GROUPS`, unchanged)
and the same interaction model (one open panel at a time, closes on
outside click/Escape/navigation), just re-rendered as a vertical icon
column instead of a horizontal tab strip. Added a small inline SVG icon
per hub (Home, CRM, Marketing, Sales, Service, Automation, Reporting,
Tools, Custom objects) rather than pulling in an icon library - no new
dependency. `.app-shell` is now a row (rail + a `.app-main` column holding
the existing header/content), not a column with the nav as a second header
row. The gear (Settings/Billing) and avatar (account) menus stay in the
top bar, unchanged - the rail is navigation-only, matching HubSpot's own
split between the rail and the top-right menus.

## 2026-12-09 - Rich account dropdown + self-service profile/password

HubSpot's header has two distinct menus: a gear icon for Settings/Billing
navigation, and a separate avatar dropdown for the signed-in person's own
account (profile, billing, sign out). Nova only had the former
(`AdminMenu`) - the header's user block was a bare `{name} {role} [Log out]`
row. Added `AccountMenu.tsx`: an avatar (initials) dropdown with name/email,
"Profile & Preferences", the account name + ID, a capability-gated "Create
a user" link that deep-links straight into the Users & Teams invite
slide-over (`/settings?tab=team&invite=1` - `TeamTab` now reads an
`invite=1` query param to auto-open it), "Account & Billing", and
"Sign out". HubSpot's marketing-only items (Academy, Checklists, Product
Updates, "Share navigation feedback", Pricing & Features, Training &
Services, Privacy policy) have no real Nova destination and were
deliberately left out rather than linking somewhere fake.

Building a real destination for "Profile & Preferences" surfaced a genuine
gap: Nova had an admin-only `updateUserRole` (another user's role) but no
way for a user to change their own name or password. Closed it:
`usersService.ts` gained `updateOwnProfile`/`changeOwnPassword` (the
latter re-verifies the current password via the existing bcrypt
`verifyPassword` helper before hashing and saving a new one, throwing a
new `InvalidCurrentPasswordError` - mapped to 400 in `server.ts` - on a
mismatch), exposed as `PATCH /users/me` and `PATCH /users/me/password`.
New `Profile.tsx` page (name-edit form + change-password form, both using
the existing `.settings-section`/`inline-form` primitives from the
Settings redesign). 3 new integration tests cover rename, wrong-current-
password rejection (hash left untouched), and a correct-password change.

## 2026-12-09 - Settings visual overhaul, part 2 (API & Webhooks, Connected apps)

Same primitives from part 1 (`.settings-section` card, `SlideOver`,
`.btn-danger-link`/`.btn-secondary`), applied to the two remaining
Settings destinations. `IntegrationsSettings.tsx`'s three panels
(private app tokens, outgoing webhooks, incoming webhooks) each became
a card with "+ Create ..." opening a slide-over instead of an
always-open inline form; "Revoke"/"Delete" became red text links.
`ConnectedApps.tsx` (already close to the target look, using an
existing `.status-pill` system) just got wrapped in the same card and
"Disconnect" restyled as a danger-link. Completes the Settings visual
pass - every destination now shares one consistent card/button/
slide-over language.

## 2026-12-09 - Settings visual overhaul, part 1 (Users & Teams, Objects & properties)

Settings looked like a working prototype, not HubSpot: every button
(Save, Cancel, Remove, Delete) rendered as the same filled orange
primary CTA with no visual hierarchy, the "Invite someone"/"Add
property" forms were always-open inline forms that pushed the rest of
the page down, and Objects & properties stacked every object type's
entire property list vertically forever - unusable past a handful of
types. Added a small reusable set of primitives (`.btn-secondary`/
`.btn-danger-link` button variants, `.settings-section` card with a
title + primary action header, a `SlideOver` panel component, colored
`RoleBadge`s, an `.object-type-picker` pill row) and applied them to
`TeamTab`, `PermissionSetsSection`, `TeamsSection`, `ObjectsTab`/
`ObjectTypeCard`/`PropertyRow`, `AccountTab`, `EmailTab` and
`CallingTab`. Objects & properties now has a real properties data table
per object type, selected via a pill picker, with "+ Create property"
opening a slide-over instead of an always-visible form. Pure visual/
structural change - no backend, no behavior change to any save/invite/
permission flow. `IntegrationsSettings.tsx`/`ConnectedApps.tsx` are next
(part 2).

## 2026-12-09 - Pre-built report/dashboard templates

Building a custom report from scratch (object type + group-by property +
aggregate + chart type) is powerful but asks a new tenant to already know
which properties matter. Added `reportTemplates.ts`: a fixed, hand-picked
list of 9 common report "recipes" across contacts, companies, deals,
tickets and tasks (e.g. "Contacts by lifecycle stage", "Pipeline value by
deal type"), each referencing only seeded default properties. New
`GET /report-templates` lists them; `POST /report-templates/:key/create`
creates a real `CustomReport` from one with a single click (optionally
overriding its default name). `CustomReports.tsx` shows them above the
existing manual builder as a "Start from a template" picker. Same
code-constant pattern as the landing-page starter templates
(`pageGoals.ts`) - these are a fixed recipe list, not tenant-customizable
data, so no migration was needed.

## 2026-12-09 - Record-association type-ahead search

The sidebar's per-card "+ Add" loaded every record of a type into one
`<select>` - unusable once a tenant has more than a handful. Added
`search` to `listRecords` (a DB-level, case-insensitive `primaryLabel`
match - generic across every object type, unlike the existing ad-hoc
`filter`, which needs a property name that varies per type) and replaced
the giant dropdown with a debounced type-ahead search box + results
list, same "wait for the user to pause typing" pattern as every other
search box in this app.

## 2026-12-09 - Canned-reply snippets in the SMS composer

`EmailComposer.tsx` already prefilled from the generic `canned_reply`
object type; `SmsThread.tsx`'s composer didn't. Added the identical
`api.listRecords("canned_reply")` + "Insert snippet..." picker, loaded
once on mount (this thread is always visible, unlike the email
composer's collapsed-until-clicked form) - no backend changes, pure
reuse of an existing mechanism.

## 2026-12-09 - Call-outcome picklist

HubSpot-parity gap: `CallActivity.status` is a technical delivery status
(QUEUED/RINGING/.../COMPLETED/FAILED/NO_ANSWER), not a business-level
result - there was no way to record "Connected", "Left voicemail", etc.
Added `CallActivity.outcome` (plain string validated against a fixed
`CALL_OUTCOMES` list at the API layer, same convention as `EmailBlast.
winnerMetric`), settable in two places: at manual-log time
(`EngagementComposer.tsx`'s Call form), or afterward on ANY call - real
(Twilio-tracked) or manually logged - via a new inline-editable dropdown
on the Calling page's own table (`PATCH /calling/calls/:callId/outcome`).
A real call's outcome usually isn't known until after it ends, so
"afterward" is the common case, not an afterthought.

## 2026-12-09 - Company parent/child hierarchy

HubSpot-parity gap: no way to express that one Company is a subsidiary/
branch of another. Built on the EXISTING generic Association model with
a fixed, reserved label (`company_parent`) rather than a new schema
column - `fromRecordId` is the child, `toRecordId` is the parent.
`companyHierarchyService.ts` enforces "one parent per company" (setting
a new parent replaces, rather than adds to, any existing one) and "no
cycles" (walks the proposed parent's own ancestor chain before allowing
it) explicitly in application code, rather than relying on the generic
`AssociationDefinition.cardinality` mechanism - its `ONE_TO_MANY`
semantics restrict whichever side is `toRecordId`, which reads confusingly
for "one parent, many children" and would have been easy to get backwards.
A new "Company hierarchy" section (self-hides for every object type
except "company", same pattern as `SlaCountdown`/`CampaignAssets`) shows
the ancestor breadcrumb and direct children, with a picker to set/clear
the parent.

## 2026-12-09 - Workflow goal criteria + re-enrollment

HubSpot-parity gap, closed from both directions at once. **Goal
criteria**: a workflow can now set a condition (`WorkflowDefinition.
goalCondition`, a `FilterConfig`) that, once met, takes a record out of
the workflow immediately - checked at enrollment (already met -> skip
every action, logged as a new `GOAL_MET` run status instead of a normal
completion) and again when a `WAITING` run wakes up from a delay step
(met by then -> exit without running the remaining actions, since real
time passed and the record may have reached the goal independently of
this workflow). **Re-enrollment**: `evaluateTriggers` never deduplicated
enrollments at all before this - every matching trigger always created a
new run, with no way to say "only once." `allowReenrollment` defaults
true specifically to preserve that exact pre-existing behavior for every
workflow that already exists; a tenant can now opt into HubSpot's
stricter "once per record" mode. Both editable from a new "Settings" tab
on the workflow builder.


## 2026-12-09 - Landing page goal-tagged starter templates

HubSpot-parity gap: every new landing page started as a blank canvas.
Added `LandingPage.goal` (one of `lead_generation`/`click_through`/
`event_registration`/`coming_soon`/`thank_you`) plus a fixed set of
starter block layouts (`pageGoals.ts`) built entirely from this app's own
existing block types - no new rendering path. Picking a goal at creation
time seeds `blocks` with that layout (a form/button block included with
an empty id, same "wire it up afterward" posture as adding one by hand);
leaving it blank keeps today's behavior exactly as it was. The page list
shows the goal as a tag next to each page.


## 2026-12-09 - Scheduled blog publishing

HubSpot-parity gap: `BlogPost` already had tags end-to-end (model,
service, UI), but publishing was manual-only (draft/published, no
future-dated schedule). Added `scheduledAt` to `BlogPost` - deliberately
NOT a third value on the shared `LandingPageStatus` enum, since that
would also reach `LandingPage`/the other model reusing it, which was
never asked for. "Scheduled" is just a DRAFT post with a future
`scheduledAt`; new `blogScheduleProcessor.ts` (same `FOR UPDATE SKIP
LOCKED` claim shape as the social-post scheduler - the closer
minute-granularity precedent than the hour-scale workflow-delay/email-A/B
pollers, polling every 60s) flips it to PUBLISHED once due, stamping
`publishedAt` to the *intended* scheduled time rather than whenever the
poller happened to tick. A manual publish/unpublish always clears a
pending schedule. New `PATCH /blog/posts/:postId/schedule` (`scheduledAt:
string | null`); the Blog page shows a datetime picker + "Schedule" when
a post is a draft, or "Scheduled to publish at X" + "Cancel schedule"
once one is set.

## 2026-12-08 - Settings navigation regrouped

Flagged against a batch of HubSpot settings screenshots: Settings used a
flat `.tabs` bar (Team / Objects & properties / Account / API & Webhooks /
Connected apps), and "Account" had become a grab-bag - tenant rename, the
customer portal link, email deliverability/suppressions, AND the Twilio
calling connection all crammed into one tab, where HubSpot treats email
deliverability and calling setup as their own settings categories, not
sub-sections of "Account". Replaced the flat bar with a HubSpot-style
grouped left-rail nav (new `.settings-nav`, not a restyle of the shared
`.tabs` class other pages still use): "Account Management" (Account,
Users & Teams, Objects & properties), "Email & Calling" (Email, Calling),
"Integrations" (API & Webhooks, Connected apps). `EmailSuppressionsSection`/
`TwilioSection` moved out of `AccountTab` into their own `EmailTab`/
`CallingTab` - purely a relocation, neither section's own logic changed.
"Team" was also relabeled "Users & Teams" to match HubSpot's own naming.

## 2026-12-08 - Invite-a-teammate no longer hard-fails on email delivery

Found live: inviting someone from Settings -> Team threw a bare
`internal_server_error`. `inviteUser` called `sendEmail` with no
try/catch, so an environment with no SMTP configured (or any transient
send failure) took the whole invite down with it, even though the
invite's accept link is a self-contained signed JWT that's valid the
moment it's created, independent of whether the notification email ever
arrives. The email send is now best-effort: a failure is caught and
logged, the invite still succeeds, and the response carries `emailSent`
plus the `acceptUrl` itself so Settings can show "copy this link and
share it directly" instead of silently failing.

## 2026-12-08 - Record detail sidebar

Flagged from a live screenshot of a Contact record page: the record
detail view was a single flat column (properties, then every association
in one plain `<ul>`, then a global "Associate with..." form) that topped
out well short of the viewport inside `.app-content`'s 1100px cap,
leaving a dead strip of background on the right - HubSpot's own record
pages use that space for a right-hand sidebar of per-associated-type
cards. Added one: `RecordSidebar.tsx` groups the record's existing
associations by the other record's object type into cards ("Deals (3)",
etc.), each with up to 5 linked records, a "View all" toggle, and its own
scoped "+ Add" form. Card set/order is a new per-user preference
(`RecordSidebarPreference`, `GET/PUT
/record-sidebar-preferences/:objectTypeName` - mirrors the existing
list-column-preference pair exactly), editable via a "Customize sidebar"
panel that reuses the list view's own checkbox-plus-reorder UI. The old
flat association list and global associate form are gone; both are
replaced by the sidebar.

## 2026-12-07 - A/B subject-line testing for Email Blasts

HubSpot-parity feature flagged in this session's audit: Email Blasts had no
variant concept at all - every blast was a single subject/body sent to
100% of the list in one shot. `EmailBlast` gained `subjectB` (its presence
marks a blast as an A/B test, same "optional plain field, no separate
boolean" convention as `LandingPage.customThemeId`), plus `testPercent`,
`winnerMetric` (`open_rate`/`click_rate`), `testDurationHours`,
`testSentAt`, `finalizeAt`, and `winningVariant`. `status` gains a new
value in practice, `"testing"`, between `"draft"` and `"sent"`.
`EmailSendLog` gained `blastId`/`variant` so each send can be attributed
back to its blast/variant for open/click-rate comparison.

Sending a test blast (`sendEmailBlastTest`, dispatched from
`sendEmailBlast` when `subjectB` is set) sends only to a deterministic
`testPercent`% sample of the list's current membership, split ~50/50
between variant A (`subject`) and variant B (`subjectB`) - same body for
both, subject-line-only testing. New `emailBlastTestProcessor.ts` polls
every 5 minutes (same shape as `workflowDelayProcessor.ts` - `FOR UPDATE
SKIP LOCKED` claim, one poller per API instance) for blasts whose
`finalizeAt` has passed and calls `finalizeEmailBlastTest`, which picks the
winner by the chosen metric (ties go to A, same open/click-rate
definition as `reportsService.ts`'s communications analytics), then sends
the winning subject to everyone on the list's current membership who
wasn't already part of the test sample. A manual "pick winner now" route
(`POST /email-blasts/:blastId/finalize-test`) bypasses the timer, matching
HubSpot's own manual-finalize button. New `GET
/email-blasts/:blastId/variant-stats` backs live per-variant standings
(sent/opened/open rate/clicked/click rate) in the UI while a test is
running, and the final result once finalized.

## 2026-12-07 - Campaign lifecycle + unified assets view

The biggest marketing gap flagged in this session's HubSpot audit:
Nova's `campaign` object had no lifecycle fields and no "what's actually
on this campaign" view. Added HubSpot-matching lifecycle properties
(`status` now planned/in_progress/active/paused/completed, plus
`end_date`/`goal`/`audience`). Email blasts, landing pages, blog posts,
lead forms, and social posts each gained a `campaignId` column (none are
`CrmRecord`-backed, so they couldn't use the generic Association model);
new `campaignAssetsService.ts` aggregates all five into one unified list
per campaign, surfaced via a new "Assets" section on the campaign's
record page with an "attach an existing asset" picker.

## 2026-12-07 - Deal-rot staleness badge

A cheap, differentiating feature flagged in this session's HubSpot audit:
HubSpot doesn't surface "this deal has gone quiet" well natively. New
bulk `getLastActivityTimestamps` (one `groupBy` query per activity source
- AuditLog/Note/CallActivity/SmsMessage/EmailSendLog - instead of N full
timeline fetches), exposed via `POST /records/last-activity`. The Pipeline
Board now shows a "⚠ Nd inactive" badge (amber at 7+ days, red at 14+)
on any card with no real activity, skipped on closed-won/closed-lost
cards. Generic - not nested under an object type, so the same lookup
works for any pipelined object type, not just Deal.

## 2026-12-07 - Workflow delay action

The single biggest automation gap identified in this session's HubSpot
audit: workflows could run a list of actions in sequence but had no way
to pause and wait before continuing, unlike HubSpot's first-class "Delay"
action. Added a new `delay` workflow action type (`{ durationHours }`)
that pauses a workflow run (`WorkflowRun.status = "WAITING"`) and a new
5-minute background poller (`workflowDelayProcessor.ts`) that resumes runs
once their delay has elapsed, picking up exactly where the run left off
(including the trigger-cascade depth guard). Added "Delay" to the
action-type picker in the workflow builder UI, with a "Waiting" status
pill and a "resumes in ..." hint in the run history.

## 2026-12-07 - Cross-record "My Tasks" queue

The single highest-value item requiring a new top-level surface found in
this session's HubSpot engagement-channels audit: a task was previously
only discoverable on whatever record it was logged from (via
Associations) - there was no cross-record view of everything a rep needs
to do today, a core daily HubSpot workflow.

- `MyTasks.tsx` (new), routed at `/my-tasks`, linked from the CRM nav
  group ahead of Contacts. Not new data or a new backend endpoint - `task`
  is already an ordinary generic object type, so this is purely a saved
  view/filter over the existing generic `GET /records/task` list endpoint
  (property-condition filter on `assigned_to_user_id`), the same mechanism
  every tenant-defined List already uses. No per-object-type branching.
- "My Tasks" = tasks whose `assigned_to_user_id` (task's real, already-
  seeded USER-typed assignee property) is the current user - not
  `createdBy`, which would also catch tasks you logged but assigned to
  someone else, and miss tasks someone else assigned to you.
- Tabs: Overdue / Due today / Upcoming / Completed / All, bucketed
  client-side from `due_date`/`status`. Each row resolves and links to the
  task's associated origin record (whatever contact/deal/etc. it's about)
  via the existing associations endpoint, and has an inline "Mark
  complete" action.
- See docs/ARCHITECTURE.md -> "Cross-record My Tasks queue".

## 2026-12-07 - One-off email composer

HubSpot's record pages have "send an email" as a first-class action;
`emailSender.ts`'s `sendEmail()` was previously only reachable through an
`EmailSequence` step.

- `sendEmail()` already supported a record-scoped send with no
  `sequenceId` - the only gap was a route to reach it that way. New
  `POST /records/:objectTypeName/:id/emails` in `emailRoutes.ts`, same
  nested auth/visibility shape as the existing record-scoped SMS route.
  No send-path code duplicated - calls the identical function a sequence
  step calls.
- `EmailComposer.tsx` (new): a collapsed-until-clicked composer beside
  `EngagementComposer.tsx`, prefilling "to" from the record's own `email`
  property when present, with an "Insert snippet" dropdown reusing the
  existing generic `canned_reply` object type. Past sends (one-off or
  sequence-driven) show up in `RecordTimeline.tsx`'s existing "Emails"
  filter tab, not re-listed a second time here.
- New integration test confirms a sequence-less send is logged with
  `sequenceId: null` and surfaces in the record's timeline with
  `kind: "email"`.
- See docs/ARCHITECTURE.md -> "One-off email composer".

## 2026-12-07 - Ticket SLA countdown

HubSpot's Service Hub shows a live first-response/time-to-close SLA clock
on tickets; Nova had `SlaRule` escalation (`slaService.ts`'s
`processSlaRules()` poller) but nothing visible counting down.

- `slaService.ts`: new `getSlaStatusForRecord()` - read-only, computed
  (no schema change), returns one entry per currently-matching active
  `SlaRule` on a record's object type, with `dueAt`/`status`
  (`on_track`/`at_risk`/`overdue`) derived from the exact same
  `createdAt + thresholdHours` arithmetic the escalation poller already
  uses, so the live countdown and the poller can never disagree about
  when "overdue" starts.
- New `GET /records/:objectTypeName/:id/sla-status` route, same
  auth/visibility shape as the existing record-scoped SMS route.
- `SlaCountdown.tsx` (new): one pill per matching rule on a record's
  detail view, client-side countdown refreshed every 30s from the
  already-fetched `dueAt`. Renders nothing for the overwhelming majority
  of records (any object type with no active SLA rules) - mounted
  unconditionally in `ObjectWorkspace.tsx` with no per-object-type
  branching.
- 3 new integration tests in `slaService.integration.test.ts` (on-track,
  overdue + at-risk boundary, condition-no-longer-matches +
  already-escalated) - all passing against live Postgres.
- Not done this pass: an SLA column on the generic object-list view -
  would need a bulk/batch status endpoint to avoid one request per row;
  left as a follow-up rather than rushed.

## 2026-12-07 - HubSpot-parity default properties, timeline filters, proactive dedup

A small batch of HubSpot-parity gaps, all closed through existing
machinery (seeded `PropertyDefinition` rows, client-side filtering, the
existing dedup scan) - no schema migration, no per-object-type branching.

- New default properties, seeded like every other default property (see
  `seedDefaults.ts`'s `OBJECT_TYPE_DEFS`, backfilled to existing tenants by
  `backfillObjectTypes.ts`): Contact `lifecycle_stage`, `lead_status`,
  `job_title`; Company `industry`, `number_of_employees`,
  `annual_revenue`, `city`, `country`, `website`; Deal `deal_type`,
  `priority`, `forecast_amount`.
- Activity-type filter chips (All / Notes / Emails / Calls / SMS / Tasks /
  Meetings / Property changes / Website activity) on the record timeline
  (`RecordTimeline.tsx`) - pure client-side filtering of the already-fetched
  timeline by `kind`, no API change.
- Data Quality page (`DataQuality.tsx`) now proactively scans every
  `isUnique` property of every object type for duplicates on page load and
  shows a banner with the count, instead of requiring a manual object
  type + property pick and a "Scan for duplicates" click first.
- See docs/ARCHITECTURE.md -> "HubSpot-parity default properties, timeline
  filters, proactive dedup".

## 2026-12-05 - Communications analytics

HubSpot shows open/click rate for email; this extends the same kind of
channel-level reporting to Calls and SMS too, as one new "Communications"
section on the Reports page.

- New `getCommunicationsAnalytics` (`reportsService.ts`) - purpose-built,
  not routed through `CustomReport`'s generic groupByProperty model, since
  `EmailSendLog`/`CallActivity`/`SmsMessage` aren't `CrmRecord`s and that
  model has no way to aggregate them. Live-computed on every call, no
  caching - same philosophy as every other report in this app.
- Email: open rate, click rate, failed/suppressed rate. Calls: connect
  rate (`COMPLETED` ÷ outbound calls), no-answer rate, average duration.
  SMS: delivered rate, failed/undelivered rate, replies received, and
  currently-opted-out count (a real differentiator stat HubSpot doesn't
  surface).
- Trend charts are bucketed by WEEK (last 12), not day: `Charts.tsx`'s
  hand-rolled `LineChart` labels every point with no collision handling,
  so a 30-point daily series would render as unreadable overlapping text;
  12 points is what it already handles cleanly elsewhere. No new charting
  library, reuses `BreakdownChart` as-is.
- New `@@index([tenantId, createdAt])` on `CallActivity`/`SmsMessage` (
  `EmailSendLog` already had one) - this report aggregates by tenant +
  date range across all three.
- See docs/ARCHITECTURE.md -> "Communications analytics".

## 2026-12-05 - Two-way SMS

HubSpot's own SMS is notoriously weak - it's bolted onto Conversations, has
no real compliance automation, and surfaces almost nothing about why a text
failed to deliver. Built a real two-way SMS mini-app instead, reusing the
exact same per-tenant Twilio number `TwilioConnection` already provisions
for calling - no second onboarding step, no new credentials.

- New `SmsMessage`/`SmsOptOut` models. `SmsMessage` reuses the existing
  `CallDirection` enum and tracks Twilio's own delivery status (including
  its error code on a failed send, surfaced directly in the UI - something
  HubSpot's own SMS doesn't expose well).
- Real compliance automation, the actual differentiator vs. HubSpot: a
  reply of STOP/STOPALL/UNSUBSCRIBE/CANCEL/END/QUIT opts the number out and
  **blocks** future sends (`sendSms` throws `SmsOptedOutError`, not just a
  UI warning); START/UNSTOP/YES re-opts in; HELP gets a support auto-reply.
  All three send a real auto-reply TwiML back to the carrier.
- New `SmsThread.tsx` - a dedicated chat-bubble conversation thread on every
  record's detail page (not folded into `EngagementComposer`, since sending
  a text is a live action and a reply can arrive while the rep is looking
  at the page - it's the one section that polls, every 10s). Phone number
  prefills from the record's own `phone` property when it has one, always
  editable. A live GSM-7 segment counter.
- New `send_sms` workflow action (`workflowEngine.ts`), modeled on the
  existing `send_email` action - same `{{property}}` templating, same
  "throws when the record has no usable destination" contract.
- Also now shows up in the record's unified Activity timeline alongside
  calls/emails/notes.
- Documented limitation: a tenant that connected calling *before* this
  shipped won't have inbound SMS working on their already-provisioned
  number (Twilio's `SmsUrl` wasn't set at purchase time) until they
  disconnect and reconnect Twilio under Calling settings.
- See docs/ARCHITECTURE.md -> "Two-way SMS".

## 2026-12-05 - Manual engagement logging

HubSpot-parity gap: every object's record page was missing the one thing
every HubSpot object page has - a way to log a Note, a Call, a Task, or a
Meeting directly from the record you're looking at. The activity timeline
was entirely automatic/read-only before this.

- New `Note` model; `CallActivity` gained a `notes` column for manually
  logged calls (direction/duration/what-was-discussed, no live Twilio call
  involved).
- Quick-logging a Task or Meeting reuses the existing `task`/`meeting`
  object types and associations outright - no new models for those two.
- New `EngagementComposer.tsx` (Note/Call/Task/Meeting buttons) rendered
  above the record timeline in every object's detail page, generically,
  with zero per-object-type branching.
- `GET .../timeline` now also surfaces manually logged entries, including a
  quick-logged task/meeting showing up on the record it was logged *from*,
  not just the new task/meeting's own page.
- See docs/ARCHITECTURE.md -> "Manual engagement logging".

## 2026-12-04 - Workflow execution transparency

HubSpot-switcher complaint: a workflow's enrollment history says it ran, not
*why* each action did or didn't fire.

- New `WorkflowRun`/`WorkflowRunStep` models, written additively alongside
  the `AuditLog` rows `workflowEngine.ts` already wrote for every action
  outcome - one run per matched enrollment, one ordered step per action
  attempted, with a derived `SUCCESS`/`PARTIAL_FAILURE`/`SKIPPED`/`FAILED`
  status.
- `GET /workflows/:workflowId/runs` (paginated) and `GET
  /workflows/:workflowId/runs/:runId` (full step trace).
- `WorkflowBuilder.tsx` gained a "Builder" / "History" tab - History lists
  runs with a status pill and record link, expandable to each step's
  plain-language summary and, on failure, its exact error message.
- See docs/ARCHITECTURE.md -> "Workflow execution transparency".

## 2026-12-04 - Property groups, pinned properties, and change history

HubSpot-parity gap: every object type's record-detail page was one flat,
undifferentiated list of every property, with no "most important fields
first" treatment and no way to see what a field used to be.

- `PropertyDefinition` gained `group` (nullable, null = "Other") and
  `isPinned` - purely record-detail display metadata, read nowhere else,
  so no per-object-type branching anywhere.
- `ObjectWorkspace.tsx`'s `RecordDetail` now shows an always-visible "Key
  properties" panel (the pinned ones) plus a grouped, collapsible "All
  properties" section for the rest - same form, same Save button, just
  reorganized.
- New per-property "History" disclosure, fetched on expand, showing every
  real change to that one property (value, who, when) - derived entirely
  from the existing `AuditLog` trail via new
  `propertyHistoryService.ts`/`GET
  /records/:objectType/:id/property-history/:propertyName`. No new
  storage.
- Seed defaults assign sensible groups/pins per built-in object type.
  Settings' object-type cards gained an inline "Edit" affordance per
  property (label/group/isPinned only) via a new narrow `PATCH
  /object-types/:name/properties/:propertyName`.
- See `docs/ARCHITECTURE.md` -> "Property groups, pinned properties, and
  change history" for the backfill/customization-safety details.

## 2026-12-04 - Marketing landing page

A brand-new visitor used to land straight on the bare signup/login form
(`AuthScreen.tsx`) with no explanation of what Nova is. Added a real
marketing landing page instead:

- New `apps/web/src/LandingPage.tsx` - hero, an AI Assistant spotlight
  with a mock chat example, a six-hub feature grid (Smart CRM,
  Marketing, Sales, Service, CMS & Pages, Operations & automation), a
  "built differently" architecture section, and a final CTA. Built
  entirely from this app's existing design tokens (no new palette, no
  new font, no new npm dependency).
- `apps/web/src/App.tsx`: an unauthenticated visitor now sees
  `LandingPage` first; clicking "Get started free"/"Log in" flips to
  `AuthScreen` (now accepting an optional `initialMode`/`onBack`).
  `/accept-invite` is unaffected.
- Deliberately no fabricated social proof - no fake customer counts,
  logos, or testimonials, since this app has none yet. See
  `docs/ARCHITECTURE.md` -> "Marketing landing page" for why a "built
  differently" section stands in for that instead, and every feature
  claim is checked against something actually shipped in this codebase.

## 2026-12-04 - Connected apps (Settings) vs Marketplace split

Matches HubSpot's own real split between its public App Marketplace
(discover/connect) and Settings -> Integrations -> Connected apps
(manage everything already connected, in one place):

- New `apps/web/src/ConnectedApps.tsx`, mounted as a new "Connected
  apps" tab in Settings (`apps/web/src/Settings.tsx`). One consolidated
  table across every integration category - Calendar & scheduling
  (Google Calendar), Advertising (Google/Facebook/LinkedIn/TikTok Ads),
  Social media (Facebook/LinkedIn/X), Communication (Slack), Accounting
  (QuickBooks) - each row's status and Disconnect action call the exact
  same API functions the matching Marketplace card already uses, so
  state stays consistent whichever page you manage a connection from.
- `apps/web/src/Marketplace.tsx`: renamed its own "Connected apps"
  section to "Featured" (it was a curated subset, not the full picture)
  and added a banner line pointing to the new Settings tab for the
  consolidated view. No connector card's internals changed.
- No backend changes - every status/disconnect endpoint this reads
  already existed and was already tested; this is purely a frontend
  reorganization of how existing data is presented.

## 2026-12-04 - Zapier, Make.com & n8n setup guide

Closes the "connect Zapier/Make/n8n natively" request - honestly, not
with a fake marketplace listing:

- New `apps/web/src/AutomationPlatforms.tsx` page: a platform-by-platform
  (Zapier, Make.com, n8n) quick-start showing exactly how to wire each
  platform's own generic webhook/HTTP tooling up to Nova's existing
  Private app tokens, Outgoing webhooks, and Incoming webhooks - real
  example payloads and a real `curl` example built from the tenant's
  actual `contact` object type, not guessed shapes. See
  docs/ARCHITECTURE.md -> "Automation platforms guide (Zapier/Make/n8n)".
- Getting Nova actually listed in any of those three platforms' app
  directories needs an external, non-code submission to each platform -
  explicitly out of scope for this codebase, documented as such rather
  than faked.
- New card on the Marketplace page ("Connect without code" section)
  linking to the guide; new nav entry under Tools.
- No backend changes - this is pure documentation/UX on top of plumbing
  that already existed and already worked.

## 2026-12-04 - QuickBooks accounting connector (scaffolded)

Another native-app-connection gap closed, same "real OAuth, honest
credential boundary" posture as the ad-platform connectors:

- Full OAuth2 connect/disconnect/status flow for QuickBooks (Intuit), one
  connection per tenant. Its own dedicated OAuth module
  (`modules/accounting/quickBooksOAuth.ts`) since Intuit's token endpoint
  needs HTTP Basic Auth (not form-body credentials) and the callback needs
  to capture an extra `realmId` (QuickBooks company ID) the generic OAuth
  flow has nowhere to put - see docs/ARCHITECTURE.md -> "QuickBooks
  accounting connector (scaffolded)".
- New `QuickBooksCard` on the Marketplace page, same connect/disconnect
  pattern as Google Calendar's card.
- The one real external API call (pushing an accepted Quote to QuickBooks
  as an Invoice) is a reachable, honestly-scaffolded placeholder - it
  throws a clear error explaining it needs a live QuickBooks sandbox
  company to build against, rather than faking success.
- This app's own QuickBooks developer app isn't registered (empty
  `QUICKBOOKS_CLIENT_ID`/`SECRET` by default) - connecting fails loudly
  with a clean, named error until that's set up.

## 2026-12-04 - Workflow creation wizard

Closed another HubSpot-parity gap: creating a new workflow was one cramped
inline form (name + trigger object + trigger event + a free-text property
filter, all at once) even though the existing action-building canvas
already handled adding actions step-by-step.

- `Workflows.tsx`'s "New workflow" form is now a 3-step wizard behind a
  "+ Create workflow" button: name -> trigger (icon-tile grid for the
  event, reusing `WorkflowBuilder.tsx`'s own tile-picker styling, plus an
  object-type dropdown) -> review and create.
- The "property changes" trigger's filter is now a real dropdown of the
  chosen object type's actual properties, replacing a guessable free-text
  input.
- No backend changes - the wizard stages choices in local state and still
  makes a single `api.createWorkflow(...)` call at the end, the same
  request shape the old form already sent.
- Frontend-only: `@nova/web` build clean, full `@nova/api` suite still
  109/109 passing (zero regressions, no new backend tests needed).

## 2026-12-04 - Target accounts (ABM)

Closed another HubSpot-parity gap: there was no way to mark a company as a
strategic target account, see its buying committee, or see its open deal
activity in one place without digging through Company -> Contacts/Deals
manually.

- Two new plain properties on `company` - `is_target_account` (BOOLEAN),
  `target_account_tier` (ENUM: Tier 1/2/3) - reach existing tenants via the
  existing object-type-backfill mechanism. No new object type, no migration.
- The buying committee is the existing free-text-labeled Association
  between a company and its contacts - the association's `label` (e.g.
  "Decision Maker", "Champion") IS the buying-committee role, not a new
  enum or schema concept.
- New `modules/targetAccounts/targetAccountsService.ts` computes open deal
  count/value and buying-committee size live from associations (same
  live-computed philosophy as `rollupsService.ts`, but without requiring a
  tenant to have configured a `RollupDefinition` first - it reads every
  association to a `deal`/`contact` record regardless of label). "Open"
  means the deal's `stage_id` doesn't point at a stage with
  `isClosedWon`/`isClosedLost` set (or has no stage yet).
  `lastActivityAt` is a pragmatic proxy (the company record's own
  `updatedAt`), not a real cross-object activity-log rollup - flagged as a
  known simplification, not built out further here.
- New `GET /target-accounts` / `GET /target-accounts/:companyId` routes,
  both team-visibility-aware (same `RecordViewer` pattern as every other
  record read).
- New `TargetAccounts.tsx` page (list + detail view) added to the Sales
  nav group - toggling an account or its tier reuses the generic
  `PATCH /records/company/:id` route, no new write endpoint needed.

## 2026-12-03 - List view column customization

Record list pages (`ObjectWorkspace.tsx`) always rendered every property of
an object type as a table column - no way to hide, show, or reorder them,
unlike HubSpot's per-view column editor. Added one.

- `List.columns` (new nullable JSON column, ordered `string[]` of property
  names) lets a saved view remember its own column layout alongside its
  existing `filterConfig`. `null` means "show every property" - today's
  behavior, unchanged for every view that doesn't touch this.
- New `ObjectListPreference` model + migration
  (`add_object_list_preference`) covers the one list view that was never
  backed by a `List` row: the default "All `<objects>`" tab. One row per
  `(tenant, user, objectType)` - a personal display preference, not a
  tenant-visible setting, so it isn't audit-logged.
- `PATCH /lists/:listId/columns` updates a saved view's columns (`null`
  clears back to "show all"). `GET`/`PUT /object-list-preferences/:objectTypeName`
  cover the default-tab preference, scoped to the session user.
- `ObjectWorkspace.tsx` gained an "Edit columns" button opening a simple
  checkbox + up/down-reorder panel (no new UI library) - applies either to
  the active saved view or the signed-in user's default-tab preference,
  and a freshly-saved view now carries whatever columns were visible at
  save time.

## 2026-12-03 - Help desk agent workflow

Tickets previously had zero staff-facing workflow (only the generic Object
Workspace, same as any other object type, plus a customer-facing portal).
Added a real agent workflow: queues, assignment rules, canned replies, and a
"my open tickets" view.

- **Queues** reuse the existing generic Pipeline system (no new model) - a
  default "Support" pipeline (New / Open / Waiting on customer / Closed) is
  created for every tenant, idempotently, at signup and via a one-time boot
  backfill for existing tenants.
- **Assignment rules** (`TicketAssignmentRule`, new Prisma model + migration
  `add_ticket_assignment_rules`) evaluate in order, first active match
  wins; within that rule's candidate pool, the ticket goes to whoever
  currently has the fewest open tickets (least-loaded, same reasoning as
  the round-robin meeting-assignment feature), not strict alternation.
  Unmatched tickets are left unassigned rather than erroring.
- **Canned replies** are a new `canned_reply` object type managed through
  the existing generic record CRUD - no dedicated routes.
- The staff-facing reply flow (`modules/helpdesk/helpDeskService.ts`)
  mirrors the customer-facing portal's ticket/reply pattern (same
  `ticket_reply` object type and `"reply_to"` association), but with no
  contact-ownership check and `author_type: "staff"`. A customer-filed
  portal ticket now also gets the default pipeline placement and
  auto-assignment a staff-created one gets.
- New `ticket.status`/`owner_id`/`pipeline_id`/`stage_id` properties
  reach existing tenants via the existing object-type backfill mechanism.
- New frontend page `HelpDesk.tsx` ("My open tickets" / "Queues" /
  "Canned replies" / "Assignment rules" tabs, plus a ticket detail panel
  with the full reply thread and a canned-reply-assisted composer), added
  to the Service nav group.

See `docs/ARCHITECTURE.md` -> "Help desk agent workflow" for the design
reasoning (why queues reuse pipelines, why assignment is least-loaded, and
the staff-vs-portal reply split).

## 2026-12-03 - Slack notifications (real Marketplace install)

The Marketplace's "Connected apps" section previously listed Slack as a
"Coming soon" placeholder alongside Gmail and Microsoft 365. Slack now has a
working connection: a tenant pastes their own Slack Incoming Webhook URL
(generated from their Slack workspace, no OAuth app registration needed),
Nova encrypts and stores it (`SlackIntegration`, one row per tenant), and
a tenant can send a test message or disconnect at any time from the
Marketplace card.

The webhook URL is validated twice - `assertPublicHttpUrl` for the general
SSRF guard, then a hostname check requiring exactly `hooks.slack.com` - and
every outbound POST goes through the existing `safeFetch` dispatch-time
guard, same as every other outbound-URL feature in Nova.

The actual notification path is a new Workflow action, `send_slack_message`,
not a hardcoded trigger. Since Nova's workflow engine already fires on
generic triggers like `property_changed` across every object type, a tenant
gets "notify Slack when a deal's stage changes" or similar for free by
adding this action to an existing workflow with a `{{property}}` template -
no new trigger plumbing required. See docs/ARCHITECTURE.md -> "Slack
notifications" for the full breakdown.

This closes the "Marketplace has no real installs" item raised after the
8-item HubSpot-parity audit (see the 2026-12-03 "part 4" entry below). Gmail
and Microsoft 365 remain "Coming soon" - those need a real registered OAuth
app, unlike Slack's webhook model. The one remaining queued item is a proper
help-desk agent workflow; see docs/ROADMAP.md.

## 2026-12-03 - HubSpot-parity pass, part 4: custom theme packaging

Pages can now use a tenant-defined custom theme - name, four colors, and
a font - stored as an ordinary record (same generic-object-model pattern
`product` already uses), on top of the existing fixed 4-value `PageTheme`
enum, which is untouched. `LandingPage` gained one nullable column,
`customThemeId`, that takes precedence over the enum when set. This is
the 8th and final item from the original HubSpot-parity audit - all 8
gaps identified on 2026-12-03 have now shipped.

The interesting part is security, not the feature itself: a custom
theme's colors/font are, by definition, tenant-authored values reaching a
public page - exactly what `pageRenderer.ts`'s own trust-boundary comment
has always said theme CSS deliberately wasn't. Since a tenant can edit
the underlying record's fields directly through the existing generic
records API (bypassing anything the builder UI enforces), the real
safety net had to be render-time, not assignment-time: every render,
each color is checked against a strict hex-color regex and the font
against a small hardcoded safelist, field-by-field, falling back to the
built-in DEFAULT theme's value for just that one field on anything
invalid - never the whole theme, and never anything resembling `;`, `}`,
or `url(...)` reaching the `<style>` block. The builder UI only offers
`<input type="color">` and a closed font `<select>`, so the common path
already produces output that passes this validation; it exists for the
direct-API-call case. See docs/ARCHITECTURE.md -> "Custom theme
packaging" for the full breakdown, including why the DB lookup had to
move into the route handlers rather than `pageRenderer.ts` itself (kept
synchronous and DB-free, as it already was).

Two related items remain, raised separately by the user after this
8-item audit (not part of it): real marketplace installs, and a proper
help-desk agent workflow. See docs/ROADMAP.md.

## 2026-12-03 - HubSpot-parity pass, part 3: TikTok Ads connector

Added a TikTok Ads connector alongside the existing Google/Facebook/
LinkedIn Ads ones - but NOT through the same generic OAuth plumbing those
three share, because TikTok's Marketing API OAuth genuinely doesn't speak
the same wire format (different param names, a JSON token request instead
of form-urlencoded, a wrapped response). Building it on the shared path
unchanged would have compiled fine and looked identical to the other
three while silently being broken against the real API. Gave it its own
small, correct implementation instead (`modules/ads/tiktokAdsOAuth.ts`),
branched into the shared connect/disconnect/storage code at exactly the
two points where the wire format actually differs. One migration: adding
`TIKTOK_ADS` to the `AdPlatform` enum. Same posture as the other three -
real OAuth code, blocked on the user's own TikTok developer app
credentials, not on anything in this codebase. See docs/ARCHITECTURE.md
-> "Ad platform integrations (scaffolded)" for the full wire-format
breakdown.

Still pending from the same 8-item list: custom theme packaging, real
marketplace installs, and a proper help-desk agent workflow. See
docs/ROADMAP.md.

## 2026-12-03 - HubSpot-parity pass, part 2: round-robin meeting assignment

Booking pages can now rotate bookings across a team instead of always
going to one host: pick who's in the pool, and each new booking goes to
whoever's both free at that slot and has the fewest existing meetings from
that page - not strict alternation, since that would hand an unavailable
host's turn to nobody. A host with no connected Google Calendar is skipped
rather than breaking the page for everyone else. The one migration in this
entire HubSpot-parity pass: a nullable `rotationUserIds` column on
`BookingPage`; everything else (which host got which meeting, and which
page it came from) is tracked via two properties already seeded on the
`meeting` object type. See docs/ARCHITECTURE.md -> "HubSpot-parity pass:
quotes, CMS depth, surveys" -> "Round-robin meeting assignment" for the
fairness algorithm.

Still pending from the same 8-item list: a TikTok Ads connector, custom
theme packaging, real marketplace installs, and a proper help-desk agent
workflow. See docs/ROADMAP.md.

## 2026-12-03 - HubSpot-parity pass, part 1: quotes, CMS depth, surveys

Ran an explicit audit against HubSpot's current feature set and found Nova
already covers the large majority of it. Of the 8 real gaps identified,
these 3 landed in this pass - all without a schema migration:

- Quotes can now be signed (typed name + drawn canvas signature,
  server-validated as a real image before it's stored or displayed), and
  the previously-seeded-but-unused Product catalog is wired into the
  quote line-item picker.
- The page/blog editor now shows live SEO recommendations (title/meta
  length, missing heading, images missing alt text, dead CTAs), and pages
  can include a smart/dynamic content block that shows different content
  to an identified visitor vs. everyone else.
- Surveys gained a real NPS question type (0-10, proper promoter/passive/
  detractor scoring) and a CSAT quick-start preset on the existing 1-5
  rating type.

Still pending from the same 8-item list: round-robin meeting assignment,
a TikTok Ads connector, custom theme packaging, real marketplace installs,
and a proper help-desk agent workflow (queues/assignment/canned replies).
See docs/ARCHITECTURE.md -> "HubSpot-parity pass: quotes, CMS depth,
surveys" for the real constraints each of these ran into (visitor identity
has no server-readable cookie, BlogPost has no metaDescription column,
etc.) and docs/ROADMAP.md for what's left.

## 2026-12-02 - Visual workflow builder, default-properties depth

Direct feedback (with a screenshot): Workflows' "Add action" button threw
a raw 500 under a specific scope config, and the page overall needed to
look "professional like GHL, like HubSpot."

- Fixed the crash: a missing association label on an "associated"-scope
  action threw a bare `Error` with no `instanceof` mapping in `server.ts`'s
  error handler, falling through to a generic 500. Now a dedicated
  `WorkflowActionValidationError` maps to a clean 400, and the new builder
  also blocks the submit client-side before it's ever sent.
- Replaced the old inline per-row editor with a real connected canvas
  (`WorkflowBuilder.tsx`, `/automation/workflows/:workflowId`): trigger
  card, numbered action-step cards with icons and plain-English
  descriptions, drag-and-drop reordering, in-place editing, condition
  badges, inline rename.
- New backend support for all of the above: `getWorkflow`,
  `updateWorkflowAction`, `reorderWorkflowActions`, `renameWorkflow`.

See docs/ARCHITECTURE.md -> "Visual workflow builder" for the crash's root
cause, the reorder bug caught live-testing it, and a CSS specificity bug
that made the new action-type picker's labels invisible until hovered.

## 2026-12-02 - Look-and-feel pass: real home dashboard, status pills, empty states

Direct feedback: the app didn't feel "professional" despite every
individual feature working. Targeted shared primitives that touch the
whole app at once rather than a page-by-page redesign.

- New Home landing page - the index route used to redirect straight to
  the Contacts list, so the first thing anyone saw was a raw record
  table. Now: a greeting, five live stat cards (record counts + total
  open deal value), a recent-activity feed, and quick links.
- ENUM properties (task status, ticket priority, ...) now render as
  colored status pills instead of raw strings like "in_progress" -
  changed in the one shared function every object type's list view
  renders through, so it upgraded the whole app in one place.
- A shared, friendlier empty state (icon + copy) replacing bare
  "No X yet." text, same one-shared-component leverage.

See docs/ARCHITECTURE.md -> "Look-and-feel pass" for what was
deliberately left out and why (tasks-due-today, pipeline-stage
filtering) rather than half-built.

## 2026-12-02 - Real drag-drop CMS page builder, five new block types

Asked directly to deepen the CMS, the single most visible gap in an
honest HubSpot comparison: Pages had five flat block types and up/down-
arrow-only reordering - a form to fill in, not a page to design.

- Five new block types: `spacer`, `html` (raw custom HTML - a deliberate,
  documented trust exception), `columns` (2-3 column layout, the one
  layout primitive - cannot nest another columns block), `form` and
  `video` (embed an existing lead form/video inline).
- Real native HTML5 drag-and-drop reordering (`BlockList.tsx`, no new
  dependency), kept alongside the original up/down buttons rather than
  replacing them - recursive, so a columns block's own columns get full
  add/remove/reorder too, not just the top-level list.
- Blog posts (same block shape as Pages) got the exact same upgrade for
  free, replacing their own duplicate copy of the old editor.
- Live-verified end-to-end through the real UI: built a page with every
  new block type, saved, published, and confirmed the live page's actual
  rendered HTML and computed CSS grid - not just that the editor accepted
  the blocks.

## 2026-12-02 - Per-recipient document/video tracking

Closed the one gap flagged as "needs a real redesign, not blocked on you"
from the earlier tracking pass: Document/Video views had no way to name
WHO viewed them - one public link, handed to anyone, structurally
anonymous.

- New `DocumentShare`/`VideoShare` models - the same document/video behind
  a separate, unguessable token bound to exactly one Contact at creation
  time, served at a new path (`/public/documents/:tenantSlug/share/:token`)
  that coexists with the original generic link rather than replacing it.
- The activity timeline (`getRecordTimeline`) gained `document_view`/
  `video_view` entries - only for a view through a per-recipient share,
  never the generic link, which stays anonymous exactly as before.
- New "Share with a contact" UI on the Sales Documents and Videos pages -
  one shared component (`ShareWithContact.tsx`) for both, since the two
  features are structurally identical: pick a contact, get a trackable
  link, see view count and last-viewed time per recipient.
- Live-verified end-to-end: a view through a real share link showed up on
  exactly that contact's timeline and nobody else's, and incremented
  exactly that share's own view count.

## 2026-12-02 - Fixed a real email-tracking bug, built inbound call tracking

Asked to specifically verify email tracking and calling tracking (built
earlier the same day) actually work, not just that they exist. Both had
real issues, neither visible from the HTTP responses alone - caught only
by checking the database directly after exercising the endpoints.

- **Email open/click tracking was silently a no-op the entire time it
  existed.** Both routes queried `EmailSendLog` through the plain
  no-tenant-context `prisma` client; with row-level security FORCEd on
  that table, the writes matched zero rows - no error, the pixel/redirect
  both still worked from the sender's perspective. Fixed with a third
  SECURITY DEFINER lookup function (`lookup_email_send_log`), same pattern
  already used for API tokens and incoming webhooks.
- **Inbound calls created zero tracking of any kind.** The provisioned
  Twilio number's `VoiceUrl` pointed at Twilio's own demo page, not this
  app - a real inbound call played Twilio's canned message and vanished.
  Built a real inbound webhook: logs a `CallActivity` (direction INBOUND),
  attributes it to a Contact by phone number when possible, greets the
  caller and bridges to whoever's set up to receive calls.
- Live-verified both end-to-end (a real computed Twilio HMAC signature for
  the calling fix) rather than trusting the earlier "it's built" claim.
- Full honest status check of all other tracking surfaces: email and form
  tracking cover every send/submission path with no bypass; Document/Video
  views and SocialPost engagement remain anonymous aggregate counters only
  (would need a bigger redesign - per-recipient share tokens - not a quick
  fix); ad platform spend/ROI sync remains pure OAuth scaffolding, blocked
  on real per-platform developer credentials, matching docs/ROADMAP.md's
  own stated status.

## 2026-12-02 - Form view/conversion tracking, UTM/source attribution on Contacts

Closed two more gaps from the same honest comparison pass as the tracking
work earlier today: lead forms had zero view/submission analytics, and
nothing anywhere attached a UTM/source value to a Contact record itself.
Full reasoning in `docs/ARCHITECTURE.md` -> "Form view/conversion tracking"
and "UTM/source attribution on Contacts".

- New `LeadFormView` model + `getFormAnalytics` - same live-aggregated
  shape as `PageView`/`getPageAnalytics`. Shown inline on the Forms page.
- Contacts gained `original_utm_source` (first touch, set once) and
  `latest_utm_source` (most recent touch, refreshed every time) -
  computed from either a visitor's tracking history (when available) or a
  direct form-level fallback (when it isn't), deliberately both paths
  coexisting rather than one replacing the other.
- **Found live-testing, not during planning**: `submitLeadForm` always
  called `createRecord()`, which throws on a returning visitor submitting
  the same form again with an already-used email - there was no "update
  the match" path. Fixed generically (any unique property, any object
  type), which also happens to be what makes `latest_utm_source` actually
  work on repeat visits.
- Extended `backfillObjectTypes` to diff PROPERTIES on an object type a
  tenant already has, not just create whole missing object types -
  otherwise the two new Contact properties above would never reach any
  tenant that signed up before this change. Also gave each tenant its own
  try/catch in that sweep (one tenant's row failing used to silently abort
  the backfill for every tenant after it) and extracted the per-tenant
  logic so it can be tested in isolation instead of racily against the
  whole shared dev database.
- Also reviewed Teams/Users/Permission-sets settings per the same request -
  these already have full CRUD UI (Settings -> Team tab); found and fixed
  one stale line of copy claiming teams don't affect record visibility,
  when the per-record visibility picker already exists.

## 2026-12-02 - Real website visitor tracking, de-anonymization, and a unified activity timeline

Closed the biggest honest gap from a HubSpot comparison: this app had
never had anything resembling cross-session tracking of a visitor on a
TENANT'S OWN external website, or the de-anonymization that merges that
history onto a real Contact once identified - the actual mechanic
HubSpot's own product is built around. Full reasoning in
`docs/ARCHITECTURE.md` -> "Website visitor tracking".

- New embeddable `<script>` (`GET /public/tracking/:tenantSlug/t.js`) a
  tenant pastes onto their own site - first-party localStorage visitor id
  (no third-party cookies), page views with referrer/UTM posted to a new
  public ingest endpoint.
- De-anonymization: identifying a visitor (an embedded lead form
  submission, or the tenant's own JS calling `nova.identify(email)`)
  merges every event that visitor ever generated onto a real Contact,
  found-or-created by email.
- New unified "Activity" timeline on every record's detail page - the
  first place in this app that renders `CallActivity`/`EmailSendLog`
  (both already had a `recordId` link; nothing ever showed them), the new
  website-tracking events, and the audit trail, merged and chronological.
- Email sends gained real open/click tracking - sends were plain-text
  only before this; marketing sends now also carry an HTML part with a
  tracking pixel and rewritten links. `EmailSendLog` gained `openedAt`/
  `firstClickedAt`/`clickCount`.
- New "Website tracking" settings page (Marketing hub) showing the embed
  snippet to copy.
- **Found live-testing, not during planning**: `@fastify/cors` cannot be
  registered a second time scoped to a child plugin for a more permissive
  policy on just the new public ingest routes - Fastify decorators (unlike
  hooks) aren't encapsulated per plugin context, so a second registration
  anywhere in the app throws `FST_ERR_DEC_ALREADY_PRESENT`. Fixed by
  restructuring `server.ts` so the existing strict-CORS route tree lives in
  its own nested plugin registration, with the new public tracking routes
  registered as a true sibling carrying their own manual CORS header hook
  and a separately-scoped rate-limit instance instead.
- Also found live-testing: a second, unrelated bug from an earlier session
  resurfaced during this work - rotating the Hostinger production
  deployment's `nova_app` database password with `docker compose restart`
  left the API container running on its OLD baked-in environment (restart
  reuses a container's existing env; it doesn't re-render it from `.env` -
  `up -d --force-recreate` does). Fixed by recreating, not just
  restarting, after any `.env` change.

## 2026-12-01 - Growlyze brand theme applied (read from the live site's real computed styles)

Replaced the placeholder color palette `styles.css` had carried since
the first UI pass with growlyze.com's actual theme - read directly off
the live site via `getComputedStyle()` (the browser automation unblocked
earlier this session), not guessed from a screenshot.

- **Colors**: cream background `#f5f0e6` / near-black navy text
  `#140827` / vivid orange primary accent `#f55809` (the exact logo fill
  color) / purple secondary accent `#9a57ff` (exposed as a new token,
  not forced onto existing single-accent UI).
- **Typeface**: Switzer, loaded from Fontshare's free CDN - the same
  font the real site uses, with a graceful `system-ui` fallback.
- **Corner rounding** bumped from 4px/8px to 10px/16px to match the real
  site's softer, rounder buttons/cards.
- **Two real, unrelated bugs found auditing every color reference and
  live-screenshotting the result**: `.link-button` had been silently
  stuck on a hardcoded blue fallback because the `--color-accent`
  variable it referenced was never actually defined anywhere; and
  `.hub-nav-tab:hover` lost a CSS specificity fight to the generic
  `button:hover:not(:disabled)` rule (`:not()` counts its argument's
  specificity, making that rule rank higher than a bare class+pseudo
  selector), so every hub-nav tab solid-oranged on hover instead of
  showing the intended dark navy. Both fixed.
- Live-verified via real screenshots: the auth screen, dashboard, an
  open hub-nav dropdown (confirming the hover fix), and the AI assistant
  panel all render correctly with the new theme.
- Full typecheck, build, and test suite (29/29) stayed green.

## 2026-12-01 - Real file uploads, real click-to-call bridging, and a HubDB-equivalent (custom tables)

Direct follow-up after a gap list (CMS depth, file hosting, ad spend/ROI
sync, call bridging, deployment): built what's genuinely actionable
without new external accounts, explained clearly why the rest stays
blocked or deferred rather than guessing or faking a shortcut.

- **Real file uploads** (`lib/objectStorage.ts`, `POST /uploads`): one
  generic endpoint, not per-feature. One platform-level S3-compatible
  bucket (works with real AWS S3 or Cloudflare R2/Backblaze B2/
  DigitalOcean Spaces/MinIO), isolated per tenant by a `tenantId/` key
  prefix - the correct model here is the *opposite* of the OAuth
  "tenant connects their own account" pattern the ad/social/calendar
  integrations use, since there's no sane "bring your own S3 bucket"
  flow for a CRM's file attachments (same reasoning HubSpot itself
  applies). `salesDocumentsService.ts`/`videosService.ts` needed zero
  changes - both already accepted any public URL; uploading just
  produces one. Content-type allowlist + 200MB cap enforced at the
  storage layer, on top of `@fastify/multipart`'s own size limit.
  Live-verified: clean 412 with no storage configured; a real upload
  round-trips through the actual Sales Documents/Videos UI.
- **Real click-to-call bridging** (`User.callForwardingNumber`,
  self-service via `PATCH /calling/my-number`): `placeCall` now rings the
  REP's own phone first, and only once they answer does Twilio fetch a
  new `/public/calling/voice/:tenantId/:callId` endpoint for the TwiML
  that bridges to the record's number - the standard two-leg click-to-
  call pattern, no browser softphone SDK required. The new endpoint
  reuses the exact same `X-Twilio-Signature` verification as the
  existing status webhook. `AgentPhoneNotSetError` (checked after
  `TwilioNotConnectedError`) is a clean 412 when a rep hasn't set their
  number yet. Live-verified both error orderings directly, and the
  generated bridging TwiML directly (well-formed, correctly escapes its
  inputs).
- **Custom tables, a HubDB-equivalent** (`CustomTable`/`CustomTableRow`):
  the scoped alternative to "a full drag-and-drop CMS builder + theme
  marketplace," which is genuinely too large to meaningfully build in
  one pass. Structured data a tenant defines once (pricing table, FAQ
  list, team directory) with two public read formats - JSON, and a
  ready-made embeddable HTML `<table>` (same `<iframe>`-embed pattern as
  the booking page/chat widget) - both unauthenticated by design, same
  as any public data feed. Lives under the Marketing hub tab. Live-
  verified: created a table, added rows through the real UI, confirmed
  both public endpoints return the correct data.
- **Explicitly not attempted, with reasons**: ad platform spend/ROI sync
  (would mean guessing at real providers' response shapes blind - stays
  blocked until a real connected account exists to build against); the
  app marketplace ecosystem and actual deployment (both already explicit
  deferred decisions from earlier in this session, not revisited without
  being asked).
- Full typecheck, build (API + web), test suite (29/29 including RLS
  coverage for the two new tables), and live HTTP + browser verification
  all stayed green throughout.

## 2026-12-01 - Calling reworked to a one-click "Enable calling" - no Twilio account from the tenant at all

Direct follow-up feedback, framed as a general question: "most of all I
think the future client has to connect their account right? we have to
make the gateway integration type right?" - prompted an audit of all 5
credential-dependent integrations' actual model (platform-level shared
credential vs. tenant-level self-serve vs. the two-layer "one app
registration, N tenants connect" OAuth pattern). Four of five were
already correctly modeled (Calendar, Ads, Social as two-layer OAuth;
Stripe correctly platform-level, since it's Nova billing its own
tenants, not a "connect your Stripe" feature). Calling was the one real
gap: a tenant had to paste in their own Twilio Account SID/Auth Token/
From Number - functional, but the opposite of "connect easily."

- **One master Twilio account** (`TWILIO_MASTER_ACCOUNT_SID`/
  `TWILIO_MASTER_AUTH_TOKEN`, operator-configured once, same tier as
  `STRIPE_SECRET_KEY`) now backs every tenant via **Twilio Subaccounts** -
  `connectTwilio` creates a subaccount for the tenant, purchases it a
  real phone number using the subaccount's own (auto-generated)
  credentials, and wires the number's status callback at this app's
  existing webhook - all server-side, triggered by a single "Enable
  calling" button with no form fields at all. `placeCall` is unchanged;
  it only ever read the stored connection, regardless of who/what
  populated it.
- Disconnecting releases the number and closes the subaccount
  (best-effort - the local row is removed either way, so a flaky Twilio
  API call never blocks a tenant from disabling calling), so the
  operator isn't left paying for an orphaned number.
- New `TwilioNotConfiguredError` (platform-level: no master credentials
  at all) is distinct from the pre-existing `TwilioNotConnectedError`
  (tenant-level: this tenant hasn't enabled calling yet) - both map to a
  clean 412.
- **A real bug found live-testing the actual UI, not just the API**: the
  frontend's shared `request()` helper unconditionally set
  `Content-Type: application/json`, even for the new bodyless
  `POST /calling/connect` - Fastify's body parser rejects an empty body
  under that content-type outright. Invisible testing the route directly
  with `curl` (no `Content-Type` header sent there), only surfaced
  through the real browser UI click. Fixed by only setting the header
  when a body is actually present.
- `TwilioConnection` gained `phoneNumberSid` (needed to release the
  number on disconnect); migrated cleanly, no existing tenant data to
  break since calling had zero real tenants on it yet.
- Live-verified: `POST /calling/connect` with no master account
  configured returns a clean 412 naming the exact missing env vars, both
  via raw HTTP and through the actual Settings page UI (where the
  Content-Type bug was caught); the Settings page now shows a single
  "Enable calling" button with no credential fields at all.
- Full typecheck, build (API + web), and test suite (29/29) stayed green.

## 2026-12-01 - Nav hub categorization corrected to match HubSpot's actual hub split

Follow-up feedback: "the categorization also... follow the HubSpot
[structure] as well." The nav rework earlier today fixed the *mechanism*
(top tabs with dropdowns instead of one endless list) but the original
`BASE_GROUPS` data still dumped Sales Hub and Service Hub tools into one
"CRM" tab (Quotes, Playbooks, Calling, Documents, Videos, Lead scoring,
Knowledge base, SLA automation, and Surveys all sat under "CRM" or
"Marketing"). `navGroups.ts` now splits them the way real HubSpot does:

- **CRM** - core shared records only: Contacts, Companies, Deals,
  Tickets, Conversations, Meetings, Tasks.
- **Sales** (new tab) - Products, Quotes, Lead scoring, Playbooks,
  Calling, Documents, Videos, and **Sequences** (moved out of Automation
  - in real HubSpot, 1:1 email sequences are a Sales Hub tool; Automation
  is specifically the workflow/bot builder).
- **Service** (new tab) - Knowledge base, SLA automation, and
  **Surveys** (moved out of Marketing - customer feedback surveys are a
  Service Hub tool in real HubSpot, not a campaign tool).
- **Marketing** - unchanged except losing Surveys: Campaigns, Pages,
  Blog, A/B tests, Forms, Email blasts, Social posts, Lists.
- **Automation** - now just Workflows, a true single-purpose hub rather
  than mixed with Sequences.
- **Reporting** and **Tools** - unchanged.

No route or backend changes - purely which hub tab a link appears under.
Live-verified: the Sales tab's dropdown lists exactly the 8 items above,
the Service tab lists exactly 3, via the actual browser UI.

## 2026-12-01 - Filters and saved Views on every object list (Contacts, Companies, Deals, ...)

Direct follow-up feedback after the nav rework: "add filter and view
contacts and all other objects like that." Confirmed first that
forms/landing-pages/email (Forms, Pages, Email blasts, Blog, Surveys,
A/B tests, Social posts) already exist with real backends - they were
just undiscoverable under the old sidebar, now fixed by the nav rework -
so this round focused on the genuinely missing piece: record list pages
had zero filtering and no saved views.

- **`FilterBar`** on `ObjectWorkspace.tsx`'s generic list view - property/
  operator/value condition rows (property picked from the object type's
  real `PropertyDefinition`s, not free text), "Apply filter," "Save as
  view," "Clear filters."
- **Reused the existing Lists feature as "Views" instead of inventing a
  parallel concept**: "Save as view" is a plain `POST /lists` (type
  `DYNAMIC`) against the backend that was already there for marketing
  segments; a saved view tab fetches via the already-existing
  `GET /lists/:listId/records`. `matchesFilter` (the all/any-of-conditions
  evaluator) was lifted out of `listsService.ts` into
  `lib/conditionMatching.ts` so ad-hoc filtering and saved Lists share one
  real implementation - not two copies that could silently diverge. The
  operator list and the filter-group zod schema were deduplicated the
  same way (`CONDITION_OPERATORS`, `FilterConfigSchema`), since they'd
  been defined separately in `listsRoutes.ts` before this.
- **`GET /records/:objectTypeName`** gained an optional JSON-encoded
  `?filter=` query param (plus `take`/`skip`) - validated with the same
  schema a saved view's `filterConfig` uses. A malformed (not-even-JSON)
  value is a clean 400, not an uncaught `SyntaxError` falling through to
  a 500. Filtering happens in application code (same "fetch and filter,
  don't try to compile this into a Prisma `where` clause" approach the
  DYNAMIC-list path already used, since `properties` is a JSON blob) -
  so pagination (`take`/`skip`) applies after filtering, not before,
  when a filter is present; the unfiltered path is unchanged, still
  DB-level `take`/`skip`.
- Column headers sort client-side (ascending/descending toggle); a "Load
  more" button extends the current page - shown only for the unfiltered/
  ad-hoc-filtered "All" tab, since a saved view already returns its whole
  dynamic membership with no pagination (matching how `getListRecords`
  already behaved for DYNAMIC lists before this).
- **Live-verified** both over raw HTTP (created 3 contacts, filtered to 2
  by `email contains "acme.com"`, saved that as a view, fetched the view
  back and got the same 2) and through the actual browser UI (the filter
  bar narrowing the real table, the new view appearing as a tab) - using
  the browser automation unblocked earlier today.
- Full typecheck, build (API + web), and test suite (29/29) stayed green.

## 2026-12-01 - Navigation rebuilt: HubSpot-style top nav, a persistent Settings menu, an always-visible AI assistant

Direct negative feedback, not an internal finding: the AI assistant was
too hard to find, and so was the Settings page, and the overall nav
didn't match what a HubSpot user would expect. Both complaints traced to
the same root cause - the left sidebar rendered all ~35+ links across
5 groups fully expanded at once, all the time, with the AI assistant
buried as the 3rd of 5 links in "Tools" and Settings/Billing sitting
under everything else at the very bottom.

- **Replaced the sidebar with a HubSpot-pattern top nav**: `HubNav.tsx`
  renders one row of hub tabs (CRM, Marketing, Automation, Reporting,
  Tools, plus Custom objects when present), each opening a dropdown of
  its own links on click - one group visible at a time. Same underlying
  nav data as before (`navGroups.ts`, lifted from the old `Sidebar.tsx`),
  just restructured as tabs instead of a permanently-expanded list.
- **Settings/Billing moved to a persistent gear-icon menu**
  (`AdminMenu.tsx`) in the header's top row, next to the user's name and
  Log out - visible on every page regardless of which hub tab is active,
  not dependent on scrolling to the bottom of a long list.
- **The AI assistant is now a floating widget, not a nav destination**:
  `AssistantWidget.tsx` is a circular button fixed to the bottom-right of
  every authenticated screen, opening a slide-up chat panel in place -
  rendered once in `Layout.tsx`, outside the routed page content, so it's
  one click away from literally anywhere in the app. The chat logic
  (`POST /assistant`, history, clear) was extracted into a shared
  `useAssistantChat()` hook so the widget and the still-reachable full
  `/assistant` page (kept, just no longer linked from the nav) run one
  real implementation, not two copies.
- Verified the two label variants that deliberately keep a control
  inline with its text - `.checkbox-field` (e.g. the permission-set
  checkboxes in Settings) and `.button-like-label` - already set their
  own `display` with higher specificity than anything this rework
  touched, so neither regressed.
- **Live-verified with real clicks**, not just a static screenshot (using
  the browser automation unblocked earlier today - see below): a hub
  tab's dropdown opens over the page correctly, the gear menu lists and
  navigates to Settings/Billing, and the AI widget opens its chat panel
  and closes again - all against the actual running dev app.
- Full typecheck, build, and API test suite (29/29, unaffected by a
  frontend-only change but re-run for safety) stayed green.

## 2026-12-01 - Browser-level visual QA unblocked, found and fixed a real cramped-label CSS bug

- Unblocked browser automation in this dev environment: the earlier
  failure was Playwright trying to download its own bundled Chromium,
  which stalled. This machine has a real Chrome install at
  `C:\Program Files\Google\Chrome\Application\chrome.exe` that was never
  pointed to directly. `puppeteer-core` (no bundled-browser download)
  with `executablePath` set to that install works cleanly - launches,
  navigates, sets `localStorage` for an authenticated session, and takes
  real full-page screenshots.
- **First real use immediately found a genuine bug**: every bare
  `<label>Text<input/></label>` pair across 8 web components (the
  signup/login screen, booking pages, and others) rendered with the
  label text cramped against or overlapping the input. Root cause: the
  SPA's `styles.css` never gave `label` a layout rule at all, so it fell
  back to the browser's default inline flow (text node immediately
  followed by the inline-level `<input>`) - whether that visually
  "worked" by accident depended entirely on whether a given label's text
  happened to be long enough to force a line-wrap, which is why
  "Company name" (longer text) looked fine while "Your name"/"Email"/
  "Password" (shorter) did not, even though all four use identical JSX.
  Fixed with one global rule: `label { display: flex; flex-direction:
  column; gap: 0.3rem; align-items: flex-start; }`.
- Verified the fix doesn't regress the two places that deliberately want
  a label and its control on the same row - `.checkbox-field` (used for
  every checkbox across Settings/Dashboards/Workflows/etc.) and
  `.button-like-label` - both already set their own `display` with
  higher specificity than the bare-tag `label` rule, so neither needed a
  change.
- Live-verified: before/after screenshots of the signup screen confirm
  the fix; a logged-in pass over the main dashboard, Settings (including
  the permission-set checkboxes), and Booking Pages confirmed no further
  regressions. Build and typecheck stayed green.
- This closes ROADMAP item 2's blocker; the broader "verify everything
  since 2026-11-26" sweep that item originally asked for is still only
  spot-checked, not exhaustive.

## 2026-12-01 - DNS-rebinding-proof SSRF protection on outgoing webhooks

Closes the last item from the six-item follow-up list: the documented
"registration-time only" limitation in the webhook-URL SSRF check.

- New `lib/safeFetch.ts` - a drop-in for `fetch()` built on `undici`'s
  `Agent` with a custom `connect.lookup`. The resolved address is
  validated INSIDE the same lookup the TCP connection itself uses, not
  in a separate resolution beforehand - that's what actually closes the
  DNS-rebinding gap (a pre-check followed by a second, separate
  resolution for the real connection would just reopen the identical
  race a rebinding attack needs). `urlSafety.ts`'s private/internal
  address check (`isPrivateAddress`) was extended to cover IPv6, not
  just the IPv4 ranges it already had, since a resolved address can come
  back as either family.
- Wired into both real dispatch sites: `webhookDelivery.ts` and
  `workflowEngine.ts`'s `call_webhook` action, replacing their direct
  `fetch()`/`fetchWithTimeout()` calls. `assertPublicHttpUrl`'s existing
  creation-time check is unchanged and still runs first (cheap,
  synchronous, catches an obviously bad URL with no network round-trip);
  `safeFetch` is the dispatch-time backstop, not a replacement for it.
- **A second real transaction-timeout bug found applying this**:
  `webhookDelivery.ts`'s own `fetch()` call had no timeout wrapper at
  all - the identical exposure already found and fixed for
  `call_webhook` on 2026-12-01 earlier today, just missed in that first
  audit. `safeFetch` carries its own 3s `AbortController` timeout, so
  switching to it fixed this second instance along the way.
- **Live-verified**: a standalone test confirmed `safeFetch` rejects
  `localhost` (resolves to `127.0.0.1`/`::1`) with a clear, specific
  error - unwrapped from undici's generic "fetch failed" wrapper via
  `.cause`, the same "don't let error-handling plumbing swallow the real
  cause" lesson as the sandboxed-code-runner disposal bug - while a real
  public URL (`https://example.com`) still round-trips successfully
  through the same `Agent`. End-to-end: a workflow with a `call_webhook`
  action pointed at a real external endpoint fired correctly when a
  contact was created, without blocking the triggering transaction.
- Full test suite (29/29), build, and typecheck stayed green throughout.
  `undici` added as a direct dependency (Node's own `fetch` is built on
  it internally; no other package provides dispatch-time DNS-lookup
  pinning with TLS SNI handled correctly for `https:` URLs).

## 2026-12-01 - Sandboxed custom-code workflow action, portal write access + cookie session, booking-page host timezone

Closes the six-item follow-up list after the "genuinely missing" and
scaffolding passes: a real sandboxed code-execution workflow action, the
two smaller customer-portal gaps, and the host-side half of booking-page
timezone negotiation. (The remaining items on that list - DNS-rebinding-
proof SSRF, browser-level visual QA, and the rebrand pass - are tracked
separately in `docs/ROADMAP.md`.)

- **Workflow "run custom code" action**: confirmed `isolated-vm` (real V8
  isolates, not the deprecated `vm2` or Node's own unsandboxed `vm`
  module) actually works in this environment before building on it - a
  naive `new Function()`/`vm` implementation would have been a real RCE
  hole, not an acceptable shortcut. `lib/sandboxedCodeRunner.ts` runs a
  fresh isolate per execution (never pooled), caps memory at 32MB and
  timeout to 100-2000ms regardless of what the caller claims, and gives
  the code zero capabilities beyond a read-only `properties` copy - no
  `require`, `process`, `fetch`, or filesystem access at all, stricter
  than HubSpot's own equivalent. The result must be a flat object of
  primitives; `__proto__`/`constructor`/`prototype` keys are stripped and
  oversized results rejected.
  - **A real bug found live-verifying it**: the `finally` block's
    `isolate.dispose()` threw "Isolate is already disposed" when the
    isolate had already auto-disposed itself after hitting its memory
    limit, and - because this happened inside `finally` - it silently
    replaced the correct, already-caught "Code exceeded its 32MB memory
    limit" error with that useless disposal message. Fixed by guarding
    the dispose call and swallowing its own error.
- **Customer portal write access**: a new `ticket_reply` object type
  (auto-backfilled at boot, no manual migration) plus
  `portalService.ts`'s `requireOwnTicket` check (confirms a ticket both
  exists and is associated with the requesting contact) let a customer
  file a new ticket and reply to their own ticket thread - writing
  through the same `createRecord`/`createAssociation` every other path
  in this app uses, not a parallel path.
- **Customer portal session as a real cookie**: added `@fastify/cookie`;
  the portal session now travels as an httpOnly, `SameSite=Lax` cookie
  scoped to `/public/portal` (`nova_portal_session`) instead of a
  `?session=` query param, closing a token-in-URL leak via browser
  history/`Referer`.
- **Booking-page host-side timezone**: `BookingPage.hostTimezone`
  (default `"UTC"`) now anchors the 9:00-17:00 business-hours window to
  the host's own zone, closing the other half of ROADMAP item 15 (the
  visitor-facing half shipped 2026-11-30). New `lib/timezoneMath.ts`
  (`wallTimeToUtc`, built on `Intl.DateTimeFormat`, no new dependency)
  does the actual wall-clock -> UTC conversion.
  - **A real algorithm bug found and fixed before this shipped**: the
    first implementation's DST-boundary convergence check compared a
    freshly corrected UTC guess against the *stale* prior guess instead
    of re-verifying the offset at the new candidate, so it kept
    re-applying the same offset correction every iteration instead of
    stopping - off by a full offset-width (e.g. 10 hours for New York)
    on every non-UTC zone tested. Fixed with a direct two-step form:
    compute the offset at the naive guess, correct once, then recompute
    the offset at that corrected instant and only correct a second time
    if it changed (an actual DST boundary). Verified against five cases
    (New York EST, New York EDT, Kolkata's +5:30 half-hour offset, UTC,
    Los Angeles PST) before being wired in.
  - `getAvailableSlots`'s pure slot-computation logic was split out as
    `computeAvailableSlots` (takes `busyIntervals` as a plain input
    instead of calling Google itself), which is what let the full
    integration - not just the standalone math - be live-verified
    without a real connected Google Calendar: correct 9am-5pm Eastern
    slot boundaries, a weekend correctly skipped, and a busy interval
    correctly excluding its slot.
  - The owner sets their timezone from a `<select>` in the booking-pages
    admin UI (defaulting to the browser's own detected zone for a new
    page), backed by a new `PATCH /booking-pages/:id/timezone` - both
    this and page creation reject an unrecognized zone with a clean 400
    rather than silently falling back, since unlike the visitor-facing
    `?tz=` param this one is a real input, not a cosmetic display
    choice.
- Full test suite (29/29), API and web builds, and both typechecks
  stayed green throughout.

## 2026-12-01 - Workflow webhook actions, cross-object reports, sales documents, video - plus a real transaction-timeout bug found and fixed everywhere it existed

Closes the four "genuinely missing" items from the second "are we 100%
a HubSpot clone" gap pass (ads/social/calling/Stripe stay deferred per
the user's own instruction, already scaffolded).

- **Workflow webhook actions**: a fifth `call_webhook` action type POSTs
  the triggering record to a tenant-chosen URL, SSRF-checked on every
  execution. Deliberately does NOT offer "run custom code" - a real
  code-execution sandbox is out of scope and a naive one would be an RCE
  hole; the webhook action covers the common real need instead.
- **A real, serious bug found live verifying it**: the action's `fetch()`
  ran inside the SAME db transaction as the record mutation that
  triggered it, which has its own ~5s default timeout - a slow (not even
  failing) external endpoint failed the ENTIRE transaction, including
  the contact creation that triggered the workflow. Fixed with a shared
  `lib/fetchWithTimeout.ts` (3s `AbortController` timeout) applied not
  just here but to every other place in the app with the identical
  exposure: `sendEmail()`'s SMTP connection, the ad/social OAuth token
  exchange, the Twilio call API, and all five pre-existing Google
  Calendar API calls.
- **Cross-object custom reports**: `CustomReport` gained an optional
  `joinObjectTypeId`/`joinAssociationLabel` - group by a property on the
  ASSOCIATED record instead of the base one (e.g. deals grouped by the
  associated company's industry), traversed the same way
  rollups/attribution already traverse associations.
- **Sales documents (tracked sharing)**: `SalesDocument` + `DocumentView`
  - share a file already hosted elsewhere via a trackable Nova link (a
  real interstitial page, not an instant redirect) that logs every view.
  Deliberately not a file-upload feature - no object-storage infra here.
- **Video (embed + tracking)**: same shape as sales documents, scoped
  honestly as embed+tracking rather than attempted as real hosting -
  that needs real cloud storage/CDN credentials, the same credential-
  boundary class as Stripe/Twilio. Auto-detects whether to render a
  native `<video>` (direct file URL) or an `<iframe>` (platform embed
  URL).
- Live-verified every piece: the webhook action fired against a real
  external endpoint while a sibling action pointed at a cloud-metadata
  address was cleanly rejected and the triggering record was still
  created either way (not taken down with it); the cross-object report's
  grouped sums matched hand-computed totals exactly, including a record
  with no matching association landing in `"(empty)"` rather than being
  dropped; sales-document and video view tracking both correctly logged
  real views (one with a referrer) and rejected an internal URL at
  creation; the video renderer correctly picked `<video>` vs `<iframe>`
  based on the actual URL. Full test suite (29/29) and build stayed
  green throughout.

## 2026-12-01 - Ad platforms, social scheduling, calling - scaffolded to the credential boundary

Closes the remaining three items from the "are we 100% a HubSpot clone"
gap list that need a real external developer/provider account this
project doesn't have - built completely, same posture as Calendar/
Stripe before their first real connection, per the user's explicit
instruction to scaffold rather than skip.

- **Ad platforms** (Google/Facebook/LinkedIn Ads): `AdAccountConnection`
  + a new shared `lib/externalOAuth.ts` (one generic OAuth2 connect flow
  instead of six near-duplicate copies of `calendarService.ts`'s
  pattern). Every provider's auth/token URL is the platform's real
  public endpoint; what's missing is each platform's `CLIENT_ID`/
  `CLIENT_SECRET`. Picking a specific ad account post-connect and the
  actual spend/ROI sync call are explicitly not built - both need a real
  account to build against correctly.
- **Social media scheduling** (Facebook/LinkedIn/X): same OAuth scaffold,
  `SocialAccountConnection` + `SocialPost` (DRAFT -> SCHEDULED ->
  POSTED/FAILED). The scheduling queue itself is fully real; only the
  final "call the platform's publish API" step is stubbed, isolated in
  its own function so the boundary is one clear line.
- **Calling (Twilio)**: simpler than the OAuth integrations - plain
  account-SID/auth-token, encrypted at rest. `placeCall` makes a REAL
  Twilio API call (not a stub); the call-status webhook does REAL
  `X-Twilio-Signature` HMAC verification against the tenant's own stored
  token.
- All three pollers/processors reuse the `SELECT ... FOR UPDATE SKIP
  LOCKED` multi-instance safety pattern from the same day's earlier
  background-processor work - built in from the start this time.
- Live-verified everything that's actually testable without real
  provider credentials: every connect attempt cleanly 412s naming the
  missing env vars; a social post with no connection failed with one
  clear message, a second with a (test-inserted) connection failed with
  a distinctly different one, proving the poller genuinely progresses
  through both stages; a call with no Twilio connection cleanly 412'd,
  one with fake credentials reached the real Twilio API and was
  correctly recorded as failed; the call-status webhook's signature
  algorithm was verified directly (self-signed round-trips valid,
  tampering independently detected on the signature, params, and wrong
  auth token). Full test suite (29/29) and build stayed green
  throughout.

## 2026-12-01 - Background processor concurrency safety (no job queue needed)

Closes most of the "horizontal scaling" gap tracked in `docs/ROADMAP.md`
item 12, without adding Redis or a queue service.

- `sequencesService.ts`'s `processDueEnrollmentsForTenant` and
  `webhookDelivery.ts`'s `processDueDeliveriesForTenant` now claim their
  due rows with `SELECT ... FOR UPDATE SKIP LOCKED` instead of a plain
  `findMany`, reusing the transaction `withTenant` already opens around
  the whole processing pass - a concurrent second API instance's poller
  tick gets zero rows for anything already claimed, instead of
  double-sending/double-delivering.
- The SLA poller was deliberately left unchanged - its own
  already-documented idempotency check means a concurrent re-scan can't
  produce a duplicate write, and its candidates are ordinary `CrmRecord`
  rows, not a dedicated queue table, so locking them would trade real
  contention against normal user traffic for a benefit that doesn't
  exist here.
- Verified the actual locking mechanism directly, not just "it still
  works": two overlapping transactions raced the real claim query
  against the same due row - the first claimed it and held the lock
  for 1.5s (simulating in-flight processing); the second, issued
  concurrently, got zero rows for the entire window. Re-verified
  single-instance correctness separately: a real enrollment still
  processed normally with exactly one `EmailSendLog` row, and the
  webhook poller still ran with no regression.

## 2026-12-01 - Field-level permissions, email deliverability, multi-touch attribution, custom report builder

The user asked for an honest "are we 100% a HubSpot clone" assessment,
got one (no - concrete gaps listed), and asked to close the buildable
ones. This batch closes four of them; three more credential-boundary
scaffolds (ads, social, calling) and a job-queue safety pass are tracked
separately.

- **Field-level permissions**: `FieldPermission` (unique on permission
  set + object type + property) - a finer layer under the existing
  object-level matrix. Enforced as a wrapper around `recordsService.ts`'s
  existing calls (redaction on read, 403 rejection on write), not inside
  it - zero changes to `recordsService.ts` itself. Wired into all the
  relevant REST routes and AI tools. `PUT /permission-sets/:id/field-
  permissions` replaces one object type's rules at a time.
- **Email deliverability**: `sendEmail()` gained a `category` param
  (default "marketing"); a marketing send now checks `EmailSuppression`
  first and gets an unsubscribe-link footer. Found and fixed a real bug
  live-verifying it: the unsubscribe token was first a path param, which
  414'd on a real JWT exceeding Fastify's max param length - moved to a
  query param, matching the existing magic-link convention.
- **Multi-touch attribution**: `getMultiTouchAttribution` (first_touch/
  last_touch/linear) splits a deal's value across its touching
  campaigns, reusing `Association.createdAt` as touch order - no new
  schema.
- **Custom report builder + charting**: `CustomReport` (group-by +
  any `RollupAggregate` + chart type), with a new shared `lib/
  aggregate.ts` (extracted out of `rollupsService.ts`, same "second
  caller -> extract" discipline as `conditionMatching.ts`). New
  `Charts.tsx` renders BAR/LINE/PIE/NUMBER as plain inline SVG, built
  per the dataviz skill's method and validated against its palette
  script before shipping.
- **Dashboards reshaped**: `Dashboard.tiles` (`{type, id}[]`) replaces
  the old `reportIds` (a bare `SavedReport`-id array) now that a
  dashboard can pin either a `SavedReport` or a `CustomReport` - a
  breaking schema change absorbed with zero real tenants on the feature
  yet (it shipped in this same session).
- Migration covering all of the above; `FieldPermission`,
  `EmailSuppression`, and `CustomReport` added to `enable-rls.sql` and
  `rlsCoverage.integration.test.ts` in the same change.
- Live-verified every piece over real HTTP against one fresh tenant:
  field-level view/edit enforcement both ways plus owner bypass; the
  full unsubscribe round trip including the path-param bug and its fix;
  all three attribution models producing the exact expected dollar
  splits; a custom report's SUM-by-group math and its validation
  rejection; a dashboard rendering both a saved and a custom tile
  together, surviving a deliberately broken pinned reference. Full test
  suite (29/29) and build stayed green throughout.

## 2026-11-30 - Fresh HubSpot gap pass: workflow conditions, dashboards, playbooks, blog, traffic attribution

A second, from-scratch gap check against HubSpot (not the earlier "gap
list" batches, which were user-supplied) found five concrete, buildable
items with no external-credential blocker. All five built, documented,
and live-verified against a real running tenant in the same pass.

- **Workflow conditional actions (if/then)**: `WorkflowAction.condition`
  (optional `{property, operator, value?}`, reusing
  `lib/conditionMatching.ts`) gates whether an action runs, evaluated
  against the triggering record's fresh-fetched current properties.
  `null`/omitted runs unconditionally (unchanged prior behavior).
  Logs `workflow.action.skipped` to the audit log when gated out.
  `Workflows.tsx` got an "only if" condition builder per action.
- **Dashboards**: `Dashboard.reportIds` pins existing `SavedReport`s into
  one named, ordered view; each tile recomputes live through the exact
  same `getPropertyBreakdown()` every other report path uses. A pinned
  id whose report was deleted is skipped, not an error.
- **Playbooks**: a content library of sales/service scripts
  (title + plain-text body + optional object-type scope), internal-only,
  no public route.
- **Blog (CMS Hub)**: `BlogPost` - distinct from `LandingPage` (author,
  tags, RSS, chronological listing) but reuses `LandingPageStatus` and
  the exact `PageBlock` renderer (`pageRenderer.ts`'s `renderBlock`
  exported as `renderBlocksToHtml()`) rather than a second copy of either.
  Public listing/detail/RSS routes, same draft-invisible convention as
  Pages.
- **Traffic-source attribution**: `PageView` gained
  `referrer`/`utmSource`/`utmMedium`/`utmCampaign`, captured once at view
  time; `getPageAnalytics()`'s new `bySource` breakdown (utm_source ->
  referrer hostname -> "direct" precedence).
- Required one combined migration
  (`add_dashboards_blog_playbooks_workflow_conditions_utm`) covering all
  five changes; `Dashboard`/`Playbook`/`BlogPost` added to
  `enable-rls.sql` and `rlsCoverage.integration.test.ts` in the same
  change (re-ran `enable-rls.sql` against the real local Postgres via
  `docker exec` - no `psql` CLI in this dev environment, the Postgres
  container's own `psql` was used instead).
- Live-verified every piece over real HTTP against one fresh tenant: the
  conditional action correctly tagged one contact and correctly skipped
  another with the same workflow; a dashboard tile's live result matched
  its underlying saved report exactly, and survived a deliberately
  broken pinned reference; a blog post was invisible as a draft (listing
  and direct slug both clean), then correctly published with working
  listing/detail/RSS, with a duplicate slug cleanly rejected; a playbook
  round-tripped CRUD and its object-type filter; four page views (two
  direct, one UTM-tagged, one with a real referrer header) produced the
  exact expected `bySource` breakdown. Full test suite (29/29) and build
  stayed green throughout.
- A separate, parallel verification pass (not part of this gap-closing
  work, run concurrently) re-confirmed everything built in this session
  up through "Last owner" protection still works: full test suite, full
  build, and 73 live HTTP checks across ~35 feature areas, zero real
  failures (8 apparent failures were the verification script's own
  stale request shapes, not application bugs - corrected and re-run
  clean).

## 2026-11-30 - "Last owner" protection

Closed a real, previously-flagged gap (ROADMAP item 3, hit once already
during this session's own testing): a tenant could demote or remove its
only owner via the API and lock itself out of Settings/Billing,
recoverable only with direct database access.

- `usersService.ts`'s new `assertNotLastOwner()` is checked inside
  `updateUserRole` (when the role is changing away from `owner`) and
  `removeUser` - both throw `LastOwnerError` (mapped to **409**) only
  when the target user currently holds the `owner` role and is the
  tenant's only one. Every other role change or user removal is
  unaffected.
- Live-verified the full sequence over real HTTP: removing or demoting a
  tenant's sole owner was rejected (409); inviting a second owner and
  then demoting/removing the first succeeded (200); demoting or removing
  that second, now-sole, owner was rejected again (409).

## 2026-11-30 - CMS themes and a true WYSIWYG preview for Pages

Closes the "CMS WYSIWYG editor"/"CMS themes" items from the user's second
gap list. Pages stay block-based, not a drag-drop canvas or rich-text
engine - these close the two concrete gaps that actually mattered: no way
to see what a page would look like before publishing, and no visual
variation at all.

- New `PageTheme` enum (`DEFAULT`/`DARK`/`BOLD`/`MINIMAL`) on
  `LandingPage`, applied as CSS custom properties in `pageRenderer.ts` -
  a small fixed set of presets, never tenant-authored CSS.
  `PATCH /pages/:id/theme` + an `update_page_theme` AI tool.
- New `POST /pages/:id/preview`: renders the editor's current, possibly
  unsaved blocks/theme/meta-description through the exact same
  `renderPageHtml()` the public route uses, with no DB write. `Pages.tsx`
  shows the result live in a sandboxed `<iframe>` next to the block list.
- Live-verified: an unsaved heading + DARK theme appeared correctly in
  the preview HTML while the page's persisted blocks were still empty;
  after saving/publishing, the real public page's HTML matched the
  preview exactly; an invalid theme value was cleanly rejected (400).
- Required a migration (`add_page_theme`) - a plain additive enum +
  column, no backfill needed (`@default(DEFAULT)`).

## 2026-11-30 - Timezone negotiation on the public booking page

Closes the visitor-facing half of ROADMAP item 15: the booking page no
longer forces a visitor to read UTC and do the math themselves.

- `bookingPageRenderer.ts` now renders every slot time in whichever IANA
  timezone the request names via `?tz=`, validated against the runtime's
  full `Intl.supportedValuesOf("timeZone")` list (~417 zones) and falling
  back to UTC for a missing/invalid value.
- A plain `<select name="tz">` + GET-submit button lets a visitor change
  it with zero JavaScript (the page still works as a bare `<iframe>`
  embed). A small inline script progressively enhances this by
  auto-detecting the visitor's browser timezone and reloading once with
  `?tz=` set - guarded so it can never loop and is silently skipped with
  JS disabled.
- The value actually submitted when booking (`startISO`) is still plain
  UTC regardless of display timezone, so `bookSlot`/availability-checking
  needed no changes at all.
- Host-side business hours remain fixed UTC (9:00-17:00) - a smaller,
  still-documented boundary (no per-host timezone setting exists yet).
- Verified directly against the renderer: a 17:00 UTC slot correctly
  displayed as "12:00 PM" with an "EST" abbreviation for
  `America/New_York`; the auto-detect script is present only when `tz` is
  absent from the URL. Verified over real HTTP against a running booking
  page that a valid `tz`, a missing `tz`, and an invalid `tz` all route
  cleanly with no crash.

## 2026-11-30 - Team-based visibility extended to reports/rollups/lists

Closes the documented gap from the original 2026-11-28 visibility pass
(ROADMAP item 16): record-level team visibility previously only covered
`listRecords`/`getRecord`. A restricted record could still surface
through an aggregate count, a rollup, or a dynamic list.

- `reportsService.ts`'s `getOverview`, `getPropertyBreakdown`, and
  `getCampaignAttribution`, plus `savedReportsService.ts`'s
  `getSavedReportResult`, `rollupsService.ts`'s
  `computeRollupsForRecord`, and `listsService.ts`'s `getListRecords` now
  all take a `viewer: RecordViewer` and exclude records the caller can't
  see, same rule as a direct record browse - an admin/owner still sees
  everything.
- Every REST route (`reportsRoutes.ts`, `listsRoutes.ts`,
  `rollupsRoutes.ts`) and the matching AI tools (`get_report_overview`,
  `get_property_breakdown`, `get_campaign_attribution`,
  `get_saved_report_result`, `get_list_records`) now resolve the caller's
  `RecordViewer` and pass it through.
- `emailBlastsService.ts`'s `sendEmailBlast` deliberately passes an
  explicit admin-equivalent viewer to `getListRecords` - sending a blast
  is "send to everyone on this list," not a per-sender restriction.
- Live-verified end to end against a real running tenant: an owner and a
  restricted team member saw different totals/membership for the same
  object-type breakdown, overview, campaign attribution, saved report,
  dynamic list, and rollup - the member's numbers excluded a deal scoped
  to a team they weren't on, the owner's didn't.

## 2026-11-30 - SEO basics

Twelfth item off the user's second gap list - the minimum a search engine
actually needs to find and index a tenant's published pages: a meta
description per page, and a per-tenant sitemap + robots.txt.

- New `LandingPage.metaDescription` field, rendered as
  `<meta name="description">` by `pageRenderer.ts` when present.
  `PATCH /pages/:id/meta` (+ an `update_page_meta` AI tool);
  `Pages.tsx` gets a meta-description field in the page editor.
- `GET /public/sitemap/:tenantSlug` and `GET /public/robots/:tenantSlug`
  list only that tenant's own published pages - **deliberately not**
  `...tenantSlug.xml`/`...tenantSlug.txt`: Fastify's router (find-my-way)
  treats a route param as capturing the whole path segment, so a literal
  extension glued onto the param would just become part of the captured
  value, not a separate static suffix the router matches on. A sitemap
  URL's actual Content-Type and XML body are what search engines read
  (confirmed against Google's own documentation), not its literal file
  extension, so this works regardless of the URL shape.
- **Live-verified the real output**: set a meta description and confirmed
  it rendered in the actual served page HTML; fetched the sitemap and
  confirmed it correctly listed both published pages as valid XML with
  real `<lastmod>` timestamps; fetched robots.txt and confirmed it
  correctly pointed at that same sitemap URL. Full monorepo build and
  test suite (29/29) clean.

## 2026-11-30 - On-page analytics + A/B testing, plus a real bug caught live-verifying it

Tenth and eleventh items off the user's second gap list, built together
since A/B testing is layered directly on top of the analytics
foundation.

- **On-page analytics**: new `PageView` model - one row per view, one per
  conversion click, live-aggregated on read (never a rolling counter
  column, which could drift under concurrent writes the same way a
  cached rollup always risks). Wired into the existing, unmodified
  `publicPagesRoutes.ts` page-view route as a best-effort, fire-and-forget
  write that never blocks or fails the actual page render.
  `GET /pages/:id/analytics` (+ `get_page_analytics` AI tool) returns
  total views/conversions/rate and a 30-day daily breakdown.
  `Pages.tsx` shows this inline when editing a page.
- **A/B testing**: new `PageAbTest` model splits traffic between two
  *existing* `LandingPage` rows (full independent variants) at one shared
  public slug (`/public/ab/:tenantSlug/:slug`). A weighted random pick
  (no sticky session/cookie - documented scope boundary) logs an
  impression for whichever variant was shown, and the rendered page gets
  one automatically appended call-to-action button whose click is logged
  as a conversion for that variant before redirecting to a configured
  URL - the tenant doesn't have to manually wire up a conversion link.
  The convert endpoint validates the visitor-supplied `page` query param
  against the test's own two actual variant ids before logging anything
  against it, rather than trusting it as an arbitrary id.
  `GET/POST /ab-tests`, `GET /ab-tests/:id/results`,
  `PATCH /ab-tests/:id` (toggle active), `DELETE /ab-tests/:id`; 4 new AI
  tools; `AbTests.tsx` (create, toggle, per-variant results table).
- **Real bug found and fixed live-verifying this**: the CTA button
  rendered as a dead `href="#"` instead of the real tracked link.
  `renderPageHtml`'s new `extraCta` param was passed through the existing
  `safeUrl()` (`lib/html.ts`), which only recognizes fully-qualified
  http(s) URLs (correct behavior for *tenant-authored* button hrefs, the
  actual XSS-adjacent threat it guards against) and silently falls back
  to `"#"` for a relative path - but this href is server-built, not
  tenant input, so running it through that check was simply wrong for
  this one case. Fixed by building the href as an absolute URL
  (`${brand.url}/public/ab/...`, same convention lead-form/booking-page
  embed URLs already use) instead of bypassing the safety check.
- **Live-verified the actual mechanics, not just that it renders**: hit
  the test URL 10 times and confirmed both variants were actually served
  (not just one); after the href fix, clicked the real rendered
  conversion link and confirmed both the 302 redirect to the configured
  URL and the logged conversion showing up in that variant's results;
  confirmed a forged, unrelated `page` query param was rejected by the
  validation guard rather than being logged against an arbitrary page.
  `PageView`/`PageAbTest` added to RLS coverage in the same change. Full
  monorepo build and test suite (29/29) clean.

## 2026-11-30 - Bulk marketing email blasts

Ninth item off the user's second gap list - distinct from the existing
`EmailSequence` (multi-step, per-recipient individual enrollment): a
blast is a one-time send of one email to a whole List at once.

- New `EmailBlast` model. **Deliberately reuses `List` for audience
  selection rather than reinventing it** - a List is already STATIC or
  DYNAMIC and `getListRecords()` already resolves either kind live, so a
  blast's audience is just "whichever List this points at, resolved at
  send time." Subject/body support the same `{{property_name}}` template
  placeholders as sequences, via the existing `renderTemplate()`.
- Every individual send goes through the exact same `sendEmail()` (and
  therefore the same `EmailSendLog`) as every other email path in this
  app - no parallel send/log mechanism. Each recipient's send is isolated
  in its own try/catch, same per-item-failure-isolation pattern as the
  CSV importer, so one bad address or a transient SMTP error doesn't
  abort the rest of the blast.
- A blast can only be sent **once** - `sendEmailBlast` rejects a second
  attempt on an already-`sent` blast with a clean 409
  (`EmailBlastAlreadySentError`), so a tenant can't accidentally
  double-email an entire list.
- `GET/POST /email-blasts`, `POST /email-blasts/:id/send`,
  `DELETE /email-blasts/:id`. 3 new AI tools (`create_email_blast`/
  `send_email_blast`/`list_email_blasts`, the send tool's description
  explicitly flags it as irreversible). `EmailBlasts.tsx`: pick a List,
  write subject/body, send with a confirm prompt.
- **Live-verified the full real path except actual delivery** (same
  SMTP-not-configured boundary as the team-invite/portal-magic-link
  flows): created a static list with two contacts, created and sent a
  blast - both sends correctly failed and were logged to `EmailSendLog`
  with the **exact right per-recipient subject** ("Hi Hot" / "Hi Cold",
  proving template substitution ran correctly per recipient), the blast
  still completed and flipped to "sent" with an honest `recipientCount: 0`
  (actual successes, not attempts), and a second send attempt was
  correctly rejected with a clean 409. `EmailBlast` added to RLS coverage
  in the same change. Full monorepo build and test suite (29/29) clean.

## 2026-11-30 - Surveys

Eighth item off the user's second gap list. Same no-JS embeddable `<form>`
pattern as lead forms/booking pages/quotes, but `Survey`/`SurveyResponse`
are a dedicated pair of tables rather than reusing the generic object
model - a response isn't really "a record of an object type" the way a
Task or Quote is, it's a flat answer set naturally keyed to one specific
question list, so a dedicated pair of tables fit better than forcing it
through `CrmRecord`.

- `Survey.questions` is a loosely-typed ordered array (`{id, text, type:
  "text"|"rating"|"choice", choices?}`) validated per-type at save/render
  time - same tradeoff `CrmRecord.properties` and `LandingPage.blocks`
  already make elsewhere in this codebase.
- `getSurveyResults` is live-computed, never cached (same philosophy as
  rollups/reports/lead scoring): ratings averaged, choices counted per
  option, text answers listed as-is.
- `GET/POST /surveys`, `PATCH /surveys/:id/questions` (whole-list replace,
  same shape as `update_page_blocks`), `GET /surveys/:id/results`. 4 new
  AI tools. `Surveys.tsx`: question builder (add/edit/remove, per-type
  fields), live results view, shareable link.
- **Live-verified the actual aggregation math**: a rating question
  answered 5 and 3 by two respondents correctly averaged to exactly 4; a
  choice question answered "Reports" twice correctly showed
  `{"Reports": 2}`; a text question answered once showed that exact
  answer. `Survey`/`SurveyResponse` added to RLS coverage in the same
  change. Full monorepo build and test suite (29/29) clean.

## 2026-11-30 - SLA automation

Seventh item off the user's second gap list - genuinely the thing the
existing workflow engine could not do: every `WorkflowAction` trigger is
event-driven (`record_created`/`property_changed`/`association_created`,
fired synchronously from inside the mutation that caused them). An SLA
rule fires on the **passage of time** instead ("this ticket has been open
longer than N hours"), which needs its own periodic poller - the same
`setInterval` pattern already used by the email sequence processor and
webhook delivery (checked every 5 minutes; SLA thresholds are measured in
hours, so this is plenty responsive without scanning on every tick).

- New `SlaRule` model (condition property/operator/value - same operator
  vocabulary as Lists/lead scoring via `lib/conditionMatching.ts` -
  thresholdHours, actionProperty/Value). The action property/value pair
  **is** the idempotency check: a rule only ever acts on a given record
  once, because the poller skips any record that already has
  `actionProperty` set to `actionValue` - safe to re-scan everything on
  every single run without ever double-applying a breach action.
- `GET/POST /object-types/:type/sla-rules`, `PATCH /sla-rules/:id`
  (toggle active), `DELETE /sla-rules/:id`. 2 new AI tools
  (`create_sla_rule`/`list_sla_rules`). `SlaRules.tsx`: a rule builder
  reading like a sentence ("if priority equals high for more than 24
  hours, set priority to escalated").
- **Live-verified the actual poller, not just the code path**: created a
  high-priority and a low-priority ticket, an SLA rule escalating
  high-priority tickets open past a near-zero threshold, ran the poller
  once directly - the high-priority ticket correctly flipped to
  "escalated," the low-priority one was untouched. Ran the poller a
  **second** time and confirmed the record's `updatedAt` didn't move -
  proof the idempotency check actually prevents a duplicate write, not
  just that it compiles. `SlaRule` added to RLS coverage in the same
  change. Full monorepo build and test suite (29/29) clean.

## 2026-11-30 - Customer self-service portal (magic-link auth)

Sixth item off the user's second gap list. Auth method (magic link by
email) was confirmed with the user before building, since it's a new,
separate identity system from both staff logins and API tokens.

- A portal "user" is a **Contact record, not a User row** - no password,
  ever. `lib/portalAuth.ts` adds two new signed, short-lived,
  purpose-tagged JWTs (same pattern as the Google Calendar OAuth connect
  state): a 15-minute magic-link token and a 7-day portal session token.
  Both are stateless - no new session table.
- `POST /public/portal/:tenantSlug/request-link` is **deliberately
  identical** whether or not a contact with that email exists - same
  anti-enumeration reasoning as a password-reset flow, never reveals via
  timing or response shape whether an address is a real customer. A real
  operational failure (e.g. SMTP not configured) is NOT swallowed the
  same way - that's a genuine 500 worth surfacing, unlike "no such
  contact."
- `GET /public/portal/:tenantSlug/verify?token=...` exchanges a valid
  magic link for a session, then redirects to the portal home page. The
  session token travels as a `session` query param on portal links, not a
  cookie - a documented simplification (no `@fastify/cookie` dependency
  yet), not a silent gap.
- The home page lists the contact's own tickets and quotes, found via the
  same generic Association traversal every other feature uses - no
  special "portal visibility" concept. **Deliberately read-only for this
  first pass** - no ticket creation or replies from the portal yet.
- **Live-verified the full real path except actual email delivery** (same
  external-dependency boundary as the earlier team-invite-by-email flow -
  SMTP isn't configured in this dev environment): confirmed the
  anti-enumeration behavior (identical response for a real vs. a
  nonexistent email, the real one correctly attempting to send and
  failing with a genuine 500 since SMTP isn't configured), then forged a
  magic-link JWT with the project's own `JWT_SECRET` (same technique used
  to verify team-based visibility earlier) to exercise verify -> session
  -> home end to end: a tampered token got a clean 400, a missing session
  got a clean 401, and a valid session correctly showed the contact's
  real associated ticket and quote. Full monorepo build and test suite
  (29/29) clean.

## 2026-11-30 - Knowledge base / help center

Fifth item off the user's second gap list. Mirrors `pagesService.ts`'s
conventions closely (same `withPublicUrl` pattern, same draft/published
lifecycle, same public-route "return null instead of throwing" shape) -
reuses `LandingPageStatus` directly rather than defining an identical
second DRAFT/PUBLISHED enum.

- New `KnowledgeBaseArticle` model (slug, title, body, status). Plain-text
  body rendered as paragraphs split on blank lines - same "no WYSIWYG yet"
  stance as `LandingPage`'s typed blocks, just simpler since an article is
  prose, not a sequence of distinct block types.
- Public, unauthenticated help center at `/public/kb/:tenantSlug`
  (searchable list - title/body substring match) and
  `/public/kb/:tenantSlug/:slug` (article view). A draft article is
  invisible to both, same as a draft landing page.
- `GET/POST /kb-articles`, `PATCH /kb-articles/:id` (content),
  `PATCH /kb-articles/:id/status` (publish/unpublish). 4 new AI tools
  (`create_kb_article`/`update_kb_article`/`set_kb_article_status`/
  `list_kb_articles`). `KnowledgeBase.tsx`: create, edit body in a
  textarea, publish/unpublish, open the public link.
- **Live-verified the full real path**: created a draft, confirmed the
  public search found nothing while it was a draft, published it,
  confirmed both a browse of the help center and a keyword search for
  text inside its body found it, confirmed the article page correctly
  split its body into separate paragraphs on the blank line.
  `KnowledgeBaseArticle` added to RLS coverage in the same change. Full
  monorepo build and test suite (29/29) clean.

## 2026-11-30 - Lead scoring

Fourth item off the user's second gap list.

- New `ScoringRule` model (objectTypeId, propertyName, operator, value,
  points). Reuses the exact same condition-matching operators as Lists'
  dynamic filters - extracted `matchesCondition` out of `listsService.ts`
  into a new shared `lib/conditionMatching.ts` once a second real caller
  (this feature) needed the identical logic, rather than duplicating it.
- **Deliberately live-computed, never stored**, same philosophy as
  rollups/reports/forecast: `getLeadScores`/`getLeadScore`
  (`scoringService.ts`) fetch the rules and the records fresh on every
  call and sum matching rule points - no cached/stale score, but also no
  database-level filtering or sorting on score the way a real stored
  HubSpot lead-score property allows. Documented scope boundary, not an
  oversight.
- `GET/POST /object-types/:type/scoring-rules`,
  `DELETE /scoring-rules/:id`, `GET /object-types/:type/lead-scores` (the
  leaderboard), `GET /records/:type/:id/lead-score`. 2 new AI tools
  (`create_scoring_rule`/`get_lead_scores`). `LeadScoring.tsx`: rule
  builder (property/operator/value/points) + a live leaderboard table.
- **Live-verified the actual scoring math**: two rules (email contains
  "gmail.com" = +5, phone is_not_empty = +3) against a contact matching
  both (correctly scored 8) and one matching neither (correctly scored
  0), with the leaderboard correctly sorted highest-first. `ScoringRule`
  added to RLS coverage in the same change. Full monorepo build and test
  suite (29/29) clean.

## 2026-11-30 - Deal forecasting

Second item off the user's second gap list. Reuses `getPipelineReport`'s
existing weighted-value math (`stageValue * stage.probability`) and its
same per-stage record query, just bucketed by month-of-`close_date`
instead of by stage - same live-computed-not-cached philosophy as every
other report in this app, no new model, no migration.

- `getForecastReport` (`pipelinesService.ts`) excludes closed-lost deals
  (they don't forecast future revenue) and counts closed-won deals at
  their **full value** (weight 1), not their stage's probability - a
  closed-won deal usually sits in a 100%-probability stage already, but
  this makes that explicit rather than relying on tenants configuring it
  correctly.
- `GET /pipelines/:id/forecast`, a `get_forecast_report` AI tool, and a
  "Deal forecast" section in `Reports.tsx` (month / count / total /
  weighted table, pipeline picker only shown if more than one exists).
- **Live-verified the actual math, not just the code path**: created a
  pipeline with an Open (50%) and Closed Won (100%) stage, one deal in
  each ($1,000 and $2,000, same close month), confirmed the forecast
  bucket showed `totalValue: 3000` and `weightedValue: 2500` (500 from
  the 50%-weighted open deal + the full 2000 from closed-won) - the exact
  numbers the weighting rule should produce, not just "a number came
  back." Full monorepo build and test suite (29/29) clean.

## 2026-11-30 - Generic record deletion, then Quotes/CPQ built on it

User asked to keep working down a second, larger HubSpot-gap list after the
first nine items; prioritized Sales Hub first since forecasting and the
product catalog build on each other.

- **Found a real, previously undocumented gap while planning Quotes**:
  there was no way to delete a `CrmRecord` anywhere in the app - no route,
  no service function. `deleteRecord()` (`recordsService.ts`) is the new
  one generic path; associations referencing the record cascade-delete
  with it (`ON DELETE CASCADE`, already relied on by `dedupService.ts`'s
  merge). No workflow trigger fires on delete - there's no
  `record_deleted` trigger type (only `record_created`/`property_changed`),
  out of scope here. Wired into `DELETE /records/:type/:id` (visibility-
  gated, then `requireObjectAction(..., "delete")` - the finer permission
  matrix's `canDelete` flag, sitting unused since 2026-11-29, is now
  enforced), a new `delete_record` AI tool, and a "Delete" button in the
  Object Workspace (with a confirm prompt, since it's irreversible).
- **Quotes/CPQ**, built entirely on the generic object model - `product`,
  `quote`, and `quote_line_item` are ordinary seeded object types
  (`seedDefaults.ts`), no new tables, no migration. A line item is its own
  object type (not a list-valued field on Quote - the generic model has no
  list-valued property) associated to its quote. `quote.total_amount` is
  maintained by `quotesService.ts`, not user-edited directly - recomputed
  from line items on every add/remove, same "service keeps a derived value
  in sync" pattern as `Conversation.lastMessageAt`.
- A shareable, unauthenticated quote view (`/public/quotes/:tenantSlug/:id`,
  same `/public/` prefix as lead forms/booking pages) with no-JS Accept/
  Decline buttons - the quote id itself is the shareable secret (same
  trust model as a shared document link), no visitor-token scheme needed
  since there's no notion of "this visitor's own conversation" the way
  chat has.
- `Quotes.tsx`: create a quote, add/remove line items with live total,
  change status, open the shareable link. 3 new AI tools
  (`get_quote`/`add_quote_line_item`/`remove_quote_line_item`).
- **Live-verified the full real path**: created a quote, added two line
  items (total correctly summed), removed one (total correctly
  recalculated), marked it "sent", opened the public page, accepted it as
  a customer would, confirmed the status flipped to "accepted" on the
  authenticated side. Also verified the new delete route directly: created
  then deleted a contact, confirmed a clean 404 after. Full monorepo build
  and test suite (29/29) clean.

## 2026-11-30 - Live chat / conversations inbox

Ninth and final item off the "add all of these completely" gap list.

- New `Conversation`/`ConversationMessage` models. Public, unauthenticated
  widget backend (`/public/chat/:tenantSlug/...`, same `/public/` prefix
  and tenant-by-slug pattern as lead forms/booking pages) plus an
  authenticated inbox (`GET/PATCH /conversations`, reply via
  `POST /conversations/:id/messages`).
- **The one public-facing embed in this app that ships real client-side
  JavaScript** (`chatWidgetRenderer.ts`, vanilla, no framework/bundler) -
  unlike lead forms/booking pages, which are deliberately no-JS `<form>`
  pages, live polling is the entire point of a chat widget and can't be
  done without it. The widget generates a `visitorToken` on first load,
  keeps it in `localStorage` (same-origin as the iframe), and polls every
  3 seconds for new messages - same pattern the web app's own
  `Conversations.tsx` inbox uses to poll for new conversations/messages.
- A visitor can only read or post into their own conversation - every
  public route checks the visitor-supplied token against the
  conversation's actual `visitorToken`, and a mismatch is a **404, not
  403** (same "don't confirm it exists" reasoning as restricted records
  and webhook/token secrets elsewhere in this app) via a new
  `VisitorTokenMismatchError`.
- A new visitor message automatically reopens a conversation the agent
  had closed - same convention as a typical support inbox; an agent
  message never changes status on its own.
- 3 new AI tools (`list_conversations`/`get_conversation_messages`/
  `reply_to_conversation`). `Conversation`/`ConversationMessage` added to
  RLS coverage in the same change.
- **Live-verified the full real path, not just unit tests**: widget page
  renders, a visitor starts a conversation and sends a message, the
  tenant owner sees it in the inbox and replies, the visitor's poll
  picks up the reply, a wrong visitor token on the same conversation id
  gets a clean 404, closing then a new visitor message correctly
  auto-reopens it. Full monorepo build and test suite (29/29) clean.
- **Deliberately scoped down from a production live-chat product**: no
  typing indicators, no file attachments, no canned responses/bots, no
  offline-hours handling, and polling (not websockets) for delivery -
  consistent with this app's existing "no job queue / setInterval
  processors" scaling posture (see "Horizontal scaling of the sequence/
  webhook processors" in `docs/ROADMAP.md`), not a separate decision.

## 2026-11-29 - Finer permission matrix (per-object-type view/create/edit)

Eighth item off the gap list - the second of the two security-relevant,
user-confirmed-before-building changes ("build both now" per the
2026-11-28 check-in). A second, orthogonal axis from PermissionSet's
existing account-level capabilities (manage_team/manage_account/
manage_billing/manage_integrations) and from team-based record visibility
(WHICH records): this is about WHAT ACTIONS a permission-set-assigned
person may take on a given object type.

- New `ObjectPermission` model (permissionSetId, objectTypeId, canView/
  canCreate/canEdit/canDelete). **Opt-in, default-allow, same
  backward-compatibility shape as every permission check in this app**: a
  row's absence for a (permission set, object type) pair means
  unrestricted; a user with no permission set at all (the common case,
  completely unaffected by this feature existing) keeps exactly today's
  behavior; an owner/admin always bypasses it, same tier that bypasses
  every other capability/visibility check.
- `lib/roles.ts`'s `checkObjectAction`/`requireObjectAction`/
  `assertObjectAction` are the one shared enforcement point - wired into
  all 4 `recordsRoutes.ts` endpoints (view/create/edit; `canDelete` exists
  for forward compatibility but isn't enforced anywhere since there's no
  record-delete route yet) and the AI assistant's `create_record`/
  `list_records`/`get_record`/`update_record` tools, so a human and the AI
  can never disagree about what's allowed. An API-token session skips the
  check entirely (already authorized at a coarser grain by its own scope
  allowlist - tokens have no permission set to look up).
- `PUT /permission-sets/:id/object-permissions` does a whole-matrix
  replace (send every rule you want kept, same shape as
  `update_page_blocks`), not an incremental patch.
  `Settings.tsx` gets an expandable "Object permissions" editor per
  permission set: a view/create/edit/delete checkbox grid, one row per
  object type, starting fully checked (unrestricted) - only object types
  that are actually restricted get saved as rows.
- **Live-verified with real enforcement, not just unit tests**: created a
  permission set denying create/edit (but not view) on the `task` object
  type, assigned it to a real member-role user. That user could view
  tasks (200), was blocked from creating one with a clear 403 message, and
  was completely unaffected on every *other* object type (200 on
  contacts). The tenant owner could still create a task regardless
  (bypass tier confirmed). A *different* member with no permission set
  assigned at all could still create a task too (backward compatibility
  confirmed - this feature changes nothing for any user who hasn't had a
  restrictive permission set explicitly assigned). `ObjectPermission`
  added to RLS coverage in the same change. Full monorepo build and test
  suite (29/29) clean.

## 2026-11-28 - Team-based record visibility

Seventh item off the gap list - a security-relevant design decision, so
scoped with the user first rather than guessed: default is **visible to
everyone** for any record with no team set (byte-for-byte identical to
today's behavior for all existing data - nothing changes unless a tenant
explicitly restricts a record), and an owner/admin always sees everything
regardless.

- New, optional `CrmRecord.visibleTeamId` column (`onDelete: SetNull` - a
  deleted team un-restricts its records instead of deleting them).
- `recordsService.ts`: `createRecord`/`updateRecord` accept it;
  `listRecords`/`getRecord` now take a required `RecordViewer`
  (`{isAdminOrOwner, teamIds}`) and enforce it. The visibility condition is
  folded directly into the Prisma `where` clause for `listRecords` (not an
  app-level post-filter), which matters: a post-filter after `take`/`skip`
  pagination would silently return fewer rows than `take` without the
  caller knowing more exist on the next page. `getRecord` throws a new
  `RecordNotVisibleError` on a non-visible record, mapped to a clean
  **404, not 403** - a restricted record looks exactly like a nonexistent
  one to someone who can't see it, never confirming it exists.
  `resolveRecordViewer` (`lib/recordViewer.ts`) is shared by the REST
  routes and the AI assistant's `list_records`/`get_record`/
  `create_record`/`update_record` tools, so a human and the AI resolve
  "what can this person see" identically - same standing invariant as
  every other write path.
- `ObjectWorkspace.tsx` gets a "Visible to: Everyone / <team> only" picker
  on create and edit, rendered only when the tenant has at least one team
  (so a tenant that's never made one sees no new UI at all).
- **Live-verified with real cross-user access control, not just unit
  tests**: forged session tokens (same JWT_SECRET the app already uses -
  no new auth bypass) for two member-role users, one in a team, one not.
  A record restricted to that team: the in-team member saw it in both the
  list and a direct fetch; the out-of-team member saw neither, and got a
  clean 404 (not 403) on the direct fetch; the tenant owner saw it
  regardless (bypass tier). Full monorepo build and test suite (29/29)
  clean.
- **Deliberately narrow scope, documented not silently incomplete**: this
  filters the direct record-read paths only (Object Workspace, the AI
  assistant's direct lookups). `reportsService`/`rollupsService`/
  `listsService` query `CrmRecord` directly and remain tenant-wide -
  a restricted record's data could still surface through a report
  breakdown, a rollup count, or dynamic list membership. See
  `docs/ARCHITECTURE.md` -> "Team-based record visibility" and
  `docs/ROADMAP.md` for this as a tracked follow-up, not an oversight.

## 2026-11-27 - Dedup/data-quality tooling, plus 2 real bugs found and fixed

Sixth item off the "add all of these completely" gap list.

- **Detection**: `GET /records/:type/duplicates?property=X` groups existing
  records by one property's trimmed, case-insensitive value, returning only
  groups with 2+ records. Finds duplicates a unique-property constraint
  can't catch going forward: data from before a property was marked
  unique, or duplicates on a property that was never unique (same company
  name, same phone).
- **Merge**: `POST /records/:type/merge` (`dedupService.ts`) keeps a
  "primary" record and deletes a "duplicate", filling gaps only - a
  property the duplicate has that the primary is missing gets copied over;
  anything the primary already has is kept. Written through the existing
  `updateRecord()` (validated/audited), not a new write path. Associations
  are re-pointed from the duplicate to the primary (CrmRecord's association
  relations are `ON DELETE CASCADE` - deleting the duplicate without
  re-pointing first would silently drop them); a repoint that would
  collide with an association the primary already has is dropped instead
  of erroring the whole merge. Known limitation, documented not fixed:
  cardinality isn't re-validated on repointed associations.
- **Bug #1, found live-verifying the merge**: filling in a gap for a
  *unique* property (e.g. email) failed with "already used by another
  record" - the duplicate still held the `PropertyUniqueValue` claim on
  that value until its own deletion, which happens *after* the gap-fill
  update in the same merge. Fixed by releasing the duplicate's
  `PropertyUniqueValue` rows for the properties being copied immediately
  before the copy, not after. Verified the previous failed attempt had
  rolled back cleanly (same transaction, Postgres aborts the whole thing
  on any error) before retrying - confirmed no partial/corrupted state,
  then confirmed the retry succeeded with both values present, the
  association correctly re-pointed, and the duplicate gone.
- **Bug #2, found in the same verification pass (pre-existing, not
  introduced by this feature)**: fetching a record that doesn't exist (e.g.
  right after this merge deletes it) returned a bare 500, not a 404 - every
  `findFirstOrThrow`/`findUniqueOrThrow` call in the app throws Prisma's
  `PrismaClientKnownRequestError` (code `P2025`) on no match, and the
  catch-all error handler had no case for it. Fixed globally in
  `server.ts`'s error handler (not just for this one route) - same
  "catch-all swallowed a real error class" shape as the rate-limit/CORS
  statusCode bug from the 2026-11-27 security pass.
- `DataQuality.tsx`: pick an object type + property, scan, see duplicate
  groups with a radio-button "keep as primary" choice and a merge button
  per other record in the group. 2 new AI tools
  (`find_duplicate_records`/`merge_records`) and 2 new private-app-token
  allowlist entries. Full monorepo build and test suite (29/29) clean.

## 2026-11-27 - Public meeting-booking page

Fifth item off the "add all of these completely" gap list. Reuses the
existing Google Calendar mini-app (`calendarService.ts`'s `checkAvailability`/
`createEvent`) rather than building a second calendar integration.

- New `BookingPage` model (userId, name, durationMinutes). Authenticated
  CRUD at `GET/POST /booking-pages`, `DELETE /booking-pages/:id` - a page
  always checks its creator's own connected calendar.
- **Public side** (`/public/book/:tenantSlug/:pageId[/submit]`, same
  `/public/` prefix, tenant-by-slug, and no-JS plain-`<form>` pattern as
  lead-capture forms): one Google freebusy call for the whole 7-day window
  (not one per candidate slot - avoids 50+ API calls per page view),
  candidate slots generated in fixed UTC business hours (9:00-17:00,
  weekdays only) and filtered against the busy intervals locally. **Known,
  documented simplification, not an oversight**: a fixed UTC window, not
  the visitor's or host's local timezone - a real scheduler (Calendly/
  HubSpot Meetings) negotiates timezone per visitor; flagged in
  `docs/ROADMAP.md` as a future improvement.
- Booking flow re-checks availability immediately before booking (handles
  the race of two visitors grabbing the same slot, or time just passing),
  finds-or-creates the visitor's Contact by email (via the same
  `PropertyUniqueValue` index `createRecord()` already maintains - reused
  as a lookup, not a new parallel path), creates a Meeting record
  associated to that Contact through the real `createAssociation()`
  (cardinality-checked, same as every other association), and creates an
  actual Google Calendar event with the visitor invited as an attendee.
- Live-verified what's verifiable without a real Google OAuth consent
  click (same external-credential boundary as the original Calendar
  mini-app, see `docs/CHANGELOG.md` 2026-11-25): full CRUD, and the public
  page correctly returning a clean 503 with a clear message - not a fake
  success or an opaque 500 - when the page's owner has no Google Calendar
  connected.
- `BookingPage` added to `enable-rls.sql`/`rlsCoverage.integration.test.ts`
  in this same change. 2 new AI tools (`list_booking_pages`/
  `create_booking_page`) and 3 new private-app-token allowlist entries.
  Full monorepo build and test suite (29/29) clean (one transient,
  non-reproducing test-runner timeout during this session, resolved by
  re-running once the environment was quiet - see `docs/ROADMAP.md`).

## 2026-11-27 - Embeddable lead-capture forms

Fourth item off the "add all of these completely" gap list.

- New `LeadForm` model (objectTypeId, name, fieldNames, successMessage).
  `GET/POST /lead-forms`, `DELETE /lead-forms/:id` (authenticated, same
  `requireSession`-only gating as Pages) in
  `modules/forms/leadFormsService.ts`/`leadFormsRoutes.ts`.
- **Public side** (`modules/forms/publicLeadFormRoutes.ts`,
  `/public/forms/:tenantSlug/:formId[/submit]`, unauthenticated, same
  `/public/` prefix and tenant-by-slug pattern as published pages):
  `formRenderer.ts` server-renders a plain `<form method="POST">` (no JS),
  so the embed is a bare `<iframe>` that works on any site regardless of
  that site's own JS/CSP. Submission writes through the exact same
  `createRecord()` every other path uses, `actorType: "SYSTEM"` (same
  convention as incoming webhooks), rate-limited (30/minute - same number
  as `/inbound/:token`, the other unauthenticated write-capable route).
- A plain HTML form POST sends `application/x-www-form-urlencoded`, not
  JSON - `publicLeadFormRoutes.ts` registers its own content-type parser
  scoped to just that route file (same encapsulation pattern as
  `billingWebhookRoutes.ts`'s raw-body JSON parser), so the global JSON
  parser every other route depends on is untouched.
- Extracted `escapeHtml`/`safeUrl` out of `pageRenderer.ts` into a shared
  `lib/html.ts` - now used by both page and form rendering, the two places
  tenant-authored content reaches an anonymous visitor's browser.
- `Forms.tsx`: create a form (object type + checkbox list of its
  properties + optional success message), see every form's embed
  `<iframe>` snippet and a "Preview" link, delete. New sidebar entry under
  Marketing.
- 2 new AI tools (`list_lead_forms`/`create_lead_form`) and 3 new
  private-app-token allowlist entries. `LeadForm` added to
  `enable-rls.sql`/`rlsCoverage.integration.test.ts` in this same change.
- Live-verified the full real-world path: created a form via the API,
  fetched its public page (plain HTML, no auth), submitted it as
  `application/x-www-form-urlencoded` exactly like a browser form-POST
  would, got back the rendered success page, and confirmed the contact
  record actually landed. Full monorepo build and test suite (29/29)
  clean.

## 2026-11-27 - Saved (named, reusable) reports

Third item off the "add all of these completely" gap list. Not a
general-purpose query/chart builder - a tenant can now name and save a
specific object-type + property breakdown and come back to it later,
instead of re-picking the same two dropdowns every visit.

- New `SavedReport` model (objectTypeId, propertyName, name, createdBy).
  `GET/POST /saved-reports`, `DELETE /saved-reports/:id`, and
  `GET /saved-reports/:id/result` (`modules/reports/savedReportsService.ts`
  + `reportsRoutes.ts`). The result route is a thin wrapper around the
  existing `getPropertyBreakdown` - same "live-computed, never cached"
  philosophy as rollups/lists: only the report's *definition* is saved,
  the numbers are always current as of the read.
- `Reports.tsx` gets a "Save as report" button next to the existing ad-hoc
  breakdown picker, and a "Saved reports" section listing each one with
  its live breakdown table and a delete button.
- 3 new AI tools (`list_saved_reports`/`create_saved_report`/
  `get_saved_report_result`) and 2 new private-app-token route-allowlist
  entries (`reports.read` scope) for parity with every other read surface.
- `SavedReport` added to `enable-rls.sql` and
  `rlsCoverage.integration.test.ts` in this same change (standing
  invariant). Live-verified: create -> list -> get live result -> delete ->
  list again (empty), full test suite (29/29, including the RLS coverage
  test) and full monorepo build clean.

## 2026-11-27 - CSV import/export for any object type

Second item off the "add all of these completely" gap list.

- `GET /records/:objectTypeName/export` streams a CSV (`id`, `created_at`,
  then every property column) for every record of that object type.
  `POST /records/:objectTypeName/import` (rate-limited, 10/minute; capped at
  2000 rows per call) accepts CSV text and creates one record per data row
  through the exact same `createRecord()` every other path uses - no
  parallel write logic.
- Hand-rolled, dependency-free RFC4180 CSV encode/decode
  (`modules/importExport/csv.ts`) - property values are flat strings/
  numbers/booleans, so this is a few lines of logic, not a reason to add a
  library. Handles quoted fields with embedded commas/quotes/newlines and
  both CRLF/LF line endings; live-verified round-trip (`"Acme, Inc."`,
  `"Quote""Co"`).
- **The one real design decision here**: import runs one `withTenant`
  transaction **per row**, not one transaction around the whole batch.
  Postgres aborts an entire transaction the instant one statement inside
  it errors - a batch-wide transaction would mean the first bad row (a
  duplicate email, a missing required field) kills every row after it too,
  not just that one. Live-verified the exact failure mode this avoids: a 4-
  row import with row 3 a duplicate email correctly reported
  `{"created":3,"failed":[{"row":4,"error":"..."}]}` with row 4 (the row
  *after* the failure) still created - proving row failures don't cascade.
  Costs N round trips instead of 1; acceptable at the 2000-row cap.
- Added to `apps/web/src/ObjectWorkspace.tsx`'s `ObjectList` - "Export CSV"
  (client-side Blob download) and "Import CSV" (file input, reads the file
  client-side, POSTs as `text/csv`) on every object type's list view, plus
  a summary showing created count and any per-row failures.
- Added to the private-app-token route allowlist too (`crm.read`/
  `crm.write`), so Zapier/Make-style automation can bulk export/import the
  same way a human can in the UI.
- Full monorepo build and test suite (29/29) clean.

## 2026-11-27 - Tasks (first-class object) + a new USER property field type

Resuming the gap-list buildout per the "add all of these completely"
instruction - working down the plan's sequence, starting with the cheapest
item.

- New `task` object type (subject/type/status/priority/due date/assigned
  to), seeded for new tenants and backfilled for existing ones at next API
  boot - same `OBJECT_TYPE_DEFS` mechanism used for Campaign, so this
  required **zero new backend infrastructure**: no new table, no new
  routes, no new frontend component. It works through the existing generic
  Object Workspace exactly like every other object type.
- New `FieldType.USER` (Prisma enum) - the first property type that
  references a platform user. Stores a plain `User.id` string (same
  convention as `CrmRecord.createdBy`/`AuditLog.actorId` - no dedicated
  relation column, since property values live in `CrmRecord.properties`'
  JSON blob). `ObjectWorkspace.tsx` renders it as a `<select>` of the
  tenant's users (fetched via the existing `GET /users`, lazily - only
  object types with a USER property pay for that round trip) instead of a
  free-text box, both when editing and as a resolved display name in the
  list table. Available to any object type going forward, not just Tasks -
  the generic model keeps this reusable instead of a Task-specific bolt-on.
- Added `"task"` to `Sidebar.tsx`'s `KNOWN_OBJECT_TYPES` (own labeled nav
  entry under CRM, not the generic "Custom objects" group) and `"USER"` to
  `Settings.tsx`'s `FIELD_TYPES` (so any object type can get a USER
  property going forward, not just the seeded one).
- Live-verified against a fresh signup: `task` object type present with all
  6 properties, a task created with `assigned_to_user_id` set to a real
  user id, and `GET /users` returning exactly the shape the picker needs.
  Full monorepo build and test suite (29/29) clean.

## 2026-11-27 - App marketplace page, and making Settings discoverable

User couldn't find where to edit object properties, manage integrations, or
browse connectable apps - Settings already had all of the first two (Team /
Objects & properties / Account / API & Webhooks tabs), it was just an
unlabeled pair of links below a divider at the bottom of the sidebar. The
third genuinely didn't exist.

- Added an "Admin" label above the Settings/Billing sidebar links so that
  section reads as a titled destination instead of two stray links.
- New `/marketplace` page (`Marketplace.tsx`), in the sidebar's "Tools"
  group, visible to every user. Google Calendar is a real connect/disconnect
  card (reuses the existing OAuth flow). Zapier/Make/Typeform are "connect
  via API" cards pointing at the already-built private-app-token/webhook
  platform - not new functionality, just surfacing what already works.
  Slack/Gmail/Outlook are honestly labeled "Coming soon," not faked.
- `Settings.tsx` now reads `?tab=integrations` from the URL
  (`useSearchParams`) so the marketplace page's links land on the right tab
  instead of dumping the user on the default "Team" tab.
- See `docs/ARCHITECTURE.md` -> "Integration platform" -> "App marketplace
  page (user-facing) vs. the developer platform above" for why this is a
  third, distinct thing from both the token/webhook platform and the
  still-deprioritized "outside developers publish an installable app"
  concept.

## 2026-11-27 - Security hardening pass

Explicit user ask ("focus on security... safe from hacker") before
continuing the feature list. Re-audited the whole app with concrete
attacker scenarios, not a generic checklist - found and fixed three real
issues, plus one real bug introduced by fixing one of them.

- **CORS allowlist, not `origin: true`.** Replaced with `brand.url` + an
  optional `CORS_ALLOWED_ORIGINS` env var; a disallowed origin now gets a
  hard 403 (not just a missing header), since Bearer-token auth means a
  browser still sends simple requests regardless of CORS.
- **SSRF protection on outgoing webhooks**: a tenant could previously
  register `POST /webhook-subscriptions` with a URL pointing at
  `169.254.169.254` (cloud metadata), `127.0.0.1`, or any `10.x`/
  `172.16-31.x`/`192.168.x` address, and `webhookDelivery.ts` would fetch
  it from inside the server's own network. New `assertPublicHttpUrl`
  (`apps/api/src/lib/urlSafety.ts`) rejects these at registration time.
  Live-verified: a metadata-endpoint URL, a loopback URL, and a private-
  range URL were all rejected with a clear 400; a real public URL still
  succeeded.
- **Rate limiting** (`@fastify/rate-limit`): 200/min global default,
  tightened to 5/min on `/auth/login`, 5/hour on `/auth/signup`, 30/min on
  `/inbound/:token`. Requires `trustProxy: true` (added to the Fastify
  instance) and nginx forwarding `X-Forwarded-For` (added to
  `nginx.conf` - it previously only set `X-Real-IP`, which Fastify's
  `trustProxy` doesn't read) for correct per-IP attribution behind prod
  nginx.
- **Found and fixed a real bug introduced by adding rate limiting**:
  the catch-all error handler only mapped specific custom error classes
  to HTTP statuses and hardcoded 500 otherwise, so `@fastify/rate-limit`'s
  429 (a plain `Error` with `statusCode` set, not a custom class) was
  silently flattened to a 500 - caught immediately by live-testing the
  limiter rather than assuming it worked. Fixed by having the fallback
  honor any pre-set `error.statusCode` in the 4xx range; this also fixed
  the same flattening for the new CORS-rejection error.
- Audited and explicitly did **not** change: RLS coverage, secret
  handling (no route returns `passwordHash`, every "shown once" secret
  pattern already verified in earlier entries), JWT/session design, SQL
  injection surface (all raw SQL already parameterized), XSS surface
  (public pages already HTML-escaped). The two `npm audit` findings
  (`deepmerge-ts`/`effect`, transitive Prisma CLI tooling deps) are
  dev-only and not shipped at runtime - left alone rather than risking an
  unplanned Prisma major-version bump.
- Documented, not fixed: SSRF protection is creation-time only, not
  dispatch-time, so it doesn't defend against DNS rebinding - acceptable
  at current scale, flagged in `docs/ROADMAP.md`.
- Full typecheck, production build, and test suite (29/29) clean
  throughout; every fix live-verified with real requests, not just unit
  tests.

## 2026-11-27 - Marketing depth: Lists (segmentation) + campaign attribution reporting

Next item off the prioritized HubSpot-gap list. Two independent pieces,
both pure additions over existing data/patterns - no new background jobs.

- **Lists** (`List` + `ListMembership` models, both RLS-covered): STATIC
  (manually curated) and DYNAMIC (filter-based, computed live - same
  "fetch and filter in application code" philosophy as
  `getPropertyBreakdown`, never cached). New `POST/GET/DELETE /lists`,
  `GET /lists/:id/records`, `POST/DELETE /lists/:id/members/:recordId`.
  5 new AI tools (`create_list`/`list_lists`/`get_list_records`/
  `add_to_list`/`remove_from_list`, 35 -> 41 total).
- **Campaign attribution reporting** (`getCampaignAttribution` in the
  existing `reportsService.ts`): no new data model - purely an
  aggregation over Campaign records, Associations, and deal `amount`
  values that already existed. Checks both association directions and
  groups by whatever label the tenant actually used (free text, not a
  fixed vocabulary). New `GET /reports/campaign-attribution` +
  `get_campaign_attribution` AI tool. New "Campaign attribution" section
  in `Reports.tsx`.
- **Live-verified, not just typechecked**: created a DYNAMIC list
  (`deal.amount greater_than 1000`), confirmed it excluded a $50 deal,
  then bumped that same deal to $2000 with **no manual re-add** and
  confirmed the very next read picked it up - the core "dynamic" property.
  Verified the DYNAMIC-list member-endpoint guard returns a clean 400
  instead of silently no-op'ing. Created a real campaign, associated it
  with two deals ($5000 + $2000) under label "influenced", and confirmed
  the attribution report correctly summed to $7000/2 deals grouped under
  that label, while an unrelated campaign with no associations correctly
  showed zero.
- Found and worked around an environment issue mid-session: Docker
  Desktop had fully exited (likely a system sleep/wake or restart) and
  tests were silently *skipping* rather than failing (12 files -> 4
  passed/8 skipped) until the daemon was restarted - not a code
  regression, but worth noting since a skipped test suite can look like a
  passing one at a glance.
- Full typecheck, production build, and test suite (29/29) clean.

## 2026-11-27 - Permissions & teams

Explicit user prioritization: the first item off the remaining HubSpot-gap
list, since Settings/Billing/the integration platform all gated on a flat
`owner | admin | member` with no customization possible.

- **Custom permission sets** (`PermissionSet` model, RLS-covered): a
  tenant-defined named checklist of capabilities
  (`manage_team`/`manage_account`/`manage_billing`/`manage_integrations`),
  assignable per user alongside (or instead of) the fixed role. New
  `POST/GET/PATCH/DELETE /permission-sets`, gated `manage_team`.
- **Teams** (`Team` + `TeamMembership` models, RLS-covered): organizational
  grouping only - deliberately not HubSpot's deeper team-based record
  visibility, which is a separate feature. New `POST/GET/PATCH/DELETE
  /teams` + `POST/DELETE /teams/:id/members/:userId`.
- **Backward-compatible by design, verified live, not assumed**: every
  existing `requireRole` call site was replaced with `requireCapability`,
  which falls back to the exact pre-existing owner/admin check when a user
  has no permission set assigned - true for every user that existed before
  this feature. Verified by demoting a test user to member via direct SQL
  and confirming every previously-gated route (billing checkout, tenant
  rename, API token creation) returned the identical 403 as before this
  change, then creating a permission set with only `manage_integrations`
  and confirming that exact scoping held (could manage tokens/webhooks,
  still 403'd on billing/team/account).
- **`GET /auth/me` now returns `capabilities: string[]`** computed by the
  same function the server-side check uses, so the frontend
  (`Sidebar.tsx`'s nav gating, `Settings.tsx`, `Billing.tsx`) never needs to
  know permission sets exist - just checks `me.capabilities.includes(...)`.
- Settings gets a "Permission sets" and "Teams" section (under the existing
  Team tab): create a named permission set via capability checkboxes and
  assign it to a user from a new dropdown next to their role; create teams
  and add/remove members.
- Cross-tenant isolation verified live: a second tenant's owner sees an
  empty team list and cannot delete the first tenant's team.
- Full typecheck, production build, and test suite (29/29) clean.

## 2026-11-26 - Visual workflow & sequence builders

Closes the single highest-value remaining gap against HubSpot per the user's
own prioritization: both automation engines were already fully functional,
just API/AI-only. `Workflows.tsx` and `Sequences.tsx` are now real builders,
not read-only lists with a toggle.

- **Workflows**: create a workflow (name, trigger object type, trigger
  event, optional property filter), then a per-action-type form for each of
  `update_property`/`create_record`/`create_association`/`send_email` (the
  association action reuses the object-type -> record-search picker
  pattern from the Object Workspace), plus scope (self vs. associated-by-
  label). Remove an action, delete a workflow, activate/deactivate
  (unchanged).
- **Sequences**: create a sequence (name, enrolled object type), add steps
  (subject/body with `{{property}}` placeholders, delay hours), remove a
  step, delete a sequence, and enroll a specific record by picking it from
  a live list of that object type's records.
- **New backend routes**, all thin wrappers over the existing
  `workflowsService`/`sequencesService` (no new write-path logic):
  `DELETE /workflows/:id`, `DELETE /workflows/:id/actions/:actionId`,
  `DELETE /sequences/:id`, `DELETE /sequences/:id/steps/:stepId`.
- **Found and fixed a real latent bug before it could bite**: adding delete
  meant `addWorkflowAction`/`addSequenceStep`'s count-based `order`
  numbering (`workflow.actions.length` / a step count) would collide with a
  surviving row's `order` the first time something was deleted and then
  re-added - e.g. delete order 1 from `[0,1,2]`, add a new one, count=2
  collides with the existing order-2 row under the unique constraint. Fixed
  to compute `max(order)+1` instead, *before* shipping the delete routes
  that would have exposed it. Live-verified exactly this sequence (create
  3, delete the middle, add a 4th) with no collision, and confirmed the
  workflow still executed its surviving actions in correct relative order
  despite the gap.
- **Found and fixed a second real bug during verification**: `enrollRecord`
  threw a plain `Error` for "inactive sequence" / "no steps yet", which
  `server.ts`'s error handler doesn't special-case, so it surfaced as an
  opaque 500 right on the path the new Enroll button exercises constantly.
  Added a dedicated `SequenceEnrollmentError` mapped to 400, same
  convention as every other domain error in the codebase. Verified: a
  pre-activation enroll attempt now returns the clear message at 400;
  post-activation, enrollment succeeds (201).
- Live-verified end to end against the real database: a 4-action workflow
  created a contact, ran its surviving actions in order, and left the
  expected final property value; a sequence step with a `{{first_name}}`
  placeholder was created and a real contact enrolled into an active
  sequence.
- Full typecheck, production build, and test suite (29/29) all clean
  throughout.

## 2026-11-26 - Integration platform: private app tokens, webhooks

Scoped by explicit user direction: "how this can integrate with other apps,
how its API works, like private app token in HubSpot, webhook etc." Built
ahead of the rest of the gap list from the previous entry, as the one item
with zero external-credential blockers. Deliberately distinct from the
(still deprioritized) app marketplace - this is a tenant generating its own
credentials to connect its own tools, not a public OAuth app ecosystem.

- **Scoped private app tokens** (`ApiToken` model, RLS-covered). Five
  capability-level scopes (`crm.read`, `crm.write`, `automation.read`,
  `reports.read`, `webhooks.manage`); only a SHA-256 hash is stored, the
  plaintext (`nova_pat_...`) shown exactly once at creation. `POST/GET/DELETE
  /api-tokens` (owner/admin).
- **A centralized, fail-closed token-route allowlist** in `plugins/auth.ts`
  (`TOKEN_ALLOWED_ROUTES`) - a token session can only reach routes explicitly
  listed there, each with its required scope, enforced before the route
  handler runs. Required **zero changes** to any existing route file
  (records/associations/reports/workflows/sequences).
- **Real security design work, not just CRUD**: resolving a bearer token
  (or an incoming-webhook URL token) to its tenant is a chicken-and-egg
  problem under RLS - you can't set `app.tenant_id` before you know the
  tenant. Solved with two narrow SECURITY DEFINER Postgres functions
  (`packages/db/sql/bearer-lookup-functions.sql`) rather than weakening RLS
  generally; documented in `docs/ARCHITECTURE.md` -> "Security model".
- **Outgoing webhooks**: `WebhookSubscription` + `WebhookDeliveryLog`
  (both RLS-covered). Dispatch hooks into the *existing*
  `evaluateTriggers` call site in `workflowEngine.ts` - no new
  instrumentation in records/associations services. A 15s-interval
  processor (`webhookDelivery.ts`) delivers with HMAC-SHA256 signing
  (`X-Nova-Signature`) and a fast retry schedule (immediate/+1min/+10min).
  `POST/GET/PATCH/DELETE /webhook-subscriptions` + a delivery-log endpoint,
  reachable by both a human session (owner/admin) and a token with
  `webhooks.manage`.
- **Incoming webhooks** (`IncomingWebhookEndpoint`, RLS-covered): a
  per-source, unguessable URL pre-bound to one object type, needing no auth
  header at all - for senders that can only POST to a plain URL. Writes
  through the same `createRecord()` every other path uses.
- **Settings UI**: new "API & Webhooks" tab (tokens, outgoing webhooks with
  a delivery log, incoming webhooks), each showing its one-time secret
  exactly once and never again on subsequent list calls.
- **Found and fixed three real bugs during live verification, not just
  happy-path testing**:
  1. The token-creation response leaked `tokenHash` to the client - fixed
     to return an explicit shape instead of spreading the full DB row.
  2. Webhook-subscription and incoming-webhook *list* responses leaked the
     signing secret / bearer token respectively - fixed with explicit
     `select`s, matching the "shown once" principle already established.
  3. The incoming-webhook URL was built without the required `/api` prefix,
     so it would 404 through both the dev proxy and prod nginx (same class
     of bug as the earlier `APP_URL` gap - the route needs `/api` to be
     forwarded to the backend instead of falling through to the SPA).
     Caught by testing through the real Vite proxy, not just hitting the
     backend port directly.
- **Live-verified end to end** against the real database and running
  servers: a read-only token can read but not write and gets a clean 403
  (not a route-not-found) on an out-of-allowlist endpoint; a write-scoped
  token can create a record, with the audit trail showing
  `createdBy: "api_token:<id>"`; revocation takes effect immediately; a
  webhook subscription's delivery was received by a real local listener
  with a signature independently re-computed and confirmed to match; an
  incoming webhook created a real contact record through the actual proxy
  path with no `Authorization` header.
- Remaining gap-list items (visual builders, communication channels,
  granular permissions/teams, marketing depth, mobile, etc.) are still
  queued - see `docs/ROADMAP.md`.

## 2026-11-26 - CRM maturity push: navigation shell, Settings, Campaigns, Billing

Scoped by explicit user direction to close the gap against HubSpot's own
breadth: navigation first, then Settings, then a Campaign marketing object,
then real Stripe SaaS billing (blocked on credentials, built anyway).

- **Navigation shell replaces the single scrolling Dashboard.** Added
  `react-router-dom`; a real left sidebar (`Sidebar.tsx`) with collapsible
  groups; `GET /auth/me` so the client finally knows who's logged in without
  decoding the JWT. The AI assistant chat moved to its own `/assistant` page.
- **One generic Object Workspace (`ObjectWorkspace.tsx`) replaces per-type
  pages.** Mounted at `/objects/:objectTypeName[/:id]` for every object type,
  driven entirely by that type's `PropertyDefinition`s - Companies, Tickets,
  and Meetings get real list/detail UI for the first time (they previously
  had backend support but zero frontend). Record detail includes an
  Associations panel (list + create) - the first UI for associations at all.
  Live-verified: created a contact and company, associated them with label
  "employer", confirmed the association round-trips through
  `GET /records/:type/:id/associations`.
- **Settings page** (Team, Objects & Properties, Account tabs), gated to
  owner/admin. New: `GET/PATCH/DELETE /users`, `POST /users/invite` (signed
  invite-token email, same pattern as the Calendar OAuth callback),
  `PATCH /tenant` (rename). **Found and fixed a real bug while verifying
  this**: `requireRole` originally trusted `session.role` from the JWT, so
  demoting someone from owner/admin to member didn't take effect until their
  existing 7-day token expired. Fixed to re-read the role from the database
  on every check; verified live (demoted the test owner mid-session with a
  still-valid "owner" JWT, confirmed `/billing/checkout` now correctly
  returns 403, restored the role and confirmed access returns). Team-invite
  emails are built but not live-verified - no SMTP credentials configured in
  this dev environment (not a new gap, same as the pre-existing email
  mini-app's send path).
- **Marketing: Campaign object type.** Added to `seedDefaultObjectTypes` for
  new tenants, plus a new idempotent `backfillObjectTypes()` run once at API
  boot so tenants that already existed also get it - verified live against
  the existing dev tenant (object type appeared, a Campaign record was
  created and associated with an existing Contact, label "attendee"). No new
  backend code needed beyond the seed definition - the generic
  records/associations machinery already handled it.
- **Billing (Stripe), schema/routes/UI built, not yet live-verified.** New
  `Subscription` model (added to `enable-rls.sql` and
  `rlsCoverage.integration.test.ts` in this same change). `POST
  /billing/checkout`/`/billing/portal` (owner/admin only), unauthenticated
  `POST /billing/webhook` (Stripe signature verification, raw-body content
  parser scoped to just that route via an un-wrapped Fastify plugin so it
  doesn't break every other route's JSON parsing). Tenant identity flows
  through Stripe's own `metadata` (set at Checkout Session creation) so the
  webhook can resolve tenantId without an RLS-bypassing lookup. Live-verified
  everything reachable without real Stripe keys: status returns `{status:
  "none"}` cleanly, checkout/portal fail with a clear 412 instead of
  crashing, the webhook correctly 400s on a missing signature, and
  owner/admin role-gating is enforced. Blocked on the user creating a Stripe
  account (test mode) and supplying `STRIPE_SECRET_KEY`/
  `STRIPE_WEBHOOK_SECRET`/`STRIPE_PRICE_ID` for the real checkout → webhook →
  `Subscription` round trip.
- **No browser-level visual verification this pass** - this dev environment
  has no working browser automation (no `chromium-cli`; a scratch Playwright
  Chromium download stalled at ~1KB after 20+ minutes and was abandoned).
  Verification instead relied on: full strict typecheck and production build
  of both workspaces (clean), the full API test suite (29/29), and extensive
  live `curl`-level exercise of every new/changed endpoint and the full
  data flow end to end, plus a manual logic trace of the new React
  components for hook-rule/effect-dependency correctness. The actual
  click-through (sidebar navigation, forms, association picker) has not
  been visually confirmed in a real browser.
- Found and fixed one other pre-existing-pattern gap while in this area: two
  separate instances of duplicate, orphaned dev-server processes (API and
  web) had accumulated from earlier in the session and were cleaned up.

## 2026-11-25 - Calendar mini-app (Google Calendar OAuth)

First mini-app unblocked after registering real credentials in a Google Cloud
project (Google Auth Platform, External user type, `calendar.events` scope,
Web application OAuth client). Full flow built and live-verified end to end
against the real database (no real Google consent screen click yet - that's
the one step only a human in a browser can do, but every other part of the
flow was exercised live): `GET /integrations/google-calendar/connect` returns
a correct Google consent URL with a signed `state` carrying tenant/user
identity; the unauthenticated `GET /integrations/google-calendar/callback`
(now listed in `plugins/auth.ts`'s `PUBLIC_ROUTES`) correctly redirects to
`?calendar=error` on a bad/forged state and `?calendar=denied` on a declined
consent; `GET /integrations/google-calendar/events` correctly 412s with a
plain-language message when nothing is connected yet; the AI assistant's new
`check_calendar_availability` tool received that same error and relayed it to
the user in plain language unprompted, per the existing "explain tool errors,
don't retry blindly" system-prompt rule - no new prompt logic needed for this,
it just worked.

**New model**: `CalendarConnection` (unique per tenant+user+provider - a
calendar belongs to a person, not a tenant), storing AES-256-GCM-encrypted
access/refresh tokens (`apps/api/src/lib/crypto.ts`, new `ENCRYPTION_KEY` env
var) and an expiry, refreshed on demand (60s buffer) rather than on a
schedule. Added to `enable-rls.sql` and the RLS coverage canary test in this
same change. New AI tools: `check_calendar_availability`,
`list_upcoming_calendar_events`, `create_calendar_event` (35 tools total, up
from 32). New web UI: a `Calendar` section with connect/disconnect, an
upcoming-events list, and a quick create-event form. Full design writeup in
`docs/ARCHITECTURE.md` -> "Calendar mini-app".

**Found and fixed a real pre-existing gap while wiring this up**:
`docker-compose.prod.yml` never set `APP_URL` on the API service at all, so
in production it would have silently fallen back to the dev default
(`http://localhost:5173`) baked into `packages/config/src/index.ts` -
wrong for both this feature's OAuth redirect URI and the landing pages
feature's public URLs, which both derive from the same `brand.url`. Fixed by
adding `APP_URL` to the compose file; not something this feature introduced,
just something it exposed.

## 2026-11-24/25 - Landing pages (CMS MVP)

The first piece of what's a whole separate product on HubSpot's side (CMS
Hub: own templating language, module/theme system, CDN hosting, custom
domains). This is deliberately not that - a real, working MVP: a page is an
ordered list of simple typed blocks (heading, paragraph, image, button,
divider), editable while in DRAFT, served as plain server-rendered HTML at a
public, unauthenticated URL once PUBLISHED.

**New model**: `LandingPage` (tenantId, slug, title, status, blocks JSON).
Added to `enable-rls.sql` and the RLS coverage canary test from the start,
not as an afterthought this time.

**A real architectural gap found and fixed before it could become a live
bug**: the public page route needed to be reachable at a clean URL
(`/public/pages/:tenantSlug/:pageSlug`, no `/api/` prefix, since this is a
URL meant to be shared) - but both the dev proxy (`vite.config.ts`) and the
production reverse proxy (`nginx.conf`) only forwarded `/api/*`. A request to
`/public/pages/...` would have 404'd in dev and fallen through to the SPA's
`index.html` in production. Added a dedicated `/public/` proxy entry to both
configs before this ever shipped, not after someone hit it.

**Real security boundary, test-covered, not just asserted**: tenant-authored
block content is rendered to HTML served to anonymous visitors - every text
value is HTML-escaped and every URL (image `src`, button `href`) is
scheme-checked to reject `javascript:`/non-http(s) URLs before reaching the
page. Covered by `pageRenderer.test.ts` (script-injection and
javascript-URL cases explicitly tested, not just "should render").

**Auth boundary**: `/public/` is now the one hook-bypassed prefix in
`plugins/auth.ts` (previously only exact-match routes could skip auth) -
verified live that this didn't leak: an authenticated route (`GET /pages`)
still returns 401 with no token, a draft page's public URL 404s, and
unpublishing a live page takes it down (404) immediately.

**AI tools**: `create_page`, `update_page_blocks`, `set_page_status`,
`list_pages`, `get_page` (27 → 32). System prompt instructs the assistant to
build pages as DRAFT and confirm with the user before publishing - verified
live: asked it to create and publish a page in one message, it created the
content as DRAFT and asked for explicit confirmation before publishing
anyway, then correctly published on "yes" in a separate follow-up message
(conversation memory carrying the context across the two requests).

**Frontend**: a `Pages` section (list, create, per-block editor with
add/remove/reorder, publish/unpublish toggle, link to the live page).

**Explicitly not built**: a visual/WYSIWYG editor, themes, custom domains,
forms, page analytics, A/B testing. This is a foundation, not CMS Hub parity
- see `docs/ROADMAP.md`.

**Verified this pass:** full test suite 29/29 (added
`pagesService.integration.test.ts` and `pageRenderer.test.ts`); live
end-to-end through curl (create → add blocks → publish → fetch the public
HTML with zero auth header → unpublish → confirm 404) and through the AI
assistant (natural-language request → draft → confirmation → publish →
live page, across two separate HTTP requests); confirmed the public URL is
reachable through both the vite dev proxy (port 5173) and directly against
the API (port 4000).

## 2026-11-24 (continued again) - Switched to Claude Sonnet 5.5

User's explicit decision: trade Opus 5.5's extra headroom for Sonnet 5.5's
roughly 2x lower per-token price. One-line model change in
`assistantRoutes.ts`; also added the server-side refusal-fallback safeguard
(`betas: ["server-side-fallback-2026-07-01"], fallbacks: "default"`) that's
recommended by default for Sonnet 5.5 code, so a safety-classifier decline
retries automatically on a fallback model instead of just failing.

**Verified live:** asked the assistant to create a company while referencing
earlier conversation context ("I haven't linked it to Jane Doe" - correctly
recalled from a prior turn, correctly did NOT auto-link without an explicit
label per the system prompt rule). Prompt caching continues working cleanly
on the new model - 13,616 cache-read tokens on this call. Full test suite
still 22/22 (model choice isn't exercised by any test, as expected).

## 2026-11-24 (continued) - Reporting dashboard

First piece of the "close the gap with HubSpot's broader platform" push. Not
a custom report builder - a real, working starting dashboard: per-object-type
record counts with 7/30-day recency (`GET /reports/overview`), and counts
grouped by any property's value (`GET /reports/breakdown?objectType=...&
property=...`), e.g. deals by stage or tickets by priority. Both computed
live from real records (same philosophy as rollups and the pipeline report -
no cached counters to drift out of sync).

Added `get_report_overview` and `get_property_breakdown` AI tools (25 → 27)
and a `Reports` section in the web UI (stat tiles + a property-breakdown
picker). Covered by `reportsService.integration.test.ts`. Verified live:
`GET /reports/overview` returns correct counts, and asking the assistant
"give me a quick report on how much data I have" correctly calls the new
tool and renders an accurate table.

Explicitly not built: a custom report builder, charts/visualizations,
scheduled report emails, cross-object-type reports (e.g. "contacts by their
company's industry"). This is a first dashboard, not HubSpot's reporting
product - see `docs/ROADMAP.md` for what else HubSpot's broader platform
still has that Nova doesn't.

## 2026-11-24 - Prompt caching enabled and verified live

Added one `cache_control: { type: "ephemeral" }` field to the `/ai/act`
toolRunner call. The system prompt and all 25 tool definitions are
byte-identical on every call, across every tenant - a textbook caching case
that had been sitting unimplemented since the assistant was first built.

**Verified live, not just type-checked:** two consecutive real calls both
logged `input_tokens: 2` against `cache_read_input_tokens` of 8,981 and
9,060 respectively - nearly the entire request is now served at the cached
rate instead of full price. Added a permanent `app.log.info` line logging
`finalMessage.usage` on every call, specifically so a future silent cache
invalidation (e.g. an edit to the system prompt, or a tool description
changing per-request) shows up immediately as `cache_read_input_tokens`
dropping back toward zero, instead of being noticed only as a cost spike
weeks later.

**Deliberately not done in this pass:** switching the model from
`claude-opus-5-5` to `claude-sonnet-5-5`. Unlike caching, that's a real
quality/cost tradeoff, not a free win, and it hasn't had an explicit
go-ahead - see `docs/ROADMAP.md`.

## 2026-11-23 - First real Claude API call; found and fixed a real gap (no way to read data back)

Got a live `ANTHROPIC_API_KEY` (via the Team plan's included monthly API credit -
$240/month, pooled across seats, claimed by linking a Console organization in
claude.ai → Organization settings → Billing) and ran the AI assistant against
a real Claude call for the first time. Everything up to this point had been
verified up to the point of handoff to Claude; this was the first time that
handoff itself actually happened.

**Verified live:** signup → `POST /ai/act` ("Create a contact named Jane Doe
with email jane@example.com") → the assistant called `create_record` → a real
row landed in Postgres, tagged `createdBy: "ai:<userId>"` and audited with
`actorType: "AI"`, exactly as designed. A follow-up message in a **separate
HTTP request** ("What was her phone number again? Also what is her record
ID?") correctly recalled context from the first turn via the conversation
memory feature - the first live proof that memory actually works, not just
that it type-checks.

**Bug found by that same follow-up:** the assistant answered "I can't look up
a record's current details" - true, because there was no tool for it.
`apps/api/src/ai/tools.ts` had `create_record` and `update_record` but no way
to read a record back at all, despite `GET /records/:objectTypeName` and
`GET /records/:objectTypeName/:id` existing as REST routes the whole time.
This meant the assistant could create and change data but couldn't answer the
most basic question about it ("what's on this record right now") without
guessing from its own memory of an earlier turn - exactly the kind of stale
claim conversation memory makes newly possible and newly risky. Fixed by
adding `list_records` and `get_record` tools (thin wrappers over the existing
`listRecords`/`getRecord` service functions, same pattern as every other
tool) and a system prompt rule: always check with a tool call rather than
answer from memory of an earlier turn. Re-asked the same question after the
fix - the assistant called `get_record`, **corrected its own earlier wrong
answer unprompted**, and reported accurate data.

**AI tool count:** 23 → 25.

## 2026-11-20 (continued again) - Tickets, pipeline reporting, drag-and-drop, sequence retry/backoff

Deployment deferred at the user's request in favor of finishing more of the
buildable feature set first. Everything below needs no external credentials
and was live-verified against the real database.

**Tickets** - a fifth built-in object type (`subject` required, `description`,
`priority` enum low/medium/high), seeded exactly like contact/company/deal/
meeting. Needed zero new code beyond the seed data: a ticket pipeline (e.g.
New / Waiting on contact / Closed) is created with the exact same
`POST /pipelines` call as a deal pipeline. This is the generic-object-model
payoff described in `docs/ARCHITECTURE.md` actually paying off a third time.

**Pipeline reporting** - `GET /pipelines/:id/report` (and a matching
`get_pipeline_report` AI tool). Per-stage record count, summed value of a
numeric property (defaults to `amount`), and that sum weighted by the
stage's `probability` - a field every `PipelineStage` has carried since
pipelines shipped, but that nothing anywhere had ever actually read until
now. Computed live from the real records, same "never a stale cached
counter" approach as rollups. Verified live with a two-stage, two-deal
pipeline (20% and 100% probability): weighted total came back exactly right
($1000@20% + $2000@100% = $2200).

**Drag-and-drop pipeline board** - `PipelineBoard.tsx` now supports native
HTML5 drag-and-drop between stage columns (no new dependency), with the
existing dropdown kept as an accessible fallback rather than removed. Also
now shows the live pipeline report (total value, weighted value, per-stage
count) above the board.

**Email sequence retry/backoff** - a failed step send used to just advance
to the next step immediately, with no retry at all. Now retries the *same*
step up to 3 times with exponential backoff (1h, 2h, 4h) before giving up
and advancing - bounded so one permanently-broken record (bad address, SMTP
down) can't stall an enrollment forever, but no longer throwing away a
send that would have succeeded on a transient failure. New
`EmailSequenceEnrollment.retryCount` column; new audit actions
`sequence.step.retry_scheduled` and `sequence.step.permanently_failed`
(replacing the old blanket `sequence.step.failed` for this path). Verified
live with a real multi-step time simulation (not mocked): an enrollment
with no "email" property retried 3 times with increasing delays, then
completed on the 4th attempt - confirmed via `AuditLog` query, exactly the
documented sequence.

**AI confirmation gate - decided, not built.** This was an open question in
`docs/ROADMAP.md`: should higher-stakes AI actions require explicit human
approval before executing? Decision: not yet, because there is no delete
tool or bulk-update tool anywhere in the AI's tool surface yet - every tool
acts on one record/property/workflow/sequence at a time, so there is
nothing destructive to gate. Building an approval-queue now would gate
nothing real. Documented in `docs/ARCHITECTURE.md` with the condition that
flips this decision: the moment a delete or bulk-update tool is proposed.

**Verified this pass:** full test suite **20 passed, 0 skipped** (added a
real-time-simulated integration test for the retry/backoff logic); fresh
signup confirmed all 5 object types seed correctly including the new
`ticket` type; ticket record creation; pipeline report math confirmed
correct by hand against real data.

## 2026-11-20 (continued) - RLS coverage gap closed, email transaction bug, AI memory, production images build-verified

Continuation of the first live-database pass below. Four more real issues
found and fixed by actually exercising every feature against the real stack
instead of stopping once the obvious ones were found.

**Bug 3 - five tables had no RLS at all, not even the superuser-bypass
issue.** `RollupDefinition`, `EmailSequence`, `EmailSequenceStep`,
`EmailSequenceEnrollment`, and `EmailSendLog` were added to `schema.prisma`
across two earlier sessions but never added to `enable-rls.sql` - so they
had row-level security fully disabled, not just bypassed. Nothing caught
this because Prisma's schema can't express RLS and nothing was testing it
end to end yet. Fixed: added all five (`EmailSequenceStep` via a join-based
policy, like `PipelineStage`/`WorkflowAction`, since it has no `tenantId`
column of its own) to `enable-rls.sql` and re-ran it. Added a permanent
regression test, `rlsCoverage.integration.test.ts`, that checks every
tenant-scoped table in a hardcoded list against `pg_class`/`pg_policies` -
so a future table added to the schema and forgotten in `enable-rls.sql`
fails a test immediately instead of silently shipping unprotected.

**Bug 4 - a failed email send's own failure log was erased by the rollback
it caused.** `POST /email/send` called `sendEmail` directly inside
`withTenant`'s transaction; `sendEmail` logs the failure to `EmailSendLog`
then rethrows so callers know it failed - but rethrowing inside that
transaction rolled back everything in it, including the log row it had just
written. Confirmed live: a failed send returned an opaque 500 and
`EmailSendLog` had zero rows. The workflow engine's `send_email` action and
the sequence processor don't have this bug - both catch the error one level
up, inside the transaction, so it never propagates out and the log commits
normally. Fixed `emailRoutes.ts` to use the same catch-inside-the-transaction
pattern, which also means `/email/send` now returns a clear 502 with the
actual error message instead of a bare `internal_server_error`.

**AI assistant: real multi-turn memory.** `/ai/act` previously treated every
request as a fresh, context-free call. Added `AssistantMessage` (one row per
turn, text only - not the intermediate tool_use/tool_result blocks from a
turn's tool-calling loop, which aren't needed to continue a conversation and
would grow unbounded) and wired the last 20 turns into every `/ai/act` call,
plus a `POST /ai/clear` endpoint and a "Clear chat" button. The web UI's AI
box is now a real transcript instead of a single replaced reply. Covered by
`conversationService.integration.test.ts`.

**Production Docker images: built, fixed, and run for the first time.**
`docker build` on `apps/api/Dockerfile` surfaced a real (if currently
harmless) issue: `node:22-slim` has no OpenSSL, so `prisma generate` warned
and silently defaulted its engine target - verified the defaulted engine
still worked against real Postgres, but fixed it anyway by installing
`openssl` explicitly in both Docker stages rather than depending on
undocumented fallback behavior. After that: built both images, ran the full
`docker-compose.prod.yml` stack (Postgres + API + nginx/web) under a test
project name, applied migrations/RLS/the restricted app role against it
exactly as `docs/DEPLOY.md` describes, and completed a real signup through
nginx on port 80 (`/` serving the SPA, `/api/` reverse-proxied to the API
container) - the first time any of this had actually run, confirming the
`NOVA_APP_PASSWORD`/restricted-role wiring added to `docker-compose.prod.yml`
and `docs/DEPLOY.md` earlier this session actually works end to end, not
just that it type-checks.

**Bug 5 (minor) - `createRecord`/`updateRecord`'s HTTP response didn't
reflect a workflow's own synchronous side effect on the same record.** Both
functions captured the record in a local variable, then ran
`evaluateTriggers` (which can mutate that same row via a `{target: "self"}`
action), then returned the stale local variable instead of the row as it
now actually is. The database was always correct - only the immediate API
response lagged by one write. Confirmed live: creating a deal that a
`record_created` workflow renames came back with the original name in the
response, even though a subsequent `GET` showed the rename. Fixed by
re-fetching the row after `evaluateTriggers` instead of returning the
pre-trigger variable; re-verified live, the create response now shows the
workflow's rename directly.

**Verified this pass, all live:** workflows (create -> activate -> trigger
-> action executes, confirmed both by the HTTP response and by querying the
row directly), pipelines + stage moves, associations, rollups (computed
`COUNT` correctly), full test suite (19 passed, 0 skipped), and the full
production Docker Compose stack end to end.

**Still open:** no retry/backoff for failed sequence sends; calendar/OAuth
mini-app still needs real provider credentials; drag-and-drop pipeline
board; horizontal scaling of the sequence processor. See `docs/ROADMAP.md`.

## 2026-11-20 - First live database run: found and fixed a real RLS bypass

Docker Desktop installed; ran everything against a real Postgres for the
first time. Two real bugs found and fixed in the process - this is exactly
why "type-checks" was never treated as "verified" in prior entries.

**Bug 1 - integration tests were unconditionally skipping themselves.**
All 5 integration tests used `let dbAvailable = false; beforeAll(async () => {
dbAvailable = await isDbAvailable() })` paired with `it.skipIf(!dbAvailable)`.
`skipIf`'s argument is evaluated immediately when `it(...)` is collected,
which happens before `beforeAll` ever runs - so it always saw the stale
initial `false` and skipped every time, with no error, regardless of whether
Postgres was reachable. Fixed by resolving `isDbAvailable()` with a top-level
`await` before `describe`/`it` are registered, in all three integration test
files (`rls.integration.test.ts`, `associationsService.integration.test.ts`,
`propertiesService.integration.test.ts`).

**Bug 2 - row-level security was never actually enforced, in this dev setup
or in the written production deploy config.** With the skip bug fixed, the
cross-tenant RLS test immediately failed for real: tenant B could read tenant
A's record. Root cause: Postgres superusers (and any role with `BYPASSRLS`)
bypass row-level security unconditionally - `FORCE ROW LEVEL SECURITY` does
not override this. The `nova` role, created by the official Postgres Docker
image from `POSTGRES_USER`, is a superuser, and every connection (local dev
*and* the written `docker-compose.prod.yml`) used that one role for
everything. `enable-rls.sql`'s policies were correct; nothing was ever
exercising them. Fixed by adding `packages/db/sql/create-app-role.sql`
(creates `nova_app`, `NOSUPERUSER NOBYPASSRLS`, with only the DML grants the
app needs) and a new `APP_DATABASE_URL` env var that the running app actually
connects through (`packages/db/src/client.ts` now throws at startup if it's
unset, instead of falling back to the migration-owner connection).
`DATABASE_URL` is now migrations-only. Updated `docker-compose.prod.yml`,
`.env.example`, and `docs/DEPLOY.md` to match. See `docs/ARCHITECTURE.md` -
"Security model" for the full writeup.

**Verified this pass:** `docker compose up -d` (local Postgres/pgvector),
`prisma migrate dev` applied cleanly, `enable-rls.sql` and
`create-app-role.sql` both applied, full test suite now **15 passed, 0
skipped** (previously 10 passed / 5 skipped, and those 5 were never actually
running). This is the first entry in this changelog where "verified" means
something ran against a real database instead of just type-checking.

## 2026-11-19 - Email mini-app, meetings, more workflow actions, tests, deploy config

**Built:**
- **Email mini-app** (`apps/api/src/modules/email/`) - the first real mini-app,
  usable standalone or from a workflow. `emailSender.ts` wraps SMTP (nodemailer)
  behind one `sendEmail()` function so the provider can be swapped later without
  touching callers; `{{property}}` templating via `renderTemplate()`.
  `POST /email/send` for one-off sends. `sequencesService.ts` adds multi-step
  email sequences (`EmailSequence`/`EmailSequenceStep`/`EmailSequenceEnrollment`/
  `EmailSendLog` models) with per-step delay and templating. A background
  interval in `apps/api/src/index.ts` (60s poll, single-instance, no job queue
  yet - see Roadmap) sends due steps and advances or completes each enrollment.
  Verified the interval fails gracefully (logs, doesn't crash the process) when
  Postgres is unreachable, which is the only state it's been run in so far.
- **Meetings** - needed no new infrastructure: seeded as a fourth default object
  type (`title`, `start_time`, `end_time`, `location_url`) alongside contact/
  company/deal, reusing the entire generic records API. External calendar sync
  is a separate, not-yet-built mini-app.
- **Three more workflow action types now execute** (`workflowEngine.ts`):
  `create_record` (optionally auto-links the new record back to the trigger
  record under an explicit label), `create_association` (fixed target record,
  scope picks the source side), `send_email` (templated, via the email
  mini-app). Only `update_property` executed before this; all four are real now.
- **9 new AI tools**: `send_email`, `create_sequence`, `add_sequence_step`,
  `activate_sequence`, `enroll_record_in_sequence`, `list_sequences`, plus the
  three new workflow action types are reachable through the existing
  `add_workflow_action` tool.
- **Automated tests** (`vitest`, `npm test`): 10 pure unit tests (template
  rendering, slug generation, hash determinism) that run and pass right now;
  5 integration tests (property-uniqueness retrofit conflict/backfill,
  cardinality enforcement for MANY_TO_MANY and ONE_TO_ONE, cross-tenant RLS
  isolation) that use `describe...it.skipIf(!dbAvailable)` to skip cleanly
  instead of failing when no Postgres is reachable - confirmed: `10 passed | 5
  skipped`. These will start actually running the moment Docker/Postgres is up.
- **Production deploy config**: `apps/api/Dockerfile`, `apps/web/Dockerfile` +
  `nginx.conf` (SPA fallback, `/api/` reverse-proxied to the api container),
  `docker-compose.prod.yml`, and `docs/DEPLOY.md` (Hostinger VPS runbook).
  **Not build-verified** - no Docker available in this environment; written
  correctly per standard multi-stage patterns but unproven until run once.

**Verification done this pass:** typecheck/build clean across all workspaces;
booted the compiled API and confirmed every new route returns 401 (not 500) when
unauthenticated; let the background email-sequence interval actually fire once
and confirmed it logs its Postgres-connection failure without taking the server
down; ran the new test suite and got the expected pass/skip split.

**Still not verified live:** same blocker as every prior entry - no Postgres in
this environment. Nothing about email sending, sequence processing, meetings-as-
records, or the new workflow actions has touched a real database yet.

## 2026-11-17 - CRM core deepening: workflows, rollups, pipelines

**Built:**
- **Workflow automation engine** (`apps/api/src/modules/workflows/workflowEngine.ts`) -
  no longer schema-only. Record creates/updates and association creates now emit
  trigger events (`record_created`, `property_changed`, `association_created`)
  inside the same transaction as the mutation. Matching active workflows run their
  actions in order. Every action's `scopeConfig` must be `{target: "self"}` or
  `{target: "associated", label: "..."}` - there is no "apply to all associated
  records" code path, which is the direct fix for the HubSpot lifecycle-stage bug
  this project is built to avoid. Cascades (a workflow's own write triggering another
  workflow) are capped at depth 5 as a safety net, not real cycle detection. Only
  `update_property` actually executes; `create_association`/`send_email`/
  `create_task` are recognized but fail loud (audited, not silently skipped) until
  implemented. REST: `/workflows`, `/workflows/:id/actions`, `/workflows/:id/active`.
- **Rollup properties** - new `RollupDefinition` model, live-computed (not cached
  counters) by querying associated records at request time, filterable by a simple
  property-equality filter. `POST /object-types/:name/rollups` to define,
  `GET /records/:type/:id/rollups` to compute on demand (not auto-merged into every
  record read, to avoid the extra query cost on every list).
- **Pipelines** - `pipelinesService`/`pipelinesRoutes`. Stage is just a regular
  property (`stage_id`) on the record like any custom property, reusing all
  existing validation/audit paths instead of adding a special CrmRecord column.
  `PATCH /records/:type/:id/stage` validates the stage actually belongs to a
  pipeline for that object type before delegating to the generic update path.
- **Frontend pipeline board** (`apps/web/src/PipelineBoard.tsx`) - kanban-style
  columns per stage, create a default pipeline, add deals, move between stages via
  a dropdown (not drag-and-drop yet).
- **6 new AI tools**: `create_workflow`, `add_workflow_action`, `activate_workflow`,
  `list_workflows`, `create_pipeline`, `add_pipeline_stage`, `list_pipelines`,
  `move_record_to_stage`, `create_rollup` - same thin-wrapper-over-service pattern
  as every other tool, so the assistant's workflow/pipeline/rollup writes go through
  identical validation and audit as a human action.

**Verification done this pass:** typecheck/build clean across all workspaces on the
first pass for the new modules; booted the compiled API and confirmed the new routes
register correctly (401s on protected routes, no 500s, no crash from the
`recordsService.ts` ↔ `workflowEngine.ts` circular import - safe here since neither
module calls the other's export at module-evaluation time, only inside function
bodies at call time).

**Still not verified live:** same blocker as below - no Postgres available in this
environment yet, so the workflow engine's actual trigger matching and the pipeline
board's real data flow are type/route-correct but untested against a database.

## 2026-11-17 - Initial scaffold

**Stack decided:** TypeScript/Node (Fastify) + React + PostgreSQL/pgvector, modular
monolith, npm workspaces monorepo. Full reasoning in `docs/ARCHITECTURE.md`.

**Built:**
- Monorepo structure (`apps/api`, `apps/web`, `packages/config`, `packages/db`).
- Prisma schema: `Tenant`, `User`, generic `ObjectTypeDefinition` / `PropertyDefinition`
  / `CrmRecord` model (contacts/companies/deals are seeded rows, not hardcoded
  tables), `AssociationDefinition` / `Association` with cardinality, `Pipeline` /
  `PipelineStage`, `WorkflowDefinition` / `WorkflowAction` (schema only - no executor
  yet), `AuditLog`, `PropertyUniqueValue` (the retrofittable-uniqueness shadow table).
- Row-level security SQL (`packages/db/sql/enable-rls.sql`) for tenant isolation at
  the database layer.
- Auth: signup (creates tenant + owner user + seeds default object types),
  login, JWT sessions, bcrypt password hashing.
- CRM services + REST routes: object types, properties (including
  retrofittable `enable-unique`/`disable-unique`), records (create/update/list/get
  with required-field + uniqueness validation), associations (with cardinality
  enforcement).
- Audit logging wired into every mutation (records, properties, associations,
  tenant creation).
- AI assistant: `/ai/act` endpoint using Claude (`claude-opus-5-5`) tool-calling.
  Tools (`list_object_types`, `create_object_type`, `create_property`,
  `enable_property_unique`, `create_record`, `update_record`, `create_association`)
  are thin wrappers around the exact same service functions the REST routes use, so
  the assistant has no separate write path.
- Minimal React frontend: signup/login screen, a contacts list + create form, and an
  "ask the assistant" box wired to `/ai/act`.
- Docker Compose for local Postgres (`pgvector/pgvector:pg16` image).

**Explicitly not built yet** (see `docs/ROADMAP.md`): email sequences, meetings,
workflow *execution* (the schema exists; nothing runs it yet), rollup properties
(schema not even started), any mini-app integration, pipelines in the UI, production
Dockerfiles/Hostinger deploy config.

**Known gap to close soon:** no automated tests yet. Given the AI assistant writes
real data, the uniqueness-retrofit and cardinality-enforcement logic should get test
coverage before more features are layered on top.

**Verification done this pass:** `npm install`, `prisma generate`, and `typecheck`/
`build` across all four workspaces succeed. Booted the compiled API directly
(no Postgres available in this environment - see below) and smoke-tested routing,
auth, and error handling. Caught and fixed two real bugs in the process:

1. The auth `onRequest` hook was registered inside a plain plugin function, which
   Fastify encapsulates by default - it silently never ran for routes registered by
   sibling plugins, so every protected route 500'd instead of returning 401. Fixed
   by wrapping the plugin with `fastify-plugin` (`apps/api/src/plugins/auth.ts`).
2. `app.setErrorHandler(...)` was called after the route plugins were registered.
   Fastify resolves a route's error handler from the encapsulation context that
   existed *when that route was registered* - calling `setErrorHandler` afterward on
   the parent doesn't retroactively apply, so Zod validation errors were falling
   through to Fastify's default 500 response instead of a clean 400. Fixed by moving
   the call before any `app.register(...)` for route plugins (`apps/api/src/server.ts`).

**Also upgraded during verification:** `@anthropic-ai/sdk` from the initially-pinned
`^0.68.0` to `^1.9.0` (the `output_config`/effort and current tool-runner API only
exist on the current major version), and `zod` from `^3.24.1` to `^4.6.7` (the
pinned 3.x range had a published high-severity DoS advisory; `@anthropic-ai/sdk`
supports zod 4 as a peer so this was a clean upgrade, no code changes needed beyond
the version bump).

**Not yet verified live** (no Docker or local Postgres available in this
environment): signup → tenant/object-type seeding → record creation → the AI
assistant's tool-calling loop against a real database. Needs Docker Desktop (or a
native Postgres install) - first thing to run once that's available:
`docker compose up -d && npm run db:migrate && psql "$DATABASE_URL" -f packages/db/sql/enable-rls.sql`,
then exercise signup/login/records/AI through the web UI.
