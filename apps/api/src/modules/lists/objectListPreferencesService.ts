import type { TenantDb } from "@nova/db";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";

/**
 * Per-user column layout for the default "All <objects>" list view (see
 * schema.prisma's ObjectListPreference doc comment for why this isn't just
 * another List row). Intentionally has no audit log entry - this is a
 * personal display preference, not a tenant-visible change like a saved
 * view's creation/deletion.
 */
export async function getObjectListPreference(
  db: TenantDb,
  params: { tenantId: string; userId: string; objectTypeName: string },
): Promise<{ columns: string[] | null }> {
  const objectType = await getObjectTypeByName(db, params.tenantId, params.objectTypeName);
  const row = await db.objectListPreference.findUnique({
    where: { tenantId_userId_objectTypeId: { tenantId: params.tenantId, userId: params.userId, objectTypeId: objectType.id } },
  });
  return { columns: (row?.columns as string[] | undefined) ?? null };
}

export async function setObjectListPreference(
  db: TenantDb,
  params: { tenantId: string; userId: string; objectTypeName: string; columns: string[] },
): Promise<{ columns: string[] }> {
  const objectType = await getObjectTypeByName(db, params.tenantId, params.objectTypeName);
  const row = await db.objectListPreference.upsert({
    where: { tenantId_userId_objectTypeId: { tenantId: params.tenantId, userId: params.userId, objectTypeId: objectType.id } },
    create: { tenantId: params.tenantId, userId: params.userId, objectTypeId: objectType.id, columns: params.columns },
    update: { columns: params.columns },
  });
  return { columns: row.columns as string[] };
}
