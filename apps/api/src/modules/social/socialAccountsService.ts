import type { TenantDb } from "@nova/db";
import type { SocialPlatform } from "@prisma/client";
import { recordAudit } from "../audit/auditService.js";
import { encryptSecret } from "../../lib/crypto.js";
import { buildAuthUrl, exchangeCodeForTokens, verifyConnectState } from "../../lib/externalOAuth.js";
import { SOCIAL_PROVIDERS } from "./socialProviders.js";

export { verifyConnectState as verifySocialConnectState };
export { SOCIAL_PROVIDERS };

export function getSocialAuthUrl(platform: SocialPlatform, params: { tenantId: string; userId: string }): string {
  return buildAuthUrl(SOCIAL_PROVIDERS[platform], params);
}

/** Same shape as adAccountsService.ts's handleAdOAuthCallback. */
export async function handleSocialOAuthCallback(
  db: TenantDb,
  params: { tenantId: string; userId: string; platform: SocialPlatform; code: string },
) {
  const provider = SOCIAL_PROVIDERS[params.platform];
  const tokens = await exchangeCodeForTokens(provider, params.code);

  const connection = await db.socialAccountConnection.upsert({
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
    action: "social_account.connect",
    after: { platform: params.platform },
  });

  return connection;
}

export async function listSocialAccountConnections(db: TenantDb, tenantId: string) {
  const rows = await db.socialAccountConnection.findMany({ where: { tenantId } });
  return rows.map((r) => ({ id: r.id, platform: r.platform, externalAccountId: r.externalAccountId, createdAt: r.createdAt }));
}

export async function disconnectSocialAccount(db: TenantDb, params: { tenantId: string; platform: SocialPlatform; actorId: string }) {
  const connection = await db.socialAccountConnection.findUnique({
    where: { tenantId_platform: { tenantId: params.tenantId, platform: params.platform } },
  });
  if (!connection) return { ok: true as const };

  await db.socialAccountConnection.delete({ where: { id: connection.id } });
  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "social_account.disconnect",
    after: { platform: params.platform },
  });
  return { ok: true as const };
}
