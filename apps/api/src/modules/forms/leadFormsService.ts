import type { TenantDb } from "@nova/db";
import { prisma, withTenant } from "@nova/db";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";

export async function listLeadForms(db: TenantDb, tenantId: string) {
  return db.leadForm.findMany({
    where: { tenantId },
    include: { objectType: true },
    orderBy: { createdAt: "asc" },
  });
}

export async function createLeadForm(
  db: TenantDb,
  params: {
    tenantId: string;
    name: string;
    objectTypeName: string;
    fieldNames: string[];
    successMessage?: string;
    createdBy: string;
  },
) {
  const objectType = await getObjectTypeByName(db, params.tenantId, params.objectTypeName);
  const validNames = new Set(objectType.properties.map((p) => p.name));
  const fieldNames = params.fieldNames.filter((n) => validNames.has(n));

  return db.leadForm.create({
    data: {
      tenantId: params.tenantId,
      objectTypeId: objectType.id,
      name: params.name,
      fieldNames,
      successMessage: params.successMessage,
      createdBy: params.createdBy,
    },
    include: { objectType: true },
  });
}

export async function deleteLeadForm(db: TenantDb, tenantId: string, formId: string) {
  await db.leadForm.deleteMany({ where: { id: formId, tenantId } });
}

/**
 * No session exists yet at this point (a site visitor's browser, not a
 * logged-in tenant member) - tenant scoping starts from the tenant's own
 * slug, same as publicPagesRoutes.ts and signup/login. Looked up via the
 * plain `prisma` client (not withTenant) for the same reason those do:
 * there is no tenant context to set yet, this IS how it gets established.
 */
export async function getPublicLeadForm(tenantSlug: string, formId: string) {
  const tenant = await prisma.tenant.findUnique({ where: { slug: tenantSlug } });
  if (!tenant) return null;

  return withTenant(tenant.id, async (db) => {
    const form = await db.leadForm.findFirst({
      where: { id: formId, tenantId: tenant.id },
      include: { objectType: { include: { properties: true } } },
    });
    if (!form) return null;
    return { form, tenantId: tenant.id };
  });
}

export async function submitLeadForm(params: { tenantId: string; formId: string; values: Record<string, string> }) {
  return withTenant(params.tenantId, async (db) => {
    const form = await db.leadForm.findFirstOrThrow({ where: { id: params.formId, tenantId: params.tenantId } });
    const fieldNames = form.fieldNames as string[];

    const properties: Record<string, unknown> = {};
    for (const name of fieldNames) {
      const raw = params.values[name];
      if (raw !== undefined && raw !== "") properties[name] = raw;
    }

    return createRecord(db, {
      tenantId: params.tenantId,
      objectTypeId: form.objectTypeId,
      properties,
      actorType: "SYSTEM",
      actorId: `lead_form:${form.id}`,
    });
  });
}
