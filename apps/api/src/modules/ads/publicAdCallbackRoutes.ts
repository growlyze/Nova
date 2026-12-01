import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { brand } from "@nova/config";
import type { AdPlatform } from "@prisma/client";
import { handleAdOAuthCallback, verifyAdConnectState, AD_PROVIDERS } from "./adAccountsService.js";

/** Same unauthenticated-by-necessity shape as calendarCallbackRoutes.ts,
 * one route per platform since each platform's provider config (and
 * therefore its state-verification purpose tag) differs - see
 * lib/externalOAuth.ts. Each path is listed in plugins/auth.ts's
 * PUBLIC_ROUTES. */
export async function publicAdCallbackRoutes(app: FastifyInstance) {
  for (const platform of Object.keys(AD_PROVIDERS) as AdPlatform[]) {
    const provider = AD_PROVIDERS[platform];
    app.get(`/integrations/${provider.key}/callback`, async (req, reply) => {
      const query = req.query as { code?: string; state?: string; error?: string };
      if (query.error) return reply.redirect(`${brand.url}/marketplace?ads=denied`);
      if (!query.code || !query.state) return reply.redirect(`${brand.url}/marketplace?ads=error`);

      try {
        const { tenantId, userId } = verifyAdConnectState(provider, query.state);
        await withTenant(tenantId, (db) => handleAdOAuthCallback(db, { tenantId, userId, platform, code: query.code! }));
        return reply.redirect(`${brand.url}/marketplace?ads=connected`);
      } catch (err) {
        app.log.error(err, `${platform} ad oauth callback failed`);
        return reply.redirect(`${brand.url}/marketplace?ads=error`);
      }
    });
  }
}
