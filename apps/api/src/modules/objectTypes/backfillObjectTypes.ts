import { prisma, withTenant } from "@nova/db";
import { createObjectTypeFromDef, OBJECT_TYPE_DEFS } from "./seedDefaults.js";

/**
 * seedDefaultObjectTypes only runs once, at signup - a built-in object type
 * added later (e.g. "campaign") never reaches tenants that signed up before
 * that change. This idempotent check-and-create runs once at boot so every
 * existing tenant catches up, without ever duplicating a type that's already
 * there.
 */
export async function backfillObjectTypes() {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });

  for (const tenant of tenants) {
    await withTenant(tenant.id, async (db) => {
      for (const def of OBJECT_TYPE_DEFS) {
        const existing = await db.objectTypeDefinition.findUnique({
          where: { tenantId_name: { tenantId: tenant.id, name: def.name } },
        });
        if (!existing) {
          await createObjectTypeFromDef(db, tenant.id, def);
        }
      }
    });
  }
}
