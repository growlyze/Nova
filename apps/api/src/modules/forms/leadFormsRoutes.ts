import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { brand } from "@nova/config";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { createLeadForm, deleteLeadForm, getFormAnalytics, listLeadForms } from "./leadFormsService.js";

const CreateBody = z.object({
  name: z.string().min(1),
  objectType: z.string().min(1),
  fieldNames: z.array(z.string()).min(1),
  successMessage: z.string().optional(),
});

export async function leadFormsRoutes(app: FastifyInstance) {
  app.get("/lead-forms", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, async (db) => {
      const [forms, tenant] = await Promise.all([
        listLeadForms(db, session.tenantId),
        db.tenant.findUniqueOrThrow({ where: { id: session.tenantId } }),
      ]);
      return forms.map((f) => ({ ...f, embedUrl: `${brand.url}/public/forms/${tenant.slug}/${f.id}` }));
    });
  });

  app.post("/lead-forms", async (req, reply) => {
    const session = requireSession(req);
    const body = CreateBody.parse(req.body);
    const { created, tenant } = await withTenant(session.tenantId, async (db) => {
      const created = await createLeadForm(db, {
        tenantId: session.tenantId,
        name: body.name,
        objectTypeName: body.objectType,
        fieldNames: body.fieldNames,
        successMessage: body.successMessage,
        createdBy: session.userId,
      });
      const tenant = await db.tenant.findUniqueOrThrow({ where: { id: session.tenantId } });
      return { created, tenant };
    });
    return reply.code(201).send({ ...created, embedUrl: `${brand.url}/public/forms/${tenant.slug}/${created.id}` });
  });

  app.delete("/lead-forms/:id", async (req, reply) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    await withTenant(session.tenantId, (db) => deleteLeadForm(db, session.tenantId, id));
    return reply.code(204).send();
  });

  app.get("/lead-forms/:id/analytics", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    return withTenant(session.tenantId, (db) => getFormAnalytics(db, session.tenantId, id));
  });
}
