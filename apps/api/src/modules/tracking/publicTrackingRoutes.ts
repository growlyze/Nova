import type { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { brand } from "@nova/config";
import { renderTrackingScript } from "../../lib/trackingScript.js";
import { identifyVisitor, recordTrackingEvent, resolveTenantBySlug } from "./trackingService.js";

const EventBody = z.object({
  visitorToken: z.string().min(1),
  url: z.string().min(1),
  referrer: z.string().nullable().optional(),
  utmSource: z.string().nullable().optional(),
  utmMedium: z.string().nullable().optional(),
  utmCampaign: z.string().nullable().optional(),
});

const IdentifyBody = z.object({
  visitorToken: z.string().min(1),
  email: z.string().email().optional(),
  name: z.string().optional(),
});

/**
 * Public, unauthenticated ingest for the embeddable website tracking
 * script (lib/trackingScript.ts) - registered under /public/, the prefix
 * the auth hook deliberately skips (see plugins/auth.ts), same as every
 * other public* route module.
 *
 * Deliberately answers CORS itself here with a wide-open policy, instead of
 * using server.ts's global allowlist-based one: this is the one part of the
 * API that MUST be callable from an arbitrary, unknown-in-advance origin -
 * the tenant's own external website, wherever that is - which is exactly
 * what a tracking pixel/collector endpoint is for (the same reason Google
 * Analytics', Segment's, and HubSpot's own collector endpoints are also
 * open CORS). This is safe specifically because every route here is
 * write-only and returns nothing sensitive: an event/identify call can at
 * most attach a page view or an email to a visitor record, never read
 * tenant data back.
 *
 * NOT done via a second `@fastify/cors` registration: Fastify decorators
 * (what @fastify/cors adds to the request/reply objects) live on the shared
 * prototype for the whole app, not per plugin-encapsulation-context like
 * routes/hooks do - registering the plugin twice throws
 * FST_ERR_DEC_ALREADY_PRESENT (discovered live-testing this exact route,
 * see docs/CHANGELOG.md). A plain onRequest hook, which IS scoped per
 * encapsulation context, sets the headers directly instead - the global
 * cors plugin in server.ts is still what answers every other route.
 */
export async function publicTrackingRoutes(app: FastifyInstance) {
  // Registered as a true sibling of server.ts's main plugin group (see the
  // comment there), so the global rate-limit plugin registered inside that
  // group doesn't cover these routes either - needs its own instance here,
  // same reasoning as the manual CORS hook below.
  await app.register(rateLimit, { global: true, max: 200, timeWindow: "1 minute" });

  app.addHook("onRequest", async (req, reply) => {
    reply.header("Access-Control-Allow-Origin", "*");
    reply.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    reply.header("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") {
      reply.code(204).send();
    }
  });

  app.get(
    "/public/tracking/:tenantSlug/t.js",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { tenantSlug } = req.params as { tenantSlug: string };
      reply.type("application/javascript");
      reply.header("Cache-Control", "public, max-age=300");
      return renderTrackingScript({ tenantSlug, apiUrl: brand.url });
    },
  );

  app.post(
    "/public/tracking/:tenantSlug/event",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { tenantSlug } = req.params as { tenantSlug: string };
      const tenant = await resolveTenantBySlug(tenantSlug);
      if (!tenant) return reply.code(404).send({ error: "not_found" });

      const body = EventBody.parse(req.body);
      // Best-effort, same as pagesService.ts's recordPageView - never
      // surfaces a failure to the tenant's visitor's browser.
      await withTenant(tenant.id, (db) =>
        recordTrackingEvent(db, {
          tenantId: tenant.id,
          visitorToken: body.visitorToken,
          url: body.url,
          referrer: body.referrer,
          utmSource: body.utmSource,
          utmMedium: body.utmMedium,
          utmCampaign: body.utmCampaign,
        }),
      ).catch((err) => app.log.error({ err }, "tracking event recording failed"));

      return reply.code(204).send();
    },
  );

  app.post(
    "/public/tracking/:tenantSlug/identify",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { tenantSlug } = req.params as { tenantSlug: string };
      const tenant = await resolveTenantBySlug(tenantSlug);
      if (!tenant) return reply.code(404).send({ error: "not_found" });

      const body = IdentifyBody.parse(req.body);
      await withTenant(tenant.id, (db) =>
        identifyVisitor(db, { tenantId: tenant.id, visitorToken: body.visitorToken, email: body.email, name: body.name }),
      ).catch((err) => app.log.error({ err }, "visitor identify failed"));

      return reply.code(204).send();
    },
  );
}
