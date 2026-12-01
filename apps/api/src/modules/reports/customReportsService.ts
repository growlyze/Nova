import type { TenantDb } from "@nova/db";
import type { RollupAggregate, ChartType } from "@prisma/client";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { ValidationError } from "../records/recordsService.js";
import { aggregate } from "../../lib/aggregate.js";
import type { RecordViewer } from "../records/recordsService.js";

function visibilityWhereFor(viewer: RecordViewer) {
  return viewer.isAdminOrOwner ? {} : { OR: [{ visibleTeamId: null }, { visibleTeamId: { in: viewer.teamIds } }] };
}

export async function createCustomReport(
  db: TenantDb,
  params: {
    tenantId: string;
    name: string;
    objectTypeName: string;
    groupByProperty: string;
    aggregate: RollupAggregate;
    valueProperty?: string;
    chartType: ChartType;
    /** Cross-object join (added 2026-12-01): group by a property on the
     * ASSOCIATED record instead of the base one - e.g. "deals grouped by
     * the associated company's industry". Both or neither. */
    joinObjectTypeName?: string;
    joinAssociationLabel?: string;
    createdBy: string;
  },
) {
  if (params.aggregate !== "COUNT" && !params.valueProperty) {
    throw new ValidationError(`Aggregate "${params.aggregate}" requires a valueProperty`);
  }
  if (!!params.joinObjectTypeName !== !!params.joinAssociationLabel) {
    throw new ValidationError("joinObjectTypeName and joinAssociationLabel must be set together, or not at all");
  }

  const objectType = await getObjectTypeByName(db, params.tenantId, params.objectTypeName);
  const joinObjectType = params.joinObjectTypeName ? await getObjectTypeByName(db, params.tenantId, params.joinObjectTypeName) : null;

  return db.customReport.create({
    data: {
      tenantId: params.tenantId,
      name: params.name,
      objectTypeId: objectType.id,
      groupByProperty: params.groupByProperty,
      aggregate: params.aggregate,
      valueProperty: params.valueProperty,
      chartType: params.chartType,
      joinObjectTypeId: joinObjectType?.id,
      joinAssociationLabel: params.joinAssociationLabel,
      createdBy: params.createdBy,
    },
    include: { objectType: true, joinObjectType: true },
  });
}

export async function listCustomReports(db: TenantDb, tenantId: string) {
  return db.customReport.findMany({ where: { tenantId }, include: { objectType: true, joinObjectType: true }, orderBy: { createdAt: "desc" } });
}

export async function deleteCustomReport(db: TenantDb, tenantId: string, reportId: string) {
  await db.customReport.deleteMany({ where: { id: reportId, tenantId } });
}

/**
 * Live-computed, never cached - same philosophy as getPropertyBreakdown/
 * rollups/every other report in this app. Unlike getPropertyBreakdown
 * (COUNT only), this aggregates an arbitrary `valueProperty` with any
 * RollupAggregate, grouped by `groupByProperty`'s value - the flexible
 * report type SavedReport deliberately isn't.
 *
 * When the report has a join configured, `groupByProperty` is read from
 * each base record's ASSOCIATED record(s) under `joinAssociationLabel`
 * instead of the base record itself - `aggregate`/`valueProperty` always
 * stay on the base record either way (see schema.prisma's CustomReport
 * doc comment for why). A base record with more than one joined record
 * contributes to each of their groups; one with none falls into
 * "(empty)", same bucket as a joined-but-blank property - simpler than a
 * second distinct label, and both mean "nothing to group this row by."
 */
export async function getCustomReportResult(
  db: TenantDb,
  params: { tenantId: string; reportId: string; viewer: RecordViewer },
) {
  const report = await db.customReport.findFirstOrThrow({
    where: { id: params.reportId, tenantId: params.tenantId },
    include: { objectType: true, joinObjectType: true },
  });
  const visibilityWhere = visibilityWhereFor(params.viewer);

  const records = await db.crmRecord.findMany({
    where: { tenantId: params.tenantId, objectTypeId: report.objectTypeId, ...visibilityWhere },
  });

  const groups = new Map<string, number[]>();

  async function groupKeysFor(record: (typeof records)[number]): Promise<string[]> {
    if (!report.joinObjectTypeId || !report.joinAssociationLabel) {
      const props = record.properties as Record<string, unknown>;
      const raw = props[report.groupByProperty];
      return [raw === undefined || raw === null || raw === "" ? "(empty)" : String(raw)];
    }

    const associations = await db.association.findMany({
      where: {
        tenantId: params.tenantId,
        label: report.joinAssociationLabel,
        OR: [
          { fromRecordId: record.id, toRecord: { objectTypeId: report.joinObjectTypeId, ...visibilityWhere } },
          { toRecordId: record.id, fromRecord: { objectTypeId: report.joinObjectTypeId, ...visibilityWhere } },
        ],
      },
      include: { fromRecord: true, toRecord: true },
    });
    if (associations.length === 0) return ["(empty)"];

    return associations.map((assoc) => {
      const joined = assoc.fromRecordId === record.id ? assoc.toRecord : assoc.fromRecord;
      const raw = (joined.properties as Record<string, unknown>)[report.groupByProperty];
      return raw === undefined || raw === null || raw === "" ? "(empty)" : String(raw);
    });
  }

  for (const record of records) {
    const props = record.properties as Record<string, unknown>;
    const value = report.aggregate === "COUNT" ? 1 : Number(props[report.valueProperty!]);
    if (report.aggregate !== "COUNT" && Number.isNaN(value)) continue;

    for (const groupKey of await groupKeysFor(record)) {
      const bucket = groups.get(groupKey) ?? [];
      bucket.push(value);
      groups.set(groupKey, bucket);
    }
  }

  const breakdown = Array.from(groups.entries())
    .map(([group, values]) => ({ group, value: aggregate(report.aggregate, values) }))
    .sort((a, b) => b.value - a.value);

  return {
    objectTypeName: report.objectType.name,
    groupByProperty: report.groupByProperty,
    aggregate: report.aggregate,
    valueProperty: report.valueProperty,
    chartType: report.chartType,
    joinObjectTypeName: report.joinObjectType?.name ?? null,
    joinAssociationLabel: report.joinAssociationLabel,
    breakdown,
  };
}
