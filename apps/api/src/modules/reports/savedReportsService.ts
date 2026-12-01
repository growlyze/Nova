import type { TenantDb } from "@nova/db";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { getPropertyBreakdown } from "./reportsService.js";
import type { RecordViewer } from "../records/recordsService.js";

export async function listSavedReports(db: TenantDb, tenantId: string) {
  return db.savedReport.findMany({
    where: { tenantId },
    include: { objectType: true },
    orderBy: { createdAt: "asc" },
  });
}

export async function createSavedReport(
  db: TenantDb,
  params: { tenantId: string; name: string; objectTypeName: string; propertyName: string; createdBy: string },
) {
  const objectType = await getObjectTypeByName(db, params.tenantId, params.objectTypeName);
  return db.savedReport.create({
    data: {
      tenantId: params.tenantId,
      name: params.name,
      objectTypeId: objectType.id,
      propertyName: params.propertyName,
      createdBy: params.createdBy,
    },
    include: { objectType: true },
  });
}

export async function deleteSavedReport(db: TenantDb, tenantId: string, reportId: string) {
  await db.savedReport.deleteMany({ where: { id: reportId, tenantId } });
}

/** Same "never cached" philosophy as rollups/lists - only the report's
 * (objectType, property) definition is saved; the breakdown itself is
 * recomputed from current data on every read. */
export async function getSavedReportResult(db: TenantDb, tenantId: string, reportId: string, viewer: RecordViewer) {
  const report = await db.savedReport.findFirstOrThrow({
    where: { id: reportId, tenantId },
    include: { objectType: true },
  });
  return getPropertyBreakdown(db, {
    tenantId,
    objectTypeName: report.objectType.name,
    propertyName: report.propertyName,
    viewer,
  });
}
