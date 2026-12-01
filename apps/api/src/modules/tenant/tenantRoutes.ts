import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { requireCapability } from "../../lib/roles.js";

const RenameBody = z.object({ name: z.string().min(1) });

export async function tenantRoutes(app: FastifyInstance) {
  app.patch("/tenant", async (req) => {
    const session = requireSession(req);
    await requireCapability(req, "manage_account");
    const body = RenameBody.parse(req.body);
    return prisma.tenant.update({ where: { id: session.tenantId }, data: { name: body.name } });
  });
}
