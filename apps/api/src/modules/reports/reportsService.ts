import type { TenantDb } from "@nova/db";
import { getObjectTypeByName, listObjectTypes } from "../objectTypes/objectTypesService.js";
import type { RecordViewer } from "../records/recordsService.js";
import { convertToBase, listCurrencies } from "../currencies/currenciesService.js";

function visibilityWhereFor(viewer: RecordViewer) {
  return viewer.isAdminOrOwner ? {} : { OR: [{ visibleTeamId: null }, { visibleTeamId: { in: viewer.teamIds } }] };
}

/**
 * Per-object-type record counts, live-computed (same philosophy as rollups
 * and the pipeline report - no cached counters to drift out of sync). Not a
 * HubSpot-scale custom report builder; a starting dashboard covering what
 * every tenant wants on day one: how much data is in each object type, and
 * how fast it's growing.
 *
 * `viewer` (added 2026-11-30, closing a documented gap from the original
 * team-based visibility pass) excludes a restricted record from every
 * count the same way listRecords/getRecord already would for a direct
 * browse - an admin/owner still sees everything.
 */
export async function getOverview(db: TenantDb, tenantId: string, viewer: RecordViewer) {
  const objectTypes = await listObjectTypes(db, tenantId);
  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 3600_000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 3600_000);
  const visibilityWhere = visibilityWhereFor(viewer);

  const stats = [];
  for (const objectType of objectTypes) {
    const [total, createdLast7Days, createdLast30Days] = await Promise.all([
      db.crmRecord.count({ where: { tenantId, objectTypeId: objectType.id, ...visibilityWhere } }),
      db.crmRecord.count({ where: { tenantId, objectTypeId: objectType.id, createdAt: { gte: sevenDaysAgo }, ...visibilityWhere } }),
      db.crmRecord.count({ where: { tenantId, objectTypeId: objectType.id, createdAt: { gte: thirtyDaysAgo }, ...visibilityWhere } }),
    ]);
    stats.push({
      objectTypeName: objectType.name,
      label: objectType.label,
      total,
      createdLast7Days,
      createdLast30Days,
    });
  }
  return stats;
}

/**
 * Counts records of one object type grouped by the value of one property
 * (e.g. deals by stage_id, tickets by priority). Fetches and groups in JS,
 * same pattern as rollups/pipeline report - fine at CRM-dashboard scale,
 * not meant for millions of rows.
 */
export async function getPropertyBreakdown(
  db: TenantDb,
  params: { tenantId: string; objectTypeName: string; propertyName: string; viewer: RecordViewer },
) {
  const objectType = await getObjectTypeByName(db, params.tenantId, params.objectTypeName);

  const records = await db.crmRecord.findMany({
    where: { tenantId: params.tenantId, objectTypeId: objectType.id, ...visibilityWhereFor(params.viewer) },
    select: { properties: true },
  });

  const counts = new Map<string, number>();
  for (const record of records) {
    const raw = (record.properties as Record<string, unknown>)[params.propertyName];
    const key = raw === undefined || raw === null || raw === "" ? "(empty)" : String(raw);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return {
    objectTypeName: params.objectTypeName,
    propertyName: params.propertyName,
    total: records.length,
    breakdown: Array.from(counts.entries())
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count),
  };
}

/**
 * Which campaigns are actually associated with which deals, and what
 * those deals are worth - built entirely from data that already exists
 * (Campaign records, Associations, Deal.amount), no new write-side model.
 * Associations are undirected in practice (a campaign<->deal link can be
 * created from either side), so this checks both directions. Grouped by
 * the association's own `label` rather than assuming one fixed vocabulary
 * like "influenced" - labels are tenant-chosen free text (see
 * docs/ARCHITECTURE.md -> "Two concrete HubSpot gaps" on association
 * labels), so the report surfaces whatever is actually in use.
 */
