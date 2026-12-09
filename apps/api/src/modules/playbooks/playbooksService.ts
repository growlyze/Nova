import type { TenantDb } from "@nova/db";
import { recordAudit } from "../audit/auditService.js";

export async function createPlaybook(
  db: TenantDb,
  params: { tenantId: string; title: string; objectTypeName?: string; body: string; fields?: string[]; actorId: string },
) {
  const playbook = await db.playbook.create({
    data: {
      tenantId: params.tenantId,
      title: params.title,
      objectTypeName: params.objectTypeName,
      body: params.body,
      fields: params.fields ?? [],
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

/** How many times each of these playbooks has been opened on a record
 * (`playbook.used` audit entries - see recordPlaybookUsage below), keyed
 * by playbook id. One count() per id rather than a groupBy: Prisma's
 * groupBy can't group by a path inside a Json column, and a tenant's
 * playbook list is small enough that N cheap counts beats raw SQL here. */
async function getUsageCounts(db: TenantDb, tenantId: string, playbookIds: string[]): Promise<Record<string, number>> {
  const counts = await Promise.all(
    playbookIds.map((id) =>
      db.auditLog.count({ where: { tenantId, action: "playbook.used", after: { path: ["playbookId"], equals: id } } }),
    ),
  );
  return Object.fromEntries(playbookIds.map((id, i) => [id, counts[i]]));
}

/** Optionally scoped to one object type (e.g. every playbook relevant on a
 * deal record) - a general playbook (objectTypeName null) always matches
 * too, same as HubSpot showing both type-specific and general playbooks on
 * any record. Omit entirely to list every playbook regardless of target. */
export async function listPlaybooks(db: TenantDb, tenantId: string, objectTypeName?: string) {
  const playbooks = await db.playbook.findMany({
    where: { tenantId, ...(objectTypeName ? { OR: [{ objectTypeName }, { objectTypeName: null }] } : {}) },
    orderBy: { createdAt: "desc" },
  });
  const usageCounts = await getUsageCounts(db, tenantId, playbooks.map((p) => p.id));
  return playbooks.map((p) => ({ ...p, usageCount: usageCounts[p.id] ?? 0 }));
}

export async function getPlaybook(db: TenantDb, tenantId: string, playbookId: string) {
  return db.playbook.findFirstOrThrow({ where: { id: playbookId, tenantId } });
}

export async function updatePlaybook(
  db: TenantDb,
  params: { tenantId: string; playbookId: string; title?: string; objectTypeName?: string | null; body?: string; fields?: string[] },
) {
  await db.playbook.findFirstOrThrow({ where: { id: params.playbookId, tenantId: params.tenantId } });
  return db.playbook.update({
    where: { id: params.playbookId },
    data: {
      title: params.title,
      objectTypeName: params.objectTypeName === undefined ? undefined : params.objectTypeName,
      body: params.body,
      fields: params.fields,
    },
  });
}

export async function deletePlaybook(db: TenantDb, tenantId: string, playbookId: string) {
  await db.playbook.deleteMany({ where: { id: playbookId, tenantId } });
}

/** Logged once per playbook-opened-on-a-record (PlaybookPanel.tsx fires
 * this the first time a rep expands a playbook on a given record view),
 * scoped to that record's own timeline/object type like any other engagement
 * - this is what both "how many times has this playbook been used" (above)
 * and a single record's own activity feed (a generic one-line "playbook
 * used" entry, same as every other unspecialized audit action - see
 * getRecordTimeline) are computed from. */
export async function recordPlaybookUsage(
  db: TenantDb,
  params: { tenantId: string; playbookId: string; objectType: string; recordId: string; actorId: string },
) {
  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "playbook.used",
    objectType: params.objectType,
    recordId: params.recordId,
    after: { playbookId: params.playbookId },
  });
}
