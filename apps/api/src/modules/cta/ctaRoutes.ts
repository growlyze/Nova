import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { brand } from "@nova/config";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { createCta, deleteCta, getCtaAnalytics, listCtas } from "./ctaService.js";

const CreateBody = z.object({
  name: z.string().min(1),
  buttonText: z.string().min(1),
  targetUrl: z.string().min(1),
});

export async function ctaRoutes(app: FastifyInstance) {
  app.get("/ctas", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, async (db) => {
      const [ctas, tenant] = await Promise.all([listCtas(db, session.tenantId), db.tenant.findUniqueOrThrow({ where: { id: session.tenantId } })]);
      return ctas.map((c) => ({ ...c, embedUrl: `${brand.url}/public/cta/${tenant.slug}/${c.id}` }));
    });
  });

  app.post("/ctas", async (req, reply) => {
    const session = requireSession(req);
    const body = CreateBody.parse(req.body);
    const { created, tenant } = await withTenant(session.tenantId, async (db) => {
      const created = await createCta(db, {
        tenantId: session.tenantId,
        name: body.name,
        buttonText: body.buttonText,
        targetUrl: body.targetUrl,
        createdBy: session.userId,
      });
      const tenant = await db.tenant.findUniqueOrThrow({ where: { id: session.tenantId } });
      return { created, tenant };
    });
    return reply.code(201).send({ ...created, embedUrl: `${brand.url}/public/cta/${tenant.slug}/${created.id}` });
  });

  app.delete("/ctas/:id", async (req, reply) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    await withTenant(session.tenantId, (db) => deleteCta(db, session.tenantId, id));
    return reply.code(204).send();
  });

  app.get("/ctas/:id/analytics", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    return withTenant(session.tenantId, (db) => getCtaAnalytics(db, session.tenantId, id));
  });
}
