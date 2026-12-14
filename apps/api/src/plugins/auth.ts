import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import fp from "fastify-plugin";
import { verifySession, type SessionClaims } from "../lib/auth.js";
import {
  findActiveTokenByPlaintext,
  touchTokenLastUsed,
  TOKEN_PREFIX,
  type Scope,
} from "../modules/apiTokens/apiTokensService.js";

declare module "fastify" {
  interface FastifyRequest {
    session?: SessionClaims;
    // undefined = human session (JWT), unrestricted beyond requireCapability gates.
    // Defined = API-token session, restricted to TOKEN_ALLOWED_ROUTES below.
    tokenScopes?: string[];
  }
}

const PUBLIC_ROUTES = new Set([
  "/auth/signup",
  "/auth/login",
  // The invited person has no session yet - identity/authorization comes
  // from the signed invite token, not a bearer header (see
  // modules/users/usersService.ts).
  "/auth/accept-invite",
  // "Sign in/up with Google" (added 2026-12-14, see docs/ARCHITECTURE.md ->
  // "Sign in/up with Google") - same reasoning as the two routes above:
  // none of these three carry a bearer token yet. /start and /callback are
  // a plain browser navigation; identity in /callback comes from a signed
  // `state` param, not a header (same pattern as the OAuth callbacks
  // below). /complete-signup is the one POST here, gated by its own
  // short-lived signed pending-signup token instead of a session.
  "/auth/google/start",
  "/auth/google/callback",
  "/auth/google/complete-signup",
  // Stripe's signature check is the authentication here - see
  // modules/billing/billingWebhookRoutes.ts.
  "/billing/webhook",
  "/health",
  // Google redirects the user's raw browser here with no bearer token;
  // identity instead comes from a signed `state` param - see
  // modules/calendar/calendarCallbackRoutes.ts.
  "/integrations/google-calendar/callback",
  // Same signed-`state` pattern, generalized across the scaffolded ad/
  // social OAuth integrations - see lib/externalOAuth.ts.
  "/integrations/google_ads/callback",
  "/integrations/facebook_ads/callback",
  "/integrations/linkedin_ads/callback",
  "/integrations/tiktok_ads/callback",
  "/integrations/facebook_social/callback",
  "/integrations/linkedin_social/callback",
  "/integrations/twitter_social/callback",
  // Same signed-`state` pattern, for the QuickBooks accounting connector -
  // see modules/accounting/quickBooksOAuth.ts.
  "/integrations/quickbooks/callback",
]);

interface TokenRoute {
  method: string;
  pattern: RegExp;
  scope: Scope;
}

/**
 * Centralized, fail-closed allowlist of what an API-token session (as
 * opposed to a human JWT session) may reach - mirrors PUBLIC_ROUTES' "one
 * list to audit" shape. A token-authenticated request to anything not
 * listed here is rejected before its route handler runs, so a new route
 * added later is excluded from the token surface by default instead of
 * silently inheriting whatever access its path happens to imply. None of
 * the existing route files (records/associations/reports/workflows/
 * sequences) need to know or care whether they're being called by a human
 * or a token.
 */
