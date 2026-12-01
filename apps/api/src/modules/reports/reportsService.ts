import type { TenantDb } from "@nova/db";
import { getObjectTypeByName, listObjectTypes } from "../objectTypes/objectTypesService.js";
import type { RecordViewer } from "../records/recordsService.js";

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
      const amount = Number((deal.properties as Record<string, unknown>).amount);
      const bucket = byLabel.get(assoc.label) ?? { dealCount: 0, totalValue: 0 };
      bucket.dealCount += 1;
      if (!Number.isNaN(amount)) bucket.totalValue += amount;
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

  const deals = await db.crmRecord.findMany({ where: { tenantId: params.tenantId, objectTypeId: dealType.id, ...visibilityWhere } });

  const credit = new Map<string, { totalValue: number; dealCount: number }>();

  for (const deal of deals) {
    const amount = Number((deal.properties as Record<string, unknown>).amount);
    if (Number.isNaN(amount) || amount === 0) continue;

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
