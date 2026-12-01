import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { createAssociation, listAssociationsForRecord } from "./associationsService.js";

const CreateAssociationBody = z.object({
  fromRecordId: z.string().uuid(),
  toRecordId: z.string().uuid(),
  fromObjectType: z.string().min(1),
  toObjectType: z.string().min(1),
  label: z.string().min(1),
});

export async function associationsRoutes(app: FastifyInstance) {
  app.post("/associations", async (req, reply) => {
    const session = requireSession(req);
    const body = CreateAssociationBody.parse(req.body);

    const created = await withTenant(session.tenantId, (db) =>
      createAssociation(db, {
        tenantId: session.tenantId,
        ...body,
        actorType: "USER",
        actorId: session.userId,
      }),
    );
    return reply.code(201).send(created);
  });

  app.get("/records/:objectTypeName/:id/associations", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    return withTenant(session.tenantId, (db) => listAssociationsForRecord(db, session.tenantId, id));
  });
}