const TOKEN_ALLOWED_ROUTES: TokenRoute[] = [
  { method: "GET", pattern: /^\/object-types$/, scope: "crm.read" },
  { method: "GET", pattern: /^\/records\/[^/]+$/, scope: "crm.read" },
  { method: "POST", pattern: /^\/records\/[^/]+$/, scope: "crm.write" },
  { method: "GET", pattern: /^\/records\/[^/]+\/[^/]+$/, scope: "crm.read" },
  { method: "PATCH", pattern: /^\/records\/[^/]+\/[^/]+$/, scope: "crm.write" },
  { method: "DELETE", pattern: /^\/records\/[^/]+\/[^/]+$/, scope: "crm.write" },
  { method: "GET", pattern: /^\/quotes\/[^/]+$/, scope: "crm.read" },
  { method: "POST", pattern: /^\/quotes\/[^/]+\/line-items$/, scope: "crm.write" },
  { method: "DELETE", pattern: /^\/quotes\/[^/]+\/line-items\/[^/]+$/, scope: "crm.write" },
  { method: "GET", pattern: /^\/records\/[^/]+\/[^/]+\/associations$/, scope: "crm.read" },
  { method: "GET", pattern: /^\/records\/[^/]+\/export$/, scope: "crm.read" },
  { method: "POST", pattern: /^\/records\/[^/]+\/import$/, scope: "crm.write" },
  { method: "GET", pattern: /^\/records\/[^/]+\/duplicates$/, scope: "crm.read" },
  { method: "POST", pattern: /^\/records\/[^/]+\/merge$/, scope: "crm.write" },
  { method: "POST", pattern: /^\/associations$/, scope: "crm.write" },
  { method: "GET", pattern: /^\/reports\//, scope: "reports.read" },
  { method: "GET", pattern: /^\/saved-reports$/, scope: "reports.read" },
  { method: "GET", pattern: /^\/saved-reports\/[^/]+\/result$/, scope: "reports.read" },
  { method: "GET", pattern: /^\/lead-forms$/, scope: "crm.read" },
  { method: "POST", pattern: /^\/lead-forms$/, scope: "crm.write" },
  { method: "DELETE", pattern: /^\/lead-forms\/[^/]+$/, scope: "crm.write" },
  { method: "GET", pattern: /^\/booking-pages$/, scope: "crm.read" },
  { method: "POST", pattern: /^\/booking-pages$/, scope: "crm.write" },
  { method: "DELETE", pattern: /^\/booking-pages\/[^/]+$/, scope: "crm.write" },
  { method: "GET", pattern: /^\/workflows$/, scope: "automation.read" },
  { method: "GET", pattern: /^\/sequences$/, scope: "automation.read" },
  { method: "GET", pattern: /^\/webhook-subscriptions$/, scope: "webhooks.manage" },
  { method: "POST", pattern: /^\/webhook-subscriptions$/, scope: "webhooks.manage" },
  { method: "PATCH", pattern: /^\/webhook-subscriptions\/[^/]+$/, scope: "webhooks.manage" },
  { method: "DELETE", pattern: /^\/webhook-subscriptions\/[^/]+$/, scope: "webhooks.manage" },
  { method: "GET", pattern: /^\/webhook-subscriptions\/[^/]+\/deliveries$/, scope: "webhooks.manage" },
];

/**
 * Wrapped with fastify-plugin so this hook and decorator attach to the root
 * instance instead of being scoped to this plugin's own encapsulation
 * context - without it, routes registered by sibling plugins in server.ts
 * never see the hook run at all (silently bypassing auth, not failing safe).
 */
export const authPlugin = fp(async function authPlugin(app: FastifyInstance) {
  app.decorateRequest("session", undefined);
  app.decorateRequest("tokenScopes", undefined);

  app.addHook("onRequest", async (req: FastifyRequest, reply: FastifyReply) => {
    const path = req.url.split("?")[0];
    // "/public/" (published pages) and "/inbound/" (incoming webhooks) are
    // dedicated, deliberately unauthenticated prefixes - everything under
    // them does its own identity resolution (tenant slug, or a per-endpoint
    // unguessable token in the path) and must never expose or accept
    // anything beyond that one narrow, pre-scoped operation. See
    // publicPagesRoutes.ts and modules/webhooks/inboundWebhookRoutes.ts.
    if (PUBLIC_ROUTES.has(path) || path.startsWith("/public/") || path.startsWith("/inbound/")) {
      return;
    }

    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      return reply.code(401).send({ error: "missing bearer token" });
    }
    const credential = header.slice("Bearer ".length);

    if (credential.startsWith(TOKEN_PREFIX)) {
      const token = await findActiveTokenByPlaintext(credential);
      if (!token) {
        return reply.code(401).send({ error: "invalid or revoked API token" });
      }
      // `userId` is a plain string everywhere it's consumed as `actorId`
      // (AuditLog.actorId, CrmRecord.createdBy, ...) - never a foreign key
      // to User - so a descriptive sentinel here, same convention as
      // workflowEngine.ts's `workflow-action:${id}` actorIds, makes a
      // token-driven mutation's audit trail unambiguous without requiring
      // every existing route handler to branch on how it was authenticated.
      req.session = { userId: `api_token:${token.id}`, tenantId: token.tenantId, role: "api" };
      req.tokenScopes = token.scopes;
      void touchTokenLastUsed(token.tenantId, token.id).catch(() => {});

      const allowed = TOKEN_ALLOWED_ROUTES.find((r) => r.method === req.method && r.pattern.test(path));
      if (!allowed) {
        return reply.code(403).send({ error: "this token cannot access this endpoint" });
      }
      if (!token.scopes.includes(allowed.scope)) {
        return reply.code(403).send({ error: `this token is missing the required scope: ${allowed.scope}` });
      }
      return;
    }

    try {
      req.session = verifySession(credential);
    } catch {
      return reply.code(401).send({ error: "invalid or expired session" });
    }
  });
});

/** Call from inside a route handler after the auth hook has run. */
export function requireSession(req: FastifyRequest): SessionClaims {
  if (!req.session) {
    throw new Error("requireSession called on an unauthenticated route");
  }
  return req.session;
}
