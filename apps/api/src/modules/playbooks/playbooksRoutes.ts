import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { createPlaybook, deletePlaybook, getPlaybook, listPlaybooks, updatePlaybook } from "./playbooksService.js";

const CreatePlaybookBody = z.object({
  title: z.string().min(1),
  objectTypeName: z.string().optional(),
  body: z.string().min(1),
});

export async function playbooksRoutes(app: FastifyInstance) {
  app.get("/playbooks", async (req) => {
    const session = requireSession(req);
    const { objectTypeName } = req.query as { objectTypeName?: string };
    return withTenant(session.tenantId, (db) => listPlaybooks(db, session.tenantId, objectTypeName));
  });

  app.get("/playbooks/:playbookId", async (req) => {
    const session = requireSession(req);
    const { playbookId } = req.params as { playbookId: string };
    return withTenant(session.tenantId, (db) => getPlaybook(db, session.tenantId, playbookId));
  });

  app.post("/playbooks", async (req, reply) => {
    const session = requireSession(req);
    const body = CreatePlaybookBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createPlaybook(db, { tenantId: session.tenantId, ...body, actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/playbooks/:playbookId", async (req) => {
    const session = requireSession(req);
    const { playbookId } = req.params as { playbookId: string };
    const body = z
      .object({ title: z.string().min(1).optional(), objectTypeName: z.string().nullable().optional(), body: z.string().min(1).optional() })
      .parse(req.body);
    return withTenant(session.tenantId, (db) => updatePlaybook(db, { tenantId: session.tenantId, playbookId, ...body }));
  });

  app.delete("/playbooks/:playbookId", async (req, reply) => {
    const session = requireSession(req);
    const { playbookId } = req.params as { playbookId: string };
    await withTenant(session.tenantId, (db) => deletePlaybook(db, session.tenantId, playbookId));
    return reply.code(204).send();
  });
}
