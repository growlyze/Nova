import type { TenantDb } from "@nova/db";
import { recordAudit } from "../audit/auditService.js";
import { getPropertyBreakdown } from "../reports/reportsService.js";
import { getCustomReportResult } from "../reports/customReportsService.js";
import type { RecordViewer } from "../records/recordsService.js";

export interface DashboardTileRef {
  type: "saved" | "custom";
  id: string;
}

export async function createDashboard(db: TenantDb, params: { tenantId: string; name: string; actorId: string }) {
  const dashboard = await db.dashboard.create({
    data: { tenantId: params.tenantId, name: params.name, tiles: [] },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "dashboard.create",
    after: { dashboardId: dashboard.id, name: params.name },
  });

  return dashboard;
}

export async function listDashboards(db: TenantDb, tenantId: string) {
  return db.dashboard.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } });
}

export async function deleteDashboard(db: TenantDb, params: { tenantId: string; dashboardId: string }) {
  await db.dashboard.findFirstOrThrow({ where: { id: params.dashboardId, tenantId: params.tenantId } });
  await db.dashboard.delete({ where: { id: params.dashboardId } });
}

/** Replaces the dashboard's entire pinned tile list, same "send everything
 * you want kept" convention as update_page_blocks/set_survey_questions -
 * not an incremental add/remove API. */
export async function setDashboardTiles(
  db: TenantDb,
  params: { tenantId: string; dashboardId: string; tiles: DashboardTileRef[] },
) {
  await db.dashboard.findFirstOrThrow({ where: { id: params.dashboardId, tenantId: params.tenantId } });
  return db.dashboard.update({
    where: { id: params.dashboardId },
    data: { tiles: params.tiles as object },
  });
}

/**
 * A dashboard is just an ordered list of {type, id} tile references - this
 * resolves each one (either a SavedReport's simple COUNT breakdown or a
 * CustomReport's flexible group-by/aggregate/chart) and recomputes it live
 * (same "never cached" philosophy as every other report in this app),
 * honoring `viewer` the same way every report path already does. A tile
 * whose underlying report was since deleted is skipped, not an error - the
 * dashboard owns no report definitions of its own.
 */
export async function getDashboardResult(
  db: TenantDb,
  params: { tenantId: string; dashboardId: string; viewer: RecordViewer },
) {
  const dashboard = await db.dashboard.findFirstOrThrow({ where: { id: params.dashboardId, tenantId: params.tenantId } });
  const tileRefs = Array.isArray(dashboard.tiles) ? (dashboard.tiles as unknown as DashboardTileRef[]) : [];

  const tiles = [];
  for (const ref of tileRefs) {
    if (ref.type === "saved") {
      const report = await db.savedReport.findFirst({
        where: { id: ref.id, tenantId: params.tenantId },
        include: { objectType: true },
      });
      if (!report) continue;
      const breakdown = await getPropertyBreakdown(db, {
        tenantId: params.tenantId,
        objectTypeName: report.objectType.name,
        propertyName: report.propertyName,
        viewer: params.viewer,
      });
      tiles.push({ type: "saved" as const, reportId: report.id, name: report.name, chartType: "BAR" as const, ...breakdown });
      continue;
    }

    const custom = await db.customReport.findFirst({ where: { id: ref.id, tenantId: params.tenantId } });
    if (!custom) continue;
    const result = await getCustomReportResult(db, { tenantId: params.tenantId, reportId: custom.id, viewer: params.viewer });
    tiles.push({ type: "custom" as const, reportId: custom.id, name: custom.name, ...result });
  }

  return { id: dashboard.id, name: dashboard.name, tiles };
}
