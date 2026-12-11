import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import {
  createAssociation,
  createAssociationDefinition,
  deleteAssociationDefinition,
  listAssociationDefinitions,
  setAssociationPrimary,
} from "./associationsService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("primary company / structured association labels", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  async function makeContactAndCompanies() {
    return withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const companyType = await getObjectTypeByName(db, tenantId, "company");
      const contact = await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { first_name: "Jane" }, actorType: "USER", actorId: "test" });
      const companyA = await createRecord(db, { tenantId, objectTypeId: companyType.id, properties: { name: "A Corp" }, actorType: "USER", actorId: "test" });
      const companyB = await createRecord(db, { tenantId, objectTypeId: companyType.id, properties: { name: "B Corp" }, actorType: "USER", actorId: "test" });
      return { contact, companyA, companyB };
    });
  }

  it("auto-marks the first and only association to an object type as primary", async () => {
    tenantId = await createTestTenant();
    const { contact, companyA } = await makeContactAndCompanies();

    const association = await withTenant(tenantId, (db) =>
      createAssociation(db, {
        tenantId,
        fromRecordId: contact.id,
        toRecordId: companyA.id,
        fromObjectType: "contact",
        toObjectType: "company",
        label: "employer",
        actorType: "USER",
        actorId: "test",
      }),
    );

    expect(association.isPrimary).toBe(true);
  });

  it("leaves every later association to the same object type non-primary until reassigned", async () => {
    tenantId = await createTestTenant();
    const { contact, companyA, companyB } = await makeContactAndCompanies();

    const first = await withTenant(tenantId, (db) =>
      createAssociation(db, { tenantId, fromRecordId: contact.id, toRecordId: companyA.id, fromObjectType: "contact", toObjectType: "company", label: "employer", actorType: "USER", actorId: "test" }),
    );
    const second = await withTenant(tenantId, (db) =>
      createAssociation(db, { tenantId, fromRecordId: contact.id, toRecordId: companyB.id, fromObjectType: "contact", toObjectType: "company", label: "subsidiary", actorType: "USER", actorId: "test" }),
    );

    expect(first.isPrimary).toBe(true);
    expect(second.isPrimary).toBe(false);

    // Reassigning primary to the second association un-marks the first.
    const reassigned = await withTenant(tenantId, (db) =>
      setAssociationPrimary(db, { tenantId, associationId: second.id, isPrimary: true, actorType: "USER", actorId: "test" }),
    );
    expect(reassigned.isPrimary).toBe(true);

    await withTenant(tenantId, async (db) => {
      const refreshedFirst = await db.association.findUniqueOrThrow({ where: { id: first.id } });
      expect(refreshedFirst.isPrimary).toBe(false);
    });
  });

  it("CRUDs pre-defined association-label picklists independent of any actual association", async () => {
    tenantId = await createTestTenant();

    const created = await withTenant(tenantId, (db) =>
      createAssociationDefinition(db, { tenantId, fromObjectType: "contact", toObjectType: "company", label: "decision_maker" }),
    );
    expect(created.label).toBe("decision_maker");

    const list = await withTenant(tenantId, (db) => listAssociationDefinitions(db, tenantId, { fromObjectType: "contact", toObjectType: "company" }));
    expect(list.map((d) => d.label)).toContain("decision_maker");

    await withTenant(tenantId, (db) => deleteAssociationDefinition(db, { tenantId, definitionId: created.id }));
    const afterDelete = await withTenant(tenantId, (db) => listAssociationDefinitions(db, tenantId, { fromObjectType: "contact", toObjectType: "company" }));
    expect(afterDelete.map((d) => d.label)).not.toContain("decision_maker");
  });
});
