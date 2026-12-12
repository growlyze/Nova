import type { TenantDb } from "@nova/db";
import type { ActorType } from "@prisma/client";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { updateRecord } from "./recordsService.js";
import { recordAudit } from "../audit/auditService.js";

function normalize(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  return String(value).trim().toLowerCase();
}

/**
 * Groups existing records of one object type by the (trimmed, lowercased)
 * value of one property, returning only groups with more than one record.
 * This finds duplicates that already exist - a property marked `isUnique`
 * blocks NEW duplicates going forward (see recordsService.ts), but data
 * from before a property was marked unique, or duplicates on a property
 * that was never unique (same company name, same phone), aren't caught by
 * that and need detecting after the fact.
 */
export async function findPotentialDuplicates(
  db: TenantDb,
  params: { tenantId: string; objectTypeName: string; propertyName: string },
) {
  const objectType = await getObjectTypeByName(db, params.tenantId, params.objectTypeName);
  const records = await db.crmRecord.findMany({
    where: { tenantId: params.tenantId, objectTypeId: objectType.id, deletedAt: null },
    orderBy: { createdAt: "asc" },
  });

  const groups = new Map<string, typeof records>();
  for (const record of records) {
    const raw = (record.properties as Record<string, unknown>)[params.propertyName];
    const key = normalize(raw);
    if (key === null) continue; // empty values are never "duplicates" of each other
    const group = groups.get(key) ?? [];
    group.push(record);
    groups.set(key, group);
  }

  return Array.from(groups.entries())
    .filter(([, group]) => group.length > 1)
    .map(([value, group]) => ({
      value,
      records: group.map((r) => ({ id: r.id, primaryLabel: r.primaryLabel, properties: r.properties, createdAt: r.createdAt })),
    }));
}

/**
 * Real-time duplicate warning at record creation (added 2026-12-12, see
 * docs/ARCHITECTURE.md -> "Real-time duplicate warning at record
 * creation") - fourth item from the fourth HubSpot-gap audit.
 * `findPotentialDuplicates` above is a pull-based, whole-tenant scan (a
 * manual "scan for duplicates" button); this is the synchronous,
 * single-value counterpart a create/edit form can call as the user
 * types/blurs a field, to surface a non-blocking "this might already
 * exist" warning BEFORE save, not just after a `UniqueConstraintError`
 * on submit (which only fires for `isUnique` properties and only once
 * the form is actually submitted). Returns every OTHER live record whose
 * (trimmed, lowercased) value for `propertyName` matches - `excludeRecordId`
 * is the record being edited, so it never flags itself.
 */
export async function checkDuplicateValue(
  db: TenantDb,
  params: { tenantId: string; objectTypeName: string; propertyName: string; value: unknown; excludeRecordId?: string },
) {
  const key = normalize(params.value);
  if (key === null) return [];

  const objectType = await getObjectTypeByName(db, params.tenantId, params.objectTypeName);
  const records = await db.crmRecord.findMany({
    where: { tenantId: params.tenantId, objectTypeId: objectType.id, deletedAt: null },
    orderBy: { createdAt: "asc" },
  });

  return records
    .filter((r) => r.id !== params.excludeRecordId)
    .filter((r) => normalize((r.properties as Record<string, unknown>)[params.propertyName]) === key)
    .map((r) => ({ id: r.id, primaryLabel: r.primaryLabel, createdAt: r.createdAt }));
}

/**
 * Merges `duplicateRecordId` into `primaryRecordId` (same object type,
 * same tenant) and deletes the duplicate:
 * - Properties: "fill gaps" only - a value the duplicate has that the
 *   primary is missing gets copied over; anything the primary already has
 *   is kept as-is. Written through the existing updateRecord() (validated,
 *   audited, unique-checked), not a parallel write path.
 * - Associations: re-pointed from the duplicate to the primary, not lost
 *   (CrmRecord's association relations are ON DELETE CASCADE - deleting the
 *   duplicate without re-pointing first would silently drop its
 *   associations). A re-point that would collide with an association the
 *   primary already has (same fromRecordId/toRecordId/label) is dropped
 *   instead of erroring the whole merge, by design.
 * - Known limitation: cardinality (ONE_TO_ONE/ONE_TO_MANY) is NOT
 *   re-validated on repointed associations - a merge could leave the
 *   primary with more links than a cardinality rule would normally allow
 *   at creation time. Acceptable for a first pass; see docs/ROADMAP.md.
 */
