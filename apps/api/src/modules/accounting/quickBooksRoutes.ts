import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import {
  disconnectQuickBooks,
  getQuickBooksAuthUrl,
  getQuickBooksConnectionStatus,
  pushQuoteToQuickBooks,
} from "./quickBooksService.js";

const SyncBody = z.object({ quoteId: z.string().min(1) });

export async function quickBooksRoutes(app: FastifyInstance) {
  app.get("/integrations/quickbooks/status", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => getQuickBooksConnectionStatus(db, session.tenantId));
  });

  app.get("/integrations/quickbooks/connect", async (req) => {
    const session = requireSession(req);
    return { url: getQuickBooksAuthUrl({ tenantId: session.tenantId, userId: session.userId }) };
  });

  app.delete("/integrations/quickbooks", async (req, reply) => {
    const session = requireSession(req);
    await withTenant(session.tenantId, (db) => disconnectQuickBooks(db, { tenantId: session.tenantId, actorId: session.userId }));
    return reply.code(204).send();
  });

  app.post("/integrations/quickbooks/sync", async (req, reply) => {
    const session = requireSession(req);
    const { quoteId } = SyncBody.parse(req.body);
    try {
      await withTenant(session.tenantId, (db) => pushQuoteToQuickBooks(db, { tenantId: session.tenantId, quoteId }));
    } catch (err) {
      return reply.code(412).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });
}
