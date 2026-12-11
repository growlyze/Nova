import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { getEventWithRegistrations, registerContact, setRegistrationStatus } from "./marketingEventsService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("marketingEventsService", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function makeEventAndContact() {
    return withTenant(tenantId, async (db) => {
      const eventType = await getObjectTypeByName(db, tenantId, "marketing_event");
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const event = await createRecord(db, { tenantId, objectTypeId: eventType.id, properties: { name: "Webinar", event_type: "webinar" }, actorType: "USER", actorId: "test" });
      const contact = await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { first_name: "Jane" }, actorType: "USER", actorId: "test" });
      return { event, contact };
    });
  }

  it("registers a contact for an event with status 'registered'", async () => {
    tenantId = await createTestTenant();
    const { event, contact } = await makeEventAndContact();

    const registration = await withTenant(tenantId, (db) =>
      registerContact(db, { tenantId, eventId: event.id, contactId: contact.id, actorType: "USER", actorId: "test" }),
    );
    const props = registration.properties as Record<string, unknown>;
    expect(props.status).toBe("registered");
    expect(props.contact_id).toBe(contact.id);

    const { registrations } = await withTenant(tenantId, (db) => getEventWithRegistrations(db, tenantId, event.id));
    expect(registrations).toHaveLength(1);
    expect(registrations[0].id).toBe(registration.id);
  });

  it("treats re-registering an already-registered contact as a no-op, not a duplicate", async () => {
    tenantId = await createTestTenant();
    const { event, contact } = await makeEventAndContact();

    const first = await withTenant(tenantId, (db) =>
      registerContact(db, { tenantId, eventId: event.id, contactId: contact.id, actorType: "USER", actorId: "test" }),
    );
    const second = await withTenant(tenantId, (db) =>
      registerContact(db, { tenantId, eventId: event.id, contactId: contact.id, actorType: "USER", actorId: "test" }),
    );
    expect(second.id).toBe(first.id);

    const { registrations } = await withTenant(tenantId, (db) => getEventWithRegistrations(db, tenantId, event.id));
    expect(registrations).toHaveLength(1);
  });

  it("updates a registration's attendance status", async () => {
    tenantId = await createTestTenant();
    const { event, contact } = await makeEventAndContact();
    const registration = await withTenant(tenantId, (db) =>
      registerContact(db, { tenantId, eventId: event.id, contactId: contact.id, actorType: "USER", actorId: "test" }),
    );

    const updated = await withTenant(tenantId, (db) =>
      setRegistrationStatus(db, { tenantId, registrationId: registration.id, status: "attended", actorId: "test" }),
    );
    expect((updated.properties as Record<string, unknown>).status).toBe("attended");
  });

  it("rejects an invalid status", async () => {
    tenantId = await createTestTenant();
    const { event, contact } = await makeEventAndContact();
    const registration = await withTenant(tenantId, (db) =>
      registerContact(db, { tenantId, eventId: event.id, contactId: contact.id, actorType: "USER", actorId: "test" }),
    );

    await expect(
      withTenant(tenantId, (db) => setRegistrationStatus(db, { tenantId, registrationId: registration.id, status: "bogus", actorId: "test" })),
    ).rejects.toThrow();
  });
});
