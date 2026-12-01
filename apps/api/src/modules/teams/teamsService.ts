import type { TenantDb } from "@nova/db";
import { recordAudit } from "../audit/auditService.js";

export async function createTeam(db: TenantDb, params: { tenantId: string; name: string; actorId: string }) {
  const row = await db.team.create({ data: { tenantId: params.tenantId, name: params.name } });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "team.create",
    after: { teamId: row.id, name: params.name },
  });

  return row;
}

/** Used by recordsService.ts's visibility filtering - which teams a user
 * belongs to, for checking a record's visibleTeamId against. */
export async function getUserTeamIds(db: TenantDb, tenantId: string, userId: string): Promise<string[]> {
  const memberships = await db.teamMembership.findMany({ where: { tenantId, userId }, select: { teamId: true } });
  return memberships.map((m) => m.teamId);
}

export async function listTeams(db: TenantDb, tenantId: string) {
  return db.team.findMany({
    where: { tenantId },
    include: { members: { include: { user: { select: { id: true, name: true, email: true } } } } },
    orderBy: { createdAt: "asc" },
  });
}

export async function renameTeam(db: TenantDb, params: { tenantId: string; teamId: string; name: string }) {
  await db.team.findFirstOrThrow({ where: { id: params.teamId, tenantId: params.tenantId } });
  return db.team.update({ where: { id: params.teamId }, data: { name: params.name } });
}

export async function deleteTeam(db: TenantDb, params: { tenantId: string; teamId: string }) {
  await db.team.findFirstOrThrow({ where: { id: params.teamId, tenantId: params.tenantId } });
  await db.team.delete({ where: { id: params.teamId } });
}

export async function addTeamMember(
  db: TenantDb,
  params: { tenantId: string; teamId: string; userId: string; actorId: string },
) {
  await db.team.findFirstOrThrow({ where: { id: params.teamId, tenantId: params.tenantId } });
  await db.user.findFirstOrThrow({ where: { id: params.userId, tenantId: params.tenantId } });

  const membership = await db.teamMembership.create({
    data: { tenantId: params.tenantId, teamId: params.teamId, userId: params.userId },
  });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "team.member.add",
    after: { teamId: params.teamId, userId: params.userId },
  });

  return membership;
}

export async function removeTeamMember(
  db: TenantDb,
  params: { tenantId: string; teamId: string; userId: string; actorId: string },
) {
  await db.team.findFirstOrThrow({ where: { id: params.teamId, tenantId: params.tenantId } });
  const membership = await db.teamMembership.findFirstOrThrow({
    where: { teamId: params.teamId, userId: params.userId, tenantId: params.tenantId },
  });
  await db.teamMembership.delete({ where: { id: membership.id } });

  await recordAudit(db, {
    tenantId: params.tenantId,
    actorType: "USER",
    actorId: params.actorId,
    action: "team.member.remove",
    after: { teamId: params.teamId, userId: params.userId },
  });
}
