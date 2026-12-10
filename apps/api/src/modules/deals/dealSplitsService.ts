import type { TenantDb } from "@nova/db";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, deleteRecord, updateRecord, ValidationError } from "../records/recordsService.js";
import { createAssociation } from "../associations/associationsService.js";

const SPLIT_LABEL = "split_of";
const PERCENT_EPSILON = 0.001;

/**
 * Deal splits - crediting one deal's amount across multiple reps, each as
 * its own `deal_split` record (seedDefaults.ts) associated to the deal via
 * "split_of", same "a list needs its own object type + association, not a
 * list-valued property" reasoning as quote_line_item (quotesService.ts). A
 * split's `percent` is the value a rep actually set; `amount` is a
 * server-computed snapshot (percent/100 * deal.amount), never trusted from
 * the client - same "the server, never the client, resolves a derived
 * money value" posture as priceBooksService.ts's resolveEffectiveUnitPrice.
 *
 * `amount` is recalculated whenever a split is added/edited/removed, or on
 * demand via recalculateSplitAmounts - there is no live/calculated-property
 * concept that can reach across records (CALCULATION properties only read
 * their own record's properties, see calculatedProperties.ts), so a split's
 * stored `amount` can go stale if the deal's own `amount` is later edited
 * directly through the generic property form without anyone touching a
 * split afterward. The frontend's "Recalculate" action exists for exactly
 * that case.
 */

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function percentOf(record: { properties: unknown }): number {
  const value = Number((record.properties as Record<string, unknown>).percent);
  return Number.isFinite(value) ? value : 0;
}

async function getDeal(db: TenantDb, tenantId: string, dealId: string) {
  const dealType = await getObjectTypeByName(db, tenantId, "deal");
  return db.crmRecord.findFirstOrThrow({ where: { id: dealId, tenantId, objectTypeId: dealType.id } });
}

async function getSplitRecords(db: TenantDb, tenantId: string, dealId: string) {
  const associations = await db.association.findMany({
    where: { tenantId, label: SPLIT_LABEL, OR: [{ fromRecordId: dealId }, { toRecordId: dealId }] },
    include: { fromRecord: true, toRecord: true },
  });
  return associations.map((a) => (a.fromRecordId === dealId ? a.toRecord : a.fromRecord));
}

function assertPercentBudget(existingPercents: number[], newPercent: number, excludePercent = 0) {
  if (!Number.isFinite(newPercent) || newPercent <= 0 || newPercent > 100) {
    throw new ValidationError('"percent" must be greater than 0 and at most 100');
  }
  const allocated = existingPercents.reduce((sum, p) => sum + p, 0) - excludePercent;
  if (allocated + newPercent > 100 + PERCENT_EPSILON) {
    throw new ValidationError(`Splits can't exceed 100% of the deal (${round2(allocated)}% already allocated)`);
  }
}

export async function listSplits(db: TenantDb, tenantId: string, dealId: string) {
  return getSplitRecords(db, tenantId, dealId);
}

export async function recalculateSplitAmounts(db: TenantDb, params: { tenantId: string; dealId: string; actorId: string }) {
  const deal = await getDeal(db, params.tenantId, params.dealId);
  const dealAmount = Number((deal.properties as Record<string, unknown>).amount) || 0;
  const splits = await getSplitRecords(db, params.tenantId, params.dealId);

  for (const split of splits) {
    const amount = round2((percentOf(split) / 100) * dealAmount);
    if (amount === Number((split.properties as Record<string, unknown>).amount)) continue;
    await updateRecord(db, {
      tenantId: params.tenantId,
      recordId: split.id,
      properties: { amount },
      actorType: "SYSTEM",
      actorId: params.actorId,
    });
  }

  return getSplitRecords(db, params.tenantId, params.dealId);
}

export async function addSplit(
  db: TenantDb,
  params: { tenantId: string; dealId: string; repUserId: string; percent: number; actorId: string },
) {
  const [splitType, deal, existing] = await Promise.all([
    getObjectTypeByName(db, params.tenantId, "deal_split"),
    getDeal(db, params.tenantId, params.dealId),
    getSplitRecords(db, params.tenantId, params.dealId),
  ]);
  assertPercentBudget(existing.map(percentOf), params.percent);

  const dealAmount = Number((deal.properties as Record<string, unknown>).amount) || 0;
  const split = await createRecord(db, {
    tenantId: params.tenantId,
    objectTypeId: splitType.id,
    properties: {
      rep_user_id: params.repUserId,
      percent: params.percent,
      amount: round2((params.percent / 100) * dealAmount),
    },
    actorType: "USER",
    actorId: params.actorId,
  });

  await createAssociation(db, {
    tenantId: params.tenantId,
    fromRecordId: split.id,
    toRecordId: params.dealId,
    fromObjectType: "deal_split",
    toObjectType: "deal",
    label: SPLIT_LABEL,
    actorType: "USER",
    actorId: params.actorId,
  });

  return split;
}

export async function updateSplitPercent(
  db: TenantDb,
  params: { tenantId: string; dealId: string; splitId: string; percent: number; actorId: string },
) {
  const [deal, existing] = await Promise.all([
    getDeal(db, params.tenantId, params.dealId),
    getSplitRecords(db, params.tenantId, params.dealId),
  ]);
  const current = existing.find((s) => s.id === params.splitId);
  if (!current) throw new ValidationError("Split not found on this deal");
  assertPercentBudget(existing.map(percentOf), params.percent, percentOf(current));

  const dealAmount = Number((deal.properties as Record<string, unknown>).amount) || 0;
  return updateRecord(db, {
    tenantId: params.tenantId,
    recordId: params.splitId,
    properties: { percent: params.percent, amount: round2((params.percent / 100) * dealAmount) },
    actorType: "USER",
    actorId: params.actorId,
  });
}

export async function removeSplit(db: TenantDb, params: { tenantId: string; dealId: string; splitId: string; actorId: string }) {
  const existing = await getSplitRecords(db, params.tenantId, params.dealId);
  if (!existing.some((s) => s.id === params.splitId)) throw new ValidationError("Split not found on this deal");
  await deleteRecord(db, { tenantId: params.tenantId, recordId: params.splitId, actorType: "USER", actorId: params.actorId });
}
