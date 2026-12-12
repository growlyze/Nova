import type { TenantDb } from "@nova/db";
import type { ActorType, PropertyDefinition } from "@prisma/client";
import { hashPropertyValue } from "../properties/propertiesService.js";
import { recordAudit } from "../audit/auditService.js";
import { evaluateTriggers } from "../workflows/workflowEngine.js";
import { notifyUserPropertyAssignments } from "../notifications/notificationsService.js";
import { matchesFilter, type FilterConfig } from "../../lib/conditionMatching.js";

export class ValidationError extends Error {}
export class UniqueConstraintError extends Error {
  constructor(public readonly propertyName: string, public readonly value: unknown) {
    super(`Value for "${propertyName}" is already used by another record`);
  }
}
/** Thrown by getRecord instead of just omitting the row, so the route layer
 * maps it to 404 - never 403, so a restricted record's existence isn't
 * leaked to someone who can't see it. */
export class RecordNotVisibleError extends Error {}

/**
 * Team-based record visibility (opt-in, default-visible-to-everyone - see
 * CrmRecord.visibleTeamId in schema.prisma). An owner/admin always sees
 * everything, same tier that already bypasses every other capability
 * check in this app. Deliberately narrow scope: this filters the direct
 * read paths (listRecords/getRecord, used by both the REST routes and the
 * AI assistant's list_records/get_record tools) - it does NOT yet filter
 * reportsService/rollupsService/listsService, which query CrmRecord
 * directly and remain tenant-wide. See docs/ARCHITECTURE.md -> "Team-based
 * record visibility" for why that's a documented boundary, not an oversight.
 */
export interface RecordViewer {
  isAdminOrOwner: boolean;
  teamIds: string[];
}

function isVisibleTo(record: { visibleTeamId: string | null }, viewer: RecordViewer): boolean {
  if (viewer.isAdminOrOwner) return true;
  if (record.visibleTeamId === null) return true;
  return viewer.teamIds.includes(record.visibleTeamId);
}

function validate(properties: Record<string, unknown>, defs: PropertyDefinition[]) {
  for (const def of defs) {
    const value = properties[def.name];
    if (def.isRequired && (value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0))) {
      throw new ValidationError(`"${def.label}" is required`);
    }
  }
}

async function applyUniqueValues(
  db: TenantDb,
  params: {
    tenantId: string;
    objectTypeId: string;
    recordId: string;
    properties: Record<string, unknown>;
    uniqueDefs: PropertyDefinition[];
  },
) {
  for (const def of params.uniqueDefs) {
    const value = params.properties[def.name];
    if (value === undefined || value === null || value === "") continue;
    const valueHash = hashPropertyValue(value);

    const existing = await db.propertyUniqueValue.findUnique({
      where: {
        objectTypeId_propertyName_valueHash: {
          objectTypeId: params.objectTypeId,
          propertyName: def.name,
          valueHash,
        },
      },
    });
    if (existing && existing.recordId !== params.recordId) {
      throw new UniqueConstraintError(def.name, value);
    }

    await db.propertyUniqueValue.deleteMany({
      where: { objectTypeId: params.objectTypeId, propertyName: def.name, recordId: params.recordId },
    });
    await db.propertyUniqueValue.create({
      data: {
        tenantId: params.tenantId,
        objectTypeId: params.objectTypeId,
        propertyName: def.name,
        valueHash,
        recordId: params.recordId,
      },
    });
  }
}

export async function createRecord(
  db: TenantDb,
  params: {
    tenantId: string;
    objectTypeId: string;
    properties: Record<string, unknown>;
    primaryLabel?: string;
    /** Team-based visibility (opt-in) - see RecordViewer above. */
    visibleTeamId?: string | null;
    actorType: ActorType;
    actorId: string;
    /** Internal: set by the workflow engine when this write is itself the
     * side effect of another trigger, so cascades can be depth-limited. */
    triggerChainDepth?: number;
  },
) {
  const defs = await db.propertyDefinition.findMany({ where: { objectTypeId: params.objectTypeId } });
  validate(params.properties, defs);

  if (params.visibleTeamId) {
    // RLS already scopes this to the caller's tenant - a bad or
    // cross-tenant id throws P2025, mapped globally to a clean 404 rather
    // than a raw FK constraint error.
    await db.team.findFirstOrThrow({ where: { id: params.visibleTeamId, tenantId: params.tenantId } });
  }

  const record = await db.crmRecord.create({
    data: {
      tenantId: params.tenantId,
      objectTypeId: params.objectTypeId,
      properties: params.properties as object,
      primaryLabel: params.primaryLabel,
      visibleTeamId: params.visibleTeamId,
      createdBy: params.actorId,
      updatedBy: params.actorId,
    },
  });

  await applyUniqueValues(db, {
    tenantId: params.tenantId,
    objectTypeId: params.objectTypeId,
    recordId: record.id,
    properties: params.properties,
    uniqueDefs: defs.filter((d) => d.isUnique),
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "record.create",
    objectType: params.objectTypeId,
    recordId: record.id,
    after: params.properties,
  });

  await evaluateTriggers(
    db,
    "record_created",
    {
      tenantId: params.tenantId,
      objectTypeId: params.objectTypeId,
      recordId: record.id,
      after: params.properties,
      actorType: params.actorType,
      actorId: params.actorId,
    },
    params.triggerChainDepth ?? 0,
  );

  await notifyUserPropertyAssignments(db, {
    tenantId: params.tenantId,
    objectTypeId: params.objectTypeId,
    recordId: record.id,
    recordLabel: params.primaryLabel ?? null,
    propertyDefs: defs,
    before: {},
    after: params.properties,
    actorId: params.actorId,
  }).catch(() => {});

  // Re-fetch rather than returning `record`: a triggered workflow with
  // scopeConfig {target: "self"} may have just updated this same row (e.g.
  // update_property), and the in-memory `record` captured above predates
  // that write.
  return db.crmRecord.findUniqueOrThrow({ where: { id: record.id } });
}

