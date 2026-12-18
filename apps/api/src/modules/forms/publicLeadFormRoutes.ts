import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { brand } from "@nova/config";
import { ValidationError } from "../records/recordsService.js";
import { getPublicLeadForm, honeypotFieldNameFor, recordFormView, submitLeadForm, type FieldRule } from "./leadFormsService.js";
import { renderLeadFormHtml, renderLeadFormResultHtml } from "./formRenderer.js";
import { renderPopupFormScript } from "../../lib/popupFormScript.js";

/**
 * Public, unauthenticated form serving and submission - registered under
 * /public/, the same prefix publicPagesRoutes.ts uses and the one the auth
 * hook deliberately skips (see plugins/auth.ts). A plain HTML <form> POST
 * (no JS) so it works dropped into any site via an <iframe>, same
 * "unauthenticated but narrowly pre-scoped" shape as /inbound/:token.
 *
 * Deliberately NOT wrapped with fastify-plugin, same reasoning as
 * billingWebhookRoutes.ts: a plain browser <form method="POST"> (no JS, so
 * it works inside an <iframe> embed) sends
 * application/x-www-form-urlencoded, not JSON - this parser must stay
 * scoped to this one route, not replace the global JSON parser.
 */
export async function publicLeadFormRoutes(app: FastifyInstance) {
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => {
    try {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  app.get("/public/forms/:tenantSlug/:formId", async (req, reply) => {
    const { tenantSlug, formId } = req.params as { tenantSlug: string; formId: string };
    const result = await getPublicLeadForm(tenantSlug, formId);
    if (!result) return reply.code(404).send("Not found");

    // Present when the tracking script on the embedding page stamped them
    // onto this iframe's src (lib/trackingScript.ts) - see
    // formRenderer.ts's hidden-field round-trip.
    const { visitorToken, utm_source: utmSource, utm_medium: utmMedium, utm_campaign: utmCampaign } = req.query as {
      visitorToken?: string;
      utm_source?: string;
      utm_medium?: string;
      utm_campaign?: string;
    };

    // Best-effort, same posture as every other analytics write in this app.
    await withTenant(result.tenantId, (db) =>
      recordFormView(db, { tenantId: result.tenantId, formId, referrer: req.headers.referer ?? null, utmSource, utmMedium, utmCampaign }),
    ).catch((err) => app.log.error({ err }, "form view recording failed"));

    reply.type("text/html");
    return renderLeadFormHtml({
      formName: result.form.name,
      actionUrl: `/public/forms/${tenantSlug}/${formId}/submit`,
      properties: (result.form.fieldNames as string[])
        .map((name) => result.form.objectType.properties.find((p) => p.name === name))
        .filter((p): p is NonNullable<typeof p> => !!p),
      visitorToken,
      utmSource,
      fieldRules: result.form.fieldRules as FieldRule[] | null,
      honeypotFieldName: honeypotFieldNameFor(formId),
    });
  });

  // Pop-up/slide-in/banner display rules (added 2026-12-14) - a static JS
  // file, same shape as lib/trackingScript.ts's own
  // /public/tracking/:tenantSlug/t.js route. 404s for an "inline" form -
  // the plain <iframe> snippet already covers that case, so a widget
  // script for it would just be a second, redundant way to embed the
  // same thing.
  app.get("/public/forms/:tenantSlug/:formId/widget.js", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { tenantSlug, formId } = req.params as { tenantSlug: string; formId: string };
    const result = await getPublicLeadForm(tenantSlug, formId);
    if (!result || result.form.displayType === "inline") return reply.code(404).send("Not found");

    reply.type("application/javascript");
    reply.header("Cache-Control", "public, max-age=300");
    return renderPopupFormScript({
      formId,
      formUrl: `${brand.url}/public/forms/${tenantSlug}/${formId}`,
      displayType: result.form.displayType as "popup" | "slide_in" | "banner",
      triggerConfig: result.form.triggerConfig,
    });
  });

  app.post(
    "/public/forms/:tenantSlug/:formId/submit",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { tenantSlug, formId } = req.params as { tenantSlug: string; formId: string };
      const result = await getPublicLeadForm(tenantSlug, formId);
      if (!result) return reply.code(404).send("Not found");

      const values = (req.body ?? {}) as Record<string, string>;
      const { visitorToken, utmSource, ...fieldValues } = values;
      reply.type("text/html");

      // Honeypot spam protection - a real visitor never fills this field
      // in (see formRenderer.ts's honeypotField), so a non-empty value
      // means a bot that fills every field blindly. Respond exactly as a
      // real success would, so the bot has no signal to learn from - the
      // submission is just silently dropped rather than becoming a
      // record. See docs/ARCHITECTURE.md -> "Honeypot spam protection for
      // lead forms".
      const honeypotValue = fieldValues[honeypotFieldNameFor(formId)];
      if (honeypotValue) {
        await withTenant(result.tenantId, (db) => recordFormView(db, { tenantId: result.tenantId, formId, isSpam: true })).catch(
          (err) => app.log.error({ err }, "spam-blocked form view recording failed"),
        );
        return renderLeadFormResultHtml({ formName: result.form.name, message: result.form.successMessage, isError: false });
      }

      try {
        await submitLeadForm({ tenantId: result.tenantId, formId, values: fieldValues, visitorToken, utmSource });
        await withTenant(result.tenantId, (db) => recordFormView(db, { tenantId: result.tenantId, formId, isConversion: true })).catch(
          (err) => app.log.error({ err }, "form conversion recording failed"),
        );
        return renderLeadFormResultHtml({ formName: result.form.name, message: result.form.successMessage, isError: false });
      } catch (err) {
        const message = err instanceof ValidationError ? err.message : "Something went wrong submitting this form. Please try again.";
        return reply.code(400).send(renderLeadFormResultHtml({ formName: result.form.name, message, isError: true }));
      }
    },
  );
}