export async function mergeRecords(
  db: TenantDb,
  params: {
    tenantId: string;
    objectTypeName: string;
    primaryRecordId: string;
    duplicateRecordId: string;
    actorType: ActorType;
    actorId: string;
  },
) {
  const objectType = await getObjectTypeByName(db, params.tenantId, params.objectTypeName);
  const [primary, duplicate] = await Promise.all([
    db.crmRecord.findFirstOrThrow({ where: { id: params.primaryRecordId, tenantId: params.tenantId, objectTypeId: objectType.id } }),
    db.crmRecord.findFirstOrThrow({ where: { id: params.duplicateRecordId, tenantId: params.tenantId, objectTypeId: objectType.id } }),
  ]);

  const primaryProps = primary.properties as Record<string, unknown>;
  const duplicateProps = duplicate.properties as Record<string, unknown>;
  const fillIn: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(duplicateProps)) {
    const existing = primaryProps[key];
    if ((existing === undefined || existing === null || existing === "") && value !== undefined && value !== null && value !== "") {
      fillIn[key] = value;
    }
  }

  if (Object.keys(fillIn).length > 0) {
    // Release the duplicate's claim on any unique property we're about to
    // copy onto the primary FIRST - the duplicate is seconds away from
    // being deleted anyway, but until that delete actually happens its
    // PropertyUniqueValue row is still live, and updateRecord() below would
    // otherwise reject the copy as "already used by another record" (it's
    // used by the very record this merge is removing).
    await db.propertyUniqueValue.deleteMany({
      where: { objectTypeId: objectType.id, propertyName: { in: Object.keys(fillIn) }, recordId: params.duplicateRecordId },
    });
    await updateRecord(db, {
      tenantId: params.tenantId,
      recordId: params.primaryRecordId,
      properties: fillIn,
      actorType: params.actorType,
      actorId: params.actorId,
    });
  }

  const associations = await db.association.findMany({
    where: {
      tenantId: params.tenantId,
      OR: [{ fromRecordId: params.duplicateRecordId }, { toRecordId: params.duplicateRecordId }],
    },
  });

  for (const assoc of associations) {
    const repointed = {
      fromRecordId: assoc.fromRecordId === params.duplicateRecordId ? params.primaryRecordId : assoc.fromRecordId,
      toRecordId: assoc.toRecordId === params.duplicateRecordId ? params.primaryRecordId : assoc.toRecordId,
    };
    // Repointing both sides to the primary would create a self-association
    // (the two duplicates were linked to each other) - drop it instead.
    if (repointed.fromRecordId === repointed.toRecordId) {
      await db.association.delete({ where: { id: assoc.id } });
      continue;
    }
    const collision = await db.association.findUnique({
      where: {
        fromRecordId_toRecordId_label: { fromRecordId: repointed.fromRecordId, toRecordId: repointed.toRecordId, label: assoc.label },
      },
    });
    if (collision) {
      await db.association.delete({ where: { id: assoc.id } });
    } else {
      await db.association.update({ where: { id: assoc.id }, data: repointed });
    }
  }

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "record.merge",
    objectType: objectType.id,
    recordId: params.primaryRecordId,
    before: { mergedFrom: params.duplicateRecordId, duplicateProperties: duplicateProps },
    after: { mergedFrom: params.duplicateRecordId },
  });

  await db.crmRecord.delete({ where: { id: params.duplicateRecordId } });

  return db.crmRecord.findUniqueOrThrow({ where: { id: params.primaryRecordId } });
}
