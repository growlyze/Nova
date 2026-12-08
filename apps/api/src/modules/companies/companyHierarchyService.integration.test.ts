import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createRecord } from "../records/recordsService.js";
import { getCompanyHierarchy, InvalidParentCompanyError, setCompanyParent } from "./companyHierarchyService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("company parent/child hierarchy", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("setting a parent is reflected in both the child's ancestors and the parent's children", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const companyType = await getObjectTypeByName(db, tenantId, "company");
      const parent = await createRecord(db, {
        tenantId,
        objectTypeId: companyType.id,
        properties: { name: "Acme Corp" },
        actorType: "USER",
        actorId: "test",
      });
      const child = await createRecord(db, {
        tenantId,
        objectTypeId: companyType.id,
        properties: { name: "Acme East" },
        actorType: "USER",
        actorId: "test",
      });

      await setCompanyParent(db, { tenantId, companyId: child.id, parentCompanyId: parent.id, actorType: "USER", actorId: "test" });

      const childHierarchy = await getCompanyHierarchy(db, tenantId, child.id);
      expect(childHierarchy.ancestors).toHaveLength(1);
      expect(childHierarchy.ancestors[0].id).toBe(parent.id);

      const parentHierarchy = await getCompanyHierarchy(db, tenantId, parent.id);
      expect(parentHierarchy.children).toHaveLength(1);
      expect(parentHierarchy.children[0].id).toBe(child.id);
    });
  });

  it("setting a new parent replaces the old one - a company only ever has one parent", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const companyType = await getObjectTypeByName(db, tenantId, "company");
      const parentA = await createRecord(db, { tenantId, objectTypeId: companyType.id, properties: { name: "A" }, actorType: "USER", actorId: "test" });
      const parentB = await createRecord(db, { tenantId, objectTypeId: companyType.id, properties: { name: "B" }, actorType: "USER", actorId: "test" });
      const child = await createRecord(db, { tenantId, objectTypeId: companyType.id, properties: { name: "Child" }, actorType: "USER", actorId: "test" });

      await setCompanyParent(db, { tenantId, companyId: child.id, parentCompanyId: parentA.id, actorType: "USER", actorId: "test" });
      await setCompanyParent(db, { tenantId, companyId: child.id, parentCompanyId: parentB.id, actorType: "USER", actorId: "test" });

      const hierarchy = await getCompanyHierarchy(db, tenantId, child.id);
      expect(hierarchy.ancestors).toHaveLength(1);
      expect(hierarchy.ancestors[0].id).toBe(parentB.id);

      const parentAHierarchy = await getCompanyHierarchy(db, tenantId, parentA.id);
      expect(parentAHierarchy.children).toHaveLength(0);
    });
  });

  it("clearing a parent (null) removes it without error", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const companyType = await getObjectTypeByName(db, tenantId, "company");
      const parent = await createRecord(db, { tenantId, objectTypeId: companyType.id, properties: { name: "Parent" }, actorType: "USER", actorId: "test" });
      const child = await createRecord(db, { tenantId, objectTypeId: companyType.id, properties: { name: "Child" }, actorType: "USER", actorId: "test" });

      await setCompanyParent(db, { tenantId, companyId: child.id, parentCompanyId: parent.id, actorType: "USER", actorId: "test" });
      await setCompanyParent(db, { tenantId, companyId: child.id, parentCompanyId: null, actorType: "USER", actorId: "test" });

      const hierarchy = await getCompanyHierarchy(db, tenantId, child.id);
      expect(hierarchy.ancestors).toHaveLength(0);
    });
  });

  it("rejects a company as its own parent", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const companyType = await getObjectTypeByName(db, tenantId, "company");
      const company = await createRecord(db, { tenantId, objectTypeId: companyType.id, properties: { name: "Solo" }, actorType: "USER", actorId: "test" });

      await expect(
        setCompanyParent(db, { tenantId, companyId: company.id, parentCompanyId: company.id, actorType: "USER", actorId: "test" }),
      ).rejects.toThrow(InvalidParentCompanyError);
    });
  });

  it("rejects a cycle - a company's descendant cannot become its own ancestor", async () => {
    tenantId = await createTestTenant();

    await withTenant(tenantId, async (db) => {
      const companyType = await getObjectTypeByName(db, tenantId, "company");
      const grandparent = await createRecord(db, { tenantId, objectTypeId: companyType.id, properties: { name: "GP" }, actorType: "USER", actorId: "test" });
      const parent = await createRecord(db, { tenantId, objectTypeId: companyType.id, properties: { name: "P" }, actorType: "USER", actorId: "test" });
      const child = await createRecord(db, { tenantId, objectTypeId: companyType.id, properties: { name: "C" }, actorType: "USER", actorId: "test" });

      await setCompanyParent(db, { tenantId, companyId: parent.id, parentCompanyId: grandparent.id, actorType: "USER", actorId: "test" });
      await setCompanyParent(db, { tenantId, companyId: child.id, parentCompanyId: parent.id, actorType: "USER", actorId: "test" });

      // Grandparent -> Parent -> Child already. Trying to set
      // grandparent's parent to child would close the loop.
      await expect(
        setCompanyParent(db, { tenantId, companyId: grandparent.id, parentCompanyId: child.id, actorType: "USER", actorId: "test" }),
      ).rejects.toThrow(InvalidParentCompanyError);
    });
  });
});
