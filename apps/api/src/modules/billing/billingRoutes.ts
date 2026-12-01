import type { FastifyInstance } from "fastify";
import { prisma, withTenant } from "@nova/db";
import { brand } from "@nova/config";
import { requireSession } from "../../plugins/auth.js";
import { requireCapability } from "../../lib/roles.js";
import { createCheckoutSession, createPortalSession, getSubscriptionStatus } from "./billingService.js";

export async function billingRoutes(app: FastifyInstance) {
  app.get("/billing/status", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => getSubscriptionStatus(db, session.tenantId));
  });

  // Redirects the full browser, same as the Calendar OAuth connect flow -
  // the client reads the returned url and sets window.location.href to it.
  app.post("/billing/checkout", async (req) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_billing");
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: session.tenantId } });
    const url = await withTenant(session.tenantId, (db) =>
      createCheckoutSession(db, {
        tenantId: session.tenantId,
        tenantName: tenant.name,
        successUrl: `${brand.url}/?billing=success`,
        cancelUrl: `${brand.url}/?billing=cancelled`,
      }),
    );
    return { url };
  });

  app.post("/billing/portal", async (req) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_billing");
    const url = await withTenant(session.tenantId, (db) =>
      createPortalSession(db, { tenantId: session.tenantId, returnUrl: `${brand.url}/billing` }),
    );
    return { url };
  });
}
