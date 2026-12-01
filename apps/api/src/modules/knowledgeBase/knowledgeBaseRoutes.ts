import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { createArticle, getArticle, listArticles, setArticleStatus, updateArticle } from "./knowledgeBaseService.js";

const CreateBody = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "lowercase letters, numbers, and dashes only"),
  title: z.string().min(1),
  body: z.string().default(""),
});
const UpdateBody = z.object({ title: z.string().optional(), body: z.string().optional() });

export async function knowledgeBaseRoutes(app: FastifyInstance) {
  app.get("/kb-articles", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listArticles(db, session.tenantId));
  });

  app.post("/kb-articles", async (req, reply) => {
    const session = requireSession(req);
    const body = CreateBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createArticle(db, { tenantId: session.tenantId, ...body, actorType: "USER", actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.get("/kb-articles/:articleId", async (req) => {
    const session = requireSession(req);
    const { articleId } = req.params as { articleId: string };
    return withTenant(session.tenantId, (db) => getArticle(db, session.tenantId, articleId));
  });

  app.patch("/kb-articles/:articleId", async (req) => {
    const session = requireSession(req);
    const { articleId } = req.params as { articleId: string };
    const body = UpdateBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      updateArticle(db, { tenantId: session.tenantId, articleId, ...body, actorType: "USER", actorId: session.userId }),
    );
  });

  app.patch("/kb-articles/:articleId/status", async (req) => {
    const session = requireSession(req);
    const { articleId } = req.params as { articleId: string };
    const { status } = z.object({ status: z.enum(["DRAFT", "PUBLISHED"]) }).parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setArticleStatus(db, { tenantId: session.tenantId, articleId, status, actorType: "USER", actorId: session.userId }),
    );
  });
}
