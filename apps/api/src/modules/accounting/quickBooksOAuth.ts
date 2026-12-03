import jwt from "jsonwebtoken";
import { brand, env } from "@nova/config";
import { fetchWithTimeout } from "../../lib/fetchWithTimeout.js";
import { ExternalProviderNotConfiguredError } from "../../lib/externalOAuth.js";
import type { TokenResponse } from "../../lib/externalOAuth.js";

/**
 * QuickBooks (Intuit) OAuth does not fit externalOAuth.ts's generic flow:
 * the token exchange authenticates with an HTTP Basic Auth header
 * (base64(client_id:client_secret)) instead of putting client_id/
 * client_secret in the form body, and the callback redirect carries an
 * extra `realmId` query param (the QuickBooks company ID) that the generic
 * flow has nowhere to put but every subsequent QuickBooks API call needs -
 * same kind of mismatch TikTok Ads had, see tiktokAdsOAuth.ts. The
 * state-JWT create/verify helpers ARE the same pattern as TikTok's
 * (duplicated, not reused, for the same reason: those two take a full
 * `OAuthProviderConfig` this flow doesn't have in that shape).
 */

const QUICKBOOKS_PROVIDER_KEY = "quickbooks";
const QUICKBOOKS_AUTH_URL = "https://appcenter.intuit.com/connect/oauth2";
const QUICKBOOKS_TOKEN_URL = "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";
const QUICKBOOKS_SCOPE = "com.intuit.quickbooks.accounting";

export class QuickBooksNotConfiguredError extends ExternalProviderNotConfiguredError {}

interface ConnectState {
  tenantId: string;
  userId: string;
  purpose: string;
}

const STATE_PURPOSE = `external_connect_${QUICKBOOKS_PROVIDER_KEY}`;

function createQuickBooksConnectState(params: { tenantId: string; userId: string }): string {
  if (!env.jwtSecret) throw new Error("JWT_SECRET is not set");
  const claims: ConnectState = { ...params, purpose: STATE_PURPOSE };
  return jwt.sign(claims, env.jwtSecret, { expiresIn: "10m" });
}

export function verifyQuickBooksConnectState(state: string): { tenantId: string; userId: string } {
  if (!env.jwtSecret) throw new Error("JWT_SECRET is not set");
  const claims = jwt.verify(state, env.jwtSecret) as ConnectState;
  if (claims.purpose !== STATE_PURPOSE) {
    throw new Error("invalid OAuth state");
  }
  return { tenantId: claims.tenantId, userId: claims.userId };
}

function assertQuickBooksConfigured(): void {
  if (!env.quickBooks.clientId || !env.quickBooks.clientSecret) {
    throw new QuickBooksNotConfiguredError(
      "quickbooks is not configured - set QUICKBOOKS_CLIENT_ID/QUICKBOOKS_CLIENT_SECRET env vars (see .env.example) before connecting.",
    );
  }
}

function getQuickBooksRedirectUri(): string {
  // Same "one path works in both dev and prod" reasoning as
  // externalOAuth.ts's getRedirectUri.
  return `${brand.url}/api/integrations/${QUICKBOOKS_PROVIDER_KEY}/callback`;
}

export function buildQuickBooksAuthUrl(params: { tenantId: string; userId: string }): string {
  assertQuickBooksConfigured();
  const query = new URLSearchParams({
    client_id: env.quickBooks.clientId,
    response_type: "code",
    scope: QUICKBOOKS_SCOPE,
    redirect_uri: getQuickBooksRedirectUri(),
    state: createQuickBooksConnectState(params),
  });
  return `${QUICKBOOKS_AUTH_URL}?${query.toString()}`;
}

interface QuickBooksTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

/** Parses a QuickBooks-shaped token response into this app's common
 * `TokenResponse` shape. Exported separately from the network call so it's
 * directly unit-testable against a mock payload with no fetch involved -
 * same reasoning as tiktokAdsOAuth.ts's parseTikTokTokenResponse. */
export function parseQuickBooksTokenResponse(json: QuickBooksTokenResponse, ok: boolean, status: number): TokenResponse {
  if (!ok || !json.access_token) {
    throw new Error(`QuickBooks OAuth token request failed (${status}): ${JSON.stringify(json)}`);
  }
  return { access_token: json.access_token, refresh_token: json.refresh_token, expires_in: json.expires_in };
}

export async function exchangeQuickBooksCode(code: string): Promise<TokenResponse> {
  assertQuickBooksConfigured();
  const basicAuth = Buffer.from(`${env.quickBooks.clientId}:${env.quickBooks.clientSecret}`).toString("base64");
  const res = await fetchWithTimeout(QUICKBOOKS_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
      Authorization: `Basic ${basicAuth}`,
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: getQuickBooksRedirectUri(),
    }).toString(),
  });
  const json = (await res.json().catch(() => ({}))) as QuickBooksTokenResponse;
  return parseQuickBooksTokenResponse(json, res.ok, res.status);
}

export { QUICKBOOKS_PROVIDER_KEY };
