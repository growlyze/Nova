const TOKEN_KEY = "nova_token";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(options.headers);
  // Only when there's an actual body - Fastify's JSON body parser rejects
  // an empty body under `Content-Type: application/json` (found live:
  // a bodyless POST like connectTwilio's "Enable calling" button failed
  // with "Body cannot be empty when content-type is set to
  // 'application/json'" before this fix).
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(`/api${path}`, { ...options, headers });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body.error ?? `Request failed with ${res.status}`);
  }
  return body as T;
}

/** For the one pair of routes whose body/response is CSV text, not JSON -
 * everything else in this client goes through `request()` above. */
async function requestText(path: string, options: RequestInit = {}): Promise<string> {
  const token = getToken();
  const headers = new Headers(options.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(`/api${path}`, { ...options, headers });
  const text = await res.text();
  if (!res.ok) {
    const parsed = (() => {
      try {
        return JSON.parse(text);
      } catch {
        return null;
      }
    })();
    throw new Error(parsed?.error ?? `Request failed with ${res.status}`);
  }
  return text;
}

/**
 * Quote PDF export (added 2026-12-17) - same "auth header, non-JSON body"
 * shape as requestText above, but the response is a binary Blob (a PDF),
 * not text. On failure, the body is still JSON (Fastify's error handler),
 * so the error-parsing fallback reads it as text first, same as above.
 */
async function requestBlob(path: string, options: RequestInit = {}): Promise<Blob> {
  const token = getToken();
  const headers = new Headers(options.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(`/api${path}`, { ...options, headers });
  if (!res.ok) {
    const text = await res.text();
    const parsed = (() => {
      try {
        return JSON.parse(text);
      } catch {
        return null;
      }
    })();
    throw new Error(parsed?.error ?? `Request failed with ${res.status}`);
  }
  return res.blob();
}

/** File uploads go through here, never `request()` - a multipart body
 * needs the browser's own auto-generated `Content-Type` (with its
 * boundary string), which `request()` would overwrite with
 * `application/json` since it always sets that header once any body is
 * present. */
async function uploadFile(file: File): Promise<{ url: string }> {
  const token = getToken();
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const formData = new FormData();
  formData.set("file", file);

  const res = await fetch("/api/uploads", { method: "POST", headers, body: formData });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body.error ?? `Upload failed with ${res.status}`);
  }
  return body as { url: string };
}

export interface ImportSummaryDto {
  created: number;
  failed: { row: number; error: string }[];
}

export interface CrmRecordDto {
  id: string;
  properties: Record<string, unknown>;
  primaryLabel: string | null;
  visibleTeamId: string | null;
  createdAt: string;
  deletedAt?: string | null;
}

export interface GoalDto {
  id: string;
  name: string;
  metric: "deals_closed_count" | "deals_closed_revenue" | "new_contacts_count" | "calls_logged_count" | "tasks_completed_count";
  targetValue: number;
  periodStart: string;
  periodEnd: string;
  assignedUserId: string | null;
  currentValue: number;
  progressPercent: number;
}

export interface PipelineStageDto {
  id: string;
  name: string;
  order: number;
  probability: number;
  isClosedWon: boolean;
  isClosedLost: boolean;
  requiredProperties: string[] | null;
  isCreateStage: boolean;
}

export interface PipelineDto {
  id: string;
  name: string;
  objectType: string;
  isDefault: boolean;
  stages: PipelineStageDto[];
}

export interface PipelineReportDto {
  pipelineId: string;
  pipelineName: string;
  valueProperty: string;
  totalCount: number;
  totalValue: number;
  totalWeightedValue: number;
  stages: {
    stageId: string;
    name: string;
    count: number;
    totalValue: number;
    weightedValue: number;
    probability: number;
    isClosedWon: boolean;
    isClosedLost: boolean;
  }[];
}

export interface ForecastReportDto {
  pipelineId: string;
  pipelineName: string;
  valueProperty: string;
  dateProperty: string;
  months: { month: string; totalValue: number; weightedValue: number; count: number }[];
}

export type ForecastCategory = "pipeline" | "best_case" | "most_likely" | "commit" | "not_set";

export interface ForecastByCategoryReportDto {
  pipelineId: string;
  pipelineName: string;
  valueProperty: string;
  categories: { category: ForecastCategory; totalValue: number; count: number }[];
}

export interface ForecastReconciliationReportDto {
  pipelineId: string;
  pipelineName: string;
  valueProperty: string;
  dealCount: number;
  stageWeightedTotal: number;
  repCommittedTotal: number;
  delta: number;
}

export interface ForecastByOwnerReportDto {
  pipelineId: string;
  pipelineName: string;
  teamId: string;
  teamName: string;
  valueProperty: string;
  owners: { userId: string; userName: string; totalValue: number; weightedValue: number; count: number; hasPipeline: boolean }[];
  teamTotal: { totalValue: number; weightedValue: number; count: number };
}

export interface MrrByMonthReportDto {
  pipelineId: string;
  pipelineName: string;
  months: { month: string; mrr: number; arr: number; count: number }[];
}

export interface PropertyDefinitionDto {
  id: string;
  name: string;
  label: string;
  fieldType: string;
  isUnique?: boolean;
  isRequired?: boolean;
  options?: { choices?: string[]; formula?: string } | null;
  group?: string | null;
  isPinned?: boolean;
}

export interface PropertyHistoryDto {
  propertyName: string;
  changes: { value: unknown; changedAt: string; actorLabel: string }[];
}

export interface ObjectTypeDto {
  id: string;
  name: string;
  label: string;
  pluralLabel: string;
  isSystem: boolean;
  properties: PropertyDefinitionDto[];
}

export interface ReportOverviewRowDto {
  objectTypeName: string;
  label: string;
  total: number;
  createdLast7Days: number;
  createdLast30Days: number;
}

export type PageBlockDto =
  | { type: "heading"; text: string; level?: number }
  | { type: "paragraph"; text: string }
  | { type: "image"; url: string; alt?: string }
  | { type: "button"; text: string; href: string }
  | { type: "divider" }
  | { type: "spacer"; height?: number }
  | { type: "html"; html: string }
  | { type: "columns"; columns: PageBlockDto[][] }
  | { type: "form"; formId: string }
  | { type: "video"; videoId: string }
  | { type: "dynamic"; condition: ListFilterCondition; matchBlocks: PageBlockDto[]; fallbackBlocks: PageBlockDto[] };

export interface PageAnalyticsDto {
  pageId: string;
  totalViews: number;
  totalConversions: number;
  conversionRate: number;
  /** Landing page click tracking (added 2026-12-19) - see
   * docs/ARCHITECTURE.md -> "Landing page click tracking". */
  totalClicks: number;
  clickThroughRate: number;
  byClickTarget: { target: string; count: number }[];
  byDay: { day: string; views: number; conversions: number }[];
}

export interface TrackingSnippetDto {
  snippet: string;
}

export interface TimelineEntryDto {
  id: string;
  kind: "page_view" | "identify" | "email" | "call" | "sms" | "audit" | "document_view" | "video_view" | "note" | "task" | "meeting";
  createdAt: string;
  summary: string;
  details?: Record<string, unknown>;
  // Parent-record timeline roll-up (added 2026-12-14) - set only when this
  // entry was rolled up from one of a Company's associated Contacts.
  sourceRecordId?: string;
  sourceLabel?: string;
}

export const CALL_OUTCOMES = ["connected", "left_voicemail", "left_live_message", "no_answer", "busy", "wrong_number"] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
export const CALL_OUTCOME_LABELS: Record<CallOutcome, string> = {
  connected: "Connected",
  left_voicemail: "Left voicemail",
  left_live_message: "Left live message",
  no_answer: "No answer",
  busy: "Busy",
  wrong_number: "Wrong number",
};

export type EngagementInput =
  | { type: "note"; body: string }
  | { type: "call"; direction: "INBOUND" | "OUTBOUND"; durationSeconds?: number; notes?: string; outcome?: CallOutcome }
  | { type: "task"; subject: string; dueDate?: string }
  | { type: "meeting"; title: string; startTime: string; durationMinutes?: number };

// Only present on the response to a "meeting" engagement - see
// engagementsService.ts's trySyncMeetingToCalendar.
export type CalendarSyncResult =
  | { synced: true; eventUrl: string }
  | { synced: false; reason: "not_connected" | "not_applicable" | "error" };

export interface AbTestDto {
  id: string;
  slug: string;
  name: string;
  variantAPageId: string;
  variantAPage: { id: string; title: string };
  variantBPageId: string;
  variantBPage: { id: string; title: string };
  trafficSplitPercentA: number;
  ctaText: string;
  ctaUrl: string;
  isActive: boolean;
  createdAt: string;
}

export interface AbTestResultsDto {
  testId: string;
  variantA: { views: number; conversions: number; conversionRate: number };
  variantB: { views: number; conversions: number; conversionRate: number };
}

export interface KnowledgeBaseArticleDto {
  id: string;
  slug: string;
  title: string;
  body: string;
  status: "DRAFT" | "PUBLISHED";
  publicUrl: string;
  createdAt: string;
  updatedAt: string;
}

export type PageTheme = "DEFAULT" | "DARK" | "BOLD" | "MINIMAL";

export interface LandingPageDto {
  id: string;
  slug: string;
  title: string;
  metaDescription: string | null;
  status: "DRAFT" | "PUBLISHED";
  theme: PageTheme;
  // Non-null means a tenant-defined "page_theme" record (see
  // seedDefaults.ts) takes precedence over `theme` above - resolved and
  // validated at render time (pagesService.ts's resolveThemeVars), not
  // trusted as-is. Use api.listRecords("page_theme") to fetch the catalog.
  customThemeId: string | null;
  blocks: PageBlockDto[];
  goal: PageGoal | null;
  // Scheduled future-dated publishing (added 2026-12-15) - non-null while
  // DRAFT means it'll be auto-published at this time by the server poller.
  scheduledAt: string | null;
  publicUrl: string;
  createdAt: string;
  updatedAt: string;
}

export const PAGE_GOALS = ["lead_generation", "click_through", "event_registration", "coming_soon", "thank_you"] as const;
export type PageGoal = (typeof PAGE_GOALS)[number];
export const PAGE_GOAL_LABELS: Record<PageGoal, string> = {
  lead_generation: "Collect leads",
  click_through: "Click-through",
  event_registration: "Event registration",
  coming_soon: "Coming soon",
  thank_you: "Thank you page",
};

export type CalendarStatusDto = { connected: false } | { connected: true; googleEmail: string; connectedAt: string };
export type QuickBooksStatusDto = { connected: boolean; realmId?: string };

export type AdPlatform = "GOOGLE_ADS" | "FACEBOOK_ADS" | "LINKEDIN_ADS" | "TIKTOK_ADS";
export type SocialPlatform = "FACEBOOK" | "LINKEDIN" | "TWITTER";

export interface AdConnectionDto {
  id: string;
  platform: AdPlatform;
  externalAccountId: string;
  createdAt: string;
}

export interface SocialConnectionDto {
  id: string;
  platform: SocialPlatform;
  externalAccountId: string;
  createdAt: string;
}

export interface SocialPostDto {
  id: string;
  platform: SocialPlatform;
  content: string;
  scheduledAt: string;
  status: "DRAFT" | "SCHEDULED" | "POSTED" | "FAILED";
  externalPostId: string | null;
  error: string | null;
  createdAt: string;
}

export type TwilioConnectionDto = { connected: false } | { connected: true; fromNumber: string };

export interface CallActivityDto {
  id: string;
  recordId: string | null;
  direction: "INBOUND" | "OUTBOUND";
  fromNumber: string;
  toNumber: string;
  status: "QUEUED" | "RINGING" | "IN_PROGRESS" | "COMPLETED" | "FAILED" | "NO_ANSWER";
  durationSeconds: number | null;
  recordingUrl: string | null;
  outcome: CallOutcome | null;
  createdAt: string;
}

export interface CallAnalyticsDto {
  totalCalls: number;
  outcomeCounts: Record<CallOutcome | "not_set", number>;
  totalTalkTimeSeconds: number;
  recordedCallCount: number;
}

