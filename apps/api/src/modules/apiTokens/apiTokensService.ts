import { randomBytes, createHash } from "node:crypto";
import type { TenantDb } from "@nova/db";
import { prisma, withTenant } from "@nova/db";
import { recordAudit } from "../audit/auditService.js";

export const TOKEN_PREFIX = "nova_pat_";

export const VALID_SCOPES = ["crm.read", "crm.write", "automation.read", "reports.read", "webhooks.manage"] as const;
export type Scope = (typeof VALID_SCOPES)[number];

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Returns the plaintext token alongside the created row - the ONLY time it
 * is ever available. Only `tokenHash` is persisted; a 256-bit random token
 * needs no slow hash (unlike a human password), so a plain SHA-256 lookup
 * hash is both correct and fast for the auth hot path. */
export async function createToken(
  db: TenantDb,
  params: { tenantId: string; name: string; scopes: Scope[]; createdBy: string },
) {
  const secret = randomBytes(32).toString("base64url");
  const plaintext = `${TOKEN_PREFIX}${secret}`;
  const tokenHash = hashToken(plaintext);

  const row = await db.apiToken.create({
    data: {
      tenantId: params.tenantId,
      name: params.name,
      tokenPrefix: plaintext.slice(0, 18),
      tokenHash,
      scopes: params.scopes,
      createdBy: params.createdBy,
    },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.createdBy,
    action: "api_token.create",
    after: { tokenId: row.id, name: params.name, scopes: params.scopes },
  });

  return {
    id: row.id,
    name: row.name,
    tokenPrefix: row.tokenPrefix,
    scopes: row.scopes,
    createdAt: row.createdAt,
    token: plaintext,
  };
}

export async function listTokens(db: TenantDb, tenantId: string) {
  return db.apiToken.findMany({
    where: { tenantId },
    select: {
      id: true,
      name: true,
      tokenPrefix: true,
      scopes: true,
      createdAt: true,
      lastUsedAt: true,
      revokedAt: true,
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function revokeToken(db: TenantDb, params: { tenantId: string; tokenId: string; actorId: string }) {
  await db.apiToken.findFirstOrThrow({ where: { id: params.tokenId, tenantId: params.tenantId } });
  await db.apiToken.update({ where: { id: params.tokenId }, data: { revokedAt: new Date() } });
  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "api_token.revoke",
    after: { tokenId: params.tokenId },
  });
}

interface TokenLookupRow {
  id: string;
  tenant_id: string;
  scopes: string[];
  revoked_at: Date | null;
}

/**
 * Called from the auth plugin on every token-authenticated request, BEFORE
 * the tenant is known - this is the one operation that can't go through
 * withTenant/RLS (you can't set app.tenant_id before you know which tenant
 * owns the token). Uses the SECURITY DEFINER `lookup_api_token` Postgres
 * function instead (packages/db/sql/api-token-lookup-function.sql): it
 * executes with its owner's (superuser) privileges internally but is only
 * ever invoked here with an exact tokenHash the caller already possesses -
 * there is no enumeration path, and the restricted `nova_app` role still
 * cannot read the ApiToken table directly by any other means.
 */
export async function findActiveTokenByPlaintext(plaintext: string) {
  const tokenHash = hashToken(plaintext);
  const rows = await prisma.$queryRaw<TokenLookupRow[]>`SELECT * FROM lookup_api_token(${tokenHash})`;
  const row = rows[0];
  if (!row || row.revoked_at) return null;
  return { id: row.id, tenantId: row.tenant_id, scopes: row.scopes };
}

/** Fire-and-forget from the auth plugin - never blocks the request on this. */
export async function touchTokenLastUsed(tenantId: string, tokenId: string): Promise<void> {
  await withTenant(tenantId, (db) => db.apiToken.update({ where: { id: tokenId }, data: { lastUsedAt: new Date() } }));
}
