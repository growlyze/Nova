import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createSlaRule, getSlaStatusForRecord } from "./slaService.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("getSlaStatusForRecord", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("returns on_track for a record well within its SLA window", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const ticketType = await getObjectTypeByName(db, tenantId, "ticket");
      await createSlaRule(db, {
        tenantId,
        objectTypeName: "ticket",
        name: "First response",
        conditionProperty: "status",
        conditionOperator: "not_equals",
        conditionValue: "closed",
        thresholdHours: 4,
        actionProperty: "sla_status",
        actionValue: "breached",
      });

      const record = await createRecord(db, {
        tenantId,
        objectTypeId: ticketType.id,
        properties: { subject: "Login broken", status: "open" },
        actorType: "USER",
        actorId: "test",
      });

      const [entry] = await getSlaStatusForRecord(db, tenantId, ticketType.id, record);
      expect(entry.name).toBe("First response");
      expect(entry.status).toBe("on_track");
      expect(entry.actionApplied).toBe(false);
    });
  });

  it("returns overdue once past the threshold, and at_risk inside the last 25% of the window", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const ticketType = await getObjectTypeByName(db, tenantId, "ticket");
      await createSlaRule(db, {
        tenantId,
        objectTypeName: "ticket",
        name: "Time to close",
        conditionProperty: "status",
        conditionOperator: "not_equals",
        conditionValue: "closed",
        thresholdHours: 4,
        actionProperty: "sla_status",
        actionValue: "breached",
      });

      const overdueRecord = await createRecord(db, {
        tenantId,
        objectTypeId: ticketType.id,
        properties: { subject: "Overdue ticket", status: "open" },
        actorType: "USER",
        actorId: "test",
      });
      await db.crmRecord.update({ where: { id: overdueRecord.id }, data: { createdAt: new Date(Date.now() - 5 * 3600_000) } });
      const overdueReloaded = await db.crmRecord.findUniqueOrThrow({ where: { id: overdueRecord.id } });

      const [overdueEntry] = await getSlaStatusForRecord(db, tenantId, ticketType.id, overdueReloaded);
      expect(overdueEntry.status).toBe("overdue");

      const atRiskRecord = await createRecord(db, {
        tenantId,
        objectTypeId: ticketType.id,
        properties: { subject: "At-risk ticket", status: "open" },
        actorType: "USER",
        actorId: "test",
      });
      // 3.5h into a 4h window - 0.5h (12.5%) remaining, inside the <=25% at_risk band.
      await db.crmRecord.update({ where: { id: atRiskRecord.id }, data: { createdAt: new Date(Date.now() - 3.5 * 3600_000) } });
      const atRiskReloaded = await db.crmRecord.findUniqueOrThrow({ where: { id: atRiskRecord.id } });

      const [atRiskEntry] = await getSlaStatusForRecord(db, tenantId, ticketType.id, atRiskReloaded);
      expect(atRiskEntry.status).toBe("at_risk");
    });
  });

  it("excludes rules whose condition no longer matches, and reports actionApplied once the escalation has fired", async () => {
    tenantId = await createTestTenant();
    await withTenant(tenantId, async (db) => {
      const ticketType = await getObjectTypeByName(db, tenantId, "ticket");
      await createSlaRule(db, {
        tenantId,
        objectTypeName: "ticket",
        name: "First response",
        conditionProperty: "status",
        conditionOperator: "not_equals",
        conditionValue: "closed",
        thresholdHours: 1,
        actionProperty: "sla_status",
        actionValue: "breached",
      });

      const closedRecord = await createRecord(db, {
        tenantId,
        objectTypeId: ticketType.id,
        properties: { subject: "Already closed", status: "closed" },
        actorType: "USER",
        actorId: "test",
      });
      expect(await getSlaStatusForRecord(db, tenantId, ticketType.id, closedRecord)).toEqual([]);

      const breachedRecord = await createRecord(db, {
        tenantId,
        objectTypeId: ticketType.id,
        properties: { subject: "Already escalated", status: "open", sla_status: "breached" },
        actorType: "USER",
        actorId: "test",
      });
      const [entry] = await getSlaStatusForRecord(db, tenantId, ticketType.id, breachedRecord);
      expect(entry.status).toBe("overdue");
      expect(entry.actionApplied).toBe(true);
    });
  });
});
