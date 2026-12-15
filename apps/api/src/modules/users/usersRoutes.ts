import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma, withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { requireCapability } from "../../lib/roles.js";
import { changeOwnPassword, inviteUser, listUsers, removeUser, updateOwnProfile, updateUserRole } from "./usersService.js";

const InviteBody = z.object({
  email: z.string().email(),
  name: z.string().min(1),
  role: z.enum(["owner", "admin", "member"]),
});

const UpdateRoleBody = z.object({
  role: z.enum(["owner", "admin", "member"]).optional(),
  permissionSetId: z.string().uuid().nullable().optional(),
});

const UpdateOwnProfileBody = z.object({
  name: z.string().min(1),
  // Per-user email signature (added 2026-12-15) - optional so a plain
  // name-only save (every existing caller) doesn't touch it.
  emailSignature: z.string().max(2000).nullable().optional(),
});

const ChangeOwnPasswordBody = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8),
});

export async function usersRoutes(app: FastifyInstance) {
  app.get("/users", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listUsers(db, session.tenantId));
  });

  // "me" is a reserved static segment, matched before "/users/:userId" by
  // Fastify's router regardless of registration order - every user can
  // always act on their own profile, no manage_team capability needed.
  app.patch("/users/me", async (req) => {
    const session = requireSession(req);
    const body = UpdateOwnProfileBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      updateOwnProfile(db, { tenantId: session.tenantId, userId: session.userId, name: body.name, emailSignature: body.emailSignature }),
    );
  });

  app.patch("/users/me/password", async (req, reply) => {
    const session = requireSession(req);
    const body = ChangeOwnPasswordBody.parse(req.body);
    await withTenant(session.tenantId, (db) =>
      changeOwnPassword(db, {
        tenantId: session.tenantId,
        userId: session.userId,
        currentPassword: body.currentPassword,
        newPassword: body.newPassword,
      }),
    );
    return reply.code(204).send();
  });

  app.post("/users/invite", async (req, reply) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_team");
    const body = InviteBody.parse(req.body);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: session.tenantId } });
    const result = await withTenant(session.tenantId, (db) =>
      inviteUser(db, {
        tenantId: session.tenantId,
        tenantName: tenant.name,
        email: body.email,
        name: body.name,
        role: body.role,
        actorId: session.userId,
      }),
    );
    return reply.code(201).send(result);
  });

  app.patch("/users/:userId", async (req) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_team");
    const { userId } = req.params as { userId: string };
    const body = UpdateRoleBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      updateUserRole(db, { tenantId: session.tenantId, userId, role: body.role, permissionSetId: body.permissionSetId }),
    );
  });

  app.delete("/users/:userId", async (req, reply) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_team");
    const { userId } = req.params as { userId: string };
    await withTenant(session.tenantId, (db) => removeUser(db, { tenantId: session.tenantId, userId }));
    return reply.code(204).send();
  });
}
