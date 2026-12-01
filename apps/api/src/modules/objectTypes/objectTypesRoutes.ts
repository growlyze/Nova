import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { createObjectType, listObjectTypes } from "./objectTypesService.js";

const CreateObjectTypeBody = z.object({
  name: z
    .string()
    .min(1)
    .regex(/^[a-z][a-z0-9_]*$/, "machine name must be lowercase snake_case"),
  label: z.string().min(1),
  pluralLabel: z.string().min(1),
});

export async function objectTypesRoutes(app: FastifyInstance) {
  app.get("/object-types", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listObjectTypes(db, session.tenantId));
  });

  app.post("/object-types", async (req, reply) => {
    const session = requireSession(req);
    const body = CreateObjectTypeBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createObjectType(db, { tenantId: session.tenantId, ...body }),
    );
    return reply.code(201).send(created);
  });
}
