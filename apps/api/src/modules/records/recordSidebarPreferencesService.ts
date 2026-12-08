import type { TenantDb } from "@nova/db";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";

/**
 * Per-user "which association cards show, in what order" layout for a
 * record detail page's right-hand sidebar (see RecordSidebarPreference's
 * doc comment in schema.prisma for the full reasoning - this mirrors
 * objectListPreferencesService.ts's ObjectListPreference pair exactly,
 * same "personal display preference, no audit log entry" precedent).
 * `cardOrder: null` means "no explicit order saved yet" - the frontend
 * falls back to its own default ordering (every object type with at least
 * one current association, alphabetical).
 */
export async function getRecordSidebarPreference(
  db: TenantDb,
  params: { tenantId: string; userId: string; objectTypeName: string },
): Promise<{ cardOrder: string[] | null; hiddenCards: string[] }> {
  const objectType = await getObjectTypeByName(db, params.tenantId, params.objectTypeName);
  const row = await db.recordSidebarPreference.findUnique({
    where: { tenantId_userId_objectTypeId: { tenantId: params.tenantId, userId: params.userId, objectTypeId: objectType.id } },
  });
  return {
    cardOrder: (row?.cardOrder as string[] | undefined) ?? null,
    hiddenCards: (row?.hiddenCards as string[] | undefined) ?? [],
  };
}

export async function setRecordSidebarPreference(
  db: TenantDb,
  params: { tenantId: string; userId: string; objectTypeName: string; cardOrder: string[]; hiddenCards: string[] },
): Promise<{ cardOrder: string[]; hiddenCards: string[] }> {
  const objectType = await getObjectTypeByName(db, params.tenantId, params.objectTypeName);
  const row = await db.recordSidebarPreference.upsert({
    where: { tenantId_userId_objectTypeId: { tenantId: params.tenantId, userId: params.userId, objectTypeId: objectType.id } },
    create: {
      tenantId: params.tenantId,
      userId: params.userId,
      objectTypeId: objectType.id,
      cardOrder: params.cardOrder,
      hiddenCards: params.hiddenCards,
    },
    update: { cardOrder: params.cardOrder, hiddenCards: params.hiddenCards },
  });
  return { cardOrder: row.cardOrder as string[], hiddenCards: row.hiddenCards as string[] };
}
