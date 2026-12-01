import jwt from "jsonwebtoken";
import { env } from "@nova/config";

/** Same signed, purpose-tagged JWT pattern as lib/portalAuth.ts - a
 * long-lived (1 year) capability token baked into every marketing email's
 * footer link, never expires meaningfully within a campaign's lifetime. */

const UNSUBSCRIBE_PURPOSE = "email_unsubscribe";

interface UnsubscribeClaims {
  tenantId: string;
  email: string;
  purpose: typeof UNSUBSCRIBE_PURPOSE;
}

function requireSecret(): string {
  if (!env.jwtSecret) throw new Error("JWT_SECRET is not set");
  return env.jwtSecret;
}

export function createUnsubscribeToken(params: { tenantId: string; email: string }): string {
  const claims: UnsubscribeClaims = { ...params, purpose: UNSUBSCRIBE_PURPOSE };
  return jwt.sign(claims, requireSecret(), { expiresIn: "365d" });
}

export function verifyUnsubscribeToken(token: string): { tenantId: string; email: string } {
  const claims = jwt.verify(token, requireSecret()) as UnsubscribeClaims;
  if (claims.purpose !== UNSUBSCRIBE_PURPOSE) {
    throw new Error("invalid unsubscribe token");
  }
  return { tenantId: claims.tenantId, email: claims.email };
}
