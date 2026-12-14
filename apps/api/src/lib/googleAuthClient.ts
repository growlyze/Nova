import { env, brand } from "@nova/config";
import { fetchWithTimeout } from "./fetchWithTimeout.js";

/**
 * "Sign in/up with Google" (added 2026-12-14, see docs/ARCHITECTURE.md ->
 * "Sign in/up with Google") - a separate Google Cloud OAuth client from
 * googleCalendarClient.ts (different scopes/redirect URI). Same
 * credential-boundary scaffold as every other provider in this app:
 * buildGoogleAuthUrl throws a clean, named error rather than ever reaching
 * a real token endpoint with empty credentials.
 */
export class GoogleAuthNotConfiguredError extends Error {}
export class GoogleAuthVerificationError extends Error {}

const SCOPE = "openid email profile";

export function getRedirectUri(): string {
  return `${brand.url}/api/auth/google/callback`;
}

function assertConfigured(): void {
  if (!env.googleAuth.clientId || !env.googleAuth.clientSecret) {
    throw new GoogleAuthNotConfiguredError(
      "Google sign-in isn't configured - set GOOGLE_AUTH_CLIENT_ID/GOOGLE_AUTH_CLIENT_SECRET (see .env.example) before using it.",
    );
  }
}

export function buildGoogleAuthUrl(state: string): string {
  assertConfigured();
  const params = new URLSearchParams({
    client_id: env.googleAuth.clientId,
    redirect_uri: getRedirectUri(),
    response_type: "code",
    scope: SCOPE,
    state,
    // Always shows the account chooser, rather than silently reusing
    // whichever Google account last authorized this browser - the right
    // default for a multi-tenant app where one person may have several
    // Nova accounts under different emails.
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export interface GoogleIdentity {
  email: string;
  name: string;
}

interface GoogleTokenResponse {
  access_token?: string;
  id_token?: string;
}

interface GoogleTokenInfo {
  email?: string;
  email_verified?: string | boolean;
  name?: string;
  sub?: string;
  aud?: string;
}

/** Pulled out of exchangeCodeForIdentity so the verification rules
 * (verified email, audience matches OUR client, a subject is present) are
 * unit-testable without a real network call - same split as
 * tiktokAdsOAuth.ts's parseTikTokTokenResponse. */
export function parseGoogleIdentity(info: GoogleTokenInfo, expectedClientId: string): GoogleIdentity {
  const emailVerified = info.email_verified === true || info.email_verified === "true";
  if (!info.email || !emailVerified || !info.sub || info.aud !== expectedClientId) {
    throw new GoogleAuthVerificationError("Could not verify Google identity");
  }
  return { email: info.email, name: info.name ?? info.email };
}

/** Exchanges an authorization code for the verified Google account's
 * email/name. Verified via Google's own tokeninfo endpoint rather than
 * implementing JWKS signature verification ourselves - same "trust the
 * provider's own official endpoint" posture as every other OAuth
 * integration in this app (e.g. googleCalendarClient.ts). */
export async function exchangeCodeForIdentity(code: string): Promise<GoogleIdentity> {
  assertConfigured();

  const tokenRes = await fetchWithTimeout("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.googleAuth.clientId,
      client_secret: env.googleAuth.clientSecret,
      redirect_uri: getRedirectUri(),
      grant_type: "authorization_code",
    }).toString(),
  });
  const tokenJson = (await tokenRes.json().catch(() => ({}))) as GoogleTokenResponse;
  if (!tokenRes.ok || !tokenJson.id_token) {
    throw new GoogleAuthVerificationError(`Google token exchange failed (${tokenRes.status}): ${JSON.stringify(tokenJson)}`);
  }

  const infoRes = await fetchWithTimeout(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(tokenJson.id_token)}`);
  const info = (await infoRes.json().catch(() => ({}))) as GoogleTokenInfo;
  if (!infoRes.ok) {
    throw new GoogleAuthVerificationError(`Google tokeninfo request failed (${infoRes.status}): ${JSON.stringify(info)}`);
  }

  return parseGoogleIdentity(info, env.googleAuth.clientId);
}
