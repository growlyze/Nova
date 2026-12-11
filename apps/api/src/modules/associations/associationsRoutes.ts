import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import {
  createAssociation,
  createAssociationDefinition,
  deleteAssociationDefinition,
  listAssociationDefinitions,
  listAssociationsForRecord,
  setAssociationPrimary,
} from "./associationsService.js";

const CreateAssociationBody = z.object({
  fromRecordId: z.string().uuid(),
  toRecordId: z.string().uuid(),
  fromObjectType: z.string().min(1),
  toObjectType: z.string().min(1),
  label: z.string().min(1),
});

const CardinalityEnum = z.enum(["ONE_TO_ONE", "ONE_TO_MANY", "MANY_TO_MANY"]);

const CreateAssociationDefinitionBody = z.object({
  fromObjectType: z.string().min(1),
  toObjectType: z.string().min(1),
  label: z.string().min(1),
  cardinality: CardinalityEnum.optional(),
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

  // Primary company / structured association labels (added 2026-12-11).
  app.patch("/associations/:associationId/primary", async (req) => {
    const session = requireSession(req);
    const { associationId } = req.params as { associationId: string };
    const { isPrimary } = z.object({ isPrimary: z.boolean() }).parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setAssociationPrimary(db, { tenantId: session.tenantId, associationId, isPrimary, actorType: "USER", actorId: session.userId }),
    );
  });

  app.get("/association-definitions", async (req) => {
    const session = requireSession(req);
    const { fromObjectType, toObjectType } = req.query as { fromObjectType?: string; toObjectType?: string };
    return withTenant(session.tenantId, (db) =>
      listAssociationDefinitions(db, session.tenantId, { fromObjectType, toObjectType }),
    );
  });

  app.post("/association-definitions", async (req, reply) => {
    const session = requireSession(req);
    const body = CreateAssociationDefinitionBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) => createAssociationDefinition(db, { tenantId: session.tenantId, ...body }));
    return reply.code(201).send(created);
  });

  app.delete("/association-definitions/:definitionId", async (req, reply) => {
    const session = requireSession(req);
    const { definitionId } = req.params as { definitionId: string };
    await withTenant(session.tenantId, (db) => deleteAssociationDefinition(db, { tenantId: session.tenantId, definitionId }));
    return reply.code(204).send();
  });
}
