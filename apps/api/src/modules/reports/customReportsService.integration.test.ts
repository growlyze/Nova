import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createCustomReport, getCustomReportResult } from "./customReportsService.js";
import { getReportTemplate, REPORT_TEMPLATES } from "./reportTemplates.js";
import { createRecord } from "../records/recordsService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";

const dbAvailable = await isDbAvailable();

describe("reportTemplates", () => {
  it("getReportTemplate finds a known template and returns undefined for an unknown key", () => {
    expect(getReportTemplate("contacts_by_lifecycle_stage")?.label).toBe("Contacts by lifecycle stage");
    expect(getReportTemplate("not_a_real_template")).toBeUndefined();
  });

  it("every template references fields consistent with its own aggregate", () => {
    for (const t of REPORT_TEMPLATES) {
      if (t.aggregate !== "COUNT") {
        expect(t.valueProperty).toBeTruthy();
      }
    }
  });
});

describe.skipIf(!dbAvailable)("creating a custom report from a template", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("creates a report using the template's canned config and produces a real breakdown", async () => {
    tenantId = await createTestTenant();
    const template = getReportTemplate("contacts_by_lifecycle_stage")!;

    await withTenant(tenantId, async (db) => {
      const contactType = await getObjectTypeByName(db, tenantId, "contact");
      await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "A", lifecycle_stage: "lead" },
        actorType: "USER",
        actorId: "test",
      });
      await createRecord(db, {
        tenantId,
        objectTypeId: contactType.id,
        properties: { first_name: "B", lifecycle_stage: "customer" },
        actorType: "USER",
        actorId: "test",
      });

      const report = await createCustomReport(db, {
        tenantId,
        name: template.label,
        objectTypeName: template.objectTypeName,
        groupByProperty: template.groupByProperty,
        aggregate: template.aggregate,
        valueProperty: template.valueProperty,
        chartType: template.chartType,
        createdBy: "test",
      });
      expect(report.name).toBe("Contacts by lifecycle stage");

      const result = await getCustomReportResult(db, { tenantId, reportId: report.id, viewer: { isAdminOrOwner: true, teamIds: [] } });
      const values = result.breakdown.map((b) => b.group).sort();
      expect(values).toEqual(["customer", "lead"]);
    });
  });

  it("an optional name override replaces the template's own label", async () => {
    tenantId = await createTestTenant();
    const template = getReportTemplate("tasks_by_status")!;

    await withTenant(tenantId, async (db) => {
      const report = await createCustomReport(db, {
        tenantId,
        name: "My custom name",
        objectTypeName: template.objectTypeName,
        groupByProperty: template.groupByProperty,
        aggregate: template.aggregate,
        valueProperty: template.valueProperty,
        chartType: template.chartType,
        createdBy: "test",
      });
      expect(report.name).toBe("My custom name");
    });
  });
});
