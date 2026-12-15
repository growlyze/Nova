import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { requireObjectAction } from "../../lib/roles.js";
import { resolveRecordViewer } from "../../lib/recordViewer.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { getRecord } from "../records/recordsService.js";
import { logEngagement } from "./engagementsService.js";
import { CALL_OUTCOMES } from "../calling/callingService.js";

const EngagementBody = z.discriminatedUnion("type", [
  z.object({ type: z.literal("note"), body: z.string().min(1) }),
  z.object({
    type: z.literal("call"),
    direction: z.enum(["INBOUND", "OUTBOUND"]),
    durationSeconds: z.coerce.number().int().min(0).optional(),
    notes: z.string().optional(),
    outcome: z.enum(CALL_OUTCOMES).optional(),
  }),
  z.object({ type: z.literal("task"), subject: z.string().min(1), dueDate: z.string().optional() }),
  z.object({
    type: z.literal("meeting"),
    title: z.string().min(1),
    startTime: z.string().min(1),
    durationMinutes: z.coerce.number().int().min(5).max(480).optional(),
  }),
]);

export async function engagementsRoutes(app: FastifyInstance) {
  // Same nesting/auth shape as recordsRoutes.ts's
  // GET /records/:objectTypeName/:id/property-history/:propertyName -
  // gated by both object-level "edit" permission and the record's own
  // visibility rules (team-restricted records), not just tenant membership.
  app.post("/records/:objectTypeName/:id/engagements", async (req, reply) => {
    const session = requireSession(req);
    const { objectTypeName, id } = req.params as { objectTypeName: string; id: string };
    const input = EngagementBody.parse(req.body);
    const objectType = await withTenant(session.tenantId, (db) => getObjectTypeByName(db, session.tenantId, objectTypeName));
    await requireObjectAction(req, { objectTypeId: objectType.id, action: "edit", recordId: id });

    const created = await withTenant(session.tenantId, async (db) => {
      const viewer = await resolveRecordViewer(db, session);
      await getRecord(db, session.tenantId, id, viewer); // visibility-gated, throws 404 if not visible
      return logEngagement(db, {
        tenantId: session.tenantId,
        objectType: objectTypeName,
        recordId: id,
        actorType: "USER",
        actorId: session.userId,
        input,
      });
    });
    return reply.code(201).send(created);
  });
}