export async function getCampaignAttribution(db: TenantDb, tenantId: string, viewer: RecordViewer) {
  const [campaignType, dealType] = await Promise.all([
    getObjectTypeByName(db, tenantId, "campaign"),
    getObjectTypeByName(db, tenantId, "deal"),
  ]);
  const visibilityWhere = visibilityWhereFor(viewer);
  const currencies = await listCurrencies(db, tenantId);

  const campaigns = await db.crmRecord.findMany({ where: { tenantId, objectTypeId: campaignType.id, ...visibilityWhere } });

  const results = [];
  for (const campaign of campaigns) {
    const associations = await db.association.findMany({
      where: {
        tenantId,
        OR: [
          { fromRecordId: campaign.id, toRecord: { objectTypeId: dealType.id, ...visibilityWhere } },
          { toRecordId: campaign.id, fromRecord: { objectTypeId: dealType.id, ...visibilityWhere } },
        ],
      },
      include: { fromRecord: true, toRecord: true },
    });

    const byLabel = new Map<string, { dealCount: number; totalValue: number }>();
    for (const assoc of associations) {
      const deal = assoc.fromRecordId === campaign.id ? assoc.toRecord : assoc.fromRecord;
      const dealProps = deal.properties as Record<string, unknown>;
      const amount = Number(dealProps.amount);
      const bucket = byLabel.get(assoc.label) ?? { dealCount: 0, totalValue: 0 };
      bucket.dealCount += 1;
      if (!Number.isNaN(amount)) bucket.totalValue += convertToBase(currencies, amount, dealProps.currency as string | undefined);
      byLabel.set(assoc.label, bucket);
    }

    const labelBreakdown = Array.from(byLabel.entries()).map(([label, stats]) => ({ label, ...stats }));
    results.push({
      campaignId: campaign.id,
      campaignName: campaign.primaryLabel ?? (campaign.properties as Record<string, unknown>).name ?? campaign.id,
      byLabel: labelBreakdown,
      totalDeals: labelBreakdown.reduce((sum, b) => sum + b.dealCount, 0),
      totalValue: labelBreakdown.reduce((sum, b) => sum + b.totalValue, 0),
    });
  }

  return results;
}

/**
 * Multi-touch attribution (added 2026-12-01) - getCampaignAttribution
 * above answers "which deals touched this campaign" (raw association
 * counts, any number of campaigns can each claim 100% of the same deal).
 * This instead SPLITS each deal's amount across the campaign(s) that
 * touched it, under one of three standard models:
 *  - first_touch: 100% to the earliest-associated campaign
 *  - last_touch: 100% to the latest-associated campaign
 *  - linear: split evenly across every distinct campaign touched
 * "Touch order" is the association row's own createdAt - the order deals
 * and campaigns were actually linked in this app, not a separate
 * timestamp. A deal with no amount, or no campaign association at all,
 * contributes nothing (excluded, not zero-valued noise).
 */
export async function getMultiTouchAttribution(
  db: TenantDb,
  params: { tenantId: string; viewer: RecordViewer; model: "first_touch" | "last_touch" | "linear" },
) {
  const [campaignType, dealType] = await Promise.all([
    getObjectTypeByName(db, params.tenantId, "campaign"),
    getObjectTypeByName(db, params.tenantId, "deal"),
  ]);
  const visibilityWhere = visibilityWhereFor(params.viewer);
  const currencies = await listCurrencies(db, params.tenantId);

  const deals = await db.crmRecord.findMany({ where: { tenantId: params.tenantId, objectTypeId: dealType.id, ...visibilityWhere } });

  const credit = new Map<string, { totalValue: number; dealCount: number }>();

  for (const deal of deals) {
    const dealProps = deal.properties as Record<string, unknown>;
    const rawAmount = Number(dealProps.amount);
    if (Number.isNaN(rawAmount) || rawAmount === 0) continue;
    const amount = convertToBase(currencies, rawAmount, dealProps.currency as string | undefined);

    const associations = await db.association.findMany({
      where: {
        tenantId: params.tenantId,
        OR: [
          { fromRecordId: deal.id, toRecord: { objectTypeId: campaignType.id, ...visibilityWhere } },
          { toRecordId: deal.id, fromRecord: { objectTypeId: campaignType.id, ...visibilityWhere } },
        ],
      },
      orderBy: { createdAt: "asc" },
      include: { fromRecord: true, toRecord: true },
    });
    if (associations.length === 0) continue;

    const touchOrder: string[] = [];
    const seen = new Set<string>();
    for (const assoc of associations) {
      const campaign = assoc.fromRecordId === deal.id ? assoc.toRecord : assoc.fromRecord;
      if (!seen.has(campaign.id)) {
        seen.add(campaign.id);
        touchOrder.push(campaign.id);
      }
    }

    const creditedCampaignIds =
      params.model === "first_touch" ? [touchOrder[0]] : params.model === "last_touch" ? [touchOrder[touchOrder.length - 1]] : touchOrder;

    const share = amount / creditedCampaignIds.length;
    for (const campaignId of creditedCampaignIds) {
      const bucket = credit.get(campaignId) ?? { totalValue: 0, dealCount: 0 };
      bucket.totalValue += share;
      bucket.dealCount += 1;
      credit.set(campaignId, bucket);
    }
  }

  const campaignIds = Array.from(credit.keys());
  const campaigns = await db.crmRecord.findMany({ where: { tenantId: params.tenantId, id: { in: campaignIds } } });
  const nameById = new Map(campaigns.map((c) => [c.id, c.primaryLabel ?? (c.properties as Record<string, unknown>).name ?? c.id]));

  return Array.from(credit.entries())
    .map(([campaignId, stats]) => ({ campaignId, campaignName: nameById.get(campaignId) ?? campaignId, model: params.model, ...stats }))
    .sort((a, b) => b.totalValue - a.totalValue);
}

