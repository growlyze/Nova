import type { TenantDb } from "@nova/db";
import type { ActorType } from "@prisma/client";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord, updateRecord, ValidationError } from "../records/recordsService.js";
import { createAssociation } from "../associations/associationsService.js";

const EVENT_REGISTRATION_LABEL = "registration_of";

export const REGISTRATION_STATUSES = ["registered", "attended", "no_show", "cancelled"] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number];

/**
 * Marketing Events / webinar registration tracking (added 2026-12-12) -
 * built entirely on the generic object model, same as Quotes/deal splits:
 * `marketing_event` and `event_registration` are ordinary seeded object
 * types (seedDefaults.ts), no new Prisma model. A registration is its own
 * record rather than a list-valued field on the event (the generic model
 * has no list-valued property), associated to its event via label
 * "registration_of" - same pattern quotesService.ts's LINE_ITEM_LABEL
 * uses for quote line items.
 */
async function getRegistrationRecords(db: TenantDb, tenantId: string, eventId: string) {
  const associations = await db.association.findMany({
    where: { tenantId, label: EVENT_REGISTRATION_LABEL, OR: [{ fromRecordId: eventId }, { toRecordId: eventId }] },
    include: { fromRecord: true, toRecord: true },
  });
  return associations.map((a) => (a.fromRecordId === eventId ? a.toRecord : a.fromRecord));
}

export async function getEventWithRegistrations(db: TenantDb, tenantId: string, eventId: string) {
  const eventType = await getObjectTypeByName(db, tenantId, "marketing_event");
  const event = await db.crmRecord.findFirstOrThrow({ where: { id: eventId, tenantId, objectTypeId: eventType.id } });
  const registrations = await getRegistrationRecords(db, tenantId, eventId);
  return { event, registrations };
}

/**
 * Registers a contact for an event - idempotent, same "re-registering an
 * already-registered record is a no-op, not a failure" posture
 * `enroll_in_sequence`'s workflow action already applies (see
 * workflowEngine.ts), since the "Register for marketing event" workflow
 * action below calls this directly and a re-triggered workflow re-running
 * it for an already-registered contact is an expected case, not an error.
 */
export async function registerContact(
  db: TenantDb,
  params: { tenantId: string; eventId: string; contactId: string; actorType: ActorType; actorId: string },
) {
  const eventType = await getObjectTypeByName(db, params.tenantId, "marketing_event");
  const event = await db.crmRecord.findFirstOrThrow({ where: { id: params.eventId, tenantId: params.tenantId, objectTypeId: eventType.id } });
  const contactType = await getObjectTypeByName(db, params.tenantId, "contact");
  await db.crmRecord.findFirstOrThrow({ where: { id: params.contactId, tenantId: params.tenantId, objectTypeId: contactType.id } });

  const existing = (await getRegistrationRecords(db, params.tenantId, event.id)).find(
    (r) => (r.properties as Record<string, unknown>).contact_id === params.contactId,
  );
  if (existing) return existing;

  const registrationType = await getObjectTypeByName(db, params.tenantId, "event_registration");
  const registration = await createRecord(db, {
    tenantId: params.tenantId,
    objectTypeId: registrationType.id,
    properties: { contact_id: params.contactId, status: "registered" satisfies RegistrationStatus },
    actorType: params.actorType,
    actorId: params.actorId,
  });

  await createAssociation(db, {
    tenantId: params.tenantId,
    fromRecordId: registration.id,
    toRecordId: event.id,
    fromObjectType: "event_registration",
    toObjectType: "marketing_event",
    label: EVENT_REGISTRATION_LABEL,
    actorType: params.actorType,
    actorId: params.actorId,
  });

  return registration;
}

export async function setRegistrationStatus(
  db: TenantDb,
  params: { tenantId: string; registrationId: string; status: string; actorId: string },
) {
  if (!(REGISTRATION_STATUSES as readonly string[]).includes(params.status)) {
    throw new ValidationError(`"status" must be one of ${REGISTRATION_STATUSES.join(", ")}`);
  }
  return updateRecord(db, {
    tenantId: params.tenantId,
    recordId: params.registrationId,
    properties: { status: params.status },
    actorType: "USER",
    actorId: params.actorId,
  });
}
