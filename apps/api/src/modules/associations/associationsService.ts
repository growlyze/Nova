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

  const association = await db.association.create({
    data: {
      tenantId: params.tenantId,
      label: params.label,
      fromRecordId: params.fromRecordId,
      toRecordId: params.toRecordId,
      createdBy: params.actorId,
    },
  });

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
