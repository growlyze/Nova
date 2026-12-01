import type { TenantDb } from "@nova/db";
import { getUserTeamIds } from "../modules/teams/teamsService.js";
import type { RecordViewer } from "../modules/records/recordsService.js";

/** Shared by recordsRoutes.ts and ai/tools.ts so a human session and an AI
 * tool call resolve "what can this person see" identically - see
 * recordsService.ts's RecordViewer/isVisibleTo. */
export async function resolveRecordViewer(
  db: TenantDb,
  params: { tenantId: string; userId: string; role: string },
): Promise<RecordViewer> {
  const isAdminOrOwner = params.role === "owner" || params.role === "admin";
  const teamIds = isAdminOrOwner ? [] : await getUserTeamIds(db, params.tenantId, params.userId);
  return { isAdminOrOwner, teamIds };
}
