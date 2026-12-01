import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { brand } from "@nova/config";
import type { SocialPlatform } from "@prisma/client";
import { handleSocialOAuthCallback, verifySocialConnectState, SOCIAL_PROVIDERS } from "./socialAccountsService.js";

export async function publicSocialCallbackRoutes(app: FastifyInstance) {
  for (const platform of Object.keys(SOCIAL_PROVIDERS) as SocialPlatform[]) {
    const provider = SOCIAL_PROVIDERS[platform];
    app.get(`/integrations/${provider.key}/callback`, async (req, reply) => {
      const query = req.query as { code?: string; state?: string; error?: string };
      if (query.error) return reply.redirect(`${brand.url}/marketplace?social=denied`);
      if (!query.code || !query.state) return reply.redirect(`${brand.url}/marketplace?social=error`);

      try {
        const { tenantId, userId } = verifySocialConnectState(provider, query.state);
        await withTenant(tenantId, (db) => handleSocialOAuthCallback(db, { tenantId, userId, platform, code: query.code! }));
        return reply.redirect(`${brand.url}/marketplace?social=connected`);
      } catch (err) {
        app.log.error(err, `${platform} social oauth callback failed`);
        return reply.redirect(`${brand.url}/marketplace?social=error`);
      }
    });
  }
}
