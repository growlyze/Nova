import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { resolveRecordViewer } from "../../lib/recordViewer.js";
import {
  getCampaignAttribution,
  getCommunicationsAnalytics,
  getDealSplitAttribution,
  getEmailHealthReport,
  getMultiTouchAttribution,
  getOverview,
  getPropertyBreakdown,
} from "./reportsService.js";
import { createSavedReport, deleteSavedReport, getSavedReportResult, listSavedReports } from "./savedReportsService.js";

const BreakdownQuery = z.object({ objectType: z.string().min(1), property: z.string().min(1) });
const SavedReportBody = z.object({
  name: z.string().min(1),
  objectType: z.string().min(1),
  property: z.string().min(1),
});

export async function reportsRoutes(app: FastifyInstance) {
  app.get("/reports/overview", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      return getOverview(db, session.tenantId, viewer);
    });
  });

  // Not visibility-gated (no viewer resolution) - EmailSendLog/CallActivity/
  // SmsMessage are activity logs, not CrmRecords, same posture as
  // trackingService.ts's getRecordTimeline.
  app.get("/reports/communications", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => getCommunicationsAnalytics(db, session.tenantId));
  });

  // Not visibility-gated (no viewer resolution) - same posture as
  // /reports/communications above: EmailBlast/EmailSendLog/EmailSuppression
  // aren't CrmRecords, and this is account-wide deliverability health, not
  // a per-record view.
  app.get("/reports/email-health", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => getEmailHealthReport(db, session.tenantId));
  });

  app.get("/reports/campaign-attribution", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      return getCampaignAttribution(db, session.tenantId, viewer);
    });
  });

  app.get("/reports/attribution", async (req) => {
    const session = requireSession(req);
    const { model } = z.object({ model: z.enum(["first_touch", "last_touch", "linear"]) }).parse(req.query);
    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      return getMultiTouchAttribution(db, { tenantId: session.tenantId, viewer, model });
    });
  });

  app.get("/reports/split-attribution", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      return getDealSplitAttribution(db, session.tenantId, viewer);
    });
  });

  app.get("/reports/breakdown", async (req) => {
    const session = requireSession(req);
    const { objectType, property } = BreakdownQuery.parse(req.query);
    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      return getPropertyBreakdown(db, {
        tenantId: session.tenantId,
        objectTypeName: objectType,
        propertyName: property,
        viewer,
      });
    });
  });

  app.get("/saved-reports", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listSavedReports(db, session.tenantId));
  });

  app.post("/saved-reports", async (req, reply) => {
    const session = requireSession(req);
    const body = SavedReportBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createSavedReport(db, {
        tenantId: session.tenantId,
        name: body.name,
        objectTypeName: body.objectType,
        propertyName: body.property,
        createdBy: session.userId,
      }),
    );
    return reply.code(201).send(created);
  });

  app.delete("/saved-reports/:id", async (req, reply) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    await withTenant(session.tenantId, (db) => deleteSavedReport(db, session.tenantId, id));
    return reply.code(204).send();
  });

  app.get("/saved-reports/:id/result", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      return getSavedReportResult(db, session.tenantId, id, viewer);
    });
  });
}