export type SmsStatus = "QUEUED" | "SENT" | "DELIVERED" | "FAILED" | "UNDELIVERED" | "RECEIVED";

export interface SmsMessageDto {
  id: string;
  recordId: string | null;
  direction: "INBOUND" | "OUTBOUND";
  fromNumber: string;
  toNumber: string;
  body: string;
  status: SmsStatus;
  errorCode: string | null;
  createdAt: string;
}

export interface CalendarEventDto {
  id: string;
  summary: string;
  start: string;
  end: string;
  htmlLink: string;
}

export interface PropertyBreakdownDto {
  objectTypeName: string;
  propertyName: string;
  total: number;
  breakdown: { value: string; count: number }[];
}

export interface CampaignAttributionDto {
  campaignId: string;
  campaignName: string;
  byLabel: { label: string; dealCount: number; totalValue: number }[];
  totalDeals: number;
  totalValue: number;
}

export interface SavedReportDto {
  id: string;
  name: string;
  propertyName: string;
  objectType: { name: string; label: string };
  createdAt: string;
}

export type DashboardTileRef = { type: "saved" | "custom"; id: string };
export type DashboardDigestFrequency = "daily" | "weekly";

export interface DashboardDto {
  id: string;
  name: string;
  tiles: DashboardTileRef[];
  createdAt: string;
  digestFrequency: DashboardDigestFrequency | null;
  digestRecipientUserIds: string[];
  lastDigestSentAt: string | null;
}

export type ChartType = "BAR" | "LINE" | "PIE" | "NUMBER";

export interface CustomReportBreakdownDto {
  objectTypeName: string;
  groupByProperty: string;
  aggregate: "COUNT" | "SUM" | "AVG" | "MIN" | "MAX";
  valueProperty: string | null;
  chartType: ChartType;
  joinObjectTypeName: string | null;
  joinAssociationLabel: string | null;
  breakdown: { group: string; value: number }[];
}

export interface CustomReportDto {
  id: string;
  name: string;
  objectType: { name: string; label: string };
  groupByProperty: string;
  aggregate: "COUNT" | "SUM" | "AVG" | "MIN" | "MAX";
  valueProperty: string | null;
  chartType: ChartType;
  joinObjectType: { name: string; label: string } | null;
  joinAssociationLabel: string | null;
  createdAt: string;
}

export interface ReportTemplateDto {
  key: string;
  label: string;
  description: string;
  objectTypeName: string;
  groupByProperty: string;
  aggregate: "COUNT" | "SUM" | "AVG" | "MIN" | "MAX";
  valueProperty?: string;
  chartType: ChartType;
}

export type DashboardTileResultDto =
  | (PropertyBreakdownDto & { type: "saved"; reportId: string; name: string; chartType: ChartType })
  | (CustomReportBreakdownDto & { type: "custom"; reportId: string; name: string });

export interface DashboardResultDto {
  id: string;
  name: string;
  tiles: DashboardTileResultDto[];
}

export interface HomeSummaryDto {
  counts: { contact?: number; company?: number; deal?: number; ticket?: number };
  openDealValue: number;
  recentActivity: { id: string; action: string; createdAt: string; actorName: string }[];
}

export interface AttributionRowDto {
  campaignId: string;
  campaignName: string;
  model: "first_touch" | "last_touch" | "linear";
  totalValue: number;
  dealCount: number;
}

export interface DealSplitAttributionRowDto {
  repUserId: string;
  repName: string;
  totalValue: number;
  dealCount: number;
}

export interface CommunicationsAnalyticsDto {
  email: {
    attempted: number;
    openRatePct: number;
    clickRatePct: number;
    failedRatePct: number;
    weeklyTrend: { group: string; value: number }[];
  };
  calls: {
    total: number;
    outboundCount: number;
    inboundCount: number;
    connectRatePct: number;
    noAnswerRatePct: number;
    avgDurationSeconds: number;
    weeklyTrend: { group: string; value: number }[];
  };
  sms: {
    attempted: number;
    deliveredRatePct: number;
    failedRatePct: number;
    totalReceived: number;
    currentOptOuts: number;
    weeklyTrend: { group: string; value: number }[];
  };
}

export interface EmailHealthStatsDto {
  recipientCount: number;
  bouncedCount: number;
  complainedCount: number;
  bounceRatePct: number;
  complaintRatePct: number;
}

export interface EmailHealthReportDto {
  blasts: (EmailHealthStatsDto & { blastId: string; blastName: string; listId: string; listName: string })[];
  byList: (EmailHealthStatsDto & { listId: string; listName: string })[];
}

export interface EmailSuppressionDto {
  id: string;
  email: string;
  reason: string;
  createdAt: string;
}

