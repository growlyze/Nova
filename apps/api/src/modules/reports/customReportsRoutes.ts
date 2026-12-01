import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { resolveRecordViewer } from "../../lib/recordViewer.js";
import { createCustomReport, deleteCustomReport, getCustomReportResult, listCustomReports } from "./customReportsService.js";

const AggregateEnum = z.enum(["COUNT", "SUM", "AVG", "MIN", "MAX"]);
const ChartTypeEnum = z.enum(["BAR", "LINE", "PIE", "NUMBER"]);

const CreateCustomReportBody = z.object({
  name: z.string().min(1),
  objectTypeName: z.string().min(1),
  groupByProperty: z.string().min(1),
  aggregate: AggregateEnum,
  valueProperty: z.string().optional(),
  chartType: ChartTypeEnum,
  joinObjectTypeName: z.string().optional(),
  joinAssociationLabel: z.string().optional(),
});

export async function customReportsRoutes(app: FastifyInstance) {
  app.get("/custom-reports", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listCustomReports(db, session.tenantId));
  });

  app.post("/custom-reports", async (req, reply) => {
    const session = requireSession(req);
    const body = CreateCustomReportBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createCustomReport(db, { tenantId: session.tenantId, ...body, createdBy: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.get("/custom-reports/:reportId/result", async (req) => {
    const session = requireSession(req);
    const { reportId } = req.params as { reportId: string };
    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      return getCustomReportResult(db, { tenantId: session.tenantId, reportId, viewer });
    });
  });

  app.delete("/custom-reports/:reportId", async (req, reply) => {
    const session = requireSession(req);
    const { reportId } = req.params as { reportId: string };
    await withTenant(session.tenantId, (db) => deleteCustomReport(db, session.tenantId, reportId));
    return reply.code(204).send();
  });
}