/**
 * Deal splits (dealSplitsService.ts) credited by rep - sums each
 * `deal_split.amount` grouped by its `rep_user_id`, converted through the
 * owning deal's own `currency` property (a split has no currency of its
 * own - it's always already denominated in its deal's currency, see
 * dealSplitsService.ts). Same live-computed, grouped-in-JS posture as
 * getCampaignAttribution/getMultiTouchAttribution above.
 */
export async function getDealSplitAttribution(db: TenantDb, tenantId: string, viewer: RecordViewer) {
  const [dealType, splitType] = await Promise.all([
    getObjectTypeByName(db, tenantId, "deal"),
    getObjectTypeByName(db, tenantId, "deal_split"),
  ]);
  const visibilityWhere = visibilityWhereFor(viewer);
  const currencies = await listCurrencies(db, tenantId);

  const associations = await db.association.findMany({
    where: {
      tenantId,
      label: "split_of",
      OR: [
        { fromRecord: { objectTypeId: splitType.id }, toRecord: { objectTypeId: dealType.id, ...visibilityWhere } },
        { toRecord: { objectTypeId: splitType.id }, fromRecord: { objectTypeId: dealType.id, ...visibilityWhere } },
      ],
    },
    include: { fromRecord: true, toRecord: true },
  });

  const credit = new Map<string, { totalValue: number; dealCount: number }>();
  for (const assoc of associations) {
    const isFromSplit = assoc.fromRecord.objectTypeId === splitType.id;
    const split = isFromSplit ? assoc.fromRecord : assoc.toRecord;
    const deal = isFromSplit ? assoc.toRecord : assoc.fromRecord;
    const splitProps = split.properties as Record<string, unknown>;
    const dealProps = deal.properties as Record<string, unknown>;

    const repUserId = splitProps.rep_user_id;
    if (typeof repUserId !== "string" || !repUserId) continue;
    const amount = Number(splitProps.amount);
    if (!Number.isFinite(amount)) continue;

    const converted = convertToBase(currencies, amount, dealProps.currency as string | undefined);
    const bucket = credit.get(repUserId) ?? { totalValue: 0, dealCount: 0 };
    bucket.totalValue += converted;
    bucket.dealCount += 1;
    credit.set(repUserId, bucket);
  }

  const repIds = Array.from(credit.keys());
  const users = repIds.length > 0 ? await db.user.findMany({ where: { id: { in: repIds } }, select: { id: true, name: true } }) : [];
  const nameById = new Map(users.map((u) => [u.id, u.name]));

  return Array.from(credit.entries())
    .map(([repUserId, stats]) => ({ repUserId, repName: nameById.get(repUserId) ?? repUserId, ...stats }))
    .sort((a, b) => b.totalValue - a.totalValue);
}

const WEEK_MS = 7 * 24 * 3600_000;
const TWELVE_WEEKS_MS = 12 * WEEK_MS;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function pct(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : round1((numerator / denominator) * 100);
}

/** Buckets by epoch-week (not calendar Monday - which day a bucket starts
 * on doesn't matter, only that every row in the same 7-day span lands in
 * the same one), oldest first. 12 points, not 30 daily ones - see
 * getCommunicationsAnalytics's doc comment for why. */
