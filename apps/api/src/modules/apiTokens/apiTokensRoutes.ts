import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { requireCapability } from "../../lib/roles.js";
import { createToken, listTokens, revokeToken, VALID_SCOPES } from "./apiTokensService.js";

const CreateTokenBody = z.object({
  name: z.string().min(1),
  scopes: z.array(z.enum(VALID_SCOPES)).min(1),
});

export async function apiTokensRoutes(app: FastifyInstance) {
  app.get("/api-tokens", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listTokens(db, session.tenantId));
  });

  app.post("/api-tokens", async (req, reply) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_integrations");
    const body = CreateTokenBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createToken(db, { tenantId: session.tenantId, name: body.name, scopes: body.scopes, createdBy: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.delete("/api-tokens/:tokenId", async (req, reply) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_integrations");
    const { tokenId } = req.params as { tokenId: string };
    await withTenant(session.tenantId, (db) =>
      revokeToken(db, { tenantId: session.tenantId, tokenId, actorId: session.userId }),
    );
    return reply.code(204).send();
  });
}
