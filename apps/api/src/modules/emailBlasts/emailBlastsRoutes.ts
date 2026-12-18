import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import {
  createEmailBlast,
  deleteEmailBlast,
  finalizeEmailBlastTest,
  getEmailBlast,
  listEmailBlastVariantStats,
  listEmailBlasts,
  sendEmailBlast,
} from "./emailBlastsService.js";

// Cross-field validation (subjectB set => testPercent/winnerMetric/
// testDurationHours all required) is also enforced in createEmailBlast
// itself (EmailBlastTestConfigError, mapped to a 400 in server.ts) - the
// refine here just gives a slightly earlier/cleaner validation_error for
// the common case of the UI sending a half-filled form.
const CreateBody = z
  .object({
    listId: z.string().uuid(),
    name: z.string().min(1),
    subject: z.string().min(1),
    body: z.string().min(1),
    subjectB: z.string().min(1).optional(),
    testPercent: z.number().int().min(1).max(100).optional(),
    winnerMetric: z.enum(["open_rate", "click_rate"]).optional(),
    testDurationHours: z.number().positive().optional(),
    subscriptionTypeId: z.string().uuid().optional(),
    excludeListId: z.string().uuid().optional(),
    sendTimeOptimized: z.boolean().optional(),
  })
  .refine(
    (data) => !data.subjectB || (data.testPercent !== undefined && data.winnerMetric !== undefined && data.testDurationHours !== undefined),
    { message: "testPercent, winnerMetric, and testDurationHours are all required when subjectB is set" },
  );

export async function emailBlastsRoutes(app: FastifyInstance) {
  app.get("/email-blasts", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listEmailBlasts(db, session.tenantId));
  });

  app.post("/email-blasts", async (req, reply) => {
    const session = requireSession(req);
    const body = CreateBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) => createEmailBlast(db, { tenantId: session.tenantId, ...body }));
    return reply.code(201).send(created);
  });

  app.get("/email-blasts/:blastId", async (req) => {
    const session = requireSession(req);
    const { blastId } = req.params as { blastId: string };
    return withTenant(session.tenantId, (db) => getEmailBlast(db, session.tenantId, blastId));
  });

  app.post("/email-blasts/:blastId/send", async (req) => {
    const session = requireSession(req);
    const { blastId } = req.params as { blastId: string };
    return withTenant(session.tenantId, (db) => sendEmailBlast(db, { tenantId: session.tenantId, blastId }));
  });

  // Manual "pick a winner now" override (matches HubSpot's own
  // manual-finalize button) - the 5-minute poller
  // (emailBlastTestProcessor.ts) isn't the only way to finalize a test.
  app.post("/email-blasts/:blastId/finalize-test", async (req) => {
    const session = requireSession(req);
    const { blastId } = req.params as { blastId: string };
    return withTenant(session.tenantId, (db) => finalizeEmailBlastTest(db, { tenantId: session.tenantId, blastId }));
  });

  app.get("/email-blasts/:blastId/variant-stats", async (req) => {
    const session = requireSession(req);
    const { blastId } = req.params as { blastId: string };
    return withTenant(session.tenantId, (db) => listEmailBlastVariantStats(db, session.tenantId, blastId));
  });

  app.delete("/email-blasts/:blastId", async (req, reply) => {
    const session = requireSession(req);
    const { blastId } = req.params as { blastId: string };
    await withTenant(session.tenantId, (db) => deleteEmailBlast(db, session.tenantId, blastId));
    return reply.code(204).send();
  });
}
