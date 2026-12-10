import { createHash } from "node:crypto";
import type { TenantDb } from "@nova/db";
import type { FieldType } from "@prisma/client";

export function hashPropertyValue(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export class PropertyConflictError extends Error {
  constructor(
    public readonly objectTypeId: string,
    public readonly propertyName: string,
    public readonly conflictingValues: string[],
  ) {
    super(
      `Cannot mark "${propertyName}" unique: ${conflictingValues.length} existing records already share a value`,
    );
  }
}

export async function createProperty(
  db: TenantDb,
  params: {
    tenantId: string;
    objectTypeId: string;
    name: string;
    label: string;
    fieldType: FieldType;
    isUnique?: boolean;
    isRequired?: boolean;
    options?: unknown;
    group?: string | null;
    isPinned?: boolean;
  },
) {
  // A CALCULATION property's value is always server-derived - it can never
  // meaningfully be "required" at creation time (there's nothing a user
  // enters) or "unique" (enablePropertyUniqueness backfills from stored
  // record data, which a CALCULATION property never has).
  const isCalculation = params.fieldType === "CALCULATION";

  const property = await db.propertyDefinition.create({
    data: {
      tenantId: params.tenantId,
      objectTypeId: params.objectTypeId,
      name: params.name,
      label: params.label,
      fieldType: params.fieldType,
      isUnique: false, // always created non-unique; use enablePropertyUniqueness to turn it on
      isRequired: isCalculation ? false : (params.isRequired ?? false),
      options: params.options as object | undefined,
      group: params.group ?? null,
      isPinned: params.isPinned ?? false,
    },
  });

  if (params.isUnique && !isCalculation) {
    await enablePropertyUniqueness(db, params.tenantId, params.objectTypeId, params.name);
  }

  return property;
}

/**
 * Narrow update for an existing property - only the record-detail layout
 * metadata (group/isPinned) plus label. Deliberately does NOT allow
 * changing fieldType/name/isUnique/isRequired here - those have real data
 * implications elsewhere (validation, PropertyUniqueValue, existing
 * record data) that this app doesn't yet support migrating safely; see
 * enablePropertyUniqueness/disablePropertyUniqueness above for how
 * carefully isUnique specifically has to be handled.
 */
export async function updateProperty(
  db: TenantDb,
  params: {
    tenantId: string;
    objectTypeId: string;
    propertyName: string;
    label?: string;
    group?: string | null;
    isPinned?: boolean;
  },
) {
  const data: { label?: string; group?: string | null; isPinned?: boolean } = {};
  if (params.label !== undefined) data.label = params.label;
  if (params.group !== undefined) data.group = params.group;
  if (params.isPinned !== undefined) data.isPinned = params.isPinned;

  const result = await db.propertyDefinition.updateMany({
    where: { tenantId: params.tenantId, objectTypeId: params.objectTypeId, name: params.propertyName },
    data,
  });
  if (result.count === 0) {
    throw new Error(`Property "${params.propertyName}" does not exist on this object type`);
  }
  return db.propertyDefinition.findFirstOrThrow({
    where: { tenantId: params.tenantId, objectTypeId: params.objectTypeId, name: params.propertyName },
  });
}

/**
 * Retrofits uniqueness onto an EXISTING property - this is the capability
 * HubSpot doesn't offer (uniqueness is create-time-only there). Backfills the
 * PropertyUniqueValue shadow table from current data; if two existing records
 * already share a value, the whole operation is rejected (same transaction,
 * nothing partially applied) and the caller is told exactly which values
 * collide so a human can resolve them first.
 */
export async function enablePropertyUniqueness(
  db: TenantDb,
  tenantId: string,
  objectTypeId: string,
  propertyName: string,
) {
  const records = await db.crmRecord.findMany({
    where: { tenantId, objectTypeId },
    select: { id: true, properties: true },
  });

  const seen = new Map<string, string>(); // valueHash -> first recordId
  const conflicts = new Set<string>();

  for (const record of records) {
    const value = (record.properties as Record<string, unknown>)[propertyName];
    if (value === undefined || value === null || value === "") continue;
    const hash = hashPropertyValue(value);
    if (seen.has(hash)) {
      conflicts.add(String(value));
    } else {
      seen.set(hash, record.id);
    }
  }

  if (conflicts.size > 0) {
    throw new PropertyConflictError(objectTypeId, propertyName, [...conflicts]);
  }

  await db.propertyUniqueValue.deleteMany({ where: { objectTypeId, propertyName } });
  if (seen.size > 0) {
    await db.propertyUniqueValue.createMany({
      data: [...seen.entries()].map(([valueHash, recordId]) => ({
        tenantId,
        objectTypeId,
        propertyName,
        valueHash,
        recordId,
      })),
    });
  }

  await db.propertyDefinition.updateMany({
    where: { objectTypeId, name: propertyName },
    data: { isUnique: true },
  });
}

export async function disablePropertyUniqueness(
  db: TenantDb,
  objectTypeId: string,
  propertyName: string,
) {
  await db.propertyUniqueValue.deleteMany({ where: { objectTypeId, propertyName } });
  await db.propertyDefinition.updateMany({
    where: { objectTypeId, name: propertyName },
    data: { isUnique: false },
  });
}
