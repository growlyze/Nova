import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { createAbTest, deleteAbTest, getAbTestResults, listAbTests, setAbTestActive } from "./abTestsService.js";

const CreateBody = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "lowercase letters, numbers, and dashes only"),
  name: z.string().min(1),
  variantAPageId: z.string().uuid(),
  variantBPageId: z.string().uuid(),
  trafficSplitPercentA: z.number().int().min(0).max(100).optional(),
  ctaText: z.string().min(1),
  ctaUrl: z.string().url(),
});

export async function abTestsRoutes(app: FastifyInstance) {
  app.get("/ab-tests", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listAbTests(db, session.tenantId));
  });

  app.post("/ab-tests", async (req, reply) => {
    const session = requireSession(req);
    const body = CreateBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) => createAbTest(db, { tenantId: session.tenantId, ...body }));
    return reply.code(201).send(created);
  });

  app.get("/ab-tests/:testId/results", async (req) => {
    const session = requireSession(req);
    const { testId } = req.params as { testId: string };
    return withTenant(session.tenantId, (db) => getAbTestResults(db, session.tenantId, testId));
  });

  app.patch("/ab-tests/:testId", async (req) => {
    const session = requireSession(req);
    const { testId } = req.params as { testId: string };
    const { isActive } = z.object({ isActive: z.boolean() }).parse(req.body);
    return withTenant(session.tenantId, (db) => setAbTestActive(db, session.tenantId, testId, isActive));
  });

  app.delete("/ab-tests/:testId", async (req, reply) => {
    const session = requireSession(req);
    const { testId } = req.params as { testId: string };
    await withTenant(session.tenantId, (db) => deleteAbTest(db, session.tenantId, testId));
    return reply.code(204).send();
  });
}
