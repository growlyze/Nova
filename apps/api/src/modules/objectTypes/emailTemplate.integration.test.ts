import { describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { getObjectTypeByName } from "./objectTypesService.js";
import { createRecord, listRecords } from "../records/recordsService.js";
import { renderTemplate } from "../email/emailSender.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("email_template object type", () => {
  it("is seeded for every new tenant with name/subject/body/category, manageable through the generic record CRUD", async () => {
    const tenantId = await createTestTenant();
    try {
      await withTenant(tenantId, async (db) => {
        const objectType = await getObjectTypeByName(db, tenantId, "email_template");
        const propertyNames = objectType.properties.map((p) => p.name);
        expect(propertyNames).toEqual(expect.arrayContaining(["name", "subject", "body", "category"]));

        const created = await createRecord(db, {
          tenantId,
          objectTypeId: objectType.id,
          properties: {
            name: "Welcome email",
            subject: "Welcome, {{first_name}}!",
            body: "Hi {{first_name}}, thanks for signing up.",
            category: "Onboarding",
          },
          actorType: "USER",
          actorId: "test",
        });

        const listed = await listRecords(db, {
          tenantId,
          objectTypeId: objectType.id,
          viewer: { isAdminOrOwner: true, teamIds: [] },
        });
        expect(listed.map((r) => r.id)).toContain(created.id);
      });
    } finally {
      await cleanupTestTenant(tenantId);
    }
  });

  it("a template's subject/body render through the exact same merge-field engine sequence steps use, with zero new code", () => {
    const properties = { name: "Welcome email", subject: "Welcome, {{first_name}}!", body: "Hi {{first_name}}, enjoy your {{plan}} plan." };
    expect(renderTemplate(properties.subject, { first_name: "Dana" })).toBe("Welcome, Dana!");
    expect(renderTemplate(properties.body, { first_name: "Dana", plan: "Pro" })).toBe("Hi Dana, enjoy your Pro plan.");
  });
});
