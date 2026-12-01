import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { disconnectSocialAccount, getSocialAuthUrl, listSocialAccountConnections } from "./socialAccountsService.js";
import { createSocialPost, deleteSocialPost, listSocialPosts, scheduleSocialPost } from "./socialPostsService.js";

const PlatformEnum = z.enum(["FACEBOOK", "LINKEDIN", "TWITTER"]);

export async function socialRoutes(app: FastifyInstance) {
  app.get("/integrations/social/connections", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listSocialAccountConnections(db, session.tenantId));
  });

  app.get("/integrations/social/:platform/connect", async (req) => {
    const session = requireSession(req);
    const { platform } = z.object({ platform: PlatformEnum }).parse(req.params);
    return { authUrl: getSocialAuthUrl(platform, { tenantId: session.tenantId, userId: session.userId }) };
  });

  app.delete("/integrations/social/:platform", async (req, reply) => {
    const session = requireSession(req);
    const { platform } = z.object({ platform: PlatformEnum }).parse(req.params);
    await withTenant(session.tenantId, (db) =>
      disconnectSocialAccount(db, { tenantId: session.tenantId, platform, actorId: session.userId }),
    );
    return reply.code(204).send();
  });

  app.get("/social-posts", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listSocialPosts(db, session.tenantId));
  });

  app.post("/social-posts", async (req, reply) => {
    const session = requireSession(req);
    const body = z.object({ platform: PlatformEnum, content: z.string().min(1) }).parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createSocialPost(db, { tenantId: session.tenantId, ...body, actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/social-posts/:postId/schedule", async (req) => {
    const session = requireSession(req);
    const { postId } = req.params as { postId: string };
    const { scheduledAt } = z.object({ scheduledAt: z.string().datetime() }).parse(req.body);
    return withTenant(session.tenantId, (db) =>
      scheduleSocialPost(db, { tenantId: session.tenantId, postId, scheduledAt: new Date(scheduledAt) }),
    );
  });

  app.delete("/social-posts/:postId", async (req, reply) => {
    const session = requireSession(req);
    const { postId } = req.params as { postId: string };
    await withTenant(session.tenantId, (db) => deleteSocialPost(db, session.tenantId, postId));
    return reply.code(204).send();
  });
}
