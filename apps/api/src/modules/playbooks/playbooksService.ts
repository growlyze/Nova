import type { TenantDb } from "@nova/db";
import { recordAudit } from "../audit/auditService.js";

export async function createPlaybook(
  db: TenantDb,
  params: { tenantId: string; title: string; objectTypeName?: string; body: string; actorId: string },
) {
  const playbook = await db.playbook.create({
    data: {
      tenantId: params.tenantId,
      title: params.title,
      objectTypeName: params.objectTypeName,
      body: params.body,
      createdBy: params.actorId,
    },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "playbook.create",
    recordId: playbook.id,
    after: { title: params.title, objectTypeName: params.objectTypeName },
  });

  return playbook;
}

/** Optionally scoped to one object type (e.g. every playbook relevant on a
 * deal record) - omit to list every playbook regardless of target. */
export async function listPlaybooks(db: TenantDb, tenantId: string, objectTypeName?: string) {
  return db.playbook.findMany({
    where: { tenantId, ...(objectTypeName ? { objectTypeName } : {}) },
    orderBy: { createdAt: "desc" },
  });
}

export async function getPlaybook(db: TenantDb, tenantId: string, playbookId: string) {
  return db.playbook.findFirstOrThrow({ where: { id: playbookId, tenantId } });
}

export async function updatePlaybook(
  db: TenantDb,
  params: { tenantId: string; playbookId: string; title?: string; objectTypeName?: string | null; body?: string },
) {
  await db.playbook.findFirstOrThrow({ where: { id: params.playbookId, tenantId: params.tenantId } });
  return db.playbook.update({
    where: { id: params.playbookId },
    data: {
      title: params.title,
      objectTypeName: params.objectTypeName === undefined ? undefined : params.objectTypeName,
      body: params.body,
    },
  });
}

export async function deletePlaybook(db: TenantDb, tenantId: string, playbookId: string) {
  await db.playbook.deleteMany({ where: { id: playbookId, tenantId } });
}
