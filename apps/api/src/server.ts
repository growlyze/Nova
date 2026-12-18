import Fastify from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import { ZodError } from "zod";
import { Prisma } from "@nova/db";
import { brand, env } from "@nova/config";
import { UnsafeUrlError } from "./lib/urlSafety.js";
import { authPlugin } from "./plugins/auth.js";
import { authRoutes } from "./modules/auth/authRoutes.js";
import { objectTypesRoutes } from "./modules/objectTypes/objectTypesRoutes.js";
import { propertiesRoutes } from "./modules/properties/propertiesRoutes.js";
import { recordsRoutes } from "./modules/records/recordsRoutes.js";
import { importExportRoutes } from "./modules/importExport/importExportRoutes.js";
import { dedupRoutes } from "./modules/records/dedupRoutes.js";
import { recordSidebarPreferencesRoutes } from "./modules/records/recordSidebarPreferencesRoutes.js";
import { associationsRoutes } from "./modules/associations/associationsRoutes.js";
import { workflowsRoutes } from "./modules/workflows/workflowsRoutes.js";
import { WorkflowActionValidationError } from "./modules/workflows/workflowsService.js";
import { rollupsRoutes } from "./modules/rollups/rollupsRoutes.js";
import { pipelinesRoutes } from "./modules/pipelines/pipelinesRoutes.js";
import { emailRoutes } from "./modules/email/emailRoutes.js";
import { publicUnsubscribeRoutes } from "./modules/email/publicUnsubscribeRoutes.js";
import { publicPreferencesRoutes } from "./modules/email/publicPreferencesRoutes.js";
import { reportsRoutes } from "./modules/reports/reportsRoutes.js";
import { pagesRoutes } from "./modules/pages/pagesRoutes.js";
import { publicPagesRoutes } from "./modules/pages/publicPagesRoutes.js";
import { abTestsRoutes } from "./modules/pages/abTestsRoutes.js";
import { publicAbTestRoutes } from "./modules/pages/publicAbTestRoutes.js";
import { AbTestSlugConflictError } from "./modules/pages/abTestsService.js";
import { leadFormsRoutes } from "./modules/forms/leadFormsRoutes.js";
import { publicLeadFormRoutes } from "./modules/forms/publicLeadFormRoutes.js";
import { ctaRoutes } from "./modules/cta/ctaRoutes.js";
import { publicCtaRoutes } from "./modules/cta/publicCtaRoutes.js";
import { bookingPagesRoutes } from "./modules/meetings/bookingPagesRoutes.js";
import { publicBookingPageRoutes } from "./modules/meetings/publicBookingPageRoutes.js";
import { conversationsRoutes } from "./modules/conversations/conversationsRoutes.js";
import { publicConversationsRoutes } from "./modules/conversations/publicConversationsRoutes.js";
import { chatflowsRoutes } from "./modules/conversations/chatflowsRoutes.js";
import { inboundEmailRoutes } from "./modules/conversations/inboundEmailRoutes.js";
import { inboundEmailBounceRoutes } from "./modules/email/inboundEmailBounceRoutes.js";
import { ChatflowStateError, VisitorTokenMismatchError } from "./modules/conversations/conversationsService.js";
import { ConversationRoutingError } from "./modules/conversations/conversationRoutingService.js";
import { quotesRoutes } from "./modules/quotes/quotesRoutes.js";
import { marketingEventsRoutes } from "./modules/marketingEvents/marketingEventsRoutes.js";
import { dealSplitsRoutes } from "./modules/deals/dealSplitsRoutes.js";
import { dealLineItemsRoutes } from "./modules/deals/dealLineItemsRoutes.js";
import { priceBooksRoutes } from "./modules/priceBooks/priceBooksRoutes.js";
import { searchRoutes } from "./modules/search/searchRoutes.js";
import { currenciesRoutes } from "./modules/currencies/currenciesRoutes.js";
import { goalsRoutes } from "./modules/goals/goalsRoutes.js";
import { publicQuoteRoutes } from "./modules/quotes/publicQuoteRoutes.js";
import { scoringRoutes } from "./modules/scoring/scoringRoutes.js";
import { slaRoutes } from "./modules/sla/slaRoutes.js";
import { campaignAssetsRoutes } from "./modules/campaigns/campaignAssetsRoutes.js";
import { companyHierarchyRoutes } from "./modules/companies/companyHierarchyRoutes.js";
import { InvalidParentCompanyError } from "./modules/companies/companyHierarchyService.js";
import { InvalidCallOutcomeError } from "./modules/calling/callingService.js";
import { helpDeskRoutes } from "./modules/helpdesk/helpDeskRoutes.js";
import { surveysRoutes } from "./modules/surveys/surveysRoutes.js";
import { publicSurveyRoutes } from "./modules/surveys/publicSurveyRoutes.js";
import { emailBlastsRoutes } from "./modules/emailBlasts/emailBlastsRoutes.js";
import { EmailBlastAlreadySentError, EmailBlastTestConfigError, EmailBlastNotTestingError } from "./modules/emailBlasts/emailBlastsService.js";
import { knowledgeBaseRoutes } from "./modules/knowledgeBase/knowledgeBaseRoutes.js";
import { publicKnowledgeBaseRoutes } from "./modules/knowledgeBase/publicKnowledgeBaseRoutes.js";
import { publicPortalRoutes } from "./modules/portal/publicPortalRoutes.js";
import { calendarRoutes } from "./modules/calendar/calendarRoutes.js";
import { calendarCallbackRoutes } from "./modules/calendar/calendarCallbackRoutes.js";
import { usersRoutes } from "./modules/users/usersRoutes.js";
import { tenantRoutes } from "./modules/tenant/tenantRoutes.js";
import { billingRoutes } from "./modules/billing/billingRoutes.js";
import { billingWebhookRoutes } from "./modules/billing/billingWebhookRoutes.js";
import { apiTokensRoutes } from "./modules/apiTokens/apiTokensRoutes.js";
import { permissionSetsRoutes } from "./modules/permissionSets/permissionSetsRoutes.js";
import { teamsRoutes } from "./modules/teams/teamsRoutes.js";
import { listsRoutes } from "./modules/lists/listsRoutes.js";
import { objectListPreferencesRoutes } from "./modules/lists/objectListPreferencesRoutes.js";
import { targetAccountsRoutes } from "./modules/targetAccounts/targetAccountsRoutes.js";
import { ListTypeError } from "./modules/lists/listsService.js";
import { webhookSubscriptionsRoutes } from "./modules/webhooks/webhookSubscriptionsRoutes.js";
import { incomingWebhooksRoutes } from "./modules/webhooks/incomingWebhooksRoutes.js";
import { inboundWebhookRoutes } from "./modules/webhooks/inboundWebhookRoutes.js";
import { assistantRoutes } from "./ai/assistantRoutes.js";
import { ValidationError, UniqueConstraintError, RecordNotVisibleError } from "./modules/records/recordsService.js";
import { StageRequiredPropertiesError, StageNotAllowedForCreateError } from "./modules/pipelines/pipelinesService.js";
import { PropertyConflictError } from "./modules/properties/propertiesService.js";
import { CardinalityViolationError } from "./modules/associations/associationsService.js";
import { PageSlugConflictError } from "./modules/pages/pagesService.js";
import { ArticleSlugConflictError } from "./modules/knowledgeBase/knowledgeBaseService.js";
import { CalendarNotConnectedError } from "./modules/calendar/calendarService.js";
import { InvalidTimeZoneError } from "./modules/meetings/bookingPagesService.js";
import { UserAlreadyExistsError, InvalidInviteError, LastOwnerError, InvalidCurrentPasswordError } from "./modules/users/usersService.js";
import { ForbiddenError } from "./lib/roles.js";
import { BillingNotConfiguredError } from "./modules/billing/billingService.js";
import { InvalidSequenceStepError, SequenceEnrollmentError } from "./modules/email/sequencesService.js";
import { dashboardsRoutes } from "./modules/dashboards/dashboardsRoutes.js";
import { customReportsRoutes } from "./modules/reports/customReportsRoutes.js";
import { playbooksRoutes } from "./modules/playbooks/playbooksRoutes.js";
import { notificationsRoutes } from "./modules/notifications/notificationsRoutes.js";
import { blogRoutes } from "./modules/blog/blogRoutes.js";
import { publicBlogRoutes } from "./modules/blog/publicBlogRoutes.js";
import { BlogSlugConflictError, InvalidScheduleError } from "./modules/blog/blogService.js";
import { adAccountsRoutes } from "./modules/ads/adAccountsRoutes.js";
import { publicAdCallbackRoutes } from "./modules/ads/publicAdCallbackRoutes.js";
import { quickBooksRoutes } from "./modules/accounting/quickBooksRoutes.js";
import { publicQuickBooksCallbackRoutes } from "./modules/accounting/publicQuickBooksCallbackRoutes.js";
import { socialRoutes } from "./modules/social/socialRoutes.js";
import { publicSocialCallbackRoutes } from "./modules/social/publicSocialCallbackRoutes.js";
import { callingRoutes, publicCallingWebhookRoutes } from "./modules/calling/callingRoutes.js";
import { TwilioNotConnectedError, TwilioNotConfiguredError } from "./modules/calling/callingService.js";
import { SmtpNotConfiguredError } from "./modules/email/emailSender.js";
import { smsRoutes, publicSmsWebhookRoutes } from "./modules/sms/smsRoutes.js";
import { SmsOptedOutError } from "./modules/sms/smsService.js";
import { slackRoutes } from "./modules/slack/slackRoutes.js";
import { SlackNotConnectedError, SlackRequestFailedError } from "./modules/slack/slackIntegrationService.js";
import { ExternalProviderNotConfiguredError } from "./lib/externalOAuth.js";
import { salesDocumentsRoutes } from "./modules/salesDocuments/salesDocumentsRoutes.js";
import { publicSalesDocumentRoutes } from "./modules/salesDocuments/publicSalesDocumentRoutes.js";
import { videosRoutes } from "./modules/videos/videosRoutes.js";
import { publicVideoRoutes } from "./modules/videos/publicVideoRoutes.js";
import { uploadsRoutes } from "./modules/uploads/uploadsRoutes.js";
import { ObjectStorageNotConfiguredError, UnsupportedFileTypeError, FileTooLargeError } from "./lib/objectStorage.js";
import { customTablesRoutes } from "./modules/customTables/customTablesRoutes.js";
import { publicCustomTablesRoutes } from "./modules/customTables/publicCustomTablesRoutes.js";
import { CustomTableNameConflictError } from "./modules/customTables/customTablesService.js";
import { trackingRoutes } from "./modules/tracking/trackingRoutes.js";
import { engagementsRoutes } from "./modules/engagements/engagementsRoutes.js";
import { homeRoutes } from "./modules/home/homeRoutes.js";
import { publicTrackingRoutes } from "./modules/tracking/publicTrackingRoutes.js";
import { publicEmailTrackingRoutes } from "./modules/email/publicEmailTrackingRoutes.js";

