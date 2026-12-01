import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { brand } from "@nova/config";
import { handleOAuthCallback, verifyConnectState } from "./calendarService.js";

/**
 * Unauthenticated by necessity: Google redirects the user's raw browser back
 * here with no bearer token - identity instead comes from the signed `state`
 * param this app generated in GET /integrations/google-calendar/connect (see
 * calendarService.ts -> createConnectState). Registered as its own plugin,
 * separate from the authenticated calendarRoutes, and its exact path is
 * listed in plugins/auth.ts's PUBLIC_ROUTES.
 */
export async function calendarCallbackRoutes(app: FastifyInstance) {
  app.get("/integrations/google-calendar/callback", async (req, reply) => {
    const query = req.query as { code?: string; state?: string; error?: string };

    if (query.error) {
      return reply.redirect(`${brand.url}/?calendar=denied`);
    }
    if (!query.code || !query.state) {
      return reply.redirect(`${brand.url}/?calendar=error`);
    }

    try {
      const { tenantId, userId } = verifyConnectState(query.state);
      await withTenant(tenantId, (db) => handleOAuthCallback(db, { tenantId, userId, code: query.code! }));
      return reply.redirect(`${brand.url}/?calendar=connected`);
    } catch (err) {
      app.log.error(err, "calendar oauth callback failed");
      return reply.redirect(`${brand.url}/?calendar=error`);
    }
  });
}