export interface PlaybookDto {
  id: string;
  title: string;
  objectTypeName: string | null;
  body: string;
  fields: string[];
  usageCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SalesDocumentDto {
  id: string;
  title: string;
  fileUrl: string;
  publicUrl: string;
  createdBy: string;
  createdAt: string;
}

export interface SalesDocumentAnalyticsDto {
  documentId: string;
  totalViews: number;
  views: { id: string; referrer: string | null; createdAt: string }[];
}

export interface DocumentShareDto {
  id: string;
  recordId: string;
  createdAt: string;
  viewCount: number;
  lastViewedAt: string | null;
  shareUrl: string;
}

export interface VideoDto {
  id: string;
  title: string;
  description: string | null;
  embedUrl: string;
  publicUrl: string;
  createdBy: string;
  createdAt: string;
}

export interface VideoAnalyticsDto {
  videoId: string;
  totalViews: number;
  views: { id: string; referrer: string | null; createdAt: string }[];
}

export interface VideoShareDto {
  id: string;
  recordId: string;
  createdAt: string;
  viewCount: number;
  lastViewedAt: string | null;
  shareUrl: string;
}

export interface BlogPostDto {
  id: string;
  slug: string;
  title: string;
  authorName: string | null;
  tags: string[];
  blocks: PageBlockDto[];
  status: "DRAFT" | "PUBLISHED";
  publishedAt: string | null;
  scheduledAt: string | null;
  publicUrl: string;
  createdAt: string;
  updatedAt: string;
}

export interface DuplicateGroupDto {
  value: string;
  records: { id: string; primaryLabel: string | null; properties: Record<string, unknown>; createdAt: string }[];
}

export interface DuplicateMatchDto {
  id: string;
  primaryLabel: string | null;
  createdAt: string;
}

export interface ConversationMessageDto {
  id: string;
  conversationId: string;
  senderType: "VISITOR" | "AGENT" | "BOT";
  senderId: string | null;
  body: string;
  messageId: string | null;
  inReplyTo: string | null;
  createdAt: string;
}

export interface ConversationDto {
  id: string;
  visitorName: string | null;
  visitorEmail: string | null;
  status: "OPEN" | "CLOSED";
  channel: "CHAT_WIDGET" | "EMAIL";
  subject: string | null;
  assignedToUserId: string | null;
  lastMessageAt: string;
  createdAt: string;
  lastMessage: ConversationMessageDto | null;
}

export type ConversationRoutingStrategy = "round_robin" | "random" | "load_balanced";

export interface ConversationRoutingRuleDto {
  id: string;
  isActive: boolean;
  teamId: string | null;
  userIds: string[];
  strategy: ConversationRoutingStrategy;
}

export interface ChatflowOptionDto {
  id: string;
  nodeId: string;
  label: string;
  order: number;
  nextNodeId: string | null;
}

export interface ChatflowNodeDto {
  id: string;
  chatflowId: string;
  body: string;
  options: ChatflowOptionDto[];
}

export interface ChatflowDto {
  id: string;
  name: string;
  isActive: boolean;
  startNodeId: string | null;
  nodes: ChatflowNodeDto[];
}

export type SurveyQuestionType = "text" | "rating" | "choice" | "nps";

export interface SurveyQuestionDto {
  id: string;
  text: string;
  type: SurveyQuestionType;
  choices?: string[];
}

export interface SurveyDto {
  id: string;
  name: string;
  questions: SurveyQuestionDto[];
  publicUrl: string;
  createdAt: string;
}

export interface SurveyResultsDto {
  surveyId: string;
  totalResponses: number;
  questions: {
    questionId: string;
    text: string;
    type: SurveyQuestionType;
    responseCount: number;
    average?: number | null;
    csatScore?: number | null;
    npsScore?: number | null;
    promoters?: number;
    passives?: number;
    detractors?: number;
    breakdown?: { value: string; count: number }[];
    textAnswers?: string[];
  }[];
}

export interface EmailBlastDto {
  id: string;
  listId: string;
  list: { id: string; name: string };
  name: string;
  subject: string;
  body: string;
  status: "draft" | "testing" | "sending" | "sent";
  sentAt: string | null;
  recipientCount: number | null;
  createdAt: string;
  // Per-contact send-time personalization (added 2026-12-18) - when true,
  // "sending" means recipients are being drip-sent at their own historical
  // best-open-hour rather than all at once.
  sendTimeOptimized: boolean;
  // A/B subject-line testing (added 2026-12-07) - subjectB's presence is
  // what marks this blast as a test.
  subjectB: string | null;
  testPercent: number | null;
  winnerMetric: "open_rate" | "click_rate" | null;
  testDurationHours: number | null;
  testSentAt: string | null;
  finalizeAt: string | null;
  winningVariant: "A" | "B" | null;
  // Granular subscription types (added 2026-12-12) - optional, null means
  // "no category tag".
  subscriptionTypeId: string | null;
  // Exclude list (added 2026-12-12) - optional, null means "no exclusion".
  excludeListId: string | null;
  excludeList: { id: string; name: string } | null;
}

export interface SubscriptionTypeDto {
  id: string;
  name: string;
  key: string;
  createdAt: string;
}

export interface EmailBlastVariantStatsDto {
  variant: "A" | "B";
  sent: number;
  opened: number;
  openRatePct: number;
  clicked: number;
  clickRatePct: number;
}

export interface SlaRuleDto {
  id: string;
  name: string;
  conditionProperty: string;
  conditionOperator: ListOperator;
  conditionValue: string | null;
  thresholdHours: number;
  actionProperty: string;
  actionValue: string;
  isActive: boolean;
}

export interface SlaStatusDto {
  ruleId: string;
  name: string;
  thresholdHours: number;
  dueAt: string;
  status: "on_track" | "at_risk" | "overdue";
  actionApplied: boolean;
}

export const CAMPAIGN_ASSET_KINDS = ["email_blast", "landing_page", "blog_post", "lead_form", "social_post"] as const;
export type CampaignAssetType = (typeof CAMPAIGN_ASSET_KINDS)[number];

export interface CampaignAssetDto {
  assetType: CampaignAssetType;
  id: string;
  label: string;
  status: string;
  createdAt: string;
}

export interface AttachableAssetDto {
  id: string;
  label: string;
  campaignId: string | null;
}

export interface TicketAssignmentRuleDto {
  id: string;
  name: string;
  order: number;
  conditionProperty: string;
  conditionOperator: ListOperator;
  conditionValue: string | null;
  assigneeUserIds: string[];
  isActive: boolean;
}

export interface TicketDetailDto {
  ticket: CrmRecordDto;
  replies: (CrmRecordDto & { objectTypeId: string })[];
}

export interface ScoringRuleDto {
  id: string;
  propertyName: string;
  operator: ListOperator;
  value: string | null;
  points: number;
}

export interface LeadScoreDto {
  recordId: string;
  primaryLabel: string | null;
  score: number;
}

export interface QuoteWithLineItemsDto {
  quote: CrmRecordDto;
  lineItems: CrmRecordDto[];
}

export type RegistrationStatus = "registered" | "attended" | "no_show" | "cancelled";

export interface EventWithRegistrationsDto {
  event: CrmRecordDto;
  registrations: CrmRecordDto[];
}

export interface BookingPageDto {
  id: string;
  name: string;
  durationMinutes: number;
  hostTimezone: string;
  bookingUrl: string;
  createdAt: string;
  rotationUserIds: string[] | null;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  minimumNoticeHours: number;
  isGroupMeeting: boolean;
}

export interface FormAnalyticsDto {
  formId: string;
  totalViews: number;
  totalSubmissions: number;
  /** Honeypot spam protection (added 2026-12-19) - submissions dropped
   * rather than becoming a record. See docs/ARCHITECTURE.md -> "Honeypot
   * spam protection for lead forms". */
  spamBlockedCount: number;
  conversionRate: number;
  byDay: { day: string; views: number; submissions: number }[];
}

export type LeadFormDisplayType = "inline" | "popup" | "slide_in" | "banner";
export type LeadFormTriggerConfig =
  | { trigger: "time_delay"; delaySeconds: number }
  | { trigger: "scroll_percent"; percent: number }
  | { trigger: "exit_intent" };

export type FieldRuleOperator = "equals" | "not_equals" | "is_not_empty" | "is_empty";
export interface FieldRule {
  fieldName: string;
  showWhen: { property: string; operator: FieldRuleOperator; value?: string };
}

export interface LeadFormDto {
  id: string;
  name: string;
  fieldNames: string[];
  successMessage: string;
  objectType: { name: string; label: string };
  embedUrl: string;
  /** Only meaningful when displayType !== "inline" - see
   * docs/ARCHITECTURE.md -> "Pop-up/slide-in lead-capture forms with
   * display rules". */
  widgetUrl: string | null;
  displayType: LeadFormDisplayType;
  triggerConfig: LeadFormTriggerConfig | null;
  /** Conditional/dependent field visibility rules - see
   * docs/ARCHITECTURE.md -> "Conditional/dependent form fields". */
  fieldRules: FieldRule[] | null;
  createdAt: string;
}

export interface CtaDto {
  id: string;
  name: string;
  buttonText: string;
  targetUrl: string;
  embedUrl: string;
  createdAt: string;
}

export interface CtaAnalyticsDto {
  ctaId: string;
  totalViews: number;
  totalClicks: number;
  clickThroughRate: number;
}

export const LIST_OPERATORS = [
  "equals",
  "not_equals",
  "contains",
  "is_empty",
  "is_not_empty",
  "greater_than",
  "less_than",
] as const;
export type ListOperator = (typeof LIST_OPERATORS)[number];

export interface ListFilterCondition {
  property: string;
  operator: ListOperator;
  value?: string;
}

export interface ListFilterConfig {
  match: "all" | "any";
  conditions: ListFilterCondition[];
}

export type BulkActionInput =
  | { action: "update"; recordIds: string[]; properties: Record<string, unknown> }
  | { action: "delete"; recordIds: string[] }
  | { action: "add_to_list"; recordIds: string[]; listId: string }
  | { action: "remove_from_list"; recordIds: string[]; listId: string }
  | { action: "enroll_in_sequence"; recordIds: string[]; sequenceId: string };

export interface BulkActionResultDto {
  results: { recordId: string; ok: boolean; error?: string }[];
}

export interface ListDto {
  id: string;
  name: string;
  type: "STATIC" | "DYNAMIC";
  filterConfig: ListFilterConfig | null;
  columns: string[] | null;
  objectTypeName: string;
  objectTypeLabel: string;
  createdAt: string;
}

export interface TargetAccountSummaryDto {
  companyId: string;
  name: string;
  tier: string | null;
  openDealCount: number;
  openDealValue: number;
  buyingCommitteeSize: number;
  lastActivityAt: string;
}

export interface TargetAccountDetailDto {
  companyId: string;
  name: string;
  tier: string | null;
  buyingCommittee: { recordId: string; name: string; role: string }[];
  deals: { recordId: string; name: string; amount: number | null; currency: string | null; stageId: string | null; isClosed: boolean }[];
}

export interface CustomTableColumn {
  name: string;
  label: string;
}

export interface CustomTableDto {
  id: string;
  name: string;
  label: string;
  columns: CustomTableColumn[];
  createdAt: string;
}

export interface CustomTableRowDto {
  id: string;
  data: Record<string, unknown>;
}

export interface UserDto {
  id: string;
  email: string;
  name: string;
  role: string;
  createdAt: string;
  permissionSetId: string | null;
  permissionSet: { id: string; name: string } | null;
}

export const CAPABILITIES = ["manage_team", "manage_account", "manage_billing", "manage_integrations"] as const;
export type Capability = (typeof CAPABILITIES)[number];

export interface PermissionSetDto {
  id: string;
  name: string;
  capabilities: string[];
  createdAt: string;
}

export type ObjectActionScope = "NONE" | "OWN" | "TEAM" | "ALL";

export interface ObjectPermissionRule {
  objectTypeName: string;
  canView: boolean;
  canCreate: boolean;
  editScope: ObjectActionScope;
  deleteScope: ObjectActionScope;
}

export interface ObjectPermissionDto extends ObjectPermissionRule {
  id: string;
  objectType: { name: string; label: string };
}

export interface FieldPermissionRule {
  propertyName: string;
  canView: boolean;
  canEdit: boolean;
}

export interface FieldPermissionDto extends FieldPermissionRule {
  id: string;
  objectType: { name: string; label: string };
}

export interface TeamMemberDto {
  user: { id: string; name: string; email: string };
}

export interface TeamDto {
  id: string;
  name: string;
  createdAt: string;
  members: TeamMemberDto[];
}

export const API_SCOPES = ["crm.read", "crm.write", "automation.read", "reports.read", "webhooks.manage"] as const;
export type ApiScope = (typeof API_SCOPES)[number];

export interface ApiTokenDto {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface CreatedApiTokenDto {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: string[];
  createdAt: string;
  token: string;
}

export const WEBHOOK_EVENT_TYPES = ["record.created", "record.updated", "association.created"] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

export interface WebhookSubscriptionDto {
  id: string;
  url: string;
  eventTypes: string[];
  isActive: boolean;
  createdAt: string;
}

export interface CreatedWebhookSubscriptionDto extends WebhookSubscriptionDto {
  secret: string;
}

export interface WebhookDeliveryDto {
  id: string;
  eventType: string;
  status: string;
  attempts: number;
  lastError: string | null;
  createdAt: string;
}

export interface IncomingWebhookDto {
  id: string;
  label: string;
  isActive: boolean;
  createdAt: string;
  objectType: { name: string; label: string };
}

export interface CreatedIncomingWebhookDto extends IncomingWebhookDto {
  url: string;
}

export interface MeDto {
  userId: string;
  email: string;
  name: string;
  role: string;
  // Per-user email signature (added 2026-12-15) - auto-appended to this
  // user's own 1:1 sales emails (the one-off composer).
  emailSignature: string | null;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  capabilities: string[];
  permissionSetId: string | null;
  permissionSetName: string | null;
  teams: { id: string; name: string }[];
}

export interface AssociationDto {
  id: string;
  label: string;
  fromRecordId: string;
  toRecordId: string;
  isPrimary: boolean;
  fromRecord: CrmRecordDto & { objectTypeId: string };
  toRecord: CrmRecordDto & { objectTypeId: string };
}

export type AssociationCardinality = "ONE_TO_ONE" | "ONE_TO_MANY" | "MANY_TO_MANY";

export interface AssociationDefinitionDto {
  id: string;
  fromObjectType: string;
  toObjectType: string;
  label: string;
  cardinality: AssociationCardinality;
}

export interface RecordSidebarPreferenceDto {
  cardOrder: string[] | null;
  hiddenCards: string[];
}

export interface CompanyHierarchyNodeDto {
  id: string;
  primaryLabel: string | null;
}

export interface CompanyHierarchyDto {
  ancestors: CompanyHierarchyNodeDto[];
  children: CompanyHierarchyNodeDto[];
}

export type ScopeConfigDto = { target: "self" | "associated"; label?: string };

export interface WorkflowActionDto {
  id: string;
  actionType: string;
  order: number;
  config: Record<string, unknown>;
  scopeConfig: ScopeConfigDto;
  condition: ListFilterCondition | null;
  /** Multi-path branching (added 2026-12-10) - set only on an action that
   * lives inside one arm of an earlier "branch" action's config.arms. */
  branchArmId: string | null;
}

export interface WorkflowBranchArmDto {
  id: string;
  label: string;
  condition: ListFilterCondition | null;
}

export interface WorkflowDto {
  id: string;
  name: string;
  triggerObjectType: string;
  triggerEvent: string;
  triggerConfig: Record<string, unknown>;
  isActive: boolean;
  goalCondition: ListFilterConfig | null;
  allowReenrollment: boolean;
  actions: WorkflowActionDto[];
}

/** In-app notification center (added 2026-12-10) - see docs/ARCHITECTURE.md
 * -> "Notification center". `type` is a plain string, same convention as
 * every other "kind" field in this app (AuditLog.action etc.) - the UI
 * doesn't branch on it today (every type renders identically), but it's
 * there for a future per-type icon/filter. */
export interface NotificationDto {
  id: string;
  type: string;
  message: string;
  linkUrl: string | null;
  read: boolean;
  createdAt: string;
}

export type WorkflowRunStatus = "SUCCESS" | "PARTIAL_FAILURE" | "SKIPPED" | "FAILED" | "WAITING" | "GOAL_MET";
export type WorkflowRunStepStatus = "RAN" | "SKIPPED" | "FAILED";

export interface WorkflowRunSummaryDto {
  id: string;
  objectType: string;
  recordId: string;
  recordLabel: string | null;
  status: WorkflowRunStatus;
  startedAt: string;
  finishedAt: string | null;
  // Only meaningful while status is "WAITING" - see "Workflow delay action"
  // in docs/ARCHITECTURE.md.
  resumeAt: string | null;
  stepCount: number;
}

export interface WorkflowRunStepDto {
  id: string;
  actionId: string | null;
  actionType: string;
  order: number;
  status: WorkflowRunStepStatus;
  summary: string;
  errorMessage: string | null;
}

export interface WorkflowRunDetailDto extends WorkflowRunSummaryDto {
  steps: WorkflowRunStepDto[];
}

export interface WorkflowRunStatsDto {
  totalEnrolled: number;
  currentlyActive: number;
  succeeded: number;
  failed: number;
  goalMet: number;
  goalMetRate: number;
  byStatus: Record<WorkflowRunStatus, number>;
}

export interface EmailSequenceStepDto {
  id: string;
  order: number;
  stepType: "EMAIL" | "TASK";
  subject: string | null;
  body: string | null;
  taskType: string | null;
  taskSubject: string | null;
  pauseUntilDone: boolean;
  delayHours: number;
  branchAfterHours: number | null;
  branchIfNotOpenedStepId: string | null;
  variantBSubject: string | null;
  variantBBody: string | null;
}

export type SequenceStepBranchInput = { branchAfterHours: number; branchIfNotOpenedStepId: string } | null;

export type SequenceStepVariantInput = { subject: string; body: string } | null;

export type AddSequenceStepInput =
  | { stepType: "EMAIL"; subject: string; body: string; delayHours?: number }
  | { stepType: "TASK"; taskType: "call" | "email" | "todo"; taskSubject: string; pauseUntilDone?: boolean; delayHours?: number };

export type BillingStatusDto =
  | { status: "none" }
  | { status: string; priceId: string | null; currentPeriodEnd: string | null };

export interface EmailSequenceDto {
  id: string;
  name: string;
  objectType: string;
  isActive: boolean;
  steps: EmailSequenceStepDto[];
}

export interface SequenceStepVariantStatsDto {
  variantBSubject: string;
  variantBBody: string;
  a: { sent: number; opened: number; openRatePct: number; clicked: number; clickRatePct: number };
  b: { sent: number; opened: number; openRatePct: number; clicked: number; clickRatePct: number };
}

export interface SequenceStepStatsDto {
  stepId: string;
  order: number;
  stepType: "EMAIL" | "TASK";
  subject: string | null;
  sent: number;
  opened: number;
  openRatePct: number;
  clicked: number;
  clickRatePct: number;
  variantTest: SequenceStepVariantStatsDto | null;
}

export interface SequenceAnalyticsDto {
  sequenceId: string;
  enrollments: { active: number; paused: number; completed: number; replied: number; total: number };
  steps: SequenceStepStatsDto[];
  overall: { sent: number; opened: number; openRatePct: number; clicked: number; clickRatePct: number };
}

export const api = {
  uploadFile,
  signup: (data: { companyName: string; name: string; email: string; password: string }) =>
    request<{ token: string; tenant: { id: string; name: string; slug: string } }>("/auth/signup", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  login: (data: { email: string; password: string }) =>
    request<{ token: string }>("/auth/login", { method: "POST", body: JSON.stringify(data) }),
  // "Sign in/up with Google" (added 2026-12-14, see docs/ARCHITECTURE.md ->
  // "Sign in/up with Google") - a plain navigation URL, not a fetch call
  // (the browser follows this to Google itself) - see AuthScreen.tsx.
  googleAuthStartUrl: (intent: "login" | "signup") => `/api/auth/google/start?intent=${intent}`,
  completeGoogleSignup: (data: { pendingToken: string; companyName: string }) =>
    request<{ token: string; tenant: { id: string; name: string; slug: string } }>("/auth/google/complete-signup", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  listObjectTypes: () => request<ObjectTypeDto[]>("/object-types"),
  listRecords: (objectType: string, opts?: { filter?: ListFilterConfig; take?: number; skip?: number; search?: string }) => {
    const params = new URLSearchParams();
    if (opts?.filter) params.set("filter", JSON.stringify(opts.filter));
    if (opts?.take) params.set("take", String(opts.take));
    if (opts?.skip) params.set("skip", String(opts.skip));
    if (opts?.search) params.set("search", opts.search);
    const qs = params.toString();
    return request<CrmRecordDto[]>(`/records/${objectType}${qs ? `?${qs}` : ""}`);
  },
  createRecord: (objectType: string, properties: Record<string, unknown>, visibleTeamId?: string | null) =>
    request<CrmRecordDto>(`/records/${objectType}`, { method: "POST", body: JSON.stringify({ properties, visibleTeamId }) }),
  exportRecordsCsv: (objectType: string) => requestText(`/records/${objectType}/export`),
  importRecordsCsv: (objectType: string, csvText: string) =>
    requestText(`/records/${objectType}/import`, {
      method: "POST",
      headers: { "Content-Type": "text/csv" },
      body: csvText,
    }).then((text) => JSON.parse(text) as ImportSummaryDto),
  findDuplicateRecords: (objectType: string, property: string) =>
    request<DuplicateGroupDto[]>(`/records/${objectType}/duplicates?property=${encodeURIComponent(property)}`),
  checkDuplicateValue: (objectType: string, property: string, value: string, excludeRecordId?: string) =>
    request<DuplicateMatchDto[]>(
      `/records/${objectType}/duplicate-check?property=${encodeURIComponent(property)}&value=${encodeURIComponent(value)}${
        excludeRecordId ? `&excludeRecordId=${encodeURIComponent(excludeRecordId)}` : ""
      }`,
    ),
  mergeRecords: (objectType: string, primaryRecordId: string, duplicateRecordId: string) =>
    request<CrmRecordDto>(`/records/${objectType}/merge`, {
      method: "POST",
      body: JSON.stringify({ primaryRecordId, duplicateRecordId }),
    }),
  askAssistant: (message: string) =>
    request<{ reply: string; stopReason: string }>("/ai/act", {
      method: "POST",
      body: JSON.stringify({ message }),
    }),
  clearAssistant: () => request<{ ok: true }>("/ai/clear", { method: "POST" }),
  listPipelines: (objectType?: string) =>
    request<PipelineDto[]>(`/pipelines${objectType ? `?objectType=${encodeURIComponent(objectType)}` : ""}`),
  createPipeline: (objectTypeName: string, name: string) =>
    request<PipelineDto>("/pipelines", { method: "POST", body: JSON.stringify({ objectTypeName, name }) }),
  addStage: (
    pipelineId: string,
    stage: { name: string; order: number; isClosedWon?: boolean; isClosedLost?: boolean; requiredProperties?: string[] },
  ) => request<PipelineStageDto>(`/pipelines/${pipelineId}/stages`, { method: "POST", body: JSON.stringify(stage) }),
  updateStageRequiredProperties: (stageId: string, requiredProperties: string[] | null) =>
    request<PipelineStageDto>(`/pipeline-stages/${stageId}/required-properties`, {
      method: "PATCH",
      body: JSON.stringify({ requiredProperties }),
    }),
  updateStageIsCreateStage: (stageId: string, isCreateStage: boolean) =>
    request<PipelineStageDto>(`/pipeline-stages/${stageId}/is-create-stage`, {
      method: "PATCH",
      body: JSON.stringify({ isCreateStage }),
    }),
  moveRecordToStage: (objectType: string, recordId: string, stageId: string, properties?: Record<string, unknown>) =>
    request<CrmRecordDto>(`/records/${objectType}/${recordId}/stage`, {
      method: "PATCH",
      body: JSON.stringify({ stageId, properties }),
    }),
  getPipelineReport: (pipelineId: string, valueProperty?: string) =>
    request<PipelineReportDto>(
      `/pipelines/${pipelineId}/report${valueProperty ? `?valueProperty=${encodeURIComponent(valueProperty)}` : ""}`,
    ),
  getForecastReport: (pipelineId: string, valueProperty?: string, dateProperty?: string) => {
    const params = new URLSearchParams();
    if (valueProperty) params.set("valueProperty", valueProperty);
    if (dateProperty) params.set("dateProperty", dateProperty);
    const qs = params.toString();
    return request<ForecastReportDto>(`/pipelines/${pipelineId}/forecast${qs ? `?${qs}` : ""}`);
  },
  getForecastByCategoryReport: (pipelineId: string, valueProperty?: string) =>
    request<ForecastByCategoryReportDto>(
      `/pipelines/${pipelineId}/forecast-by-category${valueProperty ? `?valueProperty=${encodeURIComponent(valueProperty)}` : ""}`,
    ),
  getForecastReconciliationReport: (pipelineId: string, valueProperty?: string) =>
    request<ForecastReconciliationReportDto>(
      `/pipelines/${pipelineId}/forecast-reconciliation${valueProperty ? `?valueProperty=${encodeURIComponent(valueProperty)}` : ""}`,
    ),
  getForecastByOwnerReport: (pipelineId: string, teamId: string, valueProperty?: string) =>
    request<ForecastByOwnerReportDto>(
      `/pipelines/${pipelineId}/forecast-by-owner?teamId=${encodeURIComponent(teamId)}${
        valueProperty ? `&valueProperty=${encodeURIComponent(valueProperty)}` : ""
      }`,
    ),
  getMrrByMonthReport: (pipelineId: string) => request<MrrByMonthReportDto>(`/pipelines/${pipelineId}/mrr-by-month`),
  getReportOverview: () => request<ReportOverviewRowDto[]>("/reports/overview"),
  getCommunicationsAnalytics: () => request<CommunicationsAnalyticsDto>("/reports/communications"),
  getEmailHealthReport: () => request<EmailHealthReportDto>("/reports/email-health"),
  getPropertyBreakdown: (objectType: string, property: string) =>
    request<PropertyBreakdownDto>(
      `/reports/breakdown?objectType=${encodeURIComponent(objectType)}&property=${encodeURIComponent(property)}`,
    ),
  getCampaignAttribution: () => request<CampaignAttributionDto[]>("/reports/campaign-attribution"),
  listSavedReports: () => request<SavedReportDto[]>("/saved-reports"),
  createSavedReport: (data: { name: string; objectType: string; property: string }) =>
    request<SavedReportDto>("/saved-reports", { method: "POST", body: JSON.stringify(data) }),
  deleteSavedReport: (reportId: string) => request<void>(`/saved-reports/${reportId}`, { method: "DELETE" }),
  getSavedReportResult: (reportId: string) => request<PropertyBreakdownDto>(`/saved-reports/${reportId}/result`),
  getHomeSummary: () => request<HomeSummaryDto>("/home/summary"),
  listDashboards: () => request<DashboardDto[]>("/dashboards"),
  createDashboard: (name: string) => request<DashboardDto>("/dashboards", { method: "POST", body: JSON.stringify({ name }) }),
  setDashboardTiles: (dashboardId: string, tiles: DashboardTileRef[]) =>
    request<DashboardDto>(`/dashboards/${dashboardId}/tiles`, { method: "PATCH", body: JSON.stringify({ tiles }) }),
  getDashboardResult: (dashboardId: string) => request<DashboardResultDto>(`/dashboards/${dashboardId}/result`),
  setDashboardDigest: (dashboardId: string, data: { frequency: DashboardDigestFrequency | null; recipientUserIds: string[] }) =>
    request<DashboardDto>(`/dashboards/${dashboardId}/digest`, { method: "PATCH", body: JSON.stringify(data) }),
  listCustomReports: () => request<CustomReportDto[]>("/custom-reports"),
  createCustomReport: (data: {
    name: string;
    objectTypeName: string;
    groupByProperty: string;
    aggregate: "COUNT" | "SUM" | "AVG" | "MIN" | "MAX";
    valueProperty?: string;
    chartType: ChartType;
    joinObjectTypeName?: string;
    joinAssociationLabel?: string;
  }) => request<CustomReportDto>("/custom-reports", { method: "POST", body: JSON.stringify(data) }),
  getCustomReportResult: (reportId: string) => request<CustomReportBreakdownDto>(`/custom-reports/${reportId}/result`),
  deleteCustomReport: (reportId: string) => request<void>(`/custom-reports/${reportId}`, { method: "DELETE" }),
  listReportTemplates: () => request<ReportTemplateDto[]>("/report-templates"),
  createReportFromTemplate: (key: string, name?: string) =>
    request<CustomReportDto>(`/report-templates/${key}/create`, { method: "POST", body: JSON.stringify(name ? { name } : {}) }),
  getAttribution: (model: "first_touch" | "last_touch" | "linear") =>
    request<AttributionRowDto[]>(`/reports/attribution?model=${model}`),
  listEmailSuppressions: () => request<EmailSuppressionDto[]>("/email-suppressions"),
  createEmailSuppression: (email: string, reason?: string) =>
    request<EmailSuppressionDto>("/email-suppressions", { method: "POST", body: JSON.stringify({ email, reason }) }),
  removeEmailSuppression: (id: string) => request<void>(`/email-suppressions/${id}`, { method: "DELETE" }),
  getEmailBounceWebhookUrl: () => request<{ url: string }>("/email-bounce-webhook"),
  deleteDashboard: (dashboardId: string) => request<void>(`/dashboards/${dashboardId}`, { method: "DELETE" }),
  listPlaybooks: (objectTypeName?: string) =>
    request<PlaybookDto[]>(`/playbooks${objectTypeName ? `?objectTypeName=${encodeURIComponent(objectTypeName)}` : ""}`),
  createPlaybook: (data: { title: string; objectTypeName?: string; body: string; fields?: string[] }) =>
    request<PlaybookDto>("/playbooks", { method: "POST", body: JSON.stringify(data) }),
  updatePlaybook: (playbookId: string, data: { title?: string; objectTypeName?: string | null; body?: string; fields?: string[] }) =>
    request<PlaybookDto>(`/playbooks/${playbookId}`, { method: "PATCH", body: JSON.stringify(data) }),
  deletePlaybook: (playbookId: string) => request<void>(`/playbooks/${playbookId}`, { method: "DELETE" }),
  usePlaybook: (playbookId: string, objectType: string, recordId: string) =>
    request<void>(`/playbooks/${playbookId}/use`, { method: "POST", body: JSON.stringify({ objectType, recordId }) }),
  listSalesDocuments: () => request<SalesDocumentDto[]>("/sales-documents"),
  createSalesDocument: (data: { title: string; fileUrl: string }) =>
    request<SalesDocumentDto>("/sales-documents", { method: "POST", body: JSON.stringify(data) }),
  getSalesDocumentAnalytics: (documentId: string) => request<SalesDocumentAnalyticsDto>(`/sales-documents/${documentId}/analytics`),
  deleteSalesDocument: (documentId: string) => request<void>(`/sales-documents/${documentId}`, { method: "DELETE" }),
  listDocumentShares: (documentId: string) => request<DocumentShareDto[]>(`/sales-documents/${documentId}/shares`),
  createDocumentShare: (documentId: string, recordId: string) =>
    request<DocumentShareDto>(`/sales-documents/${documentId}/shares`, { method: "POST", body: JSON.stringify({ recordId }) }),
  listVideos: () => request<VideoDto[]>("/videos"),
  createVideo: (data: { title: string; description?: string; embedUrl: string }) =>
    request<VideoDto>("/videos", { method: "POST", body: JSON.stringify(data) }),
  getVideoAnalytics: (videoId: string) => request<VideoAnalyticsDto>(`/videos/${videoId}/analytics`),
  deleteVideo: (videoId: string) => request<void>(`/videos/${videoId}`, { method: "DELETE" }),
  listVideoShares: (videoId: string) => request<VideoShareDto[]>(`/videos/${videoId}/shares`),
  createVideoShare: (videoId: string, recordId: string) =>
    request<VideoShareDto>(`/videos/${videoId}/shares`, { method: "POST", body: JSON.stringify({ recordId }) }),
  listBlogPosts: () => request<BlogPostDto[]>("/blog/posts"),
  createBlogPost: (data: { slug: string; title: string; authorName?: string }) =>
    request<BlogPostDto>("/blog/posts", { method: "POST", body: JSON.stringify(data) }),
  updateBlogPostBlocks: (postId: string, blocks: PageBlockDto[]) =>
    request<BlogPostDto>(`/blog/posts/${postId}/blocks`, { method: "PATCH", body: JSON.stringify({ blocks }) }),
  updateBlogPostMeta: (postId: string, data: { authorName?: string | null; tags?: string[] }) =>
    request<BlogPostDto>(`/blog/posts/${postId}/meta`, { method: "PATCH", body: JSON.stringify(data) }),
  setBlogPostStatus: (postId: string, status: "DRAFT" | "PUBLISHED") =>
    request<BlogPostDto>(`/blog/posts/${postId}/status`, { method: "PATCH", body: JSON.stringify({ status }) }),
  scheduleBlogPost: (postId: string, scheduledAt: string | null) =>
    request<BlogPostDto>(`/blog/posts/${postId}/schedule`, { method: "PATCH", body: JSON.stringify({ scheduledAt }) }),
  deleteBlogPost: (postId: string) => request<void>(`/blog/posts/${postId}`, { method: "DELETE" }),
  listLeadForms: () => request<LeadFormDto[]>("/lead-forms"),
  createLeadForm: (data: {
    name: string;
    objectType: string;
    fieldNames: string[];
    successMessage?: string;
    displayType?: LeadFormDisplayType;
    triggerConfig?: LeadFormTriggerConfig;
    fieldRules?: FieldRule[];
  }) => request<LeadFormDto>("/lead-forms", { method: "POST", body: JSON.stringify(data) }),
  deleteLeadForm: (formId: string) => request<void>(`/lead-forms/${formId}`, { method: "DELETE" }),
  updateLeadFormDisplay: (formId: string, data: { displayType: LeadFormDisplayType; triggerConfig: LeadFormTriggerConfig | null }) =>
    request<LeadFormDto>(`/lead-forms/${formId}/display`, { method: "PATCH", body: JSON.stringify(data) }),
  updateLeadFormFieldRules: (formId: string, fieldRules: FieldRule[] | null) =>
    request<LeadFormDto>(`/lead-forms/${formId}/field-rules`, { method: "PATCH", body: JSON.stringify({ fieldRules }) }),
  getFormAnalytics: (formId: string) => request<FormAnalyticsDto>(`/lead-forms/${formId}/analytics`),
  listCtas: () => request<CtaDto[]>("/ctas"),
  createCta: (data: { name: string; buttonText: string; targetUrl: string }) =>
    request<CtaDto>("/ctas", { method: "POST", body: JSON.stringify(data) }),
  deleteCta: (ctaId: string) => request<void>(`/ctas/${ctaId}`, { method: "DELETE" }),
  getCtaAnalytics: (ctaId: string) => request<CtaAnalyticsDto>(`/ctas/${ctaId}/analytics`),
  listBookingPages: () => request<BookingPageDto[]>("/booking-pages"),
  createBookingPage: (data: {
    name: string;
    durationMinutes?: number;
    hostTimezone?: string;
    rotationUserIds?: string[];
    bufferBeforeMinutes?: number;
    bufferAfterMinutes?: number;
    minimumNoticeHours?: number;
    isGroupMeeting?: boolean;
  }) => request<BookingPageDto>("/booking-pages", { method: "POST", body: JSON.stringify(data) }),
  updateBookingPageTimezone: (pageId: string, hostTimezone: string) =>
    request<void>(`/booking-pages/${pageId}/timezone`, { method: "PATCH", body: JSON.stringify({ hostTimezone }) }),
  updateBookingPageScheduling: (
    pageId: string,
    data: { bufferBeforeMinutes?: number; bufferAfterMinutes?: number; minimumNoticeHours?: number },
  ) => request<void>(`/booking-pages/${pageId}/scheduling`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteBookingPage: (pageId: string) => request<void>(`/booking-pages/${pageId}`, { method: "DELETE" }),
  listConversations: () => request<ConversationDto[]>("/conversations"),
  getInboundEmailAddress: () => request<{ url: string }>("/conversations/inbound-email-address"),
  listConversationMessages: (conversationId: string, after?: string) =>
    request<ConversationMessageDto[]>(`/conversations/${conversationId}/messages${after ? `?after=${encodeURIComponent(after)}` : ""}`),
  sendConversationMessage: (conversationId: string, body: string) =>
    request<ConversationMessageDto>(`/conversations/${conversationId}/messages`, { method: "POST", body: JSON.stringify({ body }) }),
  updateConversation: (conversationId: string, data: { status?: "OPEN" | "CLOSED"; assignedToUserId?: string | null }) =>
    request<ConversationDto>(`/conversations/${conversationId}`, { method: "PATCH", body: JSON.stringify(data) }),
  getConversationRoutingRule: () => request<ConversationRoutingRuleDto | null>("/conversation-routing-rule"),
  setConversationRoutingRule: (data: {
    isActive: boolean;
    teamId?: string | null;
    userIds?: string[];
    strategy?: ConversationRoutingStrategy;
  }) => request<ConversationRoutingRuleDto>("/conversation-routing-rule", { method: "PUT", body: JSON.stringify(data) }),
  listChatflows: () => request<ChatflowDto[]>("/chatflows"),
  createChatflow: (name: string) => request<ChatflowDto>("/chatflows", { method: "POST", body: JSON.stringify({ name }) }),
  renameChatflow: (chatflowId: string, name: string) =>
    request<ChatflowDto>(`/chatflows/${chatflowId}`, { method: "PATCH", body: JSON.stringify({ name }) }),
  setChatflowActive: (chatflowId: string, isActive: boolean) =>
    request<ChatflowDto>(`/chatflows/${chatflowId}/active`, { method: "PATCH", body: JSON.stringify({ isActive }) }),
  setChatflowStartNode: (chatflowId: string, nodeId: string) =>
    request<ChatflowDto>(`/chatflows/${chatflowId}/start-node`, { method: "PATCH", body: JSON.stringify({ nodeId }) }),
  addChatflowNode: (chatflowId: string, body: string) =>
    request<ChatflowNodeDto>(`/chatflows/${chatflowId}/nodes`, { method: "POST", body: JSON.stringify({ body }) }),
  updateChatflowNode: (nodeId: string, body: string) =>
    request<ChatflowNodeDto>(`/chatflows/nodes/${nodeId}`, { method: "PATCH", body: JSON.stringify({ body }) }),
  deleteChatflowNode: (nodeId: string) => request<void>(`/chatflows/nodes/${nodeId}`, { method: "DELETE" }),
  addChatflowOption: (nodeId: string, data: { label: string; nextNodeId?: string | null }) =>
    request<ChatflowOptionDto>(`/chatflows/nodes/${nodeId}/options`, { method: "POST", body: JSON.stringify(data) }),
  updateChatflowOption: (optionId: string, data: { label?: string; nextNodeId?: string | null }) =>
    request<ChatflowOptionDto>(`/chatflows/options/${optionId}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteChatflowOption: (optionId: string) => request<void>(`/chatflows/options/${optionId}`, { method: "DELETE" }),
  getQuote: (quoteId: string) => request<QuoteWithLineItemsDto>(`/quotes/${quoteId}`),
  addQuoteLineItem: (
    quoteId: string,
    data: {
      productName: string;
      quantity: number;
      unitPrice: number;
      productId?: string;
      discountType?: "percent" | "amount";
      discountValue?: number;
      taxRate?: number;
      isOptional?: boolean;
    },
  ) => request<CrmRecordDto>(`/quotes/${quoteId}/line-items`, { method: "POST", body: JSON.stringify(data) }),
  removeQuoteLineItem: (quoteId: string, lineItemId: string) =>
    request<void>(`/quotes/${quoteId}/line-items/${lineItemId}`, { method: "DELETE" }),
  requestQuoteApproval: (quoteId: string, approverUserId: string) =>
    request<CrmRecordDto>(`/quotes/${quoteId}/request-approval`, { method: "POST", body: JSON.stringify({ approverUserId }) }),
  approveQuote: (quoteId: string) => request<CrmRecordDto>(`/quotes/${quoteId}/approve`, { method: "POST" }),
  rejectQuote: (quoteId: string, note?: string) =>
    request<CrmRecordDto>(`/quotes/${quoteId}/reject`, { method: "POST", body: JSON.stringify({ note }) }),
  cloneQuote: (quoteId: string) => request<QuoteWithLineItemsDto>(`/quotes/${quoteId}/clone`, { method: "POST" }),
  downloadQuotePdf: (quoteId: string) => requestBlob(`/quotes/${quoteId}/pdf`),
  getMarketingEvent: (eventId: string) => request<EventWithRegistrationsDto>(`/marketing-events/${eventId}`),
  registerEventContact: (eventId: string, contactId: string) =>
    request<CrmRecordDto>(`/marketing-events/${eventId}/registrations`, { method: "POST", body: JSON.stringify({ contactId }) }),
  setRegistrationStatus: (registrationId: string, status: RegistrationStatus) =>
    request<CrmRecordDto>(`/marketing-events/registrations/${registrationId}`, { method: "PATCH", body: JSON.stringify({ status }) }),
  listDealSplits: (dealId: string) => request<CrmRecordDto[]>(`/deals/${dealId}/splits`),
  addDealSplit: (dealId: string, data: { repUserId: string; percent: number }) =>
    request<CrmRecordDto>(`/deals/${dealId}/splits`, { method: "POST", body: JSON.stringify(data) }),
  updateDealSplit: (dealId: string, splitId: string, data: { percent: number }) =>
    request<CrmRecordDto>(`/deals/${dealId}/splits/${splitId}`, { method: "PATCH", body: JSON.stringify(data) }),
  removeDealSplit: (dealId: string, splitId: string) =>
    request<void>(`/deals/${dealId}/splits/${splitId}`, { method: "DELETE" }),
  recalculateDealSplits: (dealId: string) =>
    request<CrmRecordDto[]>(`/deals/${dealId}/splits/recalculate`, { method: "POST" }),
  getDealSplitAttribution: () => request<DealSplitAttributionRowDto[]>("/reports/split-attribution"),
  getDealLineItems: (dealId: string) => request<CrmRecordDto[]>(`/deals/${dealId}/line-items`),
  addDealLineItem: (
    dealId: string,
    data: {
      productName: string;
      quantity: number;
      unitPrice: number;
      productId?: string;
      discountType?: "percent" | "amount";
      discountValue?: number;
      taxRate?: number;
    },
  ) => request<CrmRecordDto>(`/deals/${dealId}/line-items`, { method: "POST", body: JSON.stringify(data) }),
  removeDealLineItem: (dealId: string, lineItemId: string) =>
    request<void>(`/deals/${dealId}/line-items/${lineItemId}`, { method: "DELETE" }),
  listPriceBookEntries: (priceBookId: string) =>
    request<(CrmRecordDto & { productName: string })[]>(`/price-books/${priceBookId}/entries`),
  upsertPriceBookEntry: (priceBookId: string, data: { productId: string; unitPrice: number }) =>
    request<CrmRecordDto>(`/price-books/${priceBookId}/entries`, { method: "POST", body: JSON.stringify(data) }),
  removePriceBookEntry: (priceBookId: string, entryId: string) =>
    request<void>(`/price-books/${priceBookId}/entries/${entryId}`, { method: "DELETE" }),
  setDefaultPriceBook: (priceBookId: string) => request<void>(`/price-books/${priceBookId}/set-default`, { method: "POST" }),
  globalSearch: (q: string) =>
    request<{ objectType: string; objectLabel: string; records: { id: string; label: string }[] }[]>(
      `/search?q=${encodeURIComponent(q)}`,
    ),
  getBaseCurrency: () => request<{ code: string }>("/currencies/base"),
  setBaseCurrency: (currencyId: string) => request<void>(`/currencies/${currencyId}/set-base`, { method: "POST" }),
  listGoals: (opts?: { mine?: boolean }) => request<GoalDto[]>(`/goals${opts?.mine ? "?mine=true" : ""}`),
  listScoringRules: (objectType: string) => request<ScoringRuleDto[]>(`/object-types/${objectType}/scoring-rules`),
  createScoringRule: (objectType: string, data: { propertyName: string; operator: ListOperator; value?: string; points: number }) =>
    request<ScoringRuleDto>(`/object-types/${objectType}/scoring-rules`, { method: "POST", body: JSON.stringify(data) }),
  deleteScoringRule: (ruleId: string) => request<void>(`/scoring-rules/${ruleId}`, { method: "DELETE" }),
  listSlaRules: (objectType: string) => request<SlaRuleDto[]>(`/object-types/${objectType}/sla-rules`),
  createSlaRule: (
    objectType: string,
    data: {
      name: string;
      conditionProperty: string;
      conditionOperator: ListOperator;
      conditionValue?: string;
      thresholdHours: number;
      actionProperty: string;
      actionValue: string;
    },
  ) => request<SlaRuleDto>(`/object-types/${objectType}/sla-rules`, { method: "POST", body: JSON.stringify(data) }),
  setSlaRuleActive: (ruleId: string, isActive: boolean) =>
    request<SlaRuleDto>(`/sla-rules/${ruleId}`, { method: "PATCH", body: JSON.stringify({ isActive }) }),
  deleteSlaRule: (ruleId: string) => request<void>(`/sla-rules/${ruleId}`, { method: "DELETE" }),
  getSlaStatus: (objectType: string, recordId: string) =>
    request<SlaStatusDto[]>(`/records/${objectType}/${recordId}/sla-status`),
  getCampaignAssets: (objectType: string, recordId: string) =>
    request<CampaignAssetDto[]>(`/records/${objectType}/${recordId}/campaign-assets`),
  attachCampaignAsset: (objectType: string, recordId: string, data: { assetType: CampaignAssetType; assetId: string }) =>
    request<void>(`/records/${objectType}/${recordId}/campaign-assets`, { method: "POST", body: JSON.stringify(data) }),
  detachCampaignAsset: (objectType: string, recordId: string, assetType: CampaignAssetType, assetId: string) =>
    request<void>(`/records/${objectType}/${recordId}/campaign-assets/${assetType}/${assetId}`, { method: "DELETE" }),
  listAttachableCampaignAssets: (assetType: CampaignAssetType) =>
    request<AttachableAssetDto[]>(`/campaign-assets/available?assetType=${assetType}`),
  listTicketAssignmentRules: () => request<TicketAssignmentRuleDto[]>("/ticket-assignment-rules"),
  createTicketAssignmentRule: (data: {
    name: string;
    order: number;
    conditionProperty: string;
    conditionOperator: ListOperator;
    conditionValue?: string;
    assigneeUserIds: string[];
  }) => request<TicketAssignmentRuleDto>("/ticket-assignment-rules", { method: "POST", body: JSON.stringify(data) }),
  setTicketAssignmentRuleActive: (ruleId: string, isActive: boolean) =>
    request<TicketAssignmentRuleDto>(`/ticket-assignment-rules/${ruleId}/active`, { method: "PATCH", body: JSON.stringify({ isActive }) }),
  deleteTicketAssignmentRule: (ruleId: string) => request<void>(`/ticket-assignment-rules/${ruleId}`, { method: "DELETE" }),
  listMyOpenTickets: () => request<CrmRecordDto[]>("/help-desk/my-tickets"),
  getStaffTicketDetail: (ticketId: string) => request<TicketDetailDto>(`/help-desk/tickets/${ticketId}`),
  createStaffTicket: (data: { subject: string; description?: string; priority?: string }) =>
    request<CrmRecordDto>("/help-desk/tickets", { method: "POST", body: JSON.stringify(data) }),
  addStaffTicketReply: (ticketId: string, body: string) =>
    request<CrmRecordDto>(`/help-desk/tickets/${ticketId}/reply`, { method: "POST", body: JSON.stringify({ body }) }),
  setTicketStatus: (ticketId: string, status: "open" | "pending" | "closed") =>
    request<CrmRecordDto>(`/help-desk/tickets/${ticketId}/status`, { method: "PATCH", body: JSON.stringify({ status }) }),
  setTicketOwner: (ticketId: string, ownerId: string) =>
    request<CrmRecordDto>(`/help-desk/tickets/${ticketId}/owner`, { method: "PATCH", body: JSON.stringify({ ownerId }) }),
  listSurveys: () => request<SurveyDto[]>("/surveys"),
  createSurvey: (name: string) => request<SurveyDto>("/surveys", { method: "POST", body: JSON.stringify({ name }) }),
  setSurveyQuestions: (surveyId: string, questions: SurveyQuestionDto[]) =>
    request<SurveyDto>(`/surveys/${surveyId}/questions`, { method: "PATCH", body: JSON.stringify({ questions }) }),
  deleteSurvey: (surveyId: string) => request<void>(`/surveys/${surveyId}`, { method: "DELETE" }),
  getSurveyResults: (surveyId: string) => request<SurveyResultsDto>(`/surveys/${surveyId}/results`),
  getLeadScores: (objectType: string) => request<LeadScoreDto[]>(`/object-types/${objectType}/lead-scores`),
  listEmailBlasts: () => request<EmailBlastDto[]>("/email-blasts"),
  createEmailBlast: (data: {
    listId: string;
    name: string;
    subject: string;
    body: string;
    subjectB?: string;
    testPercent?: number;
    winnerMetric?: "open_rate" | "click_rate";
    testDurationHours?: number;
    subscriptionTypeId?: string;
    excludeListId?: string;
    sendTimeOptimized?: boolean;
  }) => request<EmailBlastDto>("/email-blasts", { method: "POST", body: JSON.stringify(data) }),
  sendEmailBlast: (blastId: string) => request<EmailBlastDto>(`/email-blasts/${blastId}/send`, { method: "POST" }),
  finalizeEmailBlastTest: (blastId: string) =>
    request<EmailBlastDto>(`/email-blasts/${blastId}/finalize-test`, { method: "POST" }),
  getEmailBlastVariantStats: (blastId: string) =>
    request<EmailBlastVariantStatsDto[]>(`/email-blasts/${blastId}/variant-stats`),
  deleteEmailBlast: (blastId: string) => request<void>(`/email-blasts/${blastId}`, { method: "DELETE" }),
  listSubscriptionTypes: () => request<SubscriptionTypeDto[]>("/subscription-types"),
  createSubscriptionType: (name: string) =>
    request<SubscriptionTypeDto>("/subscription-types", { method: "POST", body: JSON.stringify({ name }) }),
  deleteSubscriptionType: (id: string) => request<void>(`/subscription-types/${id}`, { method: "DELETE" }),
  listLists: () => request<ListDto[]>("/lists"),
  createList: (data: {
    objectTypeName: string;
    name: string;
    type: "STATIC" | "DYNAMIC";
    filterConfig?: ListFilterConfig;
    columns?: string[];
  }) => request<ListDto>("/lists", { method: "POST", body: JSON.stringify(data) }),
  updateListColumns: (listId: string, columns: string[] | null) =>
    request<ListDto>(`/lists/${listId}/columns`, { method: "PATCH", body: JSON.stringify({ columns }) }),
  deleteList: (listId: string) => request<void>(`/lists/${listId}`, { method: "DELETE" }),
  getObjectListPreference: (objectTypeName: string) =>
    request<{ columns: string[] | null }>(`/object-list-preferences/${objectTypeName}`),
  setObjectListPreference: (objectTypeName: string, columns: string[]) =>
    request<{ columns: string[] }>(`/object-list-preferences/${objectTypeName}`, {
      method: "PUT",
      body: JSON.stringify({ columns }),
    }),
  getRecordSidebarPreference: (objectType: string) =>
    request<RecordSidebarPreferenceDto>(`/record-sidebar-preferences/${objectType}`),
  setRecordSidebarPreference: (objectType: string, data: { cardOrder: string[]; hiddenCards: string[] }) =>
    request<{ cardOrder: string[]; hiddenCards: string[] }>(`/record-sidebar-preferences/${objectType}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  getCompanyHierarchy: (companyId: string) => request<CompanyHierarchyDto>(`/records/company/${companyId}/hierarchy`),
  setCompanyParent: (companyId: string, parentCompanyId: string | null) =>
    request<void>(`/records/company/${companyId}/hierarchy/parent`, { method: "PUT", body: JSON.stringify({ parentCompanyId }) }),
  listCustomTables: () => request<CustomTableDto[]>("/custom-tables"),
  createCustomTable: (data: { label: string; columns: CustomTableColumn[] }) =>
    request<CustomTableDto>("/custom-tables", { method: "POST", body: JSON.stringify(data) }),
  deleteCustomTable: (tableId: string) => request<void>(`/custom-tables/${tableId}`, { method: "DELETE" }),
  listCustomTableRows: (tableId: string) => request<CustomTableRowDto[]>(`/custom-tables/${tableId}/rows`),
  addCustomTableRow: (tableId: string, data: Record<string, unknown>) =>
    request<CustomTableRowDto>(`/custom-tables/${tableId}/rows`, { method: "POST", body: JSON.stringify({ data }) }),
  updateCustomTableRow: (tableId: string, rowId: string, data: Record<string, unknown>) =>
    request<CustomTableRowDto>(`/custom-tables/${tableId}/rows/${rowId}`, { method: "PATCH", body: JSON.stringify({ data }) }),
  deleteCustomTableRow: (tableId: string, rowId: string) =>
    request<void>(`/custom-tables/${tableId}/rows/${rowId}`, { method: "DELETE" }),
  getListRecords: (listId: string) => request<CrmRecordDto[]>(`/lists/${listId}/records`),
  addToList: (listId: string, recordId: string) => request<void>(`/lists/${listId}/members/${recordId}`, { method: "POST" }),
  removeFromList: (listId: string, recordId: string) =>
    request<void>(`/lists/${listId}/members/${recordId}`, { method: "DELETE" }),
  listPages: () => request<LandingPageDto[]>("/pages"),
  createPage: (slug: string, title: string, goal?: PageGoal) =>
    request<LandingPageDto>("/pages", { method: "POST", body: JSON.stringify({ slug, title, goal }) }),
  updatePageBlocks: (pageId: string, blocks: PageBlockDto[]) =>
    request<LandingPageDto>(`/pages/${pageId}/blocks`, { method: "PATCH", body: JSON.stringify({ blocks }) }),
  setPageStatus: (pageId: string, status: "DRAFT" | "PUBLISHED") =>
    request<LandingPageDto>(`/pages/${pageId}/status`, { method: "PATCH", body: JSON.stringify({ status }) }),
  schedulePage: (pageId: string, scheduledAt: string | null) =>
    request<LandingPageDto>(`/pages/${pageId}/schedule`, { method: "PATCH", body: JSON.stringify({ scheduledAt }) }),
  getPageAnalytics: (pageId: string) => request<PageAnalyticsDto>(`/pages/${pageId}/analytics`),
  updatePageMeta: (pageId: string, metaDescription: string | null) =>
    request<LandingPageDto>(`/pages/${pageId}/meta`, { method: "PATCH", body: JSON.stringify({ metaDescription }) }),
  updatePageTheme: (pageId: string, theme: PageTheme) =>
    request<LandingPageDto>(`/pages/${pageId}/theme`, { method: "PATCH", body: JSON.stringify({ theme }) }),
  setPageCustomTheme: (pageId: string, customThemeId: string | null) =>
    request<LandingPageDto>(`/pages/${pageId}/custom-theme`, { method: "PATCH", body: JSON.stringify({ customThemeId }) }),
  previewPage: (pageId: string, blocks: PageBlockDto[], theme: PageTheme, metaDescription: string | null, customThemeId?: string | null) =>
    request<{ html: string }>(`/pages/${pageId}/preview`, {
      method: "POST",
      body: JSON.stringify({ blocks, theme, metaDescription, customThemeId }),
    }),
  listAbTests: () => request<AbTestDto[]>("/ab-tests"),
  createAbTest: (data: {
    slug: string;
    name: string;
    variantAPageId: string;
    variantBPageId: string;
    trafficSplitPercentA?: number;
    ctaText: string;
    ctaUrl: string;
  }) => request<AbTestDto>("/ab-tests", { method: "POST", body: JSON.stringify(data) }),
  getAbTestResults: (testId: string) => request<AbTestResultsDto>(`/ab-tests/${testId}/results`),
  setAbTestActive: (testId: string, isActive: boolean) =>
    request<AbTestDto>(`/ab-tests/${testId}`, { method: "PATCH", body: JSON.stringify({ isActive }) }),
  deleteAbTest: (testId: string) => request<void>(`/ab-tests/${testId}`, { method: "DELETE" }),
  listKbArticles: () => request<KnowledgeBaseArticleDto[]>("/kb-articles"),
  createKbArticle: (slug: string, title: string) =>
    request<KnowledgeBaseArticleDto>("/kb-articles", { method: "POST", body: JSON.stringify({ slug, title }) }),
  updateKbArticle: (articleId: string, data: { title?: string; body?: string }) =>
    request<KnowledgeBaseArticleDto>(`/kb-articles/${articleId}`, { method: "PATCH", body: JSON.stringify(data) }),
  setKbArticleStatus: (articleId: string, status: "DRAFT" | "PUBLISHED") =>
    request<KnowledgeBaseArticleDto>(`/kb-articles/${articleId}/status`, { method: "PATCH", body: JSON.stringify({ status }) }),
  getCalendarAuthUrl: () => request<{ url: string }>("/integrations/google-calendar/connect"),
  getCalendarStatus: () => request<CalendarStatusDto>("/integrations/google-calendar/status"),
  disconnectCalendar: () => request<{ ok: true }>("/integrations/google-calendar", { method: "DELETE" }),
  listAdConnections: () => request<AdConnectionDto[]>("/integrations/ads/connections"),
  getAdAuthUrl: (platform: AdPlatform) => request<{ url: string }>(`/integrations/ads/${platform}/connect`),
  disconnectAdAccount: (platform: AdPlatform) => request<void>(`/integrations/ads/${platform}`, { method: "DELETE" }),
  getSlackStatus: () => request<{ connected: boolean }>("/integrations/slack"),
  setSlackWebhookUrl: (webhookUrl: string) =>
    request<{ connected: true }>("/integrations/slack", { method: "PUT", body: JSON.stringify({ webhookUrl }) }),
  disconnectSlack: () => request<{ ok: true }>("/integrations/slack", { method: "DELETE" }),
  sendSlackTestMessage: () => request<void>("/integrations/slack/test", { method: "POST" }),
  listSocialConnections: () => request<SocialConnectionDto[]>("/integrations/social/connections"),
  getSocialAuthUrl: (platform: SocialPlatform) => request<{ url: string }>(`/integrations/social/${platform}/connect`),
  disconnectSocialAccount: (platform: SocialPlatform) => request<void>(`/integrations/social/${platform}`, { method: "DELETE" }),
  getQuickBooksStatus: () => request<QuickBooksStatusDto>("/integrations/quickbooks/status"),
  getQuickBooksAuthUrl: () => request<{ url: string }>("/integrations/quickbooks/connect"),
  disconnectQuickBooks: () => request<{ ok: true }>("/integrations/quickbooks", { method: "DELETE" }),
  syncQuoteToQuickBooks: (quoteId: string) =>
    request<void>("/integrations/quickbooks/sync", { method: "POST", body: JSON.stringify({ quoteId }) }),
  listSocialPosts: () => request<SocialPostDto[]>("/social-posts"),
  createSocialPost: (platform: SocialPlatform, content: string) =>
    request<SocialPostDto>("/social-posts", { method: "POST", body: JSON.stringify({ platform, content }) }),
  scheduleSocialPost: (postId: string, scheduledAt: string) =>
    request<SocialPostDto>(`/social-posts/${postId}/schedule`, { method: "PATCH", body: JSON.stringify({ scheduledAt }) }),
  deleteSocialPost: (postId: string) => request<void>(`/social-posts/${postId}`, { method: "DELETE" }),
  getTwilioConnection: () => request<TwilioConnectionDto>("/calling/connection"),
  connectTwilio: () => request<{ fromNumber: string }>("/calling/connect", { method: "POST" }),
  disconnectTwilio: () => request<void>("/calling/connect", { method: "DELETE" }),
  placeCall: (toNumber: string, recordId?: string) =>
    request<CallActivityDto>("/calling/calls", { method: "POST", body: JSON.stringify({ toNumber, recordId }) }),
  listCallActivities: (recordId?: string) =>
    request<CallActivityDto[]>(`/calling/calls${recordId ? `?recordId=${recordId}` : ""}`),
  setCallOutcome: (callId: string, outcome: CallOutcome | null) =>
    request<CallActivityDto>(`/calling/calls/${callId}/outcome`, { method: "PATCH", body: JSON.stringify({ outcome }) }),
  getCallRecording: (callId: string) => requestBlob(`/calling/calls/${callId}/recording`),
  getCallAnalytics: () => request<CallAnalyticsDto>("/calling/analytics"),
  getMyCallingNumber: () => request<{ callForwardingNumber: string | null }>("/calling/my-number"),
  setMyCallingNumber: (callForwardingNumber: string | null) =>
    request<{ callForwardingNumber: string | null }>("/calling/my-number", {
      method: "PATCH",
      body: JSON.stringify({ callForwardingNumber }),
    }),
  listCalendarEvents: () => request<CalendarEventDto[]>("/integrations/google-calendar/events"),
  createCalendarEvent: (data: { summary: string; description?: string; startISO: string; endISO: string }) =>
    request<CalendarEventDto>("/integrations/google-calendar/events", { method: "POST", body: JSON.stringify(data) }),
  getMe: () => request<MeDto>("/auth/me"),
  getRecord: (objectType: string, id: string) => request<CrmRecordDto>(`/records/${objectType}/${id}`),
  updateRecord: (objectType: string, id: string, properties: Record<string, unknown>, visibleTeamId?: string | null) =>
    request<CrmRecordDto>(`/records/${objectType}/${id}`, {
      method: "PATCH",
      body: JSON.stringify(visibleTeamId === undefined ? { properties } : { properties, visibleTeamId }),
    }),
  deleteRecord: (objectType: string, id: string) => request<void>(`/records/${objectType}/${id}`, { method: "DELETE" }),
  // Recycle bin (added 2026-12-12) - see "Recycle bin / restore deleted
  // records" in docs/ARCHITECTURE.md.
  listDeletedRecords: (objectType: string, opts?: { take?: number; skip?: number }) => {
    const params = new URLSearchParams();
    if (opts?.take) params.set("take", String(opts.take));
    if (opts?.skip) params.set("skip", String(opts.skip));
    const qs = params.toString();
    return request<CrmRecordDto[]>(`/records/${objectType}/deleted${qs ? `?${qs}` : ""}`);
  },
  restoreRecord: (objectType: string, id: string) => request<CrmRecordDto>(`/records/${objectType}/${id}/restore`, { method: "POST" }),
  purgeRecord: (objectType: string, id: string) => request<void>(`/records/${objectType}/${id}/purge`, { method: "DELETE" }),
  // The object list's checkbox-select bulk action bar. One record-id batch,
  // one action - see BulkActionBody in recordsRoutes.ts for why this is a
  // single discriminated-union endpoint rather than one route per action.
  bulkRecordAction: (objectType: string, input: BulkActionInput) =>
    request<BulkActionResultDto>(`/records/${objectType}/bulk`, { method: "POST", body: JSON.stringify(input) }),
  listAssociations: (objectType: string, recordId: string) =>
    request<AssociationDto[]>(`/records/${objectType}/${recordId}/associations`),
  getRecordTimeline: (objectType: string, recordId: string) =>
    request<TimelineEntryDto[]>(`/records/${objectType}/${recordId}/timeline`),
  // Bulk version for views with many cards at once (e.g. the Pipeline
  // Board's staleness badge) - see "Deal-rot staleness badge" in
  // docs/ARCHITECTURE.md. Values are ISO strings or null (no activity yet).
  getLastActivityTimestamps: (recordIds: string[]) =>
    request<Record<string, string | null>>("/records/last-activity", { method: "POST", body: JSON.stringify({ recordIds }) }),
  // Response shape varies by input.type (a Note, a CallActivity, or a new
  // CrmRecordDto for task/meeting) - callers mostly only need to know it
  // succeeded, then refresh the timeline/associations they already have
  // loaded. `calendarSync` is only ever present on a "meeting" response.
  logEngagement: (objectType: string, recordId: string, input: EngagementInput) =>
    request<{ calendarSync?: CalendarSyncResult }>(`/records/${objectType}/${recordId}/engagements`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  listSms: (objectType: string, recordId: string) => request<SmsMessageDto[]>(`/records/${objectType}/${recordId}/sms`),
  sendSms: (objectType: string, recordId: string, input: { toNumber: string; body: string }) =>
    request<SmsMessageDto>(`/records/${objectType}/${recordId}/sms`, { method: "POST", body: JSON.stringify(input) }),
  sendRecordEmail: (objectType: string, recordId: string, input: { toAddress: string; subject: string; body: string }) =>
    request<{ ok: true }>(`/records/${objectType}/${recordId}/emails`, { method: "POST", body: JSON.stringify(input) }),
  getPropertyHistory: (objectType: string, recordId: string, propertyName: string) =>
    request<PropertyHistoryDto>(`/records/${objectType}/${recordId}/property-history/${propertyName}`),
  getTrackingSnippet: () => request<TrackingSnippetDto>("/tracking/snippet"),
  createAssociation: (data: {
    fromRecordId: string;
    toRecordId: string;
    fromObjectType: string;
    toObjectType: string;
    label: string;
  }) => request<AssociationDto>("/associations", { method: "POST", body: JSON.stringify(data) }),
  setAssociationPrimary: (associationId: string, isPrimary: boolean) =>
    request<AssociationDto>(`/associations/${associationId}/primary`, { method: "PATCH", body: JSON.stringify({ isPrimary }) }),
  listAssociationDefinitions: (params?: { fromObjectType?: string; toObjectType?: string }) => {
    const query = new URLSearchParams();
    if (params?.fromObjectType) query.set("fromObjectType", params.fromObjectType);
    if (params?.toObjectType) query.set("toObjectType", params.toObjectType);
    const qs = query.toString();
    return request<AssociationDefinitionDto[]>(`/association-definitions${qs ? `?${qs}` : ""}`);
  },
  createAssociationDefinition: (data: { fromObjectType: string; toObjectType: string; label: string; cardinality?: AssociationCardinality }) =>
    request<AssociationDefinitionDto>("/association-definitions", { method: "POST", body: JSON.stringify(data) }),
  deleteAssociationDefinition: (definitionId: string) =>
    request<void>(`/association-definitions/${definitionId}`, { method: "DELETE" }),
  createObjectType: (data: { name: string; label: string; pluralLabel: string }) =>
    request<ObjectTypeDto>("/object-types", { method: "POST", body: JSON.stringify(data) }),
  createProperty: (
    objectTypeName: string,
    data: {
      name: string;
      label: string;
      fieldType: string;
      isUnique?: boolean;
      isRequired?: boolean;
      options?: unknown;
      group?: string | null;
      isPinned?: boolean;
    },
  ) =>
    request<PropertyDefinitionDto>(`/object-types/${objectTypeName}/properties`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateProperty: (
    objectTypeName: string,
    propertyName: string,
    data: { label?: string; group?: string | null; isPinned?: boolean },
  ) =>
    request<PropertyDefinitionDto>(`/object-types/${objectTypeName}/properties/${propertyName}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),
  listWorkflows: () => request<WorkflowDto[]>("/workflows"),
  getWorkflow: (workflowId: string) => request<WorkflowDto>(`/workflows/${workflowId}`),
  createWorkflow: (data: { name: string; triggerObjectType: string; triggerEvent: string; triggerConfig?: unknown }) =>
    request<WorkflowDto>("/workflows", { method: "POST", body: JSON.stringify(data) }),
  renameWorkflow: (workflowId: string, name: string) =>
    request<WorkflowDto>(`/workflows/${workflowId}`, { method: "PATCH", body: JSON.stringify({ name }) }),
  addWorkflowAction: (
    workflowId: string,
    data: { actionType: string; config: unknown; scopeConfig: ScopeConfigDto; condition?: ListFilterCondition; branchArmId?: string },
  ) => request<WorkflowActionDto>(`/workflows/${workflowId}/actions`, { method: "POST", body: JSON.stringify(data) }),
  updateWorkflowAction: (
    workflowId: string,
    actionId: string,
    data: { actionType: string; config: unknown; scopeConfig: ScopeConfigDto; condition?: ListFilterCondition; branchArmId?: string },
  ) => request<WorkflowActionDto>(`/workflows/${workflowId}/actions/${actionId}`, { method: "PATCH", body: JSON.stringify(data) }),
  reorderWorkflowActions: (workflowId: string, actionIds: string[]) =>
    request<WorkflowActionDto[]>(`/workflows/${workflowId}/actions/reorder`, { method: "PATCH", body: JSON.stringify({ actionIds }) }),
  removeWorkflowAction: (workflowId: string, actionId: string) =>
    request<void>(`/workflows/${workflowId}/actions/${actionId}`, { method: "DELETE" }),
  deleteWorkflow: (workflowId: string) => request<void>(`/workflows/${workflowId}`, { method: "DELETE" }),
  setWorkflowActive: (workflowId: string, isActive: boolean) =>
    request<WorkflowDto>(`/workflows/${workflowId}/active`, { method: "PATCH", body: JSON.stringify({ isActive }) }),
  setWorkflowGoal: (workflowId: string, goalCondition: ListFilterConfig | null) =>
    request<WorkflowDto>(`/workflows/${workflowId}/goal`, { method: "PATCH", body: JSON.stringify({ goalCondition }) }),
  setWorkflowReenrollment: (workflowId: string, allowReenrollment: boolean) =>
    request<WorkflowDto>(`/workflows/${workflowId}/reenrollment`, {
      method: "PATCH",
      body: JSON.stringify({ allowReenrollment }),
    }),
  listWorkflowRuns: (workflowId: string, params?: { limit?: number; offset?: number }) => {
    const query = new URLSearchParams();
    if (params?.limit !== undefined) query.set("limit", String(params.limit));
    if (params?.offset !== undefined) query.set("offset", String(params.offset));
    const qs = query.toString();
    return request<{ runs: WorkflowRunSummaryDto[]; total: number }>(`/workflows/${workflowId}/runs${qs ? `?${qs}` : ""}`);
  },
  getWorkflowRun: (workflowId: string, runId: string) => request<WorkflowRunDetailDto>(`/workflows/${workflowId}/runs/${runId}`),
  getWorkflowRunStats: (workflowId: string) => request<WorkflowRunStatsDto>(`/workflows/${workflowId}/stats`),
  listNotifications: (params?: { unreadOnly?: boolean; limit?: number }) => {
    const query = new URLSearchParams();
    if (params?.unreadOnly) query.set("unreadOnly", "true");
    if (params?.limit !== undefined) query.set("limit", String(params.limit));
    const qs = query.toString();
    return request<NotificationDto[]>(`/notifications${qs ? `?${qs}` : ""}`);
  },
  getUnreadNotificationCount: () => request<{ count: number }>("/notifications/unread-count"),
  markNotificationRead: (notificationId: string) => request<void>(`/notifications/${notificationId}/read`, { method: "PATCH" }),
  markAllNotificationsRead: () => request<void>("/notifications/read-all", { method: "PATCH" }),
  listSequences: () => request<EmailSequenceDto[]>("/sequences"),
  createSequence: (data: { name: string; objectType: string }) =>
    request<EmailSequenceDto>("/sequences", { method: "POST", body: JSON.stringify(data) }),
  addSequenceStep: (sequenceId: string, data: AddSequenceStepInput) =>
    request<EmailSequenceStepDto>(`/sequences/${sequenceId}/steps`, { method: "POST", body: JSON.stringify(data) }),
  removeSequenceStep: (sequenceId: string, stepId: string) =>
    request<void>(`/sequences/${sequenceId}/steps/${stepId}`, { method: "DELETE" }),
  setSequenceStepBranch: (sequenceId: string, stepId: string, branch: SequenceStepBranchInput) =>
    request<EmailSequenceStepDto>(`/sequences/${sequenceId}/steps/${stepId}/branch`, {
      method: "PATCH",
      body: JSON.stringify({ branch }),
    }),
  setSequenceStepVariant: (sequenceId: string, stepId: string, variantB: SequenceStepVariantInput) =>
    request<EmailSequenceStepDto>(`/sequences/${sequenceId}/steps/${stepId}/variant`, {
      method: "PATCH",
      body: JSON.stringify({ variantB }),
    }),
  deleteSequence: (sequenceId: string) => request<void>(`/sequences/${sequenceId}`, { method: "DELETE" }),
  setSequenceActive: (sequenceId: string, isActive: boolean) =>
    request<EmailSequenceDto>(`/sequences/${sequenceId}/active`, { method: "PATCH", body: JSON.stringify({ isActive }) }),
  enrollInSequence: (sequenceId: string, recordId: string) =>
    request<{ id: string }>(`/sequences/${sequenceId}/enroll`, { method: "POST", body: JSON.stringify({ recordId }) }),
  getSequenceAnalytics: (sequenceId: string) => request<SequenceAnalyticsDto>(`/sequences/${sequenceId}/analytics`),
  listUsers: () => request<UserDto[]>("/users"),
  inviteUser: (data: { email: string; name: string; role: string }) =>
    request<{ ok: true; acceptUrl: string; emailSent: boolean }>("/users/invite", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateUserRole: (userId: string, role: string) =>
    request<UserDto>(`/users/${userId}`, { method: "PATCH", body: JSON.stringify({ role }) }),
  updateUserPermissionSet: (userId: string, permissionSetId: string | null) =>
    request<UserDto>(`/users/${userId}`, { method: "PATCH", body: JSON.stringify({ permissionSetId }) }),
  removeUser: (userId: string) => request<void>(`/users/${userId}`, { method: "DELETE" }),
  updateOwnProfile: (name: string, emailSignature?: string | null) =>
    request<UserDto>("/users/me", { method: "PATCH", body: JSON.stringify({ name, emailSignature }) }),
  changeOwnPassword: (currentPassword: string, newPassword: string) =>
    request<void>("/users/me/password", {
      method: "PATCH",
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  listPermissionSets: () => request<PermissionSetDto[]>("/permission-sets"),
  createPermissionSet: (data: { name: string; capabilities: Capability[] }) =>
    request<PermissionSetDto>("/permission-sets", { method: "POST", body: JSON.stringify(data) }),
  deletePermissionSet: (permissionSetId: string) =>
    request<void>(`/permission-sets/${permissionSetId}`, { method: "DELETE" }),
  getObjectPermissions: (permissionSetId: string) =>
    request<ObjectPermissionDto[]>(`/permission-sets/${permissionSetId}/object-permissions`),
  setObjectPermissions: (permissionSetId: string, rules: ObjectPermissionRule[]) =>
    request<ObjectPermissionDto[]>(`/permission-sets/${permissionSetId}/object-permissions`, {
      method: "PUT",
      body: JSON.stringify({ rules }),
    }),
  getFieldPermissions: (permissionSetId: string) =>
    request<FieldPermissionDto[]>(`/permission-sets/${permissionSetId}/field-permissions`),
  setFieldPermissions: (permissionSetId: string, objectTypeName: string, rules: FieldPermissionRule[]) =>
    request<FieldPermissionDto[]>(`/permission-sets/${permissionSetId}/field-permissions`, {
      method: "PUT",
      body: JSON.stringify({ objectTypeName, rules }),
    }),
  listTeams: () => request<TeamDto[]>("/teams"),
  createTeam: (name: string) => request<TeamDto>("/teams", { method: "POST", body: JSON.stringify({ name }) }),
  deleteTeam: (teamId: string) => request<void>(`/teams/${teamId}`, { method: "DELETE" }),
  addTeamMember: (teamId: string, userId: string) =>
    request<void>(`/teams/${teamId}/members/${userId}`, { method: "POST" }),
  removeTeamMember: (teamId: string, userId: string) =>
    request<void>(`/teams/${teamId}/members/${userId}`, { method: "DELETE" }),
  acceptInvite: (data: { token: string; password: string }) =>
    request<{ token: string }>("/auth/accept-invite", { method: "POST", body: JSON.stringify(data) }),
  renameTenant: (name: string) => request<{ id: string; name: string; slug: string }>("/tenant", { method: "PATCH", body: JSON.stringify({ name }) }),
  getBillingStatus: () => request<BillingStatusDto>("/billing/status"),
  createCheckoutSession: () => request<{ url: string }>("/billing/checkout", { method: "POST" }),
  createPortalSession: () => request<{ url: string }>("/billing/portal", { method: "POST" }),
  listApiTokens: () => request<ApiTokenDto[]>("/api-tokens"),
  createApiToken: (data: { name: string; scopes: ApiScope[] }) =>
    request<CreatedApiTokenDto>("/api-tokens", { method: "POST", body: JSON.stringify(data) }),
  revokeApiToken: (tokenId: string) => request<void>(`/api-tokens/${tokenId}`, { method: "DELETE" }),
  listWebhookSubscriptions: () => request<WebhookSubscriptionDto[]>("/webhook-subscriptions"),
  createWebhookSubscription: (data: { url: string; eventTypes: WebhookEventType[] }) =>
    request<CreatedWebhookSubscriptionDto>("/webhook-subscriptions", { method: "POST", body: JSON.stringify(data) }),
  setWebhookSubscriptionActive: (subscriptionId: string, isActive: boolean) =>
    request<WebhookSubscriptionDto>(`/webhook-subscriptions/${subscriptionId}`, {
      method: "PATCH",
      body: JSON.stringify({ isActive }),
    }),
  deleteWebhookSubscription: (subscriptionId: string) =>
    request<void>(`/webhook-subscriptions/${subscriptionId}`, { method: "DELETE" }),
  listWebhookDeliveries: (subscriptionId: string) =>
    request<WebhookDeliveryDto[]>(`/webhook-subscriptions/${subscriptionId}/deliveries`),
  listIncomingWebhooks: () => request<IncomingWebhookDto[]>("/inbound-webhooks"),
  createIncomingWebhook: (data: { objectTypeName: string; label: string }) =>
    request<CreatedIncomingWebhookDto>("/inbound-webhooks", { method: "POST", body: JSON.stringify(data) }),
  deleteIncomingWebhook: (endpointId: string) => request<void>(`/inbound-webhooks/${endpointId}`, { method: "DELETE" }),
  listTargetAccounts: () => request<TargetAccountSummaryDto[]>("/target-accounts"),
  getTargetAccountDetail: (companyId: string) => request<TargetAccountDetailDto>(`/target-accounts/${companyId}`),
};
