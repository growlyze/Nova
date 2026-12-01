import type { FastifyInstance } from "fastify";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { exportRecordsCsv, importRecordsCsv, ImportTooLargeError } from "./importExportService.js";

/**
 * Deliberately NOT wrapped with fastify-plugin, same reasoning as
 * billingWebhookRoutes.ts: the text/csv content-type parser registered below
 * must stay scoped to this one route, not replace the global JSON parser
 * every other route depends on.
 */
export async function importExportRoutes(app: FastifyInstance) {
  app.addContentTypeParser("text/csv", { parseAs: "string" }, (_req, body, done) => {
    done(null, body);
  });

  app.get("/records/:objectTypeName/export", async (req, reply) => {
    const session = requireSession(req);
    const { objectTypeName } = req.params as { objectTypeName: string };
    const csv = await withTenant(session.tenantId, (db) => exportRecordsCsv(db, session.tenantId, objectTypeName));
    reply.header("Content-Type", "text/csv; charset=utf-8");
    reply.header("Content-Disposition", `attachment; filename="${objectTypeName}.csv"`);
    return reply.send(csv);
  });

  app.post(
    "/records/:objectTypeName/import",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const session = requireSession(req);
      const { objectTypeName } = req.params as { objectTypeName: string };
      const csvText = req.body as string;
      if (typeof csvText !== "string" || csvText.length === 0) {
        return reply.code(400).send({ error: "Request body must be CSV text (Content-Type: text/csv)" });
      }

      try {
        const summary = await importRecordsCsv({
          tenantId: session.tenantId,
          objectTypeName,
          actorId: session.userId,
          csvText,
        });
        return reply.send(summary);
      } catch (err) {
        if (err instanceof ImportTooLargeError) {
          return reply.code(400).send({ error: err.message });
        }
        throw err;
      }
    },
  );
}
