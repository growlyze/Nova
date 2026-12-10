import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { addSplit, listSplits, recalculateSplitAmounts, removeSplit, updateSplitPercent } from "./dealSplitsService.js";

const AddSplitBody = z.object({
  repUserId: z.string().min(1),
  percent: z.number().positive().max(100),
});
const UpdateSplitBody = z.object({
  percent: z.number().positive().max(100),
});

export async function dealSplitsRoutes(app: FastifyInstance) {
  app.get("/deals/:dealId/splits", async (req) => {
    const session = requireSession(req);
    const { dealId } = req.params as { dealId: string };
    return withTenant(session.tenantId, (db) => listSplits(db, session.tenantId, dealId));
  });

  app.post("/deals/:dealId/splits", async (req, reply) => {
    const session = requireSession(req);
    const { dealId } = req.params as { dealId: string };
    const body = AddSplitBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      addSplit(db, {
        tenantId: session.tenantId,
        dealId,
        repUserId: body.repUserId,
        percent: body.percent,
        actorId: session.userId,
      }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/deals/:dealId/splits/:splitId", async (req) => {
    const session = requireSession(req);
    const { dealId, splitId } = req.params as { dealId: string; splitId: string };
    const body = UpdateSplitBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      updateSplitPercent(db, { tenantId: session.tenantId, dealId, splitId, percent: body.percent, actorId: session.userId }),
    );
  });

  app.delete("/deals/:dealId/splits/:splitId", async (req, reply) => {
    const session = requireSession(req);
    const { dealId, splitId } = req.params as { dealId: string; splitId: string };
    await withTenant(session.tenantId, (db) =>
      removeSplit(db, { tenantId: session.tenantId, dealId, splitId, actorId: session.userId }),
    );
    return reply.code(204).send();
  });

  app.post("/deals/:dealId/splits/recalculate", async (req) => {
    const session = requireSession(req);
    const { dealId } = req.params as { dealId: string };
    return withTenant(session.tenantId, (db) =>
      recalculateSplitAmounts(db, { tenantId: session.tenantId, dealId, actorId: session.userId }),
    );
  });
}
