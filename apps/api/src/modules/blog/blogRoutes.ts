import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import {
  createBlogPost,
  deleteBlogPost,
  getBlogPost,
  listBlogPosts,
  scheduleBlogPost,
  setBlogPostStatus,
  updateBlogPostBlocks,
  updateBlogPostMeta,
} from "./blogService.js";

const CreatePostBody = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "lowercase letters, numbers, and dashes only"),
  title: z.string().min(1),
  authorName: z.string().optional(),
});

export async function blogRoutes(app: FastifyInstance) {
  app.get("/blog/posts", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listBlogPosts(db, session.tenantId));
  });

  app.get("/blog/posts/:postId", async (req) => {
    const session = requireSession(req);
    const { postId } = req.params as { postId: string };
    return withTenant(session.tenantId, (db) => getBlogPost(db, session.tenantId, postId));
  });

  app.post("/blog/posts", async (req, reply) => {
    const session = requireSession(req);
    const body = CreatePostBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createBlogPost(db, { tenantId: session.tenantId, ...body, actorType: "USER", actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/blog/posts/:postId/blocks", async (req) => {
    const session = requireSession(req);
    const { postId } = req.params as { postId: string };
    const { blocks } = z.object({ blocks: z.unknown() }).parse(req.body);
    return withTenant(session.tenantId, (db) =>
      updateBlogPostBlocks(db, { tenantId: session.tenantId, postId, blocks, actorType: "USER", actorId: session.userId }),
    );
  });

  app.patch("/blog/posts/:postId/meta", async (req) => {
    const session = requireSession(req);
    const { postId } = req.params as { postId: string };
    const body = z.object({ authorName: z.string().nullable().optional(), tags: z.array(z.string()).optional() }).parse(req.body);
    return withTenant(session.tenantId, (db) => updateBlogPostMeta(db, { tenantId: session.tenantId, postId, ...body }));
  });

  app.patch("/blog/posts/:postId/status", async (req) => {
    const session = requireSession(req);
    const { postId } = req.params as { postId: string };
    const { status } = z.object({ status: z.enum(["DRAFT", "PUBLISHED"]) }).parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setBlogPostStatus(db, { tenantId: session.tenantId, postId, status, actorType: "USER", actorId: session.userId }),
    );
  });

  app.patch("/blog/posts/:postId/schedule", async (req) => {
    const session = requireSession(req);
    const { postId } = req.params as { postId: string };
    const { scheduledAt } = z.object({ scheduledAt: z.string().datetime().nullable() }).parse(req.body);
    return withTenant(session.tenantId, (db) =>
      scheduleBlogPost(db, {
        tenantId: session.tenantId,
        postId,
        scheduledAt: scheduledAt ? new Date(scheduledAt) : null,
        actorType: "USER",
        actorId: session.userId,
      }),
    );
  });

  app.delete("/blog/posts/:postId", async (req, reply) => {
    const session = requireSession(req);
    const { postId } = req.params as { postId: string };
    await withTenant(session.tenantId, (db) => deleteBlogPost(db, session.tenantId, postId));
    return reply.code(204).send();
  });
}
