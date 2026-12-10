import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenant } from "@nova/db";
import { requireSession } from "../../plugins/auth.js";
import { listPriceBookEntries, removePriceBookEntry, setDefaultPriceBook, upsertPriceBookEntry } from "./priceBooksService.js";

const UpsertEntryBody = z.object({
  productId: z.string().min(1),
  unitPrice: z.number().nonnegative(),
});

/**
 * The `price_book` object type's own CRUD (create/list/rename/delete a
 * book) rides the generic /records/price_book routes - only the two
 * invariants the generic model can't express (one entry per product per
 * book, exactly one default book) get bespoke routes here.
 */
export async function priceBooksRoutes(app: FastifyInstance) {
  app.get("/price-books/:priceBookId/entries", async (req) => {
    const session = requireSession(req);
    const { priceBookId } = req.params as { priceBookId: string };
    return withTenant(session.tenantId, (db) => listPriceBookEntries(db, session.tenantId, priceBookId));
  });

  app.post("/price-books/:priceBookId/entries", async (req, reply) => {
    const session = requireSession(req);
    const { priceBookId } = req.params as { priceBookId: string };
    const body = UpsertEntryBody.parse(req.body);
    const entry = await withTenant(session.tenantId, (db) =>
      upsertPriceBookEntry(db, {
        tenantId: session.tenantId,
        priceBookId,
        productId: body.productId,
        unitPrice: body.unitPrice,
        actorId: session.userId,
      }),
    );
    return reply.code(201).send(entry);
  });

  app.delete("/price-books/:priceBookId/entries/:entryId", async (req, reply) => {
    const session = requireSession(req);
    const { entryId } = req.params as { priceBookId: string; entryId: string };
    await withTenant(session.tenantId, (db) => removePriceBookEntry(db, { tenantId: session.tenantId, entryId, actorId: session.userId }));
    return reply.code(204).send();
  });

  app.post("/price-books/:priceBookId/set-default", async (req, reply) => {
    const session = requireSession(req);
    const { priceBookId } = req.params as { priceBookId: string };
    await withTenant(session.tenantId, (db) => setDefaultPriceBook(db, session.tenantId, { priceBookId, actorId: session.userId }));
    return reply.code(204).send();
  });
}