function buildWeeklyTrend(dates: Date[]): { group: string; value: number }[] {
  const buckets = new Map<string, number>();
  for (const d of dates) {
    const weekIndex = Math.floor(d.getTime() / WEEK_MS);
    const key = new Date(weekIndex * WEEK_MS).toISOString().slice(0, 10);
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }
  return Array.from(buckets.entries())
    .map(([group, value]) => ({ group, value }))
    .sort((a, b) => a.group.localeCompare(b.group));
}

/**
 * Aggregate Email/Calls/SMS analytics (added 2026-12-05, see
 * docs/ARCHITECTURE.md -> "Communications analytics") - the same kind of
 * channel-level reporting HubSpot shows for email (open rate, click rate),
 * extended here to Calls and SMS too. Purpose-built rather than routed
 * through CustomReport's generic groupByProperty model above -
 * EmailSendLog/CallActivity/SmsMessage aren't CrmRecords, so that model has
 * no way to aggregate them. Live-computed on every call, no
 * caching/materialization - same philosophy as every other report in this
 * app (getOverview above, pagesService.ts's getPageAnalytics). Not
 * visibility-gated by team (no `viewer` param) - these are activity logs,
 * not CrmRecords, and nothing else that reads them
 * (trackingService.ts's getRecordTimeline) applies team visibility either.
 */
export async function getCommunicationsAnalytics(db: TenantDb, tenantId: string) {
  const trendSince = new Date(Date.now() - TWELVE_WEEKS_MS);

  const [emailRows, callRows, smsRows, currentOptOuts] = await Promise.all([
    db.emailSendLog.findMany({ where: { tenantId }, select: { status: true, openedAt: true, clickCount: true, createdAt: true } }),
    db.callActivity.findMany({ where: { tenantId }, select: { direction: true, status: true, durationSeconds: true, createdAt: true } }),
    db.smsMessage.findMany({ where: { tenantId }, select: { direction: true, status: true, createdAt: true } }),
    db.smsOptOut.count({ where: { tenantId, optedInAt: null } }),
  ]);

  const emailSent = emailRows.filter((r) => r.status === "sent");
  const emailFailed = emailRows.filter((r) => r.status === "failed" || r.status === "suppressed");
  const email = {
    attempted: emailRows.length,
    openRatePct: pct(emailSent.filter((r) => r.openedAt !== null).length, emailSent.length),
    clickRatePct: pct(emailSent.filter((r) => r.clickCount > 0).length, emailSent.length),
    failedRatePct: pct(emailFailed.length, emailRows.length),
    weeklyTrend: buildWeeklyTrend(emailSent.filter((r) => r.createdAt >= trendSince).map((r) => r.createdAt)),
  };

  const outboundCalls = callRows.filter((r) => r.direction === "OUTBOUND");
  const inboundCalls = callRows.filter((r) => r.direction === "INBOUND");
  const durations = callRows.map((r) => r.durationSeconds).filter((d): d is number => d !== null);
  const calls = {
    total: callRows.length,
    outboundCount: outboundCalls.length,
    inboundCount: inboundCalls.length,
    connectRatePct: pct(outboundCalls.filter((r) => r.status === "COMPLETED").length, outboundCalls.length),
    noAnswerRatePct: pct(outboundCalls.filter((r) => r.status === "NO_ANSWER").length, outboundCalls.length),
    avgDurationSeconds: durations.length > 0 ? Math.round(durations.reduce((sum, d) => sum + d, 0) / durations.length) : 0,
    weeklyTrend: buildWeeklyTrend(callRows.filter((r) => r.createdAt >= trendSince).map((r) => r.createdAt)),
  };

  const outboundSms = smsRows.filter((r) => r.direction === "OUTBOUND");
  const inboundSms = smsRows.filter((r) => r.direction === "INBOUND");
  const sms = {
    attempted: outboundSms.length,
    deliveredRatePct: pct(outboundSms.filter((r) => r.status === "DELIVERED").length, outboundSms.length),
    failedRatePct: pct(outboundSms.filter((r) => r.status === "FAILED" || r.status === "UNDELIVERED").length, outboundSms.length),
    totalReceived: inboundSms.length,
    currentOptOuts,
    weeklyTrend: buildWeeklyTrend(outboundSms.filter((r) => r.createdAt >= trendSince).map((r) => r.createdAt)),
  };

  return { email, calls, sms };
}