export async function buildServer() {
  // trustProxy is what makes rate-limiting (and req.ip generally) use the
  // real client IP instead of the reverse proxy's - see nginx.conf's
  // X-Forwarded-For header and docs/ARCHITECTURE.md -> "Security model".
  const app = Fastify({ logger: true, trustProxy: true });

  // Must be registered before any route plugins: Fastify resolves the error
  // handler for a route against the encapsulation context that existed when
  // that route was registered, so a handler set on the root AFTER a child
  // plugin is already registered does not apply to that child's routes.
  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({ error: "validation_error", details: error.issues });
    }
    // Every *OrThrow Prisma call (findFirstOrThrow/findUniqueOrThrow) throws
    // this with code P2025 when nothing matches - e.g. fetching a record by
    // id right after it was deleted (caught live verifying dedupService.ts's
    // mergeRecords, which deletes the duplicate; GET on that now-gone id was
    // surfacing as a bare 500 before this fix, for every *OrThrow call in the
    // app, not just this one new path).
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
      return reply.code(404).send({ error: "not_found" });
    }
    // Deliberately 404, not 403 - a record restricted to a team a viewer
    // isn't on should look exactly like a nonexistent record to that
    // viewer, not confirm it exists. See recordsService.ts's RecordViewer.
    if (error instanceof RecordNotVisibleError) {
      return reply.code(404).send({ error: "not_found" });
    }
    // Same "don't confirm existence" reasoning - a visitor guessing another
    // visitor's conversation id gets a 404, not a 403.
    if (error instanceof VisitorTokenMismatchError) {
      return reply.code(404).send({ error: "not_found" });
    }
    if (
      error instanceof ValidationError ||
      error instanceof SequenceEnrollmentError ||
      error instanceof InvalidSequenceStepError ||
      error instanceof ListTypeError ||
      error instanceof UnsafeUrlError ||
      error instanceof InvalidTimeZoneError ||
      error instanceof UnsupportedFileTypeError ||
      error instanceof FileTooLargeError ||
      error instanceof WorkflowActionValidationError ||
      error instanceof EmailBlastTestConfigError ||
      error instanceof EmailBlastNotTestingError ||
      error instanceof InvalidScheduleError ||
      error instanceof InvalidParentCompanyError ||
      error instanceof InvalidCallOutcomeError ||
      error instanceof InvalidCurrentPasswordError ||
      error instanceof ChatflowStateError ||
      error instanceof ConversationRoutingError ||
      error instanceof StageRequiredPropertiesError ||
      error instanceof StageNotAllowedForCreateError
    ) {
      return reply.code(400).send({ error: error.message });
    }
    if (
      error instanceof UniqueConstraintError ||
      error instanceof PropertyConflictError ||
      error instanceof CardinalityViolationError ||
      error instanceof PageSlugConflictError ||
      error instanceof ArticleSlugConflictError ||
      error instanceof BlogSlugConflictError ||
      error instanceof EmailBlastAlreadySentError ||
      error instanceof AbTestSlugConflictError ||
      error instanceof UserAlreadyExistsError ||
      error instanceof LastOwnerError ||
      error instanceof CustomTableNameConflictError ||
      error instanceof SmsOptedOutError
    ) {
      return reply.code(409).send({ error: error.message });
    }
    if (
      error instanceof CalendarNotConnectedError ||
      error instanceof BillingNotConfiguredError ||
      error instanceof TwilioNotConnectedError ||
      error instanceof TwilioNotConfiguredError ||
      error instanceof ExternalProviderNotConfiguredError ||
      error instanceof ObjectStorageNotConfiguredError ||
      error instanceof SlackNotConnectedError ||
      error instanceof SmtpNotConfiguredError
    ) {
      return reply.code(412).send({ error: error.message });
    }
    // The upstream (Slack) rejected a request we made correctly - a 502,
    // not a 500: this server did its job, the external service didn't.
    if (error instanceof SlackRequestFailedError) {
      return reply.code(502).send({ error: error.message });
    }
    if (error instanceof ForbiddenError) {
      return reply.code(403).send({ error: error.message });
    }
    if (error instanceof InvalidInviteError) {
      return reply.code(400).send({ error: error.message });
    }
    // Fastify's own ecosystem (rate-limit, body-size limits, built-in
    // validation, ...) throws errors with a real statusCode already set -
    // a bare `app.log.error` + hardcoded 500 fallback (this handler's
    // previous behavior) silently flattened all of those to 500, which is
    // exactly how a 429 from @fastify/rate-limit surfaced as a 500 to the
    // client until this was caught live-testing the rate limiter.
    if (
      error instanceof Error &&
      "statusCode" in error &&
      typeof error.statusCode === "number" &&
      error.statusCode >= 400 &&
      error.statusCode < 500
    ) {
      return reply.code(error.statusCode).send({ error: error.message });
    }
    app.log.error(error);
    return reply.code(500).send({ error: "internal_server_error" });
  });

  // Everything below lives inside its own nested plugin registration
  // (closed just before `return app` at the bottom of this function) so
  // that its hooks - the strict CORS check first among them - apply only
  // to this group and never to publicTrackingRoutes, registered as a true
  // SIBLING after this block closes. That route group needs a wide-open
  // CORS policy (an arbitrary tenant's own external website calls it - see
  // publicTrackingRoutes.ts) and Fastify hooks are encapsulated per
  // plugin-registration context: a hook registered here would otherwise
  // apply even to a child plugin that tries to set its own, more
  // permissive one (a child can only ADD hooks, never override an
  // ancestor's). Discovered live-testing the tracking routes: `@fastify/
  // cors` itself can't just be registered a SECOND time scoped to that
  // child instead - unlike hooks, Fastify decorators (what every plugin's
  // own registration call adds to the request/reply objects) are NOT
  // encapsulated at all, so registering the same plugin twice anywhere in
  // the whole app throws FST_ERR_DEC_ALREADY_PRESENT regardless of
  // nesting. See docs/CHANGELOG.md and publicTrackingRoutes.ts's own
  // comment for the full reasoning.
  await app.register(async (app) => {
  // The frontend is always same-origin (through the Vite dev proxy / prod
  // nginx) and never needs cross-origin access - this exists only for a
  // tenant's own site calling the API directly with a private app token.
  // Requests with no Origin header (curl, server-to-server, most API-token
  // usage) are always allowed; browser-originated cross-origin requests
  // are allowed only from brand.url or an explicitly configured origin.
  const allowedOrigins = new Set([brand.url, ...env.corsAllowedOrigins]);
  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.has(origin)) {
        cb(null, true);
      } else {
        // Rejecting the request outright (not just omitting the CORS
        // header) matters here specifically because auth is Bearer-token,
        // not cookies: a browser still SENDS a simple/non-preflighted
        // request regardless of CORS and only the response-reading is
        // normally blocked, so an attacker page holding a leaked token
        // could otherwise still fire a blind write that takes effect
        // server-side even though it can't read the reply. statusCode is
        // set explicitly so server.ts's generic error handler returns a
        // clean 403, not a 500.
        const err = new Error("This origin is not allowed to access this API");
        (err as Error & { statusCode: number }).statusCode = 403;
        cb(err, false);
      }
    },
  });

  await app.register(rateLimit, { global: true, max: 200, timeWindow: "1 minute" });

  // Only used by the customer portal (modules/portal/) - the one part of
  // this app where a human has a session but no Bearer token to send
  // (their raw browser, following plain <a>/<form> links, same as the
  // rest of /public/). Every other auth path in this app is deliberately
  // Bearer-only (see the CORS comment above) - this plugin doesn't change
  // that, it only makes @fastify/cookie's helpers available to the portal
  // routes that opt in.
  await app.register(cookie);

  // Caps a single uploaded file at the same 200MB ceiling
  // lib/objectStorage.ts enforces at the storage layer - rejecting an
  // oversized upload at the multipart-parsing stage is cheaper than
  // buffering it first and only then checking.
  await app.register(multipart, { limits: { fileSize: 200 * 1024 * 1024 } });

  await app.register(authPlugin);

  app.get("/health", async () => ({ ok: true, app: brand.name }));

  await app.register(authRoutes);
  await app.register(objectTypesRoutes);
  await app.register(propertiesRoutes);
  await app.register(recordsRoutes);
  await app.register(importExportRoutes);
  await app.register(dedupRoutes);
  await app.register(recordSidebarPreferencesRoutes);
  await app.register(associationsRoutes);
  await app.register(workflowsRoutes);
  await app.register(rollupsRoutes);
  await app.register(pipelinesRoutes);
  await app.register(emailRoutes);
  await app.register(publicUnsubscribeRoutes);
  await app.register(publicPreferencesRoutes);
  await app.register(adAccountsRoutes);
  await app.register(publicAdCallbackRoutes);
  await app.register(quickBooksRoutes);
  await app.register(publicQuickBooksCallbackRoutes);
  await app.register(socialRoutes);
  await app.register(publicSocialCallbackRoutes);
  await app.register(callingRoutes);
  await app.register(publicCallingWebhookRoutes);
  await app.register(smsRoutes);
  await app.register(publicSmsWebhookRoutes);
  await app.register(slackRoutes);
  await app.register(salesDocumentsRoutes);
  await app.register(publicSalesDocumentRoutes);
  await app.register(videosRoutes);
  await app.register(publicVideoRoutes);
  await app.register(uploadsRoutes);
  await app.register(customTablesRoutes);
  await app.register(publicCustomTablesRoutes);
  await app.register(trackingRoutes);
  await app.register(engagementsRoutes);
  await app.register(homeRoutes);
  await app.register(publicEmailTrackingRoutes);
  await app.register(reportsRoutes);
  await app.register(dashboardsRoutes);
  await app.register(customReportsRoutes);
  await app.register(playbooksRoutes);
  await app.register(notificationsRoutes);
  await app.register(blogRoutes);
  await app.register(publicBlogRoutes);
  await app.register(pagesRoutes);
  await app.register(publicPagesRoutes);
  await app.register(abTestsRoutes);
  await app.register(publicAbTestRoutes);
  await app.register(leadFormsRoutes);
  await app.register(publicLeadFormRoutes);
  await app.register(ctaRoutes);
  await app.register(publicCtaRoutes);
  await app.register(bookingPagesRoutes);
  await app.register(publicBookingPageRoutes);
  await app.register(conversationsRoutes);
  await app.register(publicConversationsRoutes);
  await app.register(chatflowsRoutes);
  await app.register(quotesRoutes);
  await app.register(marketingEventsRoutes);
  await app.register(dealSplitsRoutes);
  await app.register(dealLineItemsRoutes);
  await app.register(publicQuoteRoutes);
  await app.register(priceBooksRoutes);
  await app.register(searchRoutes);
  await app.register(currenciesRoutes);
  await app.register(goalsRoutes);
  await app.register(scoringRoutes);
  await app.register(slaRoutes);
  await app.register(campaignAssetsRoutes);
  await app.register(companyHierarchyRoutes);
  await app.register(helpDeskRoutes);
  await app.register(surveysRoutes);
  await app.register(publicSurveyRoutes);
  await app.register(emailBlastsRoutes);
  await app.register(knowledgeBaseRoutes);
  await app.register(publicKnowledgeBaseRoutes);
  await app.register(publicPortalRoutes);
  await app.register(calendarRoutes);
  await app.register(calendarCallbackRoutes);
  await app.register(usersRoutes);
  await app.register(tenantRoutes);
  await app.register(billingRoutes);
  await app.register(billingWebhookRoutes);
  await app.register(apiTokensRoutes);
  await app.register(permissionSetsRoutes);
  await app.register(teamsRoutes);
  await app.register(listsRoutes);
  await app.register(objectListPreferencesRoutes);
  await app.register(targetAccountsRoutes);
  await app.register(webhookSubscriptionsRoutes);
  await app.register(incomingWebhooksRoutes);
  await app.register(inboundWebhookRoutes);
  await app.register(inboundEmailRoutes);
  await app.register(inboundEmailBounceRoutes);
  await app.register(assistantRoutes);
  });

  // True sibling of the block above, deliberately outside its strict CORS
  // hook - see the long comment at the top of that block for why.
  await app.register(publicTrackingRoutes);

  return app;
}
