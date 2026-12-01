import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { env } from "@nova/config";
import {
  createPortalTicket,
  createPortalTicketReply,
  getPortalHome,
  getPortalTicketDetail,
  PortalAuthorizationError,
  requestMagicLink,
} from "./portalService.js";
import {
  renderNewTicketFormHtml,
  renderPortalHomeHtml,
  renderPortalMessageHtml,
  renderPortalTicketDetailHtml,
  renderRequestLinkPageHtml,
} from "./portalRenderer.js";
import { verifyMagicLinkToken, createPortalSessionToken, verifyPortalSessionToken } from "../../lib/portalAuth.js";

const SESSION_COOKIE = "nova_portal_session";
// Scoped to the portal path prefix only, not the whole site - a cookie
// with this Path is sent for any request under /public/portal/..., which
// is every route below, and nowhere else in this app.
const COOKIE_PATH = "/public/portal";

function setSessionCookie(reply: FastifyReply, token: string) {
  reply.setCookie(SESSION_COOKIE, token, {
    path: COOKIE_PATH,
    httpOnly: true,
    // SameSite=Lax (not Strict) - a visitor clicking the magic link from
    // their own email client IS a top-level cross-site GET navigation;
    // Strict would drop the cookie on that exact flow. Lax still blocks
    // the cookie on a cross-site POST, which is this app's actual CSRF
    // defense for the write routes below (file/reply to a ticket) - low
    // stakes either way (a forged request could only act as the
    // visitor's own contact), but free to have.
    sameSite: "lax",
    secure: env.isProd,
    maxAge: 7 * 24 * 60 * 60,
  });
}

function readSession(req: FastifyRequest): { tenantId: string; contactId: string } | null {
  const token = (req.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE];
  if (!token) return null;
  try {
    return verifyPortalSessionToken(token);
  } catch {
    return null;
  }
}

/**
 * Customer self-service portal (magic-link auth, no password) - same
 * /public/ prefix as every other unauthenticated surface. The session
 * now travels as an httpOnly cookie (added 2026-12-01, closing a
 * documented gap) rather than a `?session=` query param - the token no
 * longer appears in the URL at all, so it can't leak via browser
 * history or a `Referer` header on an outbound link from inside the
 * portal. See docs/ARCHITECTURE.md -> "Customer self-service portal".
 */
export async function publicPortalRoutes(app: FastifyInstance) {
  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_req, body, done) => {
    try {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    } catch (err) {
      done(err as Error, undefined);
    }
  });

  app.get("/public/portal/:tenantSlug", async (req, reply) => {
    const { tenantSlug } = req.params as { tenantSlug: string };
    reply.type("text/html");
    return renderRequestLinkPageHtml({ tenantSlug });
  });

  app.post(
    "/public/portal/:tenantSlug/request-link",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { tenantSlug } = req.params as { tenantSlug: string };
      const body = (req.body ?? {}) as { email?: string };
      reply.type("text/html");

      if (body.email) {
        // Errors (e.g. SMTP not configured in this environment) are
        // deliberately not swallowed here - they're a real operational
        // problem worth surfacing as a 500, unlike "no contact with this
        // email," which must stay silent for anti-enumeration reasons.
        await requestMagicLink(tenantSlug, body.email);
      }
      return renderPortalMessageHtml("If that email has an account, a sign-in link is on its way.");
    },
  );

  app.get("/public/portal/:tenantSlug/verify", async (req, reply) => {
    const { tenantSlug } = req.params as { tenantSlug: string };
    const { token } = req.query as { token?: string };
    reply.type("text/html");

    if (!token) return reply.code(400).send(renderPortalMessageHtml("Missing sign-in token."));

    let claims: { tenantId: string; contactId: string };
    try {
      claims = verifyMagicLinkToken(token);
    } catch {
      return reply.code(400).send(renderPortalMessageHtml("This sign-in link is invalid or has expired."));
    }

    setSessionCookie(reply, createPortalSessionToken(claims));
    return reply.redirect(`/public/portal/${encodeURIComponent(tenantSlug)}/home`);
  });

  app.get("/public/portal/:tenantSlug/home", async (req, reply) => {
    reply.type("text/html");
    const { tenantSlug } = req.params as { tenantSlug: string };
    const session = readSession(req);
    if (!session) return reply.code(401).send(renderPortalMessageHtml("Please sign in again."));

    const { contact, tickets, quotes } = await getPortalHome(session.tenantId, session.contactId);
    return renderPortalHomeHtml({ tenantSlug, contact, tickets, quotes });
  });

  app.get("/public/portal/:tenantSlug/tickets/new", async (req, reply) => {
    reply.type("text/html");
    const { tenantSlug } = req.params as { tenantSlug: string };
    if (!readSession(req)) return reply.code(401).send(renderPortalMessageHtml("Please sign in again."));
    return renderNewTicketFormHtml({ tenantSlug });
  });

  app.post("/public/portal/:tenantSlug/tickets", async (req, reply) => {
    reply.type("text/html");
    const { tenantSlug } = req.params as { tenantSlug: string };
    const session = readSession(req);
    if (!session) return reply.code(401).send(renderPortalMessageHtml("Please sign in again."));

    const body = (req.body ?? {}) as { subject?: string; description?: string };
    if (!body.subject) {
      return reply.code(400).send(renderNewTicketFormHtml({ tenantSlug, error: "A subject is required." }));
    }

    const ticket = await createPortalTicket(session.tenantId, session.contactId, {
      subject: body.subject,
      description: body.description,
    });
    return reply.redirect(`/public/portal/${encodeURIComponent(tenantSlug)}/tickets/${ticket.id}`);
  });

  app.get("/public/portal/:tenantSlug/tickets/:ticketId", async (req, reply) => {
    reply.type("text/html");
    const { tenantSlug, ticketId } = req.params as { tenantSlug: string; ticketId: string };
    const session = readSession(req);
    if (!session) return reply.code(401).send(renderPortalMessageHtml("Please sign in again."));

    try {
      const { ticket, replies } = await getPortalTicketDetail(session.tenantId, session.contactId, ticketId);
      return renderPortalTicketDetailHtml({ tenantSlug, ticket, replies });
    } catch (err) {
      if (err instanceof PortalAuthorizationError) {
        return reply.code(404).send(renderPortalMessageHtml("Ticket not found."));
      }
      throw err;
    }
  });

  app.post("/public/portal/:tenantSlug/tickets/:ticketId/replies", async (req, reply) => {
    reply.type("text/html");
    const { tenantSlug, ticketId } = req.params as { tenantSlug: string; ticketId: string };
    const session = readSession(req);
    if (!session) return reply.code(401).send(renderPortalMessageHtml("Please sign in again."));

    const body = (req.body ?? {}) as { body?: string };
    if (!body.body) {
      try {
        const { ticket, replies } = await getPortalTicketDetail(session.tenantId, session.contactId, ticketId);
        return reply.code(400).send(renderPortalTicketDetailHtml({ tenantSlug, ticket, replies, error: "A reply can't be empty." }));
      } catch {
        return reply.code(404).send(renderPortalMessageHtml("Ticket not found."));
      }
    }

    try {
      await createPortalTicketReply(session.tenantId, session.contactId, ticketId, body.body);
    } catch (err) {
      if (err instanceof PortalAuthorizationError) {
        return reply.code(404).send(renderPortalMessageHtml("Ticket not found."));
      }
      throw err;
    }
    return reply.redirect(`/public/portal/${encodeURIComponent(tenantSlug)}/tickets/${ticketId}`);
  });
}
