import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { disconnectAdAccount, getAdAuthUrl, listAdAccountConnections, syncAdCampaignData } from "./adAccountsService.js";

const PlatformEnum = z.enum(["GOOGLE_ADS", "FACEBOOK_ADS", "LINKEDIN_ADS", "TIKTOK_ADS"]);

export async function adAccountsRoutes(app: FastifyInstance) {
  app.get("/integrations/ads/connections", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listAdAccountConnections(db, session.tenantId));
  });

  app.get("/integrations/ads/:platform/connect", async (req) => {
    const session = requireSession(req);
    const { platform } = z.object({ platform: PlatformEnum }).parse(req.params);
    return { authUrl: getAdAuthUrl(platform, { tenantId: session.tenantId, userId: session.userId }) };
  });

  app.delete("/integrations/ads/:platform", async (req, reply) => {
    const session = requireSession(req);
    const { platform } = z.object({ platform: PlatformEnum }).parse(req.params);
    await withTenant(session.tenantId, (db) => disconnectAdAccount(db, { tenantId: session.tenantId, platform, actorId: session.userId }));
    return reply.code(204).send();
  });

  app.post("/integrations/ads/:platform/sync", async (req, reply) => {
    const session = requireSession(req);
    const { platform } = z.object({ platform: PlatformEnum }).parse(req.params);
    try {
      await withTenant(session.tenantId, (db) => syncAdCampaignData(db, { tenantId: session.tenantId, platform }));
    } catch (err) {
      return reply.code(412).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });
}
