import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createPlaybook, listPlaybooks, recordPlaybookUsage, updatePlaybook } from "./playbooksService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("playbooks", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("a type-scoped playbook list includes general playbooks but excludes other-type ones", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      await createPlaybook(db, { tenantId, title: "General script", body: "Hi there", actorId: "u1" });
      await createPlaybook(db, { tenantId, title: "Deal script", objectTypeName: "deal", body: "Deal talk", actorId: "u1" });
      await createPlaybook(db, { tenantId, title: "Contact script", objectTypeName: "contact", body: "Contact talk", actorId: "u1" });

      const dealPlaybooks = await listPlaybooks(db, tenantId, "deal");
      expect(dealPlaybooks.map((p) => p.title).sort()).toEqual(["Deal script", "General script"]);

      const unfiltered = await listPlaybooks(db, tenantId);
      expect(unfiltered).toHaveLength(3);
    });
  });

  it("persists fillable fields and they round-trip through update", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const created = await createPlaybook(db, {
        tenantId,
        title: "Discovery call",
        objectTypeName: "deal",
        body: "Ask about budget",
        fields: ["amount"],
        actorId: "u1",
      });
      expect(created.fields).toEqual(["amount"]);

      const updated = await updatePlaybook(db, { tenantId, playbookId: created.id, fields: ["amount", "stage_id"] });
      expect(updated.fields).toEqual(["amount", "stage_id"]);
    });
  });

  it("tracks usage count per playbook independently", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const a = await createPlaybook(db, { tenantId, title: "Script A", body: "A", actorId: "u1" });
      const b = await createPlaybook(db, { tenantId, title: "Script B", body: "B", actorId: "u1" });

      let listed = await listPlaybooks(db, tenantId);
      expect(listed.find((p) => p.id === a.id)?.usageCount).toBe(0);
      expect(listed.find((p) => p.id === b.id)?.usageCount).toBe(0);

      await recordPlaybookUsage(db, { tenantId, playbookId: a.id, objectType: "deal", recordId: "rec-1", actorId: "u1" });
      await recordPlaybookUsage(db, { tenantId, playbookId: a.id, objectType: "deal", recordId: "rec-2", actorId: "u1" });

      listed = await listPlaybooks(db, tenantId);
      expect(listed.find((p) => p.id === a.id)?.usageCount).toBe(2);
      expect(listed.find((p) => p.id === b.id)?.usageCount).toBe(0);
    });
  });
});
