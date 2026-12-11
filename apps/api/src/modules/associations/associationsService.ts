import type { TenantDb } from "@nova/db";
import type { ActorType, AssociationCardinality } from "@prisma/client";
import { recordAudit } from "../audit/auditService.js";
import { evaluateTriggers } from "../workflows/workflowEngine.js";

export class CardinalityViolationError extends Error {
  constructor(label: string, cardinality: AssociationCardinality) {
    super(`Association "${label}" is ${cardinality} - one side already has the maximum number of links`);
  }
}

export async function getOrCreateAssociationDefinition(
  db: TenantDb,
  params: {
    tenantId: string;
    fromObjectType: string;
    toObjectType: string;
    label: string;
    cardinality?: AssociationCardinality;
  },
) {
  const existing = await db.associationDefinition.findUnique({
    where: {
      tenantId_fromObjectType_toObjectType_label: {
        tenantId: params.tenantId,
        fromObjectType: params.fromObjectType,
        toObjectType: params.toObjectType,
        label: params.label,
      },
    },
  });
  if (existing) return existing;

  return db.associationDefinition.create({
    data: {
      tenantId: params.tenantId,
      fromObjectType: params.fromObjectType,
      toObjectType: params.toObjectType,
      label: params.label,
      cardinality: params.cardinality ?? "MANY_TO_MANY",
    },
  });
}

/**
 * Creates an association, enforcing the AssociationDefinition's cardinality
 * at write time - never an implicit "all associated records" assumption.
 * Every workflow action that reads associations must pass an explicit
 * `label`; see WorkflowAction.scopeConfig in the schema.
 */
export async function createAssociation(
  db: TenantDb,
  params: {
    tenantId: string;
    fromRecordId: string;
    toRecordId: string;
    fromObjectType: string;
    toObjectType: string;
    label: string;
    actorType: ActorType;
    actorId: string;
  },
) {
  const definition = await getOrCreateAssociationDefinition(db, params);

  if (definition.cardinality !== "MANY_TO_MANY") {
    const toSideCount = await db.association.count({
      where: { tenantId: params.tenantId, label: params.label, toRecordId: params.toRecordId },
    });
    if (toSideCount > 0) {
      throw new CardinalityViolationError(params.label, definition.cardinality);
    }
    if (definition.cardinality === "ONE_TO_ONE") {
      const fromSideCount = await db.association.count({
        where: { tenantId: params.tenantId, label: params.label, fromRecordId: params.fromRecordId },
      });
      if (fromSideCount > 0) {
        throw new CardinalityViolationError(params.label, definition.cardinality);
      }
    }
  }

  let association = await db.association.create({
    data: {
      tenantId: params.tenantId,
      label: params.label,
      fromRecordId: params.fromRecordId,
      toRecordId: params.toRecordId,
      createdBy: params.actorId,
    },
  });

  // Primary company / structured association labels (added 2026-12-11) -
  // auto-marks this as the "primary" association to this OTHER object
  // type the moment it's the only one that exists (same "auto-set when
  // there's only one, reassignable once there are several" rule HubSpot
  // applies to primary company). Scoped to (fromRecordId, toObjectType),
  // not `label` - a record can have several differently-labeled
  // associations to the same other object type, but only one of them is
  // ever "primary" at a time. A second, separate statement (not folded
  // into the create's `data` above) since the sibling count can only be
  // known once this row already exists.
  const toType = await db.objectTypeDefinition.findUniqueOrThrow({
    where: { tenantId_name: { tenantId: params.tenantId, name: params.toObjectType } },
  });
  const siblingCount = await db.association.count({
    where: { tenantId: params.tenantId, fromRecordId: params.fromRecordId, toRecord: { objectTypeId: toType.id } },
  });
  if (siblingCount === 1) {
    association = await db.association.update({ where: { id: association.id }, data: { isPrimary: true } });
  }

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "association.create",
    recordId: association.id,
    after: { label: params.label, fromRecordId: params.fromRecordId, toRecordId: params.toRecordId },
  });

  const fromType = await db.objectTypeDefinition.findUniqueOrThrow({
    where: { tenantId_name: { tenantId: params.tenantId, name: params.fromObjectType } },
  });
  await evaluateTriggers(db, "association_created", {
    tenantId: params.tenantId,
    objectTypeId: fromType.id,
    recordId: params.fromRecordId,
    after: { label: params.label, toRecordId: params.toRecordId },
    actorType: params.actorType,
    actorId: params.actorId,
  });

  return association;
}

export async function listAssociationsForRecord(db: TenantDb, tenantId: string, recordId: string) {
  return db.association.findMany({
    where: { tenantId, OR: [{ fromRecordId: recordId }, { toRecordId: recordId }] },
    include: { fromRecord: true, toRecord: true },
  });
}

/**
 * Reassigns which association to a given OTHER object type is "primary"
 * for its `fromRecord` (see the `isPrimary` doc comment in schema.prisma).
 * Unsets any other primary for the same (fromRecordId, toObjectType) pair
 * first - at most one can ever be true at a time - then, when `isPrimary`
 * is true, marks this one. Two sequential statements, not a `$transaction`
 * (`TenantDb` doesn't expose one - same constraint every other multi-step
 * write in this codebase already works within).
 */
export async function setAssociationPrimary(
  db: TenantDb,
  params: { tenantId: string; associationId: string; isPrimary: boolean; actorType: ActorType; actorId: string },
) {
  const association = await db.association.findFirstOrThrow({
    where: { id: params.associationId, tenantId: params.tenantId },
    include: { toRecord: true },
  });

  await db.association.updateMany({
    where: {
      tenantId: params.tenantId,
      fromRecordId: association.fromRecordId,
      toRecord: { objectTypeId: association.toRecord.objectTypeId },
      isPrimary: true,
    },
    data: { isPrimary: false },
  });

  const updated = params.isPrimary
    ? await db.association.update({ where: { id: association.id }, data: { isPrimary: true } })
    : await db.association.findUniqueOrThrow({ where: { id: association.id } });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: params.actorType,
    actorId: params.actorId,
    action: "association.set_primary",
    recordId: association.id,
    after: { isPrimary: params.isPrimary },
  });

  return updated;
}

export async function listAssociationDefinitions(
  db: TenantDb,
  tenantId: string,
  params?: { fromObjectType?: string; toObjectType?: string },
) {
  return db.associationDefinition.findMany({
    where: { tenantId, fromObjectType: params?.fromObjectType, toObjectType: params?.toObjectType },
    orderBy: [{ fromObjectType: "asc" }, { toObjectType: "asc" }, { label: "asc" }],
  });
}

/**
 * Explicit, admin-driven counterpart to getOrCreateAssociationDefinition
 * above (which is called implicitly by createAssociation whenever a
 * tenant free-types a brand-new label) - Settings' "Association labels"
 * manager uses this one so pre-defining a reusable label doesn't require
 * actually creating an association first.
 */
export async function createAssociationDefinition(
  db: TenantDb,
  params: { tenantId: string; fromObjectType: string; toObjectType: string; label: string; cardinality?: AssociationCardinality },
) {
  return getOrCreateAssociationDefinition(db, params);
}

export async function deleteAssociationDefinition(db: TenantDb, params: { tenantId: string; definitionId: string }) {
  await db.associationDefinition.findFirstOrThrow({ where: { id: params.definitionId, tenantId: params.tenantId } });
  await db.associationDefinition.delete({ where: { id: params.definitionId } });
}
