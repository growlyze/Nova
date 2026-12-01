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
  },
) {
  const property = await db.propertyDefinition.create({
    data: {
      tenantId: params.tenantId,
      objectTypeId: params.objectTypeId,
      name: params.name,
      label: params.label,
      fieldType: params.fieldType,
      isUnique: false, // always created non-unique; use enablePropertyUniqueness to turn it on
      isRequired: params.isRequired ?? false,
      options: params.options as object | undefined,
    },
  });

  if (params.isUnique) {
    await enablePropertyUniqueness(db, params.tenantId, params.objectTypeId, params.name);
  }

  return property;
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
