import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { brand } from "@nova/config";
import { handleQuickBooksCallback, verifyQuickBooksConnectState } from "./quickBooksService.js";
import { QUICKBOOKS_PROVIDER_KEY } from "./quickBooksOAuth.js";

/** Same unauthenticated-by-necessity shape as publicAdCallbackRoutes.ts -
 * Intuit redirects the user's raw browser here with no bearer token;
 * identity instead comes from the signed `state` param. Also carries an
 * extra `realmId` query param (the QuickBooks company ID) that no other
 * ad/social callback has - see quickBooksOAuth.ts. This path is listed in
 * plugins/auth.ts's PUBLIC_ROUTES. */
export async function publicQuickBooksCallbackRoutes(app: FastifyInstance) {
  app.get(`/integrations/${QUICKBOOKS_PROVIDER_KEY}/callback`, async (req, reply) => {
    const query = req.query as { code?: string; realmId?: string; state?: string; error?: string };
    if (query.error) return reply.redirect(`${brand.url}/marketplace?quickbooks=denied`);
    if (!query.code || !query.realmId || !query.state) return reply.redirect(`${brand.url}/marketplace?quickbooks=error`);

    try {
      const { tenantId, userId } = verifyQuickBooksConnectState(query.state);
      await withTenant(tenantId, (db) =>
        handleQuickBooksCallback(db, { tenantId, userId, code: query.code!, realmId: query.realmId! }),
      );
      return reply.redirect(`${brand.url}/marketplace?quickbooks=connected`);
    } catch (err) {
      app.log.error(err, "quickbooks oauth callback failed");
      return reply.redirect(`${brand.url}/marketplace?quickbooks=error`);
    }
  });
}
