import jwt from "jsonwebtoken";
import { brand, env } from "@nova/config";
import { fetchWithTimeout } from "../../lib/fetchWithTimeout.js";
import { ExternalProviderNotConfiguredError } from "../../lib/externalOAuth.js";
import type { TokenResponse } from "../../lib/externalOAuth.js";

/**
 * TikTok's Marketing API OAuth does not fit externalOAuth.ts's generic
 * flow: the authorize URL takes `app_id` (not `client_id`) and no `scope`/
 * `response_type` params, the callback carries the code as `auth_code`
 * (not `code`), the token exchange is a JSON POST body shaped
 * `{app_id, secret, auth_code}` (not form-urlencoded `client_id`/
 * `client_secret`/`code`/`grant_type`), and the response wraps the real
 * payload under `.data` (`{code, message, data: {access_token, ...}}`)
 * instead of returning `access_token` at the top level. Reusing the
 * generic helpers unchanged would silently build a broken auth URL and
 * fail to parse the token response - see docs/ARCHITECTURE.md -> "Ad
 * platform integrations (scaffolded)" for why this gets its own small
 * OAuth implementation instead. The state-JWT create/verify helpers ARE
 * reused as-is below since those are this app's own token, not TikTok's
 * wire format.
 */

const TIKTOK_PROVIDER_KEY = "tiktok_ads";
const TIKTOK_AUTH_URL = "https://business-api.tiktok.com/portal/auth";
const TIKTOK_TOKEN_URL = "https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/";

export class TikTokAdsNotConfiguredError extends ExternalProviderNotConfiguredError {}

interface ConnectState {
  tenantId: string;
  userId: string;
  purpose: string;
}

const STATE_PURPOSE = `external_connect_${TIKTOK_PROVIDER_KEY}`;

/** Same signed-state-JWT pattern as externalOAuth.ts's createConnectState/
 * verifyConnectState (10-minute expiry, `purpose` tag checked on verify) -
 * duplicated rather than reused because those two take a full
 * `OAuthProviderConfig` (authUrl/tokenUrl/scope/clientId/clientSecret),
 * none of which TikTok's flow has in that shape. */
function createTikTokConnectState(params: { tenantId: string; userId: string }): string {
  if (!env.jwtSecret) throw new Error("JWT_SECRET is not set");
  const claims: ConnectState = { ...params, purpose: STATE_PURPOSE };
  return jwt.sign(claims, env.jwtSecret, { expiresIn: "10m" });
}

export function verifyTikTokConnectState(state: string): { tenantId: string; userId: string } {
  if (!env.jwtSecret) throw new Error("JWT_SECRET is not set");
  const claims = jwt.verify(state, env.jwtSecret) as ConnectState;
  if (claims.purpose !== STATE_PURPOSE) {
    throw new Error("invalid OAuth state");
  }
  return { tenantId: claims.tenantId, userId: claims.userId };
}

function assertTikTokConfigured(): void {
  if (!env.tiktokAds.clientId || !env.tiktokAds.clientSecret) {
    throw new TikTokAdsNotConfiguredError(
      "tiktok_ads is not configured - set TIKTOK_ADS_CLIENT_ID/TIKTOK_ADS_CLIENT_SECRET env vars (see .env.example) before connecting.",
    );
  }
}

function getTikTokRedirectUri(): string {
  // Same "one path works in both dev and prod" reasoning as
  // externalOAuth.ts's getRedirectUri.
  return `${brand.url}/api/integrations/${TIKTOK_PROVIDER_KEY}/callback`;
}

export function buildTikTokAuthUrl(params: { tenantId: string; userId: string }): string {
  assertTikTokConfigured();
  const query = new URLSearchParams({
    app_id: env.tiktokAds.clientId,
    redirect_uri: getTikTokRedirectUri(),
    state: createTikTokConnectState(params),
  });
  return `${TIKTOK_AUTH_URL}?${query.toString()}`;
}

interface TikTokTokenEnvelope {
  code: number;
  message: string;
  data?: {
    access_token?: string;
    advertiser_ids?: string[];
  };
}

/** Parses a TikTok-shaped token response (`{code, message, data: {access_token, ...}}`)
 * into this app's common `TokenResponse` shape. Exported separately from
 * the network call so it's directly unit-testable against a mock payload
 * with no fetch involved. TikTok Marketing API access tokens are
 * long-lived - there's no `refresh_token`/`expires_in` in this response,
 * unlike the other three providers. */
export function parseTikTokTokenResponse(json: TikTokTokenEnvelope): TokenResponse {
  if (json.code !== 0 || !json.data?.access_token) {
    throw new Error(`TikTok OAuth token request failed: ${JSON.stringify(json)}`);
  }
  return { access_token: json.data.access_token };
}

export async function exchangeTikTokCode(authCode: string): Promise<TokenResponse> {
  assertTikTokConfigured();
  const res = await fetchWithTimeout(TIKTOK_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      app_id: env.tiktokAds.clientId,
      secret: env.tiktokAds.clientSecret,
      auth_code: authCode,
    }),
  });
  const json = (await res.json().catch(() => ({ code: -1, message: "invalid JSON" }))) as TikTokTokenEnvelope;
  if (!res.ok) {
    throw new Error(`TikTok OAuth token request failed (${res.status}): ${JSON.stringify(json)}`);
  }
  return parseTikTokTokenResponse(json);
}

export { TIKTOK_PROVIDER_KEY };
