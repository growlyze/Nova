import type Stripe from "stripe";
import type { TenantDb } from "@nova/db";
import { withTenant } from "@nova/db";
import { env } from "@nova/config";
import { getStripeClient } from "./stripeClient.js";

export class BillingNotConfiguredError extends Error {}

async function getOrCreateStripeCustomerId(
  db: TenantDb,
  params: { tenantId: string; tenantName: string },
): Promise<string> {
  const existing = await db.subscription.findUnique({ where: { tenantId: params.tenantId } });
  if (existing) return existing.stripeCustomerId;

  const stripe = getStripeClient();
  const customer = await stripe.customers.create({
    name: params.tenantName,
    metadata: { tenantId: params.tenantId },
  });

  await db.subscription.create({
    data: {
      tenantId: params.tenantId,
      stripeCustomerId: customer.id,
      status: "incomplete",
    },
  });

  return customer.id;
}

/** `success_url`/`cancel_url` follow the same "redirect the full browser,
 * read a one-shot query param" pattern as the Calendar OAuth connect flow
 * (see Calendar.tsx's useCalendarRedirectResult). `subscription_data.metadata`
 * is what lets the webhook resolve tenantId for customer.subscription.*
 * events without an RLS-bypassing lookup - see schema.prisma's Subscription
 * model doc comment. */
export async function createCheckoutSession(
  db: TenantDb,
  params: { tenantId: string; tenantName: string; successUrl: string; cancelUrl: string },
): Promise<string> {
  if (!env.stripe.priceId) {
    throw new BillingNotConfiguredError("STRIPE_PRICE_ID is not set (see .env.example)");
  }
  const stripe = getStripeClient();
  const customerId = await getOrCreateStripeCustomerId(db, params);

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer: customerId,
    line_items: [{ price: env.stripe.priceId, quantity: 1 }],
    success_url: params.successUrl,
    cancel_url: params.cancelUrl,
    metadata: { tenantId: params.tenantId },
    subscription_data: { metadata: { tenantId: params.tenantId } },
  });

  if (!session.url) throw new Error("Stripe did not return a checkout URL");
  return session.url;
}

export async function createPortalSession(
  db: TenantDb,
  params: { tenantId: string; returnUrl: string },
): Promise<string> {
  const subscription = await db.subscription.findUnique({ where: { tenantId: params.tenantId } });
  if (!subscription) {
    throw new BillingNotConfiguredError("This tenant has no Stripe customer yet - subscribe first");
  }
  const stripe = getStripeClient();
  const session = await stripe.billingPortal.sessions.create({
    customer: subscription.stripeCustomerId,
    return_url: params.returnUrl,
  });
  return session.url;
}

export async function getSubscriptionStatus(db: TenantDb, tenantId: string) {
  const subscription = await db.subscription.findUnique({ where: { tenantId } });
  if (!subscription) {
    return { status: "none" as const };
  }
  return {
    status: subscription.status,
    priceId: subscription.priceId,
    currentPeriodEnd: subscription.currentPeriodEnd,
  };
}

/**
 * Stripe webhooks carry no bearer token - this signature check IS the
 * authentication (see billingWebhookRoutes.ts, registered as a PUBLIC_ROUTE
 * like the Calendar OAuth callback). `rawBody` must be the exact bytes Stripe
 * sent, not a re-serialized JSON object, or the signature never matches.
 */
export async function handleWebhookEvent(rawBody: Buffer, signature: string): Promise<void> {
  const stripe = getStripeClient();
  const event = stripe.webhooks.constructEvent(rawBody, signature, env.stripe.webhookSecret);

  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      const tenantId = session.metadata?.tenantId;
      const subscriptionId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
      if (!tenantId || !subscriptionId) break;
      await withTenant(tenantId, (db) =>
        db.subscription.update({
          where: { tenantId },
          data: { stripeSubscriptionId: subscriptionId, status: "active" },
        }),
      );
      break;
    }
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription;
      const tenantId = sub.metadata?.tenantId;
      if (!tenantId) break;
      const firstItem = sub.items.data[0];
      await withTenant(tenantId, (db) =>
        db.subscription.update({
          where: { tenantId },
          data: {
            stripeSubscriptionId: sub.id,
            status: sub.status,
            priceId: firstItem?.price.id,
            currentPeriodEnd: firstItem ? new Date(firstItem.current_period_end * 1000) : undefined,
          },
        }),
      );
      break;
    }
    default:
      break;
  }
}
