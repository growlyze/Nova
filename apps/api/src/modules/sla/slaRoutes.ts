import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { requireObjectAction } from "../../lib/roles.js";
import { resolveRecordViewer } from "../../lib/recordViewer.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { getRecord } from "../records/recordsService.js";
import { createSlaRule, deleteSlaRule, getSlaStatusForRecord, listSlaRules, setSlaRuleActive } from "./slaService.js";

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

  // Same nesting/auth shape as smsRoutes.ts's GET /records/:objectTypeName/:id/sms -
  // object-level "view" permission plus the record's own visibility rules.
  app.get("/records/:objectTypeName/:id/sla-status", async (req) => {
    const session = requireSession(req);
    const { objectTypeName, id } = req.params as { objectTypeName: string; id: string };
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "view" });

    return withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      const record = await getRecord(db, session.tenantId, id, viewer); // visibility-gated, throws 404 if not visible
      return getSlaStatusForRecord(db, session.tenantId, objectType.id, record);
    });
  });
}
