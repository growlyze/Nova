import jwt from "jsonwebtoken";
import { env } from "@nova/config";

/**
 * Customer self-service portal auth - a completely separate identity from
 * both the staff JWT session (lib/auth.ts) and API tokens (apiTokens
 * module): a portal "user" is a Contact record, not a User row, and never
 * has a password. Same signed, short-lived, purpose-tagged JWT pattern as
 * calendarService.ts's OAuth connect state - `purpose` keeps the two token
 * kinds below from being confused with each other or with a real staff
 * session, even though all three are HS256 JWTs signed by the same key.
 */

const MAGIC_LINK_PURPOSE = "portal_magic_link";
const SESSION_PURPOSE = "portal_session";

interface MagicLinkClaims {
  tenantId: string;
  contactId: string;
  purpose: typeof MAGIC_LINK_PURPOSE;
}

interface PortalSessionClaims {
  tenantId: string;
  contactId: string;
  purpose: typeof SESSION_PURPOSE;
}

function requireSecret(): string {
  if (!env.jwtSecret) throw new Error("JWT_SECRET is not set");
  return env.jwtSecret;
}

/** 15-minute expiry - this is emailed to the customer, so it needs to
 * outlive "checking your inbox," not much longer. */
export function createMagicLinkToken(params: { tenantId: string; contactId: string }): string {
  const claims: MagicLinkClaims = { ...params, purpose: MAGIC_LINK_PURPOSE };
  return jwt.sign(claims, requireSecret(), { expiresIn: "15m" });
}

export function verifyMagicLinkToken(token: string): { tenantId: string; contactId: string } {
  const claims = jwt.verify(token, requireSecret()) as MagicLinkClaims;
  if (claims.purpose !== MAGIC_LINK_PURPOSE) {
    throw new Error("invalid magic link token");
  }
  return { tenantId: claims.tenantId, contactId: claims.contactId };
}

/**
 * The portal session itself is stateless - no session table, just a
 * longer-lived signed JWT, same as every other token in this app. Passed
 * as a `session` query param on portal page links rather than a cookie
 * (no @fastify/cookie dependency yet) - a known, documented simplification
 * for this first pass, not a silent gap. See docs/ARCHITECTURE.md ->
 * "Customer self-service portal".
 */
export function createPortalSessionToken(params: { tenantId: string; contactId: string }): string {
  const claims: PortalSessionClaims = { ...params, purpose: SESSION_PURPOSE };
  return jwt.sign(claims, requireSecret(), { expiresIn: "7d" });
}

export function verifyPortalSessionToken(token: string): { tenantId: string; contactId: string } {
  const claims = jwt.verify(token, requireSecret()) as PortalSessionClaims;
  if (claims.purpose !== SESSION_PURPOSE) {
    throw new Error("invalid portal session");
  }
  return { tenantId: claims.tenantId, contactId: claims.contactId };
}
