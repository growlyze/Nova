import type { TenantDb } from "@nova/db";

export async function listObjectTypes(db: TenantDb, tenantId: string) {
  return db.objectTypeDefinition.findMany({
    where: { tenantId },
    include: { properties: true },
    orderBy: { createdAt: "asc" },
  });
}

export async function createObjectType(
  db: TenantDb,
  params: { tenantId: string; name: string; label: string; pluralLabel: string },
) {
  return db.objectTypeDefinition.create({
    data: {
      tenantId: params.tenantId,
      name: params.name,
      label: params.label,
      pluralLabel: params.pluralLabel,
      isSystem: false,
    },
  });
}

export async function getObjectTypeByName(db: TenantDb, tenantId: string, name: string) {
  const objectType = await db.objectTypeDefinition.findUnique({
    where: { tenantId_name: { tenantId, name } },
    include: { properties: true },
  });
  if (!objectType) {
    throw new Error(`Object type "${name}" does not exist for this tenant`);
  }
  return objectType;
}
