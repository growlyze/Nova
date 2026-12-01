import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { createSlaRule, deleteSlaRule, listSlaRules, setSlaRuleActive } from "./slaService.js";

const OPERATORS = ["equals", "not_equals", "contains", "is_empty", "is_not_empty", "greater_than", "less_than"] as const;

const CreateRuleBody = z.object({
  name: z.string().min(1),
  conditionProperty: z.string().min(1),
  conditionOperator: z.enum(OPERATORS),
  conditionValue: z.string().optional(),
  thresholdHours: z.number().positive(),
  actionProperty: z.string().min(1),
  actionValue: z.string().min(1),
});

export async function slaRoutes(app: FastifyInstance) {
  app.get("/object-types/:objectTypeName/sla-rules", async (req) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    return withTenant(session.tenantId, (db) => listSlaRules(db, session.tenantId, objectTypeName));
  });

  app.post("/object-types/:objectTypeName/sla-rules", async (req, reply) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    const body = CreateRuleBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createSlaRule(db, { tenantId: session.tenantId, objectTypeName, ...body }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/sla-rules/:ruleId", async (req) => {
    const session = requireSession(req);
    const { ruleId } = req.params as { ruleId: string };
    const { isActive } = z.object({ isActive: z.boolean() }).parse(req.body);
    return withTenant(session.tenantId, (db) => setSlaRuleActive(db, session.tenantId, ruleId, isActive));
  });

  app.delete("/sla-rules/:ruleId", async (req, reply) => {
    const session = requireSession(req);
    const { ruleId } = req.params as { ruleId: string };
    await withTenant(session.tenantId, (db) => deleteSlaRule(db, session.tenantId, ruleId));
    return reply.code(204).send();
  });
}
