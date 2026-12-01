import type { TenantDb } from "@nova/db";
import type { RollupAggregate } from "@prisma/client";
import type { RecordViewer } from "../records/recordsService.js";
import { aggregate } from "../../lib/aggregate.js";

export async function createRollupDefinition(
  db: TenantDb,
  params: {
    tenantId: string;
    objectTypeId: string;
    name: string;
    label: string;
    associationLabel: string;
    targetObjectType: string;
    aggregate: RollupAggregate;
    sourcePropertyName?: string;
    filterPropertyName?: string;
    filterValue?: unknown;
  },
) {
  if (params.aggregate !== "COUNT" && !params.sourcePropertyName) {
    throw new Error(`Aggregate "${params.aggregate}" requires sourcePropertyName`);
  }

  return db.rollupDefinition.create({
    data: {
      tenantId: params.tenantId,
      objectTypeId: params.objectTypeId,
      name: params.name,
      label: params.label,
      associationLabel: params.associationLabel,
      targetObjectType: params.targetObjectType,
      aggregate: params.aggregate,
      sourcePropertyName: params.sourcePropertyName,
      filterPropertyName: params.filterPropertyName,
      filterValue: params.filterValue === undefined ? undefined : (params.filterValue as object),
    },
  });
}

export async function listRollupDefinitions(db: TenantDb, tenantId: string, objectTypeId: string) {
  return db.rollupDefinition.findMany({ where: { tenantId, objectTypeId } });
}

/**
 * Computes every rollup property defined on `objectTypeId` for one record by
 * querying its associated records live - never a stored counter. Correct
 * under concurrent writes, edits, and deletes because there is nothing to
 * keep in sync; it's just slower than reading a column, which is an
 * acceptable trade for correctness at this scale.
 *
 * `viewer` (added 2026-11-30, closing a documented gap from the original
 * team-based visibility pass - see docs/ARCHITECTURE.md) excludes a
 * target record the caller can't see from the aggregate, the same
 * visibility rule listRecords/getRecord already enforce - an
 * admin/owner still sees everything, same bypass tier used everywhere
 * else.
 */
export async function computeRollupsForRecord(
  db: TenantDb,
  tenantId: string,
  objectTypeId: string,
  recordId: string,
  viewer: RecordViewer,
): Promise<Record<string, number>> {
  const defs = await db.rollupDefinition.findMany({ where: { tenantId, objectTypeId } });
  if (defs.length === 0) return {};

  const result: Record<string, number> = {};

  for (const def of defs) {
    const associations = await db.association.findMany({
      where: {
        tenantId,
        label: def.associationLabel,
        OR: [{ fromRecordId: recordId }, { toRecordId: recordId }],
      },
    });
    const targetIds = associations.map((a) => (a.fromRecordId === recordId ? a.toRecordId : a.fromRecordId));
    if (targetIds.length === 0) {
      result[def.name] = 0;
      continue;
    }

    const targetRecords = await db.crmRecord.findMany({
      where: {
        tenantId,
        id: { in: targetIds },
        ...(viewer.isAdminOrOwner ? {} : { OR: [{ visibleTeamId: null }, { visibleTeamId: { in: viewer.teamIds } }] }),
      },
    });

    const filtered = def.filterPropertyName
      ? targetRecords.filter(
          (r) => (r.properties as Record<string, unknown>)[def.filterPropertyName!] === def.filterValue,
        )
      : targetRecords;

    if (def.aggregate === "COUNT") {
      result[def.name] = filtered.length;
      continue;
    }

    const values = filtered
      .map((r) => Number((r.properties as Record<string, unknown>)[def.sourcePropertyName!]))
      .filter((v) => !Number.isNaN(v));

    result[def.name] = aggregate(def.aggregate, values);
  }

  return result;
}
