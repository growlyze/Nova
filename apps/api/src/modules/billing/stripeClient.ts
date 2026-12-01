import Stripe from "stripe";
import { env } from "@nova/config";

let client: Stripe | null = null;

/** Lazily constructed, same pattern as the email mini-app's SMTP transporter
 * and the calendar mini-app's OAuth client - importing this module must
 * never crash a server that hasn't configured Stripe yet. */
export function getStripeClient(): Stripe {
  if (!env.stripe.secretKey) {
    throw new Error("Billing is not configured - set STRIPE_SECRET_KEY/STRIPE_WEBHOOK_SECRET/STRIPE_PRICE_ID (see .env.example)");
  }
  if (!client) {
    client = new Stripe(env.stripe.secretKey);
  }
  return client;
}
