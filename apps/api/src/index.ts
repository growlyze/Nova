import { env } from "@nova/config";
import { buildServer } from "./server.js";
import { processAllDueEmailSequences } from "./modules/email/sequencesService.js";
import { processPendingWebhookDeliveries } from "./modules/webhooks/webhookDelivery.js";
import { processSlaRules } from "./modules/sla/slaService.js";
import { processAllDueSocialPosts } from "./modules/social/socialPostsService.js";
import { processAllDueWorkflowDelays } from "./modules/workflows/workflowDelayProcessor.js";
import { processAllDueDateTriggers } from "./modules/workflows/dateTriggerProcessor.js";
import { purgeAllExpiredRecycleBinRecords } from "./modules/records/recycleBinProcessor.js";
import { processAllDueDashboardDigests } from "./modules/dashboards/dashboardDigestProcessor.js";
import { processAllDueEmailBlastTests } from "./modules/emailBlasts/emailBlastTestProcessor.js";
import { processAllDueEmailBlastQueuedSends } from "./modules/emailBlasts/emailBlastQueuedSendProcessor.js";
import { processAllDueScheduledBlogPosts } from "./modules/blog/blogScheduleProcessor.js";
import { processAllDueScheduledPages } from "./modules/pages/pageScheduleProcessor.js";
import { processAllDueQuoteExpirations } from "./modules/quotes/quotesService.js";
import { backfillObjectTypes } from "./modules/objectTypes/backfillObjectTypes.js";
import { backfillDefaultTicketPipelines } from "./modules/helpdesk/helpDeskService.js";

const app = await buildServer();

await backfillObjectTypes().catch((err) => app.log.error({ err }, "object type backfill failed"));
await backfillDefaultTicketPipelines().catch((err) => app.log.error({ err }, "default ticket pipeline backfill failed"));

app
  .listen({ port: env.apiPort, host: "0.0.0.0" })
  .then(() => app.log.info(`API listening on :${env.apiPort}`))
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });

// No job queue yet (see docs/ROADMAP.md) - a single-instance interval is the
// MVP-appropriate choice until email sequence volume justifies real infra.
const SEQUENCE_POLL_INTERVAL_MS = 60_000;
setInterval(() => {
  processAllDueEmailSequences().catch((err) => app.log.error({ err }, "email sequence processing failed"));
}, SEQUENCE_POLL_INTERVAL_MS);

// Faster poll than email (15s vs 60s) - webhook consumers expect near-real-
// time delivery, unlike an email send. Same single-instance interval
// pattern, same reasoning (docs/ROADMAP.md).
const WEBHOOK_POLL_INTERVAL_MS = 15_000;
setInterval(() => {
  processPendingWebhookDeliveries().catch((err) => app.log.error({ err }, "webhook delivery processing failed"));
}, WEBHOOK_POLL_INTERVAL_MS);

// Slower poll than either - SLA thresholds are measured in hours, not
// seconds, so a 5-minute check is plenty responsive and cheaper than
// scanning on every webhook/sequence tick. Same single-instance interval
// pattern, same reasoning (docs/ROADMAP.md).
const SLA_POLL_INTERVAL_MS = 300_000;
setInterval(() => {
  processSlaRules().catch((err) => app.log.error({ err }, "SLA rule processing failed"));
}, SLA_POLL_INTERVAL_MS);

// Same single-instance interval pattern as the pollers above, but built
// with SKIP LOCKED multi-instance safety from the start (see
// docs/ARCHITECTURE.md -> "Background processor concurrency safety")
// rather than retrofitted.
const SOCIAL_POST_POLL_INTERVAL_MS = 60_000;
setInterval(() => {
  processAllDueSocialPosts().catch((err) => app.log.error({ err }, "social post processing failed"));
}, SOCIAL_POST_POLL_INTERVAL_MS);

// Same slower reasoning as the SLA poller above - a workflow "delay" action
// is measured in hours, not seconds, so a 5-minute check is responsive
// enough. See docs/ARCHITECTURE.md -> "Workflow delay action".
const WORKFLOW_DELAY_POLL_INTERVAL_MS = 300_000;
setInterval(() => {
  processAllDueWorkflowDelays().catch((err) => app.log.error({ err }, "workflow delay processing failed"));
}, WORKFLOW_DELAY_POLL_INTERVAL_MS);

