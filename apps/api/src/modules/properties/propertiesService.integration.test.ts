import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createProperty, enablePropertyUniqueness, PropertyConflictError, updateProperty } from "./propertiesService.js";
import { createRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";

// Resolved at module load (top-level await), before describe/it are collected -
// `it.skipIf(...)` evaluates its argument immediately, so a value only set
// later inside beforeAll would still be the stale initial value at that point.
const dbAvailable = await isDbAvailable();

describe("enablePropertyUniqueness (retrofit)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (dbAvailable && tenantId) await cleanupTestTenant(tenantId);
  });

  it.skipIf(!dbAvailable)("rejects retrofitting uniqueness when existing records already collide", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");

      // "email" is isUnique: true from the seed - disable it first so two
      // colliding records can actually be created (this test is about the
      // retrofit path, not create-time enforcement, which is covered by the
      // cardinality/uniqueness-at-write-time behavior exercised elsewhere).
      await db.propertyDefinition.updateMany({
        where: { objectTypeId: contactType.id, name: "email" },
        data: { isUnique: false },
      });

      await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "A", email: "dup@example.com" },
        actorType: "USER",
        actorId: "test",
      });
      await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "B", email: "dup@example.com" },
        actorType: "USER",
        actorId: "test",
      });

      await expect(enablePropertyUniqueness(db, tenantId, contactType.id, "email")).rejects.toThrow(
        PropertyConflictError,
      );
    });
  });

  it.skipIf(!dbAvailable)("succeeds and backfills the shadow table when there is no collision", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const companyType = await getObjectTypeByName(db, tenantId, "company");
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: companyType.id,
        properties: { name: "Acme", domain: "acme.com" },
        actorType: "USER",
        actorId: "test",
      });

      // "domain" is already unique from the seed; disable then retrofit to
      // exercise the backfill path explicitly.
      await db.propertyDefinition.updateMany({
        where: { objectTypeId: companyType.id, name: "domain" },
        data: { isUnique: false },
      });
      await db.propertyUniqueValue.deleteMany({ where: { objectTypeId: companyType.id, propertyName: "domain" } });

      await enablePropertyUniqueness(db, tenantId, companyType.id, "domain");

      const shadow = await db.propertyUniqueValue.findFirst({
        where: { objectTypeId: companyType.id, propertyName: "domain", recordId: record.id },
      });
      expect(shadow).not.toBeNull();

      const updated = await db.propertyDefinition.findUnique({
        where: { objectTypeId_name: { objectTypeId: companyType.id, name: "domain" } },
      });
      expect(updated?.isUnique).toBe(true);
    });
  });
});

describe("updateProperty", () => {
  let tenantId: string;

  afterEach(async () => {
    if (dbAvailable && tenantId) await cleanupTestTenant(tenantId);
  });

  it.skipIf(!dbAvailable)("updates label, group, and isPinned on an existing property", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      const updated = await updateProperty(db, {
        tenantId,
        objectTypeId: contactType.id,
        propertyName: "phone",
        label: "Mobile phone",
        group: "Contact details",
        isPinned: true,
      });
      expect(updated.label).toBe("Mobile phone");
      expect(updated.group).toBe("Contact details");
      expect(updated.isPinned).toBe(true);
    });
  });

  it.skipIf(!dbAvailable)("clears group back to ungrouped when passed null", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      await updateProperty(db, { tenantId, objectTypeId: contactType.id, propertyName: "email", group: null });
      const updated = await db.propertyDefinition.findUnique({
        where: { objectTypeId_name: { objectTypeId: contactType.id, name: "email" } },
      });
      expect(updated?.group).toBeNull();
      // isPinned untouched since it wasn't passed.
      expect(updated?.isPinned).toBe(true);
    });
  });

  it.skipIf(!dbAvailable)("throws for a property that doesn't exist on this object type", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      await expect(
        updateProperty(db, { tenantId, objectTypeId: contactType.id, propertyName: "nope", label: "x" }),
      ).rejects.toThrow();
    });
  });
});

describe("FILE field type (added 2026-12-15)", () => {
  let tenantId: string;

  afterEach(async () => {
    if (dbAvailable && tenantId) await cleanupTestTenant(tenantId);
  });

  it.skipIf(!dbAvailable)("stores and returns the uploaded file's URL like any other string property", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      await createProperty(db, {
        tenantId,
        objectTypeId: contactType.id,
        name: "resume",
        label: "Resume",
        fieldType: "FILE",
      });
      const record = await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "A", resume: "https://files.example.com/tenant/resume.pdf" },
        actorType: "USER",
        actorId: "test",
      });
      expect((record.properties as Record<string, unknown>).resume).toBe("https://files.example.com/tenant/resume.pdf");
    });
  });
});
