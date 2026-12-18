import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { brand } from "@nova/config";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import {
  createLeadForm,
  deleteLeadForm,
  FIELD_RULE_OPERATORS,
  getFormAnalytics,
  listLeadForms,
  updateLeadFormDisplay,
  updateLeadFormFieldRules,
} from "./leadFormsService.js";

const TriggerConfigSchema = z.union([
  z.object({ trigger: z.literal("time_delay"), delaySeconds: z.number().positive() }),
  z.object({ trigger: z.literal("scroll_percent"), percent: z.number().positive().max(100) }),
  z.object({ trigger: z.literal("exit_intent") }),
]);

const FieldRuleSchema = z.object({
  fieldName: z.string().min(1),
  showWhen: z.object({
    property: z.string().min(1),
    operator: z.enum(FIELD_RULE_OPERATORS),
    value: z.string().optional(),
  }),
});

const CreateBody = z.object({
  name: z.string().min(1),
  objectType: z.string().min(1),
  fieldNames: z.array(z.string()).min(1),
  successMessage: z.string().optional(),
  displayType: z.enum(["inline", "popup", "slide_in", "banner"]).optional(),
  triggerConfig: TriggerConfigSchema.optional(),
  fieldRules: z.array(FieldRuleSchema).optional(),
});

const UpdateDisplayBody = z.object({
  displayType: z.enum(["inline", "popup", "slide_in", "banner"]),
  triggerConfig: TriggerConfigSchema.nullable(),
});

const UpdateFieldRulesBody = z.object({
  fieldRules: z.array(FieldRuleSchema).nullable(),
});

/** `widgetUrl` is only meaningful for a non-"inline" displayType - the
 * widget script 404s for "inline" forms (see publicLeadFormRoutes.ts),
 * so there's nothing useful to hand the web app for those. */
function withEmbedUrls<T extends { id: string; displayType: string }>(form: T, tenantSlug: string) {
  const base = `${brand.url}/public/forms/${tenantSlug}/${form.id}`;
  return { ...form, embedUrl: base, widgetUrl: form.displayType === "inline" ? null : `${base}/widget.js` };
}

export async function leadFormsRoutes(app: FastifyInstance) {
  app.get("/lead-forms", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, async (db) => {
      const [forms, tenant] = await Promise.all([
        listLeadForms(db, session.tenantId),
        db.tenant.findUniqueOrThrow({ where: { id: session.tenantId } }),
      ]);
      return forms.map((f) => withEmbedUrls(f, tenant.slug));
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
        displayType: body.displayType,
        triggerConfig: body.triggerConfig,
        fieldRules: body.fieldRules,
        createdBy: session.userId,
      });
      const tenant = await db.tenant.findUniqueOrThrow({ where: { id: session.tenantId } });
      return { created, tenant };
    });
    return reply.code(201).send(withEmbedUrls(created, tenant.slug));
  });

  app.delete("/lead-forms/:id", async (req, reply) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    await withTenant(session.tenantId, (db) => deleteLeadForm(db, session.tenantId, id));
    return reply.code(204).send();
  });

  app.patch("/lead-forms/:id/display", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    const body = UpdateDisplayBody.parse(req.body);
    const { updated, tenant } = await withTenant(session.tenantId, async (db) => {
      const updated = await updateLeadFormDisplay(db, {
        tenantId: session.tenantId,
        formId: id,
        displayType: body.displayType,
        triggerConfig: body.triggerConfig,
      });
      const tenant = await db.tenant.findUniqueOrThrow({ where: { id: session.tenantId } });
      return { updated, tenant };
    });
    return withEmbedUrls(updated, tenant.slug);
  });

  app.patch("/lead-forms/:id/field-rules", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    const body = UpdateFieldRulesBody.parse(req.body);
    const { updated, tenant } = await withTenant(session.tenantId, async (db) => {
      const updated = await updateLeadFormFieldRules(db, {
        tenantId: session.tenantId,
        formId: id,
        fieldRules: body.fieldRules,
      });
      const tenant = await db.tenant.findUniqueOrThrow({ where: { id: session.tenantId } });
      return { updated, tenant };
    });
    return withEmbedUrls(updated, tenant.slug);
  });

  app.get("/lead-forms/:id/analytics", async (req) => {
    const session = requireSession(req);
    const { id } = req.params as { id: string };
    return withTenant(session.tenantId, (db) => getFormAnalytics(db, session.tenantId, id));
  });
}