export async function updateRecord(
  db: TenantDb,
  params: {
    tenantId: string;
    recordId: string;
    properties: Record<string, unknown>;
    /** Team-based visibility (opt-in) - undefined leaves it unchanged, null
     * clears it back to visible-to-everyone, a team id restricts it. */
    visibleTeamId?: string | null;
    actorType: ActorType;
    actorId: string;
    triggerChainDepth?: number;
  },
) {
  const existing = await db.crmRecord.findFirstOrThrow({
    where: { id: params.recordId, tenantId: params.tenantId },
  });

  const defs = await db.propertyDefinition.findMany({ where: { objectTypeId: existing.objectTypeId } });
  const merged = { ...(existing.properties as Record<string, unknown>), ...params.properties };
  validate(merged, defs);

  if (params.visibleTeamId) {
    await db.team.findFirstOrThrow({ where: { id: params.visibleTeamId, tenantId: params.tenantId } });
  }

  const updated = await db.crmRecord.update({
    where: { id: params.recordId },
    data: {
      properties: merged as object,
      updatedBy: params.actorId,
      ...(params.visibleTeamId !== undefined ? { visibleTeamId: params.visibleTeamId } : {}),
    },
  });

  await applyUniqueValues(db, {
    tenantId: params.tenantId,
    objectTypeId: existing.objectTypeId,
    recordId: existing.id,
    properties: merged,
    uniqueDefs: defs.filter((d) => d.isUnique && d.name in params.properties),
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "record.update",
    objectType: existing.objectTypeId,
    recordId: existing.id,
    before: existing.properties,
    after: merged,
  });

  await evaluateTriggers(
    db,
    "property_changed",
    {
      tenantId: params.tenantId,
      objectTypeId: existing.objectTypeId,
      recordId: existing.id,
      before: existing.properties as Record<string, unknown>,
      after: merged,
      actorType: params.actorType,
      actorId: params.actorId,
    },
    params.triggerChainDepth ?? 0,
  );

  await notifyUserPropertyAssignments(db, {
    tenantId: params.tenantId,
    objectTypeId: existing.objectTypeId,
    recordId: existing.id,
    recordLabel: existing.primaryLabel,
    propertyDefs: defs,
    before: existing.properties as Record<string, unknown>,
    after: merged,
    actorId: params.actorId,
  }).catch(() => {});

  // Same reasoning as createRecord: a triggered workflow may have updated
  // this row again after `updated` was captured.
  return db.crmRecord.findUniqueOrThrow({ where: { id: updated.id } });
}

export async function listRecords(
  db: TenantDb,
  params: {
    tenantId: string;
    objectTypeId: string;
    viewer: RecordViewer;
    take?: number;
    skip?: number;
    filter?: FilterConfig;
    /** Record-association type-ahead search (added 2026-12-09, see
     * docs/ARCHITECTURE.md -> "Record-association type-ahead search") - a
     * DB-level, case-insensitive `primaryLabel` match. Generic across
     * every object type (unlike `filter`, which needs a property name
     * that varies per type) since every CrmRecord has this column
     * regardless of type - this is what the sidebar's "+ Add" picker
     * searches on instead of loading every record of a type into one
     * giant <select>. */
    search?: string;
  },
) {
  const where = {
    tenantId: params.tenantId,
    objectTypeId: params.objectTypeId,
    deletedAt: null,
    ...(params.viewer.isAdminOrOwner ? {} : { OR: [{ visibleTeamId: null }, { visibleTeamId: { in: params.viewer.teamIds } }] }),
    ...(params.search ? { primaryLabel: { contains: params.search, mode: "insensitive" as const } } : {}),
  };

  // An ad-hoc filter (the object workspace's filter bar) can't be expressed
  // as a Prisma `where` clause - `properties` is a JSON blob, and
  // matchesFilter's operators (contains/greater_than/...) are evaluated in
  // application code, same "fetch and filter in app code" approach
  // listsService.ts's DYNAMIC lists already use. That means take/skip have
  // to apply AFTER filtering, not before, unlike the unfiltered path below
  // (DB-level pagination, cheaper and still correct since nothing is
  // dropped before the caller sees it).
  if (params.filter) {
    const all = await db.crmRecord.findMany({ where, orderBy: { createdAt: "desc" } });
    const filtered = all.filter((r) => matchesFilter(r.properties as Record<string, unknown>, params.filter!));
    const skip = params.skip ?? 0;
    const take = params.take ?? 50;
    return filtered.slice(skip, skip + take);
  }

  // The visibility condition lives in the `where` clause itself, not an
  // app-level post-filter - take/skip are DB-level pagination, and
  // filtering after the fact would silently return fewer than `take` rows
  // without the caller knowing more exist on the next page.
  return db.crmRecord.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: params.take ?? 50,
    skip: params.skip ?? 0,
  });
}

