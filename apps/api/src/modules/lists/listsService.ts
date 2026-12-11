import { Prisma, type TenantDb } from "@nova/db";
import { recordAudit } from "../audit/auditService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { matchesFilter, type FilterCondition, type FilterConfig } from "../../lib/conditionMatching.js";
import type { RecordViewer } from "../records/recordsService.js";
import { evaluateTriggers } from "../workflows/workflowEngine.js";

export class ListTypeError extends Error {}

export type { FilterCondition, FilterConfig };

export async function createList(
  db: TenantDb,
  params: {
    tenantId: string;
    objectTypeName: string;
    name: string;
    type: "STATIC" | "DYNAMIC";
    filterConfig?: FilterConfig;
    columns?: string[];
    actorId: string;
  },
) {
  const objectType = await getObjectTypeByName(db, params.tenantId, params.objectTypeName);
  if (params.type === "DYNAMIC" && !params.filterConfig) {
    throw new ListTypeError('A DYNAMIC list requires "filterConfig"');
  }

  const list = await db.list.create({
    data: {
      tenantId: params.tenantId,
      objectTypeId: objectType.id,
      name: params.name,
      type: params.type,
      filterConfig: params.type === "DYNAMIC" ? (params.filterConfig as object) : undefined,
      columns: params.columns ?? undefined,
    },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "list.create",
    after: { listId: list.id, name: params.name, type: params.type },
  });

  return { ...list, objectTypeName: objectType.name };
}

/** Columns-only update - a saved view's filter/name/type never change after
 * creation today (no UI for it), so this intentionally only covers what
 * ObjectWorkspace.tsx's column editor needs rather than a general PATCH. */
export async function updateListColumns(
  db: TenantDb,
  params: { tenantId: string; listId: string; columns: string[] | null },
) {
  const list = await db.list.findFirstOrThrow({ where: { id: params.listId, tenantId: params.tenantId } });
  const updated = await db.list.update({
    where: { id: list.id },
    data: { columns: params.columns === null ? Prisma.JsonNull : (params.columns as object) },
  });
  return updated;
}

export async function listLists(db: TenantDb, tenantId: string) {
  const lists = await db.list.findMany({
    where: { tenantId },
    include: { objectType: { select: { name: true, label: true } } },
    orderBy: { createdAt: "desc" },
  });
  return lists.map((l) => ({ ...l, objectTypeName: l.objectType.name, objectTypeLabel: l.objectType.label }));
}

export async function deleteList(db: TenantDb, params: { tenantId: string; listId: string }) {
  await db.list.findFirstOrThrow({ where: { id: params.listId, tenantId: params.tenantId } });
  await db.list.delete({ where: { id: params.listId } });
}

/**
 * `viewer` (added 2026-11-30, closing a documented gap from the original
 * team-based visibility pass - see docs/ARCHITECTURE.md) excludes a
 * record the caller can't see from either list type's membership - same
 * visibility rule listRecords/getRecord already enforce. The email
 * blast sender passes an admin-equivalent viewer deliberately: sending a
 * bulk email is "send to everyone configured on this list," not a
 * per-viewer browse, so it was never in scope for this restriction - see
 * emailBlastsService.ts.
 */
export async function getListRecords(db: TenantDb, params: { tenantId: string; listId: string; viewer: RecordViewer }) {
  const list = await db.list.findFirstOrThrow({ where: { id: params.listId, tenantId: params.tenantId } });
  const visibilityWhere = params.viewer.isAdminOrOwner
    ? {}
    : { OR: [{ visibleTeamId: null }, { visibleTeamId: { in: params.viewer.teamIds } }] };

  if (list.type === "STATIC") {
    const memberships = await db.listMembership.findMany({
      where: { listId: list.id, tenantId: params.tenantId, record: visibilityWhere },
      include: { record: true },
      orderBy: { createdAt: "desc" },
    });
    return memberships.map((m) => m.record);
  }

  // DYNAMIC: computed live, same "fetch and filter in application code"
  // philosophy as getPropertyBreakdown - no cached/materialized membership
  // to drift out of sync as records change.
  const filter = list.filterConfig as unknown as FilterConfig;
  const records = await db.crmRecord.findMany({
    where: { tenantId: params.tenantId, objectTypeId: list.objectTypeId, ...visibilityWhere },
  });
  return records.filter((r) => matchesFilter(r.properties as Record<string, unknown>, filter));
}

export async function addToStaticList(
  db: TenantDb,
  params: { tenantId: string; listId: string; recordId: string; actorId: string },
) {
  const list = await db.list.findFirstOrThrow({ where: { id: params.listId, tenantId: params.tenantId } });
  if (list.type !== "STATIC") {
    throw new ListTypeError("Cannot manually add members to a DYNAMIC list - its membership is computed from filterConfig");
  }

  const membership = await db.listMembership.create({
    data: { tenantId: params.tenantId, listId: params.listId, recordId: params.recordId },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "list.member.add",
    after: { listId: params.listId, recordId: params.recordId },
  });

  // Workflow "Memberships" trigger (added 2026-12-10) - a STATIC list's
  // membership is an explicit write (unlike a DYNAMIC list's, which is only
  // ever detected as a side effect - see workflowEngine.ts's
  // detectDynamicListTransitions), so this fires the synthetic
  // "list_membership_changed" event directly rather than needing detection.
  await evaluateTriggers(db, "list_membership_changed", {
    tenantId: params.tenantId,
    objectTypeId: list.objectTypeId,
    recordId: params.recordId,
    after: { listId: params.listId, direction: "entered" },
    actorType: "USER",
    actorId: params.actorId,
  });

  return membership;
}

export async function removeFromStaticList(
  db: TenantDb,
  params: { tenantId: string; listId: string; recordId: string; actorId: string },
) {
  const list = await db.list.findFirstOrThrow({ where: { id: params.listId, tenantId: params.tenantId } });
  if (list.type !== "STATIC") {
    throw new ListTypeError("Cannot manually remove members from a DYNAMIC list - its membership is computed from filterConfig");
  }

  const membership = await db.listMembership.findFirstOrThrow({
    where: { listId: params.listId, recordId: params.recordId, tenantId: params.tenantId },
  });
  await db.listMembership.delete({ where: { id: membership.id } });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "list.member.remove",
    after: { listId: params.listId, recordId: params.recordId },
  });

  await evaluateTriggers(db, "list_membership_changed", {
    tenantId: params.tenantId,
    objectTypeId: list.objectTypeId,
    recordId: params.recordId,
    after: { listId: params.listId, direction: "exited" },
    actorType: "USER",
    actorId: params.actorId,
  });
}
