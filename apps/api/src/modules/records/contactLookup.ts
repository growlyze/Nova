import type { TenantDb } from "@nova/db";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { hashPropertyValue } from "../properties/propertiesService.js";
import { createRecord } from "./recordsService.js";

/**
 * Finds-or-creates the Contact by email via PropertyUniqueValue - the exact
 * same uniqueness index createRecord() maintains for any "email"-unique
 * property. Shared by anything that needs to resolve "this email address"
 * to a real Contact record without a session (public booking pages, the
 * website tracking de-anonymization flow - trackingService.ts). Kept
 * independent of bookingPagesService.ts's own copy of this exact logic
 * (written first) rather than refactoring that stable, unrelated feature
 * just for this.
 */
export async function findOrCreateContactByEmail(
  db: TenantDb,
  params: { tenantId: string; email: string; name?: string; actorId: string },
): Promise<string> {
  const contactType = await getObjectTypeByName(db, params.tenantId, "contact");
  const emailHash = hashPropertyValue(params.email);
  const existing = await db.propertyUniqueValue.findUnique({
    where: {
      objectTypeId_propertyName_valueHash: {
        objectTypeId: contactType.id,
        propertyName: "email",
        valueHash: emailHash,
      },
    },
  });
  if (existing) return existing.recordId;

  const created = await createRecord(db, {
    tenantId: params.tenantId,
    objectTypeId: contactType.id,
    properties: params.name ? { email: params.email, first_name: params.name } : { email: params.email },
    actorType: "SYSTEM",
    actorId: params.actorId,
  });
  return created.id;
}
