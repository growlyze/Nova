import jwt from "jsonwebtoken";
import { brand, env } from "@nova/config";
import { fetchWithTimeout } from "./fetchWithTimeout.js";

/**
 * Generic OAuth2 connect flow shared by the ad-platform and social-
 * scheduling integrations (added 2026-12-01) - same shape
 * calendarService.ts/googleCalendarClient.ts already established for
 * Google Calendar, generalized across providers instead of hardcoded to
 * one. Scaffolded to the credential boundary: every function here is
 * correct standard OAuth2, but none of the six providers (Google/
 * Facebook/LinkedIn Ads, Facebook/LinkedIn/Twitter social) has a real
 * registered developer app in this environment, so `clientId` is empty
 * and `assertConfigured` throws a clean, named error rather than ever
 * reaching a real token endpoint with empty credentials. See
 * docs/ARCHITECTURE.md -> "Ad platform integrations (scaffolded)".
 */

export class ExternalProviderNotConfiguredError extends Error {}

export interface OAuthProviderConfig {
  key: string; // e.g. "google_ads" - used in the redirect URI path and the state JWT's purpose tag
  authUrl: string;
  tokenUrl: string;
  scope: string;
  clientId: string;
  clientSecret: string;
  /** Some providers (Facebook/LinkedIn) want extra static query params on
   * the auth URL beyond the standard OAuth2 set. */
  extraAuthParams?: Record<string, string>;
}

export function assertConfigured(provider: OAuthProviderConfig): void {
  if (!provider.clientId || !provider.clientSecret) {
    throw new ExternalProviderNotConfiguredError(
      `${provider.key} is not configured - set its CLIENT_ID/CLIENT_SECRET env vars (see .env.example) before connecting.`,
    );
  }
}

export function getRedirectUri(provider: OAuthProviderConfig): string {
  // Same "one path works in both dev and prod" reasoning as
  // googleCalendarClient.ts's getRedirectUri - the dev proxy and nginx
  // both forward /api/* to this server unchanged.
  return `${brand.url}/api/integrations/${provider.key}/callback`;
}

interface ConnectState {
  tenantId: string;
  userId: string;
  purpose: string;
}

export function createConnectState(provider: OAuthProviderConfig, params: { tenantId: string; userId: string }): string {
  if (!env.jwtSecret) throw new Error("JWT_SECRET is not set");
  const claims: ConnectState = { ...params, purpose: `external_connect_${provider.key}` };
  return jwt.sign(claims, env.jwtSecret, { expiresIn: "10m" });
}

export function verifyConnectState(provider: OAuthProviderConfig, state: string): { tenantId: string; userId: string } {
  if (!env.jwtSecret) throw new Error("JWT_SECRET is not set");
  const claims = jwt.verify(state, env.jwtSecret) as ConnectState;
  if (claims.purpose !== `external_connect_${provider.key}`) {
    throw new Error("invalid OAuth state");
  }
  return { tenantId: claims.tenantId, userId: claims.userId };
}

export function buildAuthUrl(provider: OAuthProviderConfig, params: { tenantId: string; userId: string }): string {
  assertConfigured(provider);
  const query = new URLSearchParams({
    client_id: provider.clientId,
    redirect_uri: getRedirectUri(provider),
    response_type: "code",
    scope: provider.scope,
    state: createConnectState(provider, params),
    ...provider.extraAuthParams,
  });
  return `${provider.authUrl}?${query.toString()}`;
}

export interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

async function postForm(url: string, body: Record<string, string>): Promise<TokenResponse> {
  // See lib/fetchWithTimeout.ts - this runs inside the OAuth callback's
  // withTenant transaction.
  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(body).toString(),
  });
  const json = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok) {
    throw new Error(`OAuth token request failed (${res.status}): ${JSON.stringify(json)}`);
  }
  return json;
}

export async function exchangeCodeForTokens(provider: OAuthProviderConfig, code: string): Promise<TokenResponse> {
  assertConfigured(provider);
  return postForm(provider.tokenUrl, {
    code,
    client_id: provider.clientId,
    client_secret: provider.clientSecret,
    redirect_uri: getRedirectUri(provider),
    grant_type: "authorization_code",
  });
}
