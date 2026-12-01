import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { requireCapability } from "../../lib/roles.js";
import { addTeamMember, createTeam, deleteTeam, listTeams, removeTeamMember, renameTeam } from "./teamsService.js";

const CreateTeamBody = z.object({ name: z.string().min(1) });
const RenameTeamBody = z.object({ name: z.string().min(1) });

export async function teamsRoutes(app: FastifyInstance) {
  app.get("/teams", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listTeams(db, session.tenantId));
  });

  app.post("/teams", async (req, reply) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_team");
    const body = CreateTeamBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createTeam(db, { tenantId: session.tenantId, name: body.name, actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/teams/:teamId", async (req) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_team");
    const { teamId } = req.params as { teamId: string };
    const body = RenameTeamBody.parse(req.body);
    return withTenant(session.tenantId, (db) => renameTeam(db, { tenantId: session.tenantId, teamId, name: body.name }));
  });

  app.delete("/teams/:teamId", async (req, reply) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_team");
    const { teamId } = req.params as { teamId: string };
    await withTenant(session.tenantId, (db) => deleteTeam(db, { tenantId: session.tenantId, teamId }));
    return reply.code(204).send();
  });

  app.post("/teams/:teamId/members/:userId", async (req, reply) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_team");
    const { teamId, userId } = req.params as { teamId: string; userId: string };
    const created = await withTenant(session.tenantId, (db) =>
      addTeamMember(db, { tenantId: session.tenantId, teamId, userId, actorId: session.userId }),
    );
    return reply.code(201).send(created);
  });

  app.delete("/teams/:teamId/members/:userId", async (req, reply) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_team");
    const { teamId, userId } = req.params as { teamId: string; userId: string };
    await withTenant(session.tenantId, (db) =>
      removeTeamMember(db, { tenantId: session.tenantId, teamId, userId, actorId: session.userId }),
    );
    return reply.code(204).send();
  });
}
