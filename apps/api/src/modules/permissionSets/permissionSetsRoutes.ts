import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { CAPABILITIES, requireCapability } from "../../lib/roles.js";
import {
  createPermissionSet,
  deletePermissionSet,
  getFieldPermissions,
  getObjectPermissions,
  listPermissionSets,
  setFieldPermissions,
  setObjectPermissions,
  updatePermissionSet,
} from "./permissionSetsService.js";

const CreateBody = z.object({ name: z.string().min(1), capabilities: z.array(z.enum(CAPABILITIES)) });
const UpdateBody = z.object({ name: z.string().min(1).optional(), capabilities: z.array(z.enum(CAPABILITIES)).optional() });
const ObjectActionScopeSchema = z.enum(["NONE", "OWN", "TEAM", "ALL"]);
const ObjectPermissionsBody = z.object({
  rules: z.array(
    z.object({
      objectTypeName: z.string().min(1),
      canView: z.boolean(),
      canCreate: z.boolean(),
      editScope: ObjectActionScopeSchema,
      deleteScope: ObjectActionScopeSchema,
    }),
  ),
});
const FieldPermissionsBody = z.object({
  objectTypeName: z.string().min(1),
  rules: z.array(z.object({ propertyName: z.string().min(1), canView: z.boolean(), canEdit: z.boolean() })),
});

export async function permissionSetsRoutes(app: FastifyInstance) {
  app.get("/permission-sets", async (req) => {
    const session = requireSession(req);
    return withTenant(session.tenantId, (db) => listPermissionSets(db, session.tenantId));
  });

  app.post("/permission-sets", async (req, reply) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_team");
    const body = CreateBody.parse(req.body);
    const created = await withTenant(session.tenantId, (db) =>
      createPermissionSet(db, {
        tenantId: session.tenantId,
        name: body.name,
        capabilities: body.capabilities,
        actorId: session.userId,
      }),
    );
    return reply.code(201).send(created);
  });

  app.patch("/permission-sets/:permissionSetId", async (req) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_team");
    const { permissionSetId } = req.params as { permissionSetId: string };
    const body = UpdateBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      updatePermissionSet(db, { tenantId: session.tenantId, permissionSetId, ...body }),
    );
  });

  app.delete("/permission-sets/:permissionSetId", async (req, reply) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_team");
    const { permissionSetId } = req.params as { permissionSetId: string };
    await withTenant(session.tenantId, (db) => deletePermissionSet(db, { tenantId: session.tenantId, permissionSetId }));
    return reply.code(204).send();
  });

  app.get("/permission-sets/:permissionSetId/object-permissions", async (req) => {
    const session = requireSession(req);
    const { permissionSetId } = req.params as { permissionSetId: string };
    return withTenant(session.tenantId, (db) => getObjectPermissions(db, { tenantId: session.tenantId, permissionSetId }));
  });

  app.put("/permission-sets/:permissionSetId/object-permissions", async (req) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_team");
    const { permissionSetId } = req.params as { permissionSetId: string };
    const body = ObjectPermissionsBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setObjectPermissions(db, { tenantId: session.tenantId, permissionSetId, actorId: session.userId, rules: body.rules }),
    );
  });

  app.get("/permission-sets/:permissionSetId/field-permissions", async (req) => {
    const session = requireSession(req);
    const { permissionSetId } = req.params as { permissionSetId: string };
    return withTenant(session.tenantId, (db) => getFieldPermissions(db, { tenantId: session.tenantId, permissionSetId }));
  });

  app.put("/permission-sets/:permissionSetId/field-permissions", async (req) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_team");
    const { permissionSetId } = req.params as { permissionSetId: string };
    const body = FieldPermissionsBody.parse(req.body);
    return withTenant(session.tenantId, (db) =>
      setFieldPermissions(db, {
        tenantId: session.tenantId,
        permissionSetId,
        objectTypeName: body.objectTypeName,
        actorId: session.userId,
        rules: body.rules,
      }),
    );
  });
}
