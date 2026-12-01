import { randomBytes } from "node:crypto";
import { prisma, type TenantDb } from "@nova/db";
import { recordAudit } from "../audit/auditService.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";

export async function createIncomingWebhook(
  db: TenantDb,
  params: { tenantId: string; objectTypeName: string; label: string; actorId: string },
) {
  const objectType = await getObjectTypeByName(db, params.tenantId, params.objectTypeName);
  const token = randomBytes(24).toString("base64url");

  const row = await db.incomingWebhookEndpoint.create({
    data: { tenantId: params.tenantId, objectTypeId: objectType.id, token, label: params.label },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "incoming_webhook.create",
    after: { endpointId: row.id, objectType: params.objectTypeName, label: params.label },
  });

  return { ...row, objectTypeName: objectType.name };
}

/** `token` is deliberately excluded - it's the bearer secret embedded in the
 * URL, shown once at creation (same "shown once" principle as an API
 * token's plaintext or a webhook subscription's signing secret). */
export async function listIncomingWebhooks(db: TenantDb, tenantId: string) {
  return db.incomingWebhookEndpoint.findMany({
    where: { tenantId },
    select: {
      id: true,
      label: true,
      isActive: true,
      createdAt: true,
      objectType: { select: { name: true, label: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function deleteIncomingWebhook(db: TenantDb, params: { tenantId: string; endpointId: string }) {
  await db.incomingWebhookEndpoint.findFirstOrThrow({ where: { id: params.endpointId, tenantId: params.tenantId } });
  await db.incomingWebhookEndpoint.delete({ where: { id: params.endpointId } });
}

interface IncomingWebhookLookupRow {
  id: string;
  tenant_id: string;
  object_type_id: string;
  is_active: boolean;
}

/**
 * Same reasoning as apiTokensService.ts's findActiveTokenByPlaintext: resolves
 * tenant identity from an unguessable token BEFORE a tenant context exists,
 * via the SECURITY DEFINER lookup_incoming_webhook function
 * (packages/db/sql/bearer-lookup-functions.sql) rather than an RLS-scoped
 * query that can't run yet.
 */
export async function findActiveIncomingWebhookByToken(token: string) {
  const rows = await prisma.$queryRaw<IncomingWebhookLookupRow[]>`SELECT * FROM lookup_incoming_webhook(${token})`;
  const row = rows[0];
  if (!row || !row.is_active) return null;
  return { id: row.id, tenantId: row.tenant_id, objectTypeId: row.object_type_id };
}
