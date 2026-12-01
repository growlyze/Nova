import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { createScoringRule, deleteScoringRule, getLeadScore, getLeadScores, listScoringRules } from "./scoringService.js";

const OPERATORS = ["equals", "not_equals", "contains", "is_empty", "is_not_empty", "greater_than", "less_than"] as const;

const CreateRuleBody = z.object({
  propertyName: z.string().min(1),
  operator: z.enum(OPERATORS),
  value: z.string().optional(),
  points: z.number().int(),
});

export async function scoringRoutes(app: FastifyInstance) {
  app.get("/object-types/:objectTypeName/scoring-rules", async (req) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    return withTenant(session.tenantId, (db) => listScoringRules(db, session.tenantId, objectTypeName));
  });

  app.post("/object-types/:objectTypeName/scoring-rules", async (req, reply) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    const body = CreateRuleBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createScoringRule(db, { tenantId: session.tenantId, objectTypeName, ...body }),
    );
    return reply.code(201).send(created);
  });

  app.delete("/scoring-rules/:ruleId", async (req, reply) => {
    const session = requireSession(req);
    const { ruleId } = req.params as { ruleId: string };
    await withTenant(session.tenantId, (db) => deleteScoringRule(db, session.tenantId, ruleId));
    return reply.code(204).send();
  });

  app.get("/object-types/:objectTypeName/lead-scores", async (req) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    return withTenant(session.tenantId, (db) => getLeadScores(db, session.tenantId, objectTypeName));
  });

  app.get("/records/:objectTypeName/:id/lead-score", async (req) => {
    const session = requireSession(req);
    const { objectTypeName, id } = req.params as { objectTypeName: string; id: string };
    return withTenant(session.tenantId, (db) => getLeadScore(db, session.tenantId, objectTypeName, id));
  });
}
