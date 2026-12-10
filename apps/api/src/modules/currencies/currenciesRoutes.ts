import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { resolveBaseCurrencyCode, setBaseCurrency } from "./currenciesService.js";

/**
 * The `currency` object type's own CRUD (create/list/delete a currency)
 * rides the generic /records/currency routes - only the one invariant the
 * generic model can't express (exactly one base currency) gets a bespoke
 * route here, same split as priceBooksRoutes.ts.
 */
export async function currenciesRoutes(app: FastifyInstance) {
  app.get("/currencies/base", async (req) => {
    const session = requireSession(req);
    const code = await withTenant(session.tenantId, (db) => resolveBaseCurrencyCode(db, session.tenantId));
    return { code };
  });

  app.post("/currencies/:currencyId/set-base", async (req, reply) => {
    const session = requireSession(req);
    const { currencyId } = req.params as { currencyId: string };
    await withTenant(session.tenantId, (db) => setBaseCurrency(db, session.tenantId, { currencyId, actorId: session.userId }));
    return reply.code(204).send();
  });
}
