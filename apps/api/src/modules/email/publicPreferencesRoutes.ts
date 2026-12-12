import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { escapeHtml } from "../../lib/html.js";
import { applyPreferenceCenterSubmission, getPreferenceCenterState, resolvePreferenceCenterToken } from "./subscriptionTypesService.js";

function page(body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Email preferences</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 480px; margin: 4rem auto; padding: 0 1rem; line-height: 1.5; color: #1a1a1a; }
  label { display: block; margin: 0.5rem 0; }
  button { margin-top: 1rem; padding: 0.5rem 1rem; }
  .unsubscribe-all { margin-top: 2rem; padding-top: 1rem; border-top: 1px solid #ddd; }
</style>
</head>
<body>${body}</body>
</html>`;
}

/**
 * Public, unauthenticated preference-center page (added 2026-12-12, see
 * docs/ARCHITECTURE.md -> "Granular email subscription types /
 * preference center") - same capability-token-is-the-credential pattern
 * as publicUnsubscribeRoutes.ts, reusing the exact same token (it already
 * proves tenant+email ownership, no reason to invent a second token
 * type). GET renders one checkbox per subscription type the tenant has
 * (checked = still subscribed) plus an always-available "unsubscribe
 * from everything" action; POST diffs the submitted checked set against
 * the full type list and saves it.
 */
export async function publicPreferencesRoutes(app: FastifyInstance) {
  // A plain HTML <form method="POST"> (no JS), same as
  // publicLeadFormRoutes.ts - but unlike that form, this one has several
  // same-named `type` checkboxes, so (unlike that route's
  // Object.fromEntries, which silently keeps only the LAST repeated key)
  // this parser collects every value for a repeated key into an array via
  // URLSearchParams.getAll, so "two boxes checked" doesn't get collapsed
  // down to "one box checked" server-side. Deliberately not wrapped with
  // fastify-plugin, same reasoning as that file: this parser must stay
  // scoped to this module, not replace the global JSON parser.
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => {
    try {
      const params = new URLSearchParams(body as string);
      const result: Record<string, string | string[]> = {};
      for (const key of new Set(params.keys())) {
        const values = params.getAll(key);
        result[key] = values.length > 1 ? values : values[0];
      }
      done(null, result);
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  app.get("/public/preferences", async (req, reply) => {
    const { token } = req.query as { token?: string };
    reply.type("text/html");
    if (!token) return reply.code(400).send(page("<h1>Missing token</h1>"));

    let claims: { tenantId: string; email: string };
    try {
      claims = resolvePreferenceCenterToken(token);
    } catch {
      return reply.code(400).send(page("<h1>Invalid or expired link</h1><p>This link could not be verified.</p>"));
    }

    const types = await withTenant(claims.tenantId, (db) => getPreferenceCenterState(db, claims));
    if (types.length === 0) {
      return page(`<h1>Email preferences</h1><p>There are no specific email categories to manage for ${escapeHtml(claims.email)}.</p><p><a href="/public/unsubscribe?token=${encodeURIComponent(token)}">Unsubscribe from all emails</a></p>`);
    }

    const checkboxes = types
      .map(
        (t) =>
          `<label><input type="checkbox" name="type" value="${escapeHtml(t.key)}" ${t.subscribed ? "checked" : ""} /> ${escapeHtml(t.name)}</label>`,
      )
      .join("\n");

    return page(`
      <h1>Email preferences</h1>
      <p>Choose which emails ${escapeHtml(claims.email)} receives.</p>
      <form method="POST" action="/public/preferences?token=${encodeURIComponent(token)}">
        ${checkboxes}
        <button type="submit">Save preferences</button>
      </form>
      <div class="unsubscribe-all">
        <a href="/public/unsubscribe?token=${encodeURIComponent(token)}">Unsubscribe from all emails instead</a>
      </div>
    `);
  });

  app.post("/public/preferences", async (req, reply) => {
    const { token } = req.query as { token?: string };
    reply.type("text/html");
    if (!token) return reply.code(400).send(page("<h1>Missing token</h1>"));

    let claims: { tenantId: string; email: string };
    try {
      claims = resolvePreferenceCenterToken(token);
    } catch {
      return reply.code(400).send(page("<h1>Invalid or expired link</h1><p>This link could not be verified.</p>"));
    }

    // The content-type parser above gives either a string (one box
    // checked) or a string[] (several), and leaves `type` undefined
    // entirely when zero boxes were checked - normalized to a Set either
    // way below.
    const raw = (req.body as { type?: string | string[] } | undefined)?.type;
    const subscribedKeys = new Set(raw === undefined ? [] : Array.isArray(raw) ? raw : [raw]);

    await applyPreferenceCenterSubmission({ tenantId: claims.tenantId, email: claims.email, subscribedKeys });

    // A manual, explicit "unsubscribe from everything" link is still the
    // ONLY way to hit global EmailSuppression from this page - saving the
    // form with every box unchecked only opts out of each known type,
    // deliberately not an implicit global unsubscribe, so a tenant adding
    // a new subscription type later doesn't retroactively "unsubscribe"
    // someone who merely unchecked everything that existed at the time.
    return page(`<h1>Preferences saved</h1><p>Your email preferences for ${escapeHtml(claims.email)} have been updated.</p>`);
  });
}