export async function getRecord(db: TenantDb, tenantId: string, recordId: string, viewer: RecordViewer) {
  const record = await db.crmRecord.findFirstOrThrow({ where: { id: recordId, tenantId, deletedAt: null } });
  // Checked after the fetch (not folded into the `where`) so a restricted
  // record still 404s distinctly from a truly nonexistent id in behavior -
  // both return 404 either way, but this keeps the check legible as "found,
  // then visibility-gated" rather than relying on a where-clause miss.
  if (!isVisibleTo(record, viewer)) {
    throw new RecordNotVisibleError(`Record "${recordId}" is not visible to this viewer`);
  }
  return record;
}

/**
 * Recycle bin (added 2026-12-12, see docs/ARCHITECTURE.md -> "Recycle bin
 * / restore deleted records") - "delete" now means "move to the recycle
 * bin" (set `deletedAt`), not a real row delete. Associations are left
 * alone (no cascade to trigger, since the row still exists) - a trashed
 * record's associations simply become invisible everywhere listRecords/
 * getRecord are used, same boundary as visibleTeamId. No workflow trigger
 * fires - there is still no "record_deleted" trigger type, out of scope.
 */
export async function deleteRecord(
  db: TenantDb,
  params: { tenantId: string; recordId: string; actorType: ActorType; actorId: string },
) {
  const existing = await db.crmRecord.findFirstOrThrow({
    where: { id: params.recordId, tenantId: params.tenantId, deletedAt: null },
  });
  await db.crmRecord.update({ where: { id: existing.id }, data: { deletedAt: new Date() } });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "record.delete",
    objectType: existing.objectTypeId,
    recordId: existing.id,
    before: existing.properties,
  });
}

/** The recycle bin's own listing - unlike listRecords, this is the one
 * place that deliberately reads `deletedAt: { not: null }` instead of
 * excluding it. Same tenant/objectType/viewer scoping as listRecords for
 * consistency, ordered by most-recently-trashed first. */
export async function listDeletedRecords(
  db: TenantDb,
  params: { tenantId: string; objectTypeId: string; viewer: RecordViewer; take?: number; skip?: number },
) {
  return db.crmRecord.findMany({
    where: {
      tenantId: params.tenantId,
      objectTypeId: params.objectTypeId,
      deletedAt: { not: null },
      ...(params.viewer.isAdminOrOwner ? {} : { OR: [{ visibleTeamId: null }, { visibleTeamId: { in: params.viewer.teamIds } }] }),
    },
    orderBy: { deletedAt: "desc" },
    take: params.take ?? 50,
    skip: params.skip ?? 0,
  });
}

/** Clears `deletedAt`, putting the record back into every normal
 * listRecords/getRecord path exactly as it was before deletion - nothing
 * else about the row (properties, associations, audit history) ever
 * changed while it sat in the bin. */
export async function restoreRecord(
  db: TenantDb,
  params: { tenantId: string; recordId: string; actorType: ActorType; actorId: string },
) {
  const existing = await db.crmRecord.findFirstOrThrow({
    where: { id: params.recordId, tenantId: params.tenantId, deletedAt: { not: null } },
  });
  const restored = await db.crmRecord.update({ where: { id: existing.id }, data: { deletedAt: null } });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "record.restore",
    objectType: existing.objectTypeId,
    recordId: existing.id,
    after: existing.properties,
  });

  return restored;
}

/** "Delete forever" - a real `db.crmRecord.delete()`, only reachable from
 * the recycle bin (requires `deletedAt` already set) so a record can never
 * be hard-deleted in one step from the normal record view. Associations
 * referencing it cascade-delete for real at this point (ON DELETE CASCADE
 * on Association.fromRecord/toRecord - see schema.prisma), same as
 * dedupService.ts's merge relies on. */
export async function purgeRecord(
  db: TenantDb,
  params: { tenantId: string; recordId: string; actorType: ActorType; actorId: string },
) {
  const existing = await db.crmRecord.findFirstOrThrow({
    where: { id: params.recordId, tenantId: params.tenantId, deletedAt: { not: null } },
  });
  await db.crmRecord.delete({ where: { id: existing.id } });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "record.purge",
    objectType: existing.objectTypeId,
    recordId: existing.id,
    before: existing.properties,
  });
}
