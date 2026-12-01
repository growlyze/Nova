import type { FastifyInstance } from "fastify";
import { getPublicTableRows } from "./customTablesService.js";
import { renderCustomTableHtml } from "./customTableRenderer.js";

/**
 * Read-only, unauthenticated by design (see customTablesService.ts's
 * getPublicTableRows doc comment) - a HubDB-equivalent table's whole
 * point is to be pulled into a page or an external site without a login.
 * Two formats, same data: JSON for a tenant who renders it themselves,
 * and a plain HTML table (same /public/ embeddable-iframe pattern as the
 * booking page/chat widget) for a tenant who just wants to drop it in.
 */
export async function publicCustomTablesRoutes(app: FastifyInstance) {
  app.get("/public/tables/:tenantSlug/:tableName", async (req, reply) => {
    const { tenantSlug, tableName } = req.params as { tenantSlug: string; tableName: string };
    const result = await getPublicTableRows(tenantSlug, tableName);
    if (!result) return reply.code(404).send({ error: "not_found" });
    return {
      label: result.table.label,
      columns: result.table.columns,
      rows: result.rows.map((r) => ({ id: r.id, data: r.data })),
    };
  });

  app.get("/public/tables/:tenantSlug/:tableName/embed", async (req, reply) => {
    const { tenantSlug, tableName } = req.params as { tenantSlug: string; tableName: string };
    const result = await getPublicTableRows(tenantSlug, tableName);
    reply.type("text/html");
    if (!result) return reply.code(404).send("Not found");
    return renderCustomTableHtml({
      label: result.table.label,
      columns: result.table.columns as { name: string; label: string }[],
      rows: result.rows as { data: Record<string, unknown> }[],
    });
  });
}
