import type { TenantDb } from "@nova/db";
import { prisma, withTenant } from "@nova/db";
import { createObjectTypeFromDef, OBJECT_TYPE_DEFS } from "./seedDefaults.js";

/**
 * Per-tenant half of backfillObjectTypes below - split out so a test (or
 * any other caller) can run it against exactly one already-known tenant,
 * instead of the full-database sweep, which is both slower and, in a test
 * suite, racy (another test file's concurrent tenant create/cleanup can
 * make the full sweep's own `prisma.tenant.findMany()` snapshot go stale
 * between reading it and acting on it - caught writing
 * backfillObjectTypes.integration.test.ts).
 *
 * Also backfills PROPERTIES (added 2026-12-02, alongside the UTM-attribution
 * properties below): the original version of this function only ever
 * covered a whole missing ObjectTypeDefinition, never a new property added
 * to the seed list of a type that already existed for a tenant - e.g.
 * adding "original_utm_source" to "contact"'s def here would otherwise
 * never reach any tenant that signed up before this change, since their
 * "contact" row already exists and the old check would never even look at
 * it. This diffs each existing object type's properties against its def's
 * current property list and creates whatever's missing, by name.
 */
export async function backfillObjectTypesForTenant(db: TenantDb, tenantId: string) {
  for (const def of OBJECT_TYPE_DEFS) {
    const existing = await db.objectTypeDefinition.findUnique({
      where: { tenantId_name: { tenantId, name: def.name } },
      include: { properties: true },
    });
    if (!existing) {
      await createObjectTypeFromDef(db, tenantId, def);
      continue;
    }

    // Create-once, same as every field here: a tenant may have since
    // customized group/isPinned via Settings (added 2026-12-04, see
    // PropertyDefinition.group/isPinned), so an existing property's seed
    // values are never resynced on top of that - only brand-new
    // properties get the seed def's group/isPinned at creation time.
    const existingPropertyNames = new Set(existing.properties.map((p) => p.name));
    for (const prop of def.properties) {
      if (existingPropertyNames.has(prop.name)) continue;
      await db.propertyDefinition.create({
        data: {
          tenantId,
          objectTypeId: existing.id,
          name: prop.name,
          label: prop.label,
          fieldType: prop.fieldType,
          isUnique: prop.isUnique ?? false,
          isRequired: prop.isRequired ?? false,
          options: prop.options ?? undefined,
          group: prop.group ?? null,
          isPinned: prop.isPinned ?? false,
        },
      });
    }
  }
}

/**
 * seedDefaultObjectTypes only runs once, at signup - a built-in object type
 * (or, since 2026-12-02, a new property on an existing one) added later
 * never reaches a tenant that signed up before that change. This idempotent
 * check-and-create runs once at boot so every existing tenant catches up.
 *
 * Each tenant is isolated in its own try/catch: one tenant's row failing
 * (a constraint violation, a mid-request deletion) must never abort the
 * backfill for every tenant that happens to come after it in the query's
 * result order - this was a latent gap in the original version (a single
 * `await` chain with no per-tenant boundary) until it was caught while
 * testing backfillObjectTypesForTenant's extraction above.
 */
export async function backfillObjectTypes() {
  const tenants = await prisma.tenant.findMany({ select: { id: true } });

  for (const tenant of tenants) {
    await withTenant(tenant.id, (db) => backfillObjectTypesForTenant(db, tenant.id)).catch((err) => {
      console.error(`object type backfill failed for tenant ${tenant.id}`, err);
    });
  }
}
