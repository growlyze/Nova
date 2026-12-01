import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { createEmailBlast, deleteEmailBlast, getEmailBlast, listEmailBlasts, sendEmailBlast } from "./emailBlastsService.js";

const CreateBody = z.object({
  listId: z.string().uuid(),
  name: z.string().min(1),
  subject: z.string().min(1),
  body: z.string().min(1),
});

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

  app.delete("/email-blasts/:blastId", async (req, reply) => {
    const session = requireSession(req);
    const { blastId } = req.params as { blastId: string };
    await withTenant(session.tenantId, (db) => deleteEmailBlast(db, session.tenantId, blastId));
    return reply.code(204).send();
  });
}
