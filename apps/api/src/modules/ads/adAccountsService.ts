import type { TenantDb } from "@nova/db";
import type { AdPlatform } from "@prisma/client";
import { recordAudit } from "../audit/auditService.js";
import { encryptSecret } from "../../lib/crypto.js";
import { buildAuthUrl, exchangeCodeForTokens, verifyConnectState } from "../../lib/externalOAuth.js";
import { AD_PROVIDERS } from "./adProviders.js";
import { buildTikTokAuthUrl, exchangeTikTokCode, verifyTikTokConnectState } from "./tiktokAdsOAuth.js";

export { verifyConnectState as verifyAdConnectState };
export { AD_PROVIDERS };

/**
 * TikTok doesn't go through the generic AD_PROVIDERS/externalOAuth.ts
 * flow at all - see tiktokAdsOAuth.ts for why its wire format doesn't fit
 * that shape. Every function below branches on platform === "TIKTOK_ADS"
 * first; the generic path handles the other three unchanged.
 */

export function getAdAuthUrl(platform: AdPlatform, params: { tenantId: string; userId: string }): string {
  if (platform === "TIKTOK_ADS") return buildTikTokAuthUrl(params);
  return buildAuthUrl(AD_PROVIDERS[platform], params);
}

export function verifyAdConnectStateForPlatform(platform: AdPlatform, state: string): { tenantId: string; userId: string } {
  if (platform === "TIKTOK_ADS") return verifyTikTokConnectState(state);
  return verifyConnectState(AD_PROVIDERS[platform], state);
}

/**
 * Same encrypted-token-storage/upsert shape as calendarService.ts's
 * handleOAuthCallback, generalized across four ad platforms - three via
 * AD_PROVIDERS/externalOAuth.ts's generic flow, TikTok via its own
 * exchangeTikTokCode (see tiktokAdsOAuth.ts). `externalAccountId` here is
 * left blank at connect time - which ad ACCOUNT (as opposed to which
 * platform) to sync is a separate "pick an account from this list" step
 * every one of these platforms requires post-OAuth, not yet built
 * (tracked alongside this scaffold's other credential-boundary gaps).
 */
export async function handleAdOAuthCallback(
  db: TenantDb,
  params: { tenantId: string; userId: string; platform: AdPlatform; code: string },
) {
  const tokens =
    params.platform === "TIKTOK_ADS"
      ? await exchangeTikTokCode(params.code)
      : await exchangeCodeForTokens(AD_PROVIDERS[params.platform], params.code);

  const connection = await db.adAccountConnection.upsert({
    where: { tenantId_platform: { tenantId: params.tenantId, platform: params.platform } },
    create: {
      tenantId: params.tenantId,
      userId: params.userId,
      platform: params.platform,
      externalAccountId: "",
      accessTokenEnc: encryptSecret(tokens.access_token),
      refreshTokenEnc: tokens.refresh_token ? encryptSecret(tokens.refresh_token) : undefined,
      expiresAt: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000) : undefined,
    },
    update: {
      userId: params.userId,
      accessTokenEnc: encryptSecret(tokens.access_token),
      refreshTokenEnc: tokens.refresh_token ? encryptSecret(tokens.refresh_token) : undefined,
      expiresAt: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000) : undefined,
    },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.userId,
    action: "ad_account.connect",
    after: { platform: params.platform },
  });

  return connection;
}

export async function listAdAccountConnections(db: TenantDb, tenantId: string) {
  const rows = await db.adAccountConnection.findMany({ where: { tenantId } });
  // Never return the encrypted token blobs to the client - display-only
  // fields, same convention as calendarService.ts's getConnectionStatus.
  return rows.map((r) => ({ id: r.id, platform: r.platform, externalAccountId: r.externalAccountId, createdAt: r.createdAt }));
}

export async function disconnectAdAccount(db: TenantDb, params: { tenantId: string; platform: AdPlatform; actorId: string }) {
  const connection = await db.adAccountConnection.findUnique({
    where: { tenantId_platform: { tenantId: params.tenantId, platform: params.platform } },
  });
  if (!connection) return { ok: true as const };

  await db.adAccountConnection.delete({ where: { id: connection.id } });
  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "ad_account.disconnect",
    after: { platform: params.platform },
  });
  return { ok: true as const };
}

/** Would pull campaign spend/clicks/conversions from the connected
 * platform's reporting API and write them onto the matching `campaign`
 * object-type record's properties - the part of this scaffold that
 * can't be built further without a real connected account to call. Only
 * reachable once a connection exists; throws cleanly otherwise (same
 * "CalendarNotConnectedError" shape) rather than ever being a dead,
 * silently-unreachable code path. */
export async function syncAdCampaignData(db: TenantDb, params: { tenantId: string; platform: AdPlatform }): Promise<never> {
  const connection = await db.adAccountConnection.findUnique({
    where: { tenantId_platform: { tenantId: params.tenantId, platform: params.platform } },
  });
  if (!connection) {
    throw new Error(`${params.platform} is not connected for this tenant - connect it first.`);
  }
  // decryptSecret(connection.accessTokenEnc) would authenticate the real
  // reporting-API call here once a real account/credentials exist.
  throw new Error(
    `${params.platform} campaign sync requires picking a specific ad account after connecting - not yet built (see docs/ROADMAP.md).`,
  );
}
