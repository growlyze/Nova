import type { TenantDb } from "@nova/db";
import { recordAudit } from "../audit/auditService.js";
import type { Capability } from "../../lib/roles.js";

export async function createPermissionSet(
  db: TenantDb,
  params: { tenantId: string; name: string; capabilities: Capability[]; actorId: string },
) {
  const row = await db.permissionSet.create({
    data: { tenantId: params.tenantId, name: params.name, capabilities: params.capabilities },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "permission_set.create",
    after: { permissionSetId: row.id, name: params.name, capabilities: params.capabilities },
  });

  return row;
}

export async function listPermissionSets(db: TenantDb, tenantId: string) {
  return db.permissionSet.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } });
}

export async function updatePermissionSet(
  db: TenantDb,
  params: { tenantId: string; permissionSetId: string; name?: string; capabilities?: Capability[] },
) {
  await db.permissionSet.findFirstOrThrow({ where: { id: params.permissionSetId, tenantId: params.tenantId } });
  return db.permissionSet.update({
    where: { id: params.permissionSetId },
    data: { name: params.name, capabilities: params.capabilities },
  });
}

export async function deletePermissionSet(db: TenantDb, params: { tenantId: string; permissionSetId: string }) {
  await db.permissionSet.findFirstOrThrow({ where: { id: params.permissionSetId, tenantId: params.tenantId } });
  // Users referencing this set fall back to their fixed role automatically
  // (permissionSetId has onDelete: SetNull) - never left with a dangling,
  // unenforceable assignment.
  await db.permissionSet.delete({ where: { id: params.permissionSetId } });
}

export async function getObjectPermissions(db: TenantDb, params: { tenantId: string; permissionSetId: string }) {
  await db.permissionSet.findFirstOrThrow({ where: { id: params.permissionSetId, tenantId: params.tenantId } });
  return db.objectPermission.findMany({
    where: { tenantId: params.tenantId, permissionSetId: params.permissionSetId },
    include: { objectType: true },
  });
}

export type ObjectActionScope = "NONE" | "OWN" | "TEAM" | "ALL";

export interface ObjectPermissionRule {
  objectTypeName: string;
  canView: boolean;
  canCreate: boolean;
  /** Action-level scope (added 2026-12-15) - replaces the old canEdit/
   * canDelete booleans. See lib/roles.ts's recordMatchesScope. */
  editScope: ObjectActionScope;
  deleteScope: ObjectActionScope;
}

/**
 * Whole-matrix replace, not an incremental patch - same "send every rule
 * you want kept" shape as update_page_blocks. A rule's absence after this
 * call means unrestricted for that object type (see lib/roles.ts's
 * checkObjectAction) - this is also how a tenant removes a restriction:
 * just omit that object type from the next call.
 */
export async function setObjectPermissions(
  db: TenantDb,
  params: { tenantId: string; permissionSetId: string; actorId: string; rules: ObjectPermissionRule[] },
) {
  await db.permissionSet.findFirstOrThrow({ where: { id: params.permissionSetId, tenantId: params.tenantId } });

  const objectTypes = await db.objectTypeDefinition.findMany({ where: { tenantId: params.tenantId } });
  const objectTypeIdByName = new Map(objectTypes.map((t) => [t.name, t.id]));

  await db.objectPermission.deleteMany({ where: { tenantId: params.tenantId, permissionSetId: params.permissionSetId } });

  for (const rule of params.rules) {
    const objectTypeId = objectTypeIdByName.get(rule.objectTypeName);
    if (!objectTypeId) continue; // silently skip an unknown object type name rather than failing the whole batch
    await db.objectPermission.create({
      data: {
        tenantId: params.tenantId,
        permissionSetId: params.permissionSetId,
        objectTypeId,
        canView: rule.canView,
        canCreate: rule.canCreate,
        editScope: rule.editScope,
        deleteScope: rule.deleteScope,
      },
    });
  }

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "permission_set.object_permissions.set",
    after: { permissionSetId: params.permissionSetId, rules: params.rules },
  });

  return getObjectPermissions(db, { tenantId: params.tenantId, permissionSetId: params.permissionSetId });
}

export async function getFieldPermissions(db: TenantDb, params: { tenantId: string; permissionSetId: string }) {
  await db.permissionSet.findFirstOrThrow({ where: { id: params.permissionSetId, tenantId: params.tenantId } });
  return db.fieldPermission.findMany({
    where: { tenantId: params.tenantId, permissionSetId: params.permissionSetId },
    include: { objectType: true },
  });
}

export interface FieldPermissionRule {
  objectTypeName: string;
  propertyName: string;
  canView: boolean;
  canEdit: boolean;
}

/**
 * Whole-matrix replace for one object type at a time (not the whole
 * permission set) - a tenant configures field rules one object type at a
 * time in the UI, so replacing everything globally on every save would
 * wipe out rules for every other object type they'd already configured.
 * A rule's absence after this call means unrestricted for that property -
 * same philosophy as setObjectPermissions.
 */
export async function setFieldPermissions(
  db: TenantDb,
  params: { tenantId: string; permissionSetId: string; objectTypeName: string; actorId: string; rules: Omit<FieldPermissionRule, "objectTypeName">[] },
) {
  await db.permissionSet.findFirstOrThrow({ where: { id: params.permissionSetId, tenantId: params.tenantId } });
  const objectType = await db.objectTypeDefinition.findFirstOrThrow({
    where: { tenantId: params.tenantId, name: params.objectTypeName },
  });

  await db.fieldPermission.deleteMany({
    where: { tenantId: params.tenantId, permissionSetId: params.permissionSetId, objectTypeId: objectType.id },
  });

  for (const rule of params.rules) {
    await db.fieldPermission.create({
      data: {
        tenantId: params.tenantId,
        permissionSetId: params.permissionSetId,
        objectTypeId: objectType.id,
        propertyName: rule.propertyName,
        canView: rule.canView,
        canEdit: rule.canEdit,
      },
    });
  }

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "permission_set.field_permissions.set",
    after: { permissionSetId: params.permissionSetId, objectTypeName: params.objectTypeName, rules: params.rules },
  });

  return getFieldPermissions(db, { tenantId: params.tenantId, permissionSetId: params.permissionSetId });
}
