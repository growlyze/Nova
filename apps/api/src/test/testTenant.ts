import { prisma, withTenant } from "@nova/db";
import { seedDefaultObjectTypes } from "../modules/objectTypes/seedDefaults.js";

/** Creates a disposable tenant (seeded with the default object types) for
 * integration tests. Call `cleanupTestTenant` in an `afterEach`/`afterAll` -
 * cascading deletes remove every row it owns. */
export async function createTestTenant(): Promise<string> {
  const tenant = await prisma.tenant.create({
    data: { name: `test-${Date.now()}-${Math.random().toString(36).slice(2)}`, slug: `test-${Date.now()}-${Math.random().toString(36).slice(2)}` },
  });
  await withTenant(tenant.id, (db) => seedDefaultObjectTypes(db, tenant.id));
  return tenant.id;
}

export async function cleanupTestTenant(tenantId: string): Promise<void> {
  await prisma.tenant.delete({ where: { id: tenantId } });
}