// Same slower reasoning as the SLA/workflow-delay pollers above - an email
// blast A/B test duration is measured in hours, not seconds. See
// docs/ARCHITECTURE.md -> "A/B subject-line testing for Email Blasts".
const EMAIL_BLAST_TEST_POLL_INTERVAL_MS = 300_000;
setInterval(() => {
  processAllDueEmailBlastTests().catch((err) => app.log.error({ err }, "email blast test finalization failed"));
}, EMAIL_BLAST_TEST_POLL_INTERVAL_MS);

// Same minute-granularity reasoning as the blog/page schedule pollers
// below - a send-time-optimized blast recipient scheduled for 9am should
// go out close to on time, not up to 5 minutes late. See
// docs/ARCHITECTURE.md -> "Per-contact send-time personalization".
const EMAIL_BLAST_QUEUED_SEND_POLL_INTERVAL_MS = 60_000;
setInterval(() => {
  processAllDueEmailBlastQueuedSends().catch((err) => app.log.error({ err }, "email blast queued send processing failed"));
}, EMAIL_BLAST_QUEUED_SEND_POLL_INTERVAL_MS);

// Same minute-granularity reasoning as the social post poller above - a
// blog post scheduled for a specific time should go out close to on
// time, not up to 5 minutes late. See docs/ARCHITECTURE.md -> "Scheduled
// blog publishing".
const BLOG_SCHEDULE_POLL_INTERVAL_MS = 60_000;
setInterval(() => {
  processAllDueScheduledBlogPosts().catch((err) => app.log.error({ err }, "scheduled blog post publishing failed"));
}, BLOG_SCHEDULE_POLL_INTERVAL_MS);

// Same minute-granularity reasoning as the blog schedule poller above - a
// landing page scheduled for a specific time should go out close to on
// time. See docs/ARCHITECTURE.md -> "Scheduled page publishing".
const PAGE_SCHEDULE_POLL_INTERVAL_MS = 60_000;
setInterval(() => {
  processAllDueScheduledPages().catch((err) => app.log.error({ err }, "scheduled page publishing failed"));
}, PAGE_SCHEDULE_POLL_INTERVAL_MS);

// Hourly, not minute-granularity like the pollers above - a "date_reached"
// workflow trigger only cares about calendar days, so there's no "due at
// this exact minute" state to miss; hourly is just a safety margin against
// a tick landing exactly on a UTC day boundary. See docs/ARCHITECTURE.md ->
// "Workflow date-based/recurring triggers".
const DATE_TRIGGER_POLL_INTERVAL_MS = 3_600_000;
setInterval(() => {
  processAllDueDateTriggers().catch((err) => app.log.error({ err }, "date-based workflow trigger processing failed"));
}, DATE_TRIGGER_POLL_INTERVAL_MS);

// Daily, not minute/hourly like the pollers above - recycle bin retention
// is measured in days (90), so there's no fine-grained "due at" moment to
// miss. See docs/ARCHITECTURE.md -> "Recycle bin / restore deleted records".
const RECYCLE_BIN_PURGE_INTERVAL_MS = 86_400_000;
setInterval(() => {
  purgeAllExpiredRecycleBinRecords().catch((err) => app.log.error({ err }, "recycle bin purge failed"));
}, RECYCLE_BIN_PURGE_INTERVAL_MS);

// Hourly, same day-level-granularity reasoning as the date-trigger poller
// above - the coarsest digest frequency is daily, so there's no "due at
// this exact minute" state to miss. See docs/ARCHITECTURE.md -> "Scheduled
// report/dashboard email digest".
const DASHBOARD_DIGEST_POLL_INTERVAL_MS = 3_600_000;
setInterval(() => {
  processAllDueDashboardDigests().catch((err) => app.log.error({ err }, "dashboard digest processing failed"));
}, DASHBOARD_DIGEST_POLL_INTERVAL_MS);

// Daily, same day-level-granularity reasoning as the recycle bin purge
// poller above - `expiration_date` is a calendar date, not a timestamp,
// so there's no "due at this exact minute" state to miss. See
// docs/ARCHITECTURE.md -> "Auto-expiring quotes".
const QUOTE_EXPIRATION_POLL_INTERVAL_MS = 86_400_000;
setInterval(() => {
  processAllDueQuoteExpirations().catch((err) => app.log.error({ err }, "quote expiration processing failed"));
}, QUOTE_EXPIRATION_POLL_INTERVAL_MS);
