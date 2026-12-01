import type { FastifyInstance } from "fastify";
import { escapeHtml } from "../../lib/html.js";
import { unsubscribeByToken } from "./suppressionService.js";

function page(body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Unsubscribe</title>
<style>body { font-family: system-ui, sans-serif; max-width: 480px; margin: 4rem auto; padding: 0 1rem; line-height: 1.5; color: #1a1a1a; }</style>
</head>
<body>${body}</body>
</html>`;
}

/**
 * Public, unauthenticated - the token itself (signed, see
 * lib/unsubscribeToken.ts) is the whole credential, same as the magic-link/
 * invite-accept pattern. A plain GET, matching how every real-world
 * unsubscribe link works - idempotent and non-destructive, so no POST/
 * confirmation step is needed.
 *
 * `?token=`, not a path param - a signed JWT is long enough to exceed
 * Fastify's default max path-param length (found live: a real unsubscribe
 * link 414'd). Same query-param convention the portal's magic-link verify
 * route already uses for the exact same reason.
 */
export async function publicUnsubscribeRoutes(app: FastifyInstance) {
  app.get("/public/unsubscribe", async (req, reply) => {
    const { token } = req.query as { token?: string };
    reply.type("text/html");
    if (!token) return reply.code(400).send(page("<h1>Missing token</h1>"));
    try {
      const { email } = await unsubscribeByToken(token);
      return page(`<h1>You're unsubscribed</h1><p>${escapeHtml(email)} will no longer receive marketing emails from us.</p>`);
    } catch {
      return reply.code(400).send(page("<h1>Invalid or expired link</h1><p>This unsubscribe link could not be verified.</p>"));
    }
  });
}