/** A sent-to address counts as "unhealthy" once it's in EmailSuppression
 * with one of these two reasons - see suppressionService.ts's
 * receiveEmailBounceEvent/BOUNCE_EVENT_REASONS and the manual-add route
 * (emailRoutes.ts) that can also set either value by hand. */
const BOUNCE_COMPLAINT_REASONS = ["bounced", "complained"];

function emailHealthStats(rows: { toAddress: string }[], reasonByEmail: Map<string, string>) {
  const addresses = new Set(rows.map((r) => r.toAddress));
  let bouncedCount = 0;
  let complainedCount = 0;
  for (const email of addresses) {
    const reason = reasonByEmail.get(email);
    if (reason === "bounced") bouncedCount += 1;
    else if (reason === "complained") complainedCount += 1;
  }
  return {
    recipientCount: addresses.size,
    bouncedCount,
    complainedCount,
    bounceRatePct: pct(bouncedCount, addresses.size),
    complaintRatePct: pct(complainedCount, addresses.size),
  };
}

/**
 * Bounce/complaint-rate health dashboard (added 2026-12-18, see
 * docs/ARCHITECTURE.md -> "Bounce/complaint-rate health dashboard") -
 * third Email/Blasts upgrade item, grounded in a real HubSpot Community
 * complaint: a tenant can't tell which list/blast is driving a high
 * bounce rate, since HubSpot only ever surfaces an account-wide
 * suspension risk, never a per-list/per-blast breakdown. "Unhealthy"
 * means a recipient this blast/list actually sent to (status "sent" on
 * EmailSendLog) is now in EmailSuppression with reason "bounced" or
 * "complained" - i.e. this reads the SAME suppression state the bounce
 * webhook/manual-add route write (see suppressionService.ts), not a
 * separate tracked metric, so a tenant who wires up a real ESP webhook
 * sees this dashboard update automatically with no further plumbing.
 * Per-blast rows depend on EmailSendLog.blastId being set, which
 * sendEmailBlast's immediate-send path only started doing alongside this
 * feature (see its own doc comment) - a blast sent before 2026-12-18
 * won't have attributed rows here, same "no backfill for history before
 * the field existed" posture as every other added-later attribution
 * field in this app.
 */
export async function getEmailHealthReport(db: TenantDb, tenantId: string) {
  const blasts = await db.emailBlast.findMany({
    where: { tenantId, status: { in: ["sent", "sending", "testing"] } },
    select: { id: true, name: true, listId: true, list: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
  });
  if (blasts.length === 0) return { blasts: [], byList: [] };

  const [sendRows, suppressions] = await Promise.all([
    db.emailSendLog.findMany({
      where: { tenantId, blastId: { in: blasts.map((b) => b.id) }, status: "sent" },
      select: { blastId: true, toAddress: true },
    }),
    db.emailSuppression.findMany({
      where: { tenantId, reason: { in: BOUNCE_COMPLAINT_REASONS } },
      select: { email: true, reason: true },
    }),
  ]);
  const reasonByEmail = new Map(suppressions.map((s) => [s.email, s.reason]));

  const rowsByBlastId = new Map<string, { toAddress: string }[]>();
  for (const row of sendRows) {
    if (!row.blastId) continue;
    const arr = rowsByBlastId.get(row.blastId) ?? [];
    arr.push(row);
    rowsByBlastId.set(row.blastId, arr);
  }

  const blastStats = blasts.map((blast) => ({
    blastId: blast.id,
    blastName: blast.name,
    listId: blast.listId,
    listName: blast.list.name,
    ...emailHealthStats(rowsByBlastId.get(blast.id) ?? [], reasonByEmail),
  }));

  const rowsByListId = new Map<string, { toAddress: string }[]>();
  const listNameById = new Map<string, string>();
  for (const blast of blasts) {
    listNameById.set(blast.listId, blast.list.name);
    const arr = rowsByListId.get(blast.listId) ?? [];
    arr.push(...(rowsByBlastId.get(blast.id) ?? []));
    rowsByListId.set(blast.listId, arr);
  }
  const byList = Array.from(rowsByListId.entries()).map(([listId, rows]) => ({
    listId,
    listName: listNameById.get(listId) ?? listId,
    ...emailHealthStats(rows, reasonByEmail),
  }));

  return { blasts: blastStats, byList };
}
