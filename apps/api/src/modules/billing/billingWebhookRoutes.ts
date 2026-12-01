import type { FastifyInstance } from "fastify";
import { handleWebhookEvent } from "./billingService.js";

/**
 * Deliberately NOT wrapped with fastify-plugin: the raw-body content-type
 * parser registered below only needs to apply to this one route, and an
 * unwrapped plugin's registrations stay scoped to its own encapsulation
 * context instead of leaking onto the global JSON parser every other route
 * relies on (same encapsulation behavior documented in plugins/auth.ts,
 * just the opposite direction - there we need something to escape its
 * context, here we need it to stay contained).
 *
 * Stripe's signature check needs the exact bytes it sent, not a
 * re-serialized JSON object, so this route must see the raw body - Fastify's
 * default JSON parser would otherwise parse-then-reserialize it first.
 */
export async function billingWebhookRoutes(app: FastifyInstance) {
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) => {
    done(null, body);
  });

  app.post("/billing/webhook", async (req, reply) => {
    const signature = req.headers["stripe-signature"];
    if (typeof signature !== "string") {
      return reply.code(400).send({ error: "missing stripe-signature header" });
    }
    await handleWebhookEvent(req.body as Buffer, signature);
    return reply.send({ received: true });
  });
}
