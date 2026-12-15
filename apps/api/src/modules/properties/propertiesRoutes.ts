import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { getObjectTypeByName } from "../objectTypes/objectTypesService.js";
import { createProperty, disablePropertyUniqueness, enablePropertyUniqueness, updateProperty } from "./propertiesService.js";

const FieldTypeEnum = z.enum([
  "TEXT",
  "NUMBER",
  "BOOLEAN",
  "DATE",
  "DATETIME",
  "ENUM",
  "EMAIL",
  "PHONE",
  "URL",
  "USER",
  "MULTI_SELECT",
  "CALCULATION",
  "FILE",
]);

const CreatePropertyBody = z.object({
  name: z
    .string()
    .min(1)
    .regex(/^[a-z][a-z0-9_]*$/, "machine name must be lowercase snake_case"),
  label: z.string().min(1),
  fieldType: FieldTypeEnum,
  isUnique: z.boolean().optional(),
  isRequired: z.boolean().optional(),
  options: z.unknown().optional(),
  group: z.string().min(1).nullable().optional(),
  isPinned: z.boolean().optional(),
});

const UpdatePropertyBody = z.object({
  label: z.string().min(1).optional(),
  group: z.string().min(1).nullable().optional(),
  isPinned: z.boolean().optional(),
});

export async function propertiesRoutes(app: FastifyInstance) {
  app.post("/object-types/:objectTypeName/properties", async (req, reply) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    const body = CreatePropertyBody.parse(req.body);

    const created = await withTenant(session.tenantId, async (db) => {
      const objectType = await getObjectTypeByName(db, session.tenantId, objectTypeName);
      return createProperty(db, {
        tenantId: session.tenantId,
        objectTypeId: objectType.id,
        ...body,
      });
    });
    return reply.code(201).send(created);
  });

  // Retrofit uniqueness onto an existing property - the HubSpot gap this
  // product closes. See docs/ARCHITECTURE.md.
  app.post(
    "/object-types/:objectTypeName/properties/:propertyName/enable-unique",
    async (req) => {
      const session = requireSession(req);
      const { objectTypeName, propertyName } = req.params as {
        objectTypeName: string;
        propertyName: string;
      };
      await withTenant(session.tenantId, async (db) => {
        const objectType = await getObjectTypeByName(db, session.tenantId, objectTypeName);
        await enablePropertyUniqueness(db, session.tenantId, objectType.id, propertyName);
      });
      return { ok: true };
    },
  );

  app.post(
    "/object-types/:objectTypeName/properties/:propertyName/disable-unique",
    async (req) => {
      const session = requireSession(req);
      const { objectTypeName, propertyName } = req.params as {
        objectTypeName: string;
        propertyName: string;
      };
      await withTenant(session.tenantId, async (db) => {
        const objectType = await getObjectTypeByName(db, session.tenantId, objectTypeName);
        await disablePropertyUniqueness(db, objectType.id, propertyName);
      });
      return { ok: true };
    },
  );

  // Narrow edit (label/group/isPinned only) - see updateProperty's doc
  // comment for why fieldType/name/isUnique/isRequired aren't editable here.
  app.patch("/object-types/:objectTypeName/properties/:propertyName", async (req) => {
    const session = requireSession(req);
    const { objectTypeName, propertyName } = req.params as { objectTypeName: string; propertyName: string };
    const body = UpdatePropertyBody.parse(req.body);
    return withTenant(session.tenantId, async (db) => {
      const objectType = await getObjectTypeByName(db, session.tenantId, objectTypeName);
      return updateProperty(db, {
        tenantId: session.tenantId,
        objectTypeId: objectType.id,
        propertyName,
        ...body,
      });
    });
  });
}
