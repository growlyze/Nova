import type { TenantDb } from "@nova/db";
import { recordAudit } from "../audit/auditService.js";
import { encryptSecret } from "../../lib/crypto.js";
import { buildQuickBooksAuthUrl, exchangeQuickBooksCode } from "./quickBooksOAuth.js";

export { verifyQuickBooksConnectState } from "./quickBooksOAuth.js";

/**
 * QuickBooks (Intuit) accounting connector (added 2026-12-04) - same
 * credential-boundary scaffold as adAccountsService.ts, one connection per
 * tenant. See quickBooksOAuth.ts for why QuickBooks needs its own OAuth
 * module, and docs/ARCHITECTURE.md -> "QuickBooks accounting connector
 * (scaffolded)" for the full picture.
 */

export class QuickBooksNotConnectedError extends Error {}

export function getQuickBooksAuthUrl(params: { tenantId: string; userId: string }): string {
  return buildQuickBooksAuthUrl(params);
}

/** Same encrypted-token-storage/upsert shape as adAccountsService.ts's
 * handleAdOAuthCallback - singular per tenant (no platform discriminator)
 * since QuickBooks is one company connection per tenant, and this is also
 * where `realmId` (the QuickBooks company ID, only available from the
 * callback query string) gets persisted - there's no other time to capture
 * it. */
export async function handleQuickBooksCallback(
  db: TenantDb,
  params: { tenantId: string; userId: string; code: string; realmId: string },
) {
  const tokens = await exchangeQuickBooksCode(params.code);

  const connection = await db.quickBooksConnection.upsert({
    where: { tenantId: params.tenantId },
    create: {
      tenantId: params.tenantId,
      userId: params.userId,
      realmId: params.realmId,
      accessTokenEnc: encryptSecret(tokens.access_token),
      refreshTokenEnc: tokens.refresh_token ? encryptSecret(tokens.refresh_token) : undefined,
      expiresAt: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000) : undefined,
    },
    update: {
      userId: params.userId,
      realmId: params.realmId,
      accessTokenEnc: encryptSecret(tokens.access_token),
      refreshTokenEnc: tokens.refresh_token ? encryptSecret(tokens.refresh_token) : undefined,
      expiresAt: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000) : undefined,
    },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.userId,
    action: "quickbooks.connect",
  });

  return connection;
}

export async function getQuickBooksConnectionStatus(
  db: TenantDb,
  tenantId: string,
): Promise<{ connected: boolean; realmId?: string }> {
  const row = await db.quickBooksConnection.findUnique({ where: { tenantId } });
  // Never return the encrypted token fields - display-only, same
  // convention as adAccountsService.ts's listAdAccountConnections.
  if (!row) return { connected: false };
  return { connected: true, realmId: row.realmId };
}

export async function disconnectQuickBooks(db: TenantDb, params: { tenantId: string; actorId: string }) {
  const existing = await db.quickBooksConnection.findUnique({ where: { tenantId: params.tenantId } });
  if (!existing) return { ok: true as const };

  await db.quickBooksConnection.delete({ where: { tenantId: params.tenantId } });
  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "quickbooks.disconnect",
  });
  return { ok: true as const };
}

/** Would push an accepted Quote to QuickBooks as an Invoice via the
 * Accounting API (authenticated with decryptSecret(connection.accessTokenEnc)
 * and the stored realmId) - the part of this scaffold that can't be built
 * further without a real, live QuickBooks sandbox company to call. Only
 * reachable once a connection exists; throws cleanly otherwise (same
 * "NotConnected" shape as every other scaffolded connector in this app)
 * rather than ever being a dead, silently-unreachable code path. */
export async function pushQuoteToQuickBooks(
  db: TenantDb,
  params: { tenantId: string; quoteId: string },
): Promise<never> {
  const connection = await db.quickBooksConnection.findUnique({ where: { tenantId: params.tenantId } });
  if (!connection) {
    throw new QuickBooksNotConnectedError("QuickBooks is not connected for this tenant - connect it first.");
  }
  // decryptSecret(connection.accessTokenEnc) + connection.realmId would
  // authenticate the real Invoice-creation API call here once a real
  // sandbox/production QuickBooks company exists to build and test against.
  throw new Error(
    `QuickBooks invoice sync for quote "${params.quoteId}" requires a live QuickBooks sandbox company to build the Invoice-creation API call against - not yet built (see docs/ROADMAP.md).`,
  );
}
