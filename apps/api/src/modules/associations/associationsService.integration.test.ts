import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { CardinalityViolationError, createAssociation } from "./associationsService.js";
import { createRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";

// Resolved at module load (top-level await), before describe/it are collected -
// `it.skipIf(...)` evaluates its argument immediately, so a value only set
// later inside beforeAll would still be the stale initial value at that point.
const dbAvailable = await isDbAvailable();

describe("createAssociation (cardinality enforcement)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (dbAvailable && tenantId) await cleanupTestTenant(tenantId);
  });

  it.skipIf(!dbAvailable)("MANY_TO_MANY (the default) allows multiple links on both sides", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const companyType = await getObjectTypeByName(db, tenantId, "company");

      const contact = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "Jane" },
        actorType: "USER",
        actorId: "test",
      });
      const companyA = await createRecord(db, {
        tenantId,
        objectTypeId: companyType.id,
        properties: { name: "A Corp" },
        actorType: "USER",
        actorId: "test",
      });
      const companyB = await createRecord(db, {
        tenantId,
        objectTypeId: companyType.id,
        properties: { name: "B Corp" },
        actorType: "USER",
        actorId: "test",
      });

      // Same contact associated with two different companies under the same
      // label must succeed under the default MANY_TO_MANY cardinality.
      await expect(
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
      ).resolves.toBeDefined();

      await expect(
        createAssociation(db, {
          tenantId,
          fromRecordId: contact.id,
          toRecordId: companyB.id,
          fromObjectType: "contact",
          toObjectType: "company",
          label: "employer",
          actorType: "USER",
          actorId: "test",
        }),
      ).resolves.toBeDefined();
    });
  });

  it.skipIf(!dbAvailable)("ONE_TO_ONE rejects a second link on either side", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");

      await db.associationDefinition.create({
        data: {
          tenantId,
          fromObjectType: "contact",
          toObjectType: "contact",
          label: "spouse",
          cardinality: "ONE_TO_ONE",
        },
      });

      const alice = await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { first_name: "Alice" }, actorType: "USER", actorId: "test" });
      const bob = await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { first_name: "Bob" }, actorType: "USER", actorId: "test" });
      const carol = await createRecord(db, { tenantId, objectTypeId: contactType.id, properties: { first_name: "Carol" }, actorType: "USER", actorId: "test" });

      await createAssociation(db, {
        tenantId,
        fromRecordId: alice.id,
        toRecordId: bob.id,
        fromObjectType: "contact",
        toObjectType: "contact",
        label: "spouse",
        actorType: "USER",
        actorId: "test",
      });

      // Alice already has a "spouse" link - a second one must be rejected.
      await expect(
        createAssociation(db, {
          tenantId,
          fromRecordId: alice.id,
          toRecordId: carol.id,
          fromObjectType: "contact",
          toObjectType: "contact",
          label: "spouse",
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow(CardinalityViolationError);
    });
  });
});
